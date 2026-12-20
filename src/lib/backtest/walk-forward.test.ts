import { describe, expect, it } from "vitest";
import {
  holdoutStartFor,
  PAPER_STRATEGY,
  runCheck,
  runHoldout,
  splitAt,
  splitHoldout,
  type CheckOptions,
} from "./check.ts";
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

describe("holdout lock", () => {
  const sessions = ["2025-11-28", "2025-12-01", "2026-06-01", "2026-12-01", "2026-12-18"].map(
    (date) => flatSession(date, () => 100, {}, 5),
  );
  const lock = { start: "2026-06-01", months: 6, lockedAt: "2026-06-30T12:00:00.000Z" };

  it("sets the first lock from the requested months, 12 by default", () => {
    expect(holdoutStartFor(sessions, null, undefined)).toEqual({
      start: "2025-12-19",
      months: 12,
      isNew: true,
    });
    expect(holdoutStartFor(sessions, null, 6).start).toBe("2026-06-19");
  });

  it("refuses to turn the holdout off", () => {
    expect(() => holdoutStartFor(sessions, null, 0)).toThrow(/can't be turned off/);
  });

  it("keeps the locked date and refuses any other length", () => {
    expect(holdoutStartFor(sessions, lock, undefined)).toEqual({
      start: "2026-06-01",
      months: 6,
      isNew: false,
    });
    expect(holdoutStartFor(sessions, lock, 6).start).toBe("2026-06-01");
    expect(() => holdoutStartFor(sessions, lock, 0)).toThrow(/locked to start on 2026-06-01/);
    expect(() => holdoutStartFor(sessions, lock, 24)).toThrow(/locked/);
  });

  it("splits at the locked date however much data arrives later", () => {
    const split = splitAt(sessions, lock.start);
    expect(split.inSample.map((s) => s.date)).toEqual(["2025-11-28", "2025-12-01"]);
    expect(split.holdout.map((s) => s.date)).toEqual(["2026-06-01", "2026-12-01", "2026-12-18"]);
  });
});

describe("runCheck calibration", () => {
  const sessions = randomWalkSessions({ days: 1600, seed: 42 });
  const options: CheckOptions = {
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
  };
  const outcome = runCheck(sessions, options, [], (strategy) => JSON.stringify(strategy));

  it("does not pass a strategy on random-walk prices", () => {
    expect(outcome.trials).toHaveLength(13);
    expect(outcome.dsr.trials).toBe(13);
    expect(outcome.dsr.dsr).toBeLessThan(0.95);
    expect(outcome.readyForHoldout).toBe(false);
    expect(outcome.holdout?.sessions).toBeGreaterThan(200);
    expect(outcome.inSample.to < outcome.holdout!.from).toBe(true);
  });

  it("reports every in-sample year, marking the ones walk-forward only trains on", () => {
    const years = outcome.allYears.map((y) => y.year);
    expect(years).toEqual([2016, 2017, 2018, 2019, 2020, 2021]);
    expect(outcome.allYears.slice(0, 2).every((y) => y.walkForward === null)).toBe(true);
    for (const y of outcome.allYears.slice(2)) {
      expect(y.walkForward).toBeCloseTo(outcome.oosYears.find((o) => o.year === y.year)!.ret, 12);
    }
  });

  it("splits walk-forward days by market mood", () => {
    expect(outcome.regimes.map((r) => r.regime)).toEqual(["calm", "normal", "stressed"]);
    const labelled = outcome.regimes.reduce((sum, r) => sum + r.days, 0);
    expect(labelled).toBe(outcome.main.oosDays.length);
    expect(outcome.regimes.reduce((sum, r) => sum + r.share, 0)).toBeCloseTo(1, 12);
  });

  it("never studies a day on or after a locked holdout start", () => {
    const start = "2020-07-01";
    const locked = runCheck(sessions, { ...options, holdoutStart: start }, [], (s) =>
      JSON.stringify(s),
    );
    expect(locked.inSample.to < start).toBe(true);
    expect(locked.holdout!.from >= start).toBe(true);
    expect(locked.main.oosDays.every((d) => d.date < start)).toBe(true);
    expect(locked.allYears.at(-1)!.year).toBe(2020);
  });

  it("fixes the holdout's expected range before the holdout is run, and judges it by that range", () => {
    const range = outcome.expectedHoldout!;
    expect(range.horizonDays).toBe(outcome.holdout!.sessions);
    const holdout = runHoldout(sessions, options);
    expect(holdout.expected.horizonDays).toBe(range.horizonDays);
    expect(holdout.expected.p5).toBe(range.p5);
    expect(holdout.expected.p95).toBe(range.p95);
    expect(holdout.passed).toBe(holdout.verdict !== "below" && range.p50 > 0);
  });
});
