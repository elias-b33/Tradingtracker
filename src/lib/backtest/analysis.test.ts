import { describe, expect, it } from "vitest";
import {
  expectedRange,
  placeInRange,
  quantile,
  regimeBreakdown,
  volatilityRegimes,
} from "./analysis.ts";
import { flatSession } from "./fixtures.ts";
import type { DayResult, Session } from "./types.ts";

/** Sessions whose closes follow `closes`, one flat session per value. */
function closingAt(closes: number[]): Session[] {
  return closes.map((c, i) => {
    const date = new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
    return flatSession(date, () => c, {}, 10);
  });
}

function day(date: string, ret: number): DayResult {
  return { date, equityStart: 1, equityEnd: 1 + ret, ret, exposure: 1 };
}

describe("volatilityRegimes", () => {
  it("labels each day from earlier closes only", () => {
    // Quiet alternating ±0.1% moves, then a +-3% storm from day 30 on.
    const closes = [100];
    for (let i = 1; i < 45; i++) {
      const move = i < 30 ? 0.001 : 0.03;
      closes.push(closes[i - 1] * (1 + (i % 2 ? move : -move)));
    }
    const sessions = closingAt(closes);
    const regimes = volatilityRegimes(sessions, 20);
    expect(regimes.has(sessions[20].date)).toBe(false); // not enough history yet
    expect(regimes.get(sessions[25].date)?.regime).toBe("calm");
    // Day 30's own big move is not known before its open.
    expect(regimes.get(sessions[30].date)?.regime).toBe("calm");
    expect(regimes.get(sessions[44].date)?.regime).toBe("stressed");

    const changedLater = closingAt(closes.map((c, i) => (i > 35 ? c * 2 : c)));
    const before = volatilityRegimes(changedLater, 20);
    for (let i = 21; i <= 35; i++) {
      expect(before.get(sessions[i].date)).toEqual(regimes.get(sessions[i].date));
    }
  });

  it("uses 12% and 20% a year as the boundaries", () => {
    // Alternating ±m moves: sample stdev m·√(20/19), annualized by √252.
    const volFor = (m: number) => {
      const closes = [100];
      for (let i = 1; i < 30; i++) closes.push(closes[i - 1] * (1 + (i % 2 ? m : -m)));
      const sessions = closingAt(closes);
      return volatilityRegimes(sessions, 20).get(sessions[29].date)!;
    };
    expect(volFor(0.006).vol).toBeCloseTo(0.006 * Math.sqrt((20 / 19) * 252), 10);
    expect(volFor(0.006).regime).toBe("calm"); // 9.8%
    expect(volFor(0.009).regime).toBe("normal"); // 14.7%
    expect(volFor(0.014).regime).toBe("stressed"); // 22.8%
  });
});

describe("regimeBreakdown", () => {
  it("splits strategy and buy-and-hold days by the regime of each date", () => {
    const regimes = new Map([
      ["2026-01-05", { regime: "calm" as const }],
      ["2026-01-06", { regime: "stressed" as const }],
      ["2026-01-07", { regime: "stressed" as const }],
    ]);
    const rows = regimeBreakdown(
      [
        day("2026-01-05", 0.01),
        day("2026-01-06", -0.02),
        day("2026-01-07", 0.04),
        day("2026-01-08", 1),
      ],
      [day("2026-01-05", 0.001), day("2026-01-06", 0.002), day("2026-01-07", 0.003)],
      regimes,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.regime, r]));
    expect(byName.calm.days).toBe(1);
    expect(byName.normal.days).toBe(0);
    expect(byName.stressed.days).toBe(2);
    expect(byName.stressed.share).toBeCloseTo(2 / 3, 12); // the unlabelled day is left out
    expect(byName.stressed.strategyAnnual).toBeCloseTo(0.01 * 252, 10);
    expect(byName.stressed.buyHoldAnnual).toBeCloseTo(0.0025 * 252, 10);
  });
});

describe("expectedRange", () => {
  const rets = Array.from({ length: 500 }, (_, i) => Math.sin(i * 1.7) * 0.01 + 0.0004);

  it("is reproducible for a given seed", () => {
    const a = expectedRange(rets, 252, { samples: 500 });
    const b = expectedRange(rets, 252, { samples: 500 });
    expect(a.p5).toBe(b.p5);
    expect(a.p95).toBe(b.p95);
    expect(a.p5).toBeLessThan(a.p50);
    expect(a.p50).toBeLessThan(a.p95);
  });

  it("collapses to one value when every day returns the same", () => {
    const range = expectedRange(Array(300).fill(0.001), 100, { samples: 200 });
    const exact = 1.001 ** 100 - 1;
    expect(range.p5).toBeCloseTo(exact, 12);
    expect(range.p95).toBeCloseTo(exact, 12);
    expect(range.probLoss).toBe(0);
  });

  it("never shows a loss when every day made money", () => {
    const range = expectedRange(
      rets.map((r) => Math.abs(r) + 1e-6),
      60,
      { samples: 300 },
    );
    expect(range.probLoss).toBe(0);
    expect(range.p5).toBeGreaterThan(0);
  });

  it("returns an empty range without history", () => {
    const range = expectedRange([], 100);
    expect(range.samples).toBe(0);
    expect(Number.isNaN(range.p50)).toBe(true);
  });
});

describe("placeInRange", () => {
  const range = expectedRange(
    Array.from({ length: 400 }, (_, i) => ((i * 7919) % 101) / 10_000 - 0.004),
    50,
    { samples: 1000 },
  );

  it("fails results below the 5th percentile only", () => {
    expect(placeInRange(range.p5 - 0.01, range).verdict).toBe("below");
    expect(placeInRange(range.p5 + 1e-9, range).verdict).toBe("within");
    expect(placeInRange(range.p50, range).verdict).toBe("within");
    expect(placeInRange(range.p95 + 0.01, range).verdict).toBe("above");
  });

  it("reports the share of simulated outcomes at or below the result", () => {
    expect(placeInRange(range.p50, range).percentile).toBeCloseTo(0.5, 1);
    expect(placeInRange(-1, range).percentile).toBe(0);
    expect(placeInRange(10, range).percentile).toBe(1);
  });

  it("interpolates quantiles", () => {
    expect(quantile([0, 10], 0.25)).toBe(2.5);
    expect(quantile([1, 2, 3], 0.5)).toBe(2);
  });
});
