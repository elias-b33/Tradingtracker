import { describe, expect, it } from "vitest";
import { runBacktest } from "./engine.ts";
import { flatSession } from "./fixtures.ts";
import { randomWalkSessions } from "./synthetic.ts";
import type { BacktestConfig, CostModel, Session } from "./types.ts";

const NO_COSTS: CostModel = {
  commissionPerShare: 0,
  halfSpreadPerShare: 0,
  slippagePerShare: 0,
  secFeeRate: 0,
  tafPerShare: 0,
  tafMaxPerTrade: 0,
};

function config(
  overrides: Partial<BacktestConfig["strategy"]> = {},
  rest: Partial<BacktestConfig> = {},
): BacktestConfig {
  return {
    strategy: {
      lookbackDays: 2,
      bandMultiplier: 1,
      decisionEveryMinutes: 30,
      exitRule: "band_vwap",
      stopCheck: "decision",
      fillAt: "next_open",
      allowShorts: true,
      flattenMinutesBeforeClose: 0,
      protectiveStopPct: null,
      ...overrides,
    },
    sizing: { kind: "fixed", leverage: 1 },
    costs: NO_COSTS,
    costMultiplier: 1,
    startingEquity: 100_000,
    ...rest,
  };
}

/**
 * Two flat warm-up days (so the noise area is zero), then a day that sits at
 * 100 until the 10:00 bar closes at 101, gaps to 101.5 on the next open, and
 * drifts up to 102 by the close.
 */
function breakoutDays(): Session[] {
  return [
    flatSession("2026-02-02", () => 100),
    flatSession("2026-02-03", () => 100),
    flatSession("2026-02-04", (i) => (i < 29 ? 100 : i === 29 ? 101 : i < 389 ? 101.5 : 102), {
      30: { o: 101.5, h: 101.5, l: 101.5, c: 101.5 },
    }),
  ];
}

describe("runBacktest fills", () => {
  it("decides on a closed bar and fills at the NEXT bar's open", () => {
    const { trades, days } = runBacktest(breakoutDays(), config());
    expect(days.map((d) => d.date)).toEqual(["2026-02-04"]);
    expect(trades).toHaveLength(1);
    const [t] = trades;
    expect(t.side).toBe(1);
    expect(t.entryIndex).toBe(30);
    expect(t.entryPrice).toBe(101.5); // not 101, the close that triggered it
    expect(t.exitReason).toBe("close");
    expect(t.exitIndex).toBe(389);
    expect(t.exitPrice).toBe(102);
    expect(t.shares).toBe(1000); // 100,000 ÷ the 100 open
    expect(t.grossPnl).toBeCloseTo(500, 10);
  });

  it("charges spread and slippage on both fills, scaled by the cost multiplier", () => {
    const costs = { ...NO_COSTS, halfSpreadPerShare: 0.01, slippagePerShare: 0.005 };
    const one = runBacktest(breakoutDays(), config({}, { costs })).trades[0];
    expect(one.entryFill).toBeCloseTo(101.515, 10);
    expect(one.exitFill).toBeCloseTo(101.985, 10);
    expect(one.costs).toBeCloseTo(30, 8);
    expect(one.netPnl).toBeCloseTo(470, 8);
    const two = runBacktest(breakoutDays(), config({}, { costs, costMultiplier: 2 })).trades[0];
    expect(two.costs).toBeCloseTo(60, 8);
  });

  it("charges SEC and capped FINRA fees on the sell side only", () => {
    const costs = { ...NO_COSTS, secFeeRate: 20.6e-6, tafPerShare: 0.000166, tafMaxPerTrade: 8.3 };
    const t = runBacktest(breakoutDays(), config({}, { costs })).trades[0];
    expect(t.costs).toBeCloseTo(1000 * 102 * 20.6e-6 + 1000 * 0.000166, 8);
  });

  it("exits before the close when asked", () => {
    const t = runBacktest(breakoutDays(), config({ flattenMinutesBeforeClose: 10 })).trades[0];
    expect(t.exitIndex).toBe(380);
    expect(t.exitReason).toBe("close");
  });

  it("fills a gapped-through protective stop at the open, not at the stop", () => {
    const days = breakoutDays();
    days[2] = flatSession(
      "2026-02-04",
      (i) => (i < 29 ? 100 : i === 29 ? 101 : i < 40 ? 101.5 : 101.5),
      { 30: { o: 101.5 }, 40: { o: 99, h: 99.2, l: 98.8, c: 99.1 } },
    );
    const t = runBacktest(days, config({ protectiveStopPct: 0.01 })).trades[0];
    expect(t.exitReason).toBe("stop");
    expect(t.exitIndex).toBe(40);
    expect(t.exitPrice).toBe(99); // the stop was 100.485, but the bar opened below it
  });

  it("assumes the stop hits when it is inside the entry bar's range", () => {
    const days = breakoutDays();
    days[2] = flatSession("2026-02-04", (i) => (i < 29 ? 100 : i === 29 ? 101 : 101.5), {
      30: { o: 101.5, h: 101.6, l: 100, c: 101.5 },
    });
    const t = runBacktest(days, config({ protectiveStopPct: 0.01 })).trades[0];
    expect(t.exitReason).toBe("stop");
    expect(t.exitIndex).toBe(30);
    expect(t.exitPrice).toBeCloseTo(101.5 * 0.99, 10);
  });
});

