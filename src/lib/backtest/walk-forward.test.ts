import { describe, expect, it } from "vitest";
import { PAPER_STRATEGY, runCheck, splitHoldout } from "./check.ts";
import { flatSession } from "./fixtures.ts";
import { randomWalkSessions } from "./synthetic.ts";
import type { BacktestResult, DayResult, StrategyParams } from "./types.ts";
import { walkForward, type GridRun } from "./walk-forward.ts";

function fakeRun(lookbackDays: number, retByYear: Record<number, number[]>): GridRun {
  const days: DayResult[] = [];
  for (const [year, rets] of Object.entries(retByYear)) {
    rets.forEach((ret, i) => {
      const date = `${year}-03-${String(i + 1).padStart(2, "0")}`;
      days.push({ date, equityStart: 1, equityEnd: 1 + ret, ret, exposure: 1 });
    });
  }
  const strategy: StrategyParams = { ...PAPER_STRATEGY, lookbackDays };
  const result = { config: {} as BacktestResult["config"], days, trades: [] };
  return { strategy, result, dailySharpe: 0 };
}

describe("walkForward", () => {
  // Variant A is steady early and collapses later; B is the reverse.
  const good = [0.01, 0.012, 0.009, 0.011];
  const bad = [-0.01, -0.012, -0.009, -0.011];
  const a = fakeRun(14, { 2016: good, 2017: good, 2018: bad, 2019: bad });
  const b = fakeRun(90, { 2016: bad, 2017: bad, 2018: good, 2019: good });

  it("chooses each year's settings from earlier years only", () => {
    const { folds } = walkForward([a, b], { minTrainYears: 2 });
    expect(folds.map((f) => f.year)).toEqual([2018, 2019]);
    // In 2018 only 2016–2017 are known, where A was best, even though B wins 2018.
    expect(folds[0].chosen.lookbackDays).toBe(14);
    expect(folds[0].trainTo < "2018-01-01").toBe(true);
    expect(folds[0].testReturn).toBeLessThan(0);
  });

  it("waits for the minimum training history", () => {
    expect(walkForward([a, b], { minTrainYears: 3 }).folds.map((f) => f.year)).toEqual([2019]);
  });
});

describe("splitHoldout", () => {
  it("keeps the most recent months aside", () => {
    const sessions = ["2025-11-28", "2025-12-01", "2026-06-30", "2026-12-18"].map((date) =>
      flatSession(date, () => 1, {}, 5),
    );
    const split = splitHoldout(sessions, 12);
    expect(split.holdoutStart).toBe("2025-12-19");
    expect(split.inSample.map((s) => s.date)).toEqual(["2025-11-28", "2025-12-01"]);
    expect(split.holdout.map((s) => s.date)).toEqual(["2026-06-30", "2026-12-18"]);
  });
});

describe("runCheck calibration", () => {
  it("does not pass a strategy on random-walk prices", () => {
    const sessions = randomWalkSessions({ days: 1600, seed: 42 });
    const outcome = runCheck(
      sessions,
      {
        symbol: "DEMO",
        strategy: PAPER_STRATEGY,
        sizing: { kind: "fixed", leverage: 1 },
        costs: {
          commissionPerShare: 0,
          halfSpreadPerShare: 0.005,
          slippagePerShare: 0.003,
          secFeeRate: 20.6e-6,
          tafPerShare: 0.000166,
          tafMaxPerTrade: 8.3,
        },
        startingEquity: 100_000,
        holdoutMonths: 12,
        minTrainYears: 2,
      },
      [],
      (strategy) => JSON.stringify(strategy),
    );
    expect(outcome.trials).toHaveLength(13);
    expect(outcome.dsr.trials).toBe(13);
    expect(outcome.dsr.dsr).toBeLessThan(0.95);
    expect(outcome.readyForHoldout).toBe(false);
    expect(outcome.holdout?.sessions).toBeGreaterThan(200);
    expect(outcome.inSample.to < outcome.holdout!.from).toBe(true);
  });
});