/**
 * Two flat warm-up days, then a day that breaks out at 10:00 (long from the
 * 10:01 open at 101.5) and slips under VWAP on the 10:10 bar, which is not a
 * half-hour decision time. Bar 9 spikes while flat, which must not open
 * anything between decision times.
 */
function slipDays(): Session[] {
  const price = (i: number) =>
    i === 9 ? 103 : i < 29 ? 100 : i === 29 ? 101 : i < 40 ? 101.5 : i === 40 ? 100.2 : 100.3;
  return [
    flatSession("2026-02-02", () => 100),
    flatSession("2026-02-03", () => 100),
    flatSession("2026-02-04", price),
  ];
}

describe("runBacktest exit timing", () => {
  it("checks the VWAP stop only at decision times by default", () => {
    const { trades } = runBacktest(slipDays(), config());
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ entryIndex: 30, exitIndex: 60, exitReason: "signal" });
    expect(trades[0].exitPrice).toBe(100.3);
  });

  it("with minute checks, exits between decision times at the next minute's open", () => {
    const { trades } = runBacktest(slipDays(), config({ stopCheck: "minute" }));
    expect(trades).toHaveLength(1); // the 9:40 spike opened nothing while flat
    const [t] = trades;
    expect(t).toMatchObject({ side: 1, entryIndex: 30, exitIndex: 41, exitReason: "trail" });
    expect(t.entryPrice).toBe(101.5);
    expect(t.exitPrice).toBe(100.3); // the 10:11 open, not the 100.2 that triggered it
  });

  it("can fill at the signal minute's close, to mimic the paper", () => {
    const { trades } = runBacktest(breakoutDays(), config({ fillAt: "same_close" }));
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ entryIndex: 29, entryPrice: 101, exitPrice: 102 });
    expect(trades[0].grossPnl).toBeCloseTo(1000, 10);
  });
});

describe("runBacktest has no look-ahead", () => {
  const base = randomWalkSessions({ days: 240, seed: 5 });
  const cfg = config({ lookbackDays: 14 });
  const reference = runBacktest(base, cfg);

  it("gives identical results for earlier days when later days change", () => {
    const cut = base[150].date;
    const changed = base.map((s, idx) =>
      idx <= 150
        ? s
        : {
            ...s,
            bars: s.bars.map((b) => ({
              ...b,
              o: b.o * 1.3,
              h: b.h * 1.35,
              l: b.l * 1.2,
              c: b.c * 1.3,
            })),
          },
    );
    const after = runBacktest(changed, cfg);
    expect(after.trades.filter((t) => t.date <= cut)).toEqual(
      reference.trades.filter((t) => t.date <= cut),
    );
    expect(after.days.filter((d) => d.date <= cut)).toEqual(
      reference.days.filter((d) => d.date <= cut),
    );
  });

  it("gives identical trades earlier in a day when later minutes change", () => {
    const day = 120;
    const changed = base.map((s, idx) =>
      idx === day
        ? {
            ...s,
            bars: s.bars.map((b, i) =>
              i >= 200 ? { ...b, o: b.o * 0.9, h: b.h * 0.9, l: b.l * 0.9, c: b.c * 0.9 } : b,
            ),
          }
        : s,
    );
    const date = base[day].date;
    const early = (trades: typeof reference.trades) =>
      trades.filter((t) => t.date === date && t.exitIndex < 200);
    expect(early(runBacktest(changed, cfg).trades)).toEqual(early(reference.trades));
    const minute = config({ lookbackDays: 14, stopCheck: "minute" });
    expect(early(runBacktest(changed, minute).trades)).toEqual(
      early(runBacktest(base, minute).trades),
    );
  });

  it("books every dollar of equity change to a trade, and every day ends flat", () => {
    expect(reference.trades.length).toBeGreaterThan(50);
    const netSum = reference.trades.reduce((sum, t) => sum + t.netPnl, 0);
    const last = reference.days[reference.days.length - 1];
    expect(last.equityEnd - cfg.startingEquity).toBeCloseTo(netSum, 6);
    for (const day of reference.days) {
      const dayNet = reference.trades
        .filter((t) => t.date === day.date)
        .reduce((sum, t) => sum + t.netPnl, 0);
      expect(day.equityEnd - day.equityStart).toBeCloseTo(dayNet, 6);
    }
  });
});
