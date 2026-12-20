import { describe, expect, it } from "vitest";
import { flatSession } from "./fixtures.ts";
import { renderReplication } from "./report.ts";
import {
  compareMonths,
  compareYears,
  fullMonths,
  MATCH_RULES,
  monthlyReturns,
  PAPER_MONTHLY,
  PAPER_MONTHS,
  PAPER_SAMPLE_END,
  PAPER_YEARLY,
  runReplication,
} from "./replicate.ts";
import { randomWalkSessions } from "./synthetic.ts";
import type { DayResult } from "./types.ts";

const paperYears = Object.entries(PAPER_YEARLY).map(([year, ret]) => ({
  year: Number(year),
  ret,
}));
const paperMonths = Object.entries(PAPER_MONTHS).map(([month, ret]) => ({ month, ret }));

describe("published figures", () => {
  it("match the table under FAQ Q24 of the Feb 2025 version", () => {
    expect(PAPER_YEARLY).toEqual({
      2016: -0.128,
      2017: -0.069,
      2018: 0.611,
      2019: 0.069,
      2020: 0.268,
      2021: 0.348,
      2022: 0.244,
      2023: 0.372,
      2024: 0.322,
    });
    expect(paperMonths).toHaveLength(109); // Jan 2016 to Jan 2025
    expect(PAPER_MONTHS["2018-10"]).toBeCloseTo(0.134, 12);
    expect(PAPER_MONTHS["2025-01"]).toBeCloseTo(-0.012, 12);
  });

  it("have months that compound to each published year, a check on the transcription", () => {
    for (const { year, ret } of paperYears) {
      const growth = paperMonths
        .filter((m) => m.month.startsWith(`${year}-`))
        .reduce((g, m) => g * (1 + m.ret), 1);
      // Months are rounded to 0.1 points, so a year can drift by a few tenths.
      expect(Math.abs(growth - 1 - ret)).toBeLessThan(0.0025);
    }
  });

  it("list every month after the original backtest, starting May 2024", () => {
    const months = Object.keys(PAPER_MONTHLY);
    expect(PAPER_SAMPLE_END).toBe("2024-04");
    expect(months[0]).toBe("2024-05");
    expect(months).toHaveLength(9);
    expect(months.every((m) => m > PAPER_SAMPLE_END)).toBe(true);
    expect(PAPER_MONTHLY["2024-05"]).toBeCloseTo(-0.043, 12);
  });
});

describe("compareMonths", () => {
  it("calls an exact copy close", () => {
    const score = compareMonths(paperMonths);
    expect(score).toMatchObject({ months: 109, signAgree: 109, verdict: "close" });
    expect(score.correlation).toBeCloseTo(1, 12);
    expect(score.oursMean).toBeCloseTo(score.paperMean, 12);
  });

  it("tolerates small month-to-month differences", () => {
    const noisy = paperMonths.map((m, i) => ({ ...m, ret: m.ret + 0.006 * Math.sin(i * 2.3) }));
    const score = compareMonths(noisy);
    expect(score.correlation).toBeGreaterThan(0.9);
    expect(score.verdict).toBe("close");
  });

  it("calls a copy that moves with the paper but earns far less rough", () => {
    const score = compareMonths(paperMonths.map((m) => ({ ...m, ret: m.ret * 0.3 })));
    expect(score.correlation).toBeCloseTo(1, 12);
    expect(score.paperMean - score.oursMean).toBeGreaterThan(MATCH_RULES.closeMeanGap);
    expect(score.verdict).toBe("rough");
  });

  it("calls opposite or unrelated months a mismatch", () => {
    expect(compareMonths(paperMonths.map((m) => ({ ...m, ret: -m.ret }))).verdict).toBe("mismatch");
    const values = paperMonths.map((m) => m.ret);
    const shifted = paperMonths.map((m, i) => ({ ...m, ret: values[(i + 37) % values.length] }));
    expect(compareMonths(shifted).verdict).toBe("mismatch");
  });

  it("needs at least 24 overlapping months", () => {
    const score = compareMonths([...paperMonths.slice(0, 23), { month: "2030-01", ret: 0.1 }]);
    expect(score.months).toBe(23);
    expect(score.verdict).toBe("too little data");
  });
});

describe("compareYears", () => {
  it("measures sign agreement, gap and correlation", () => {
    // Ten points more each year turns 2017 (-6.9%) positive; 2016 (-12.8%) stays negative.
    const score = compareYears(paperYears.map((y) => ({ ...y, ret: y.ret + 0.1 })));
    expect(score).toMatchObject({ years: 9, signAgree: 8 });
    expect(score.medianGap).toBeCloseTo(0.1, 12);
    expect(score.correlation).toBeCloseTo(1, 12);
  });
});

describe("fullMonths", () => {
  it("keeps only months traded on every session, never the first or last", () => {
    const sessions = [];
    for (let d = new Date(Date.UTC(2026, 0, 5)); d < new Date(Date.UTC(2026, 4, 1));) {
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
        sessions.push(flatSession(d.toISOString().slice(0, 10), () => 100, {}, 5));
      }
      d.setUTCDate(d.getUTCDate() + 1);
    }
    const days: DayResult[] = sessions
      .filter((s) => s.date !== "2026-03-10") // a day the strategy did not trade
      .map((s) => ({ date: s.date, equityStart: 1, equityEnd: 1.001, ret: 0.001, exposure: 1 }));
    const months = fullMonths(sessions, days);
    expect(months.map((m) => m.month)).toEqual(["2026-02"]);
    expect(months[0].days).toBe(20);
    expect(months[0].ret).toBeCloseTo(1.001 ** 20 - 1, 12);
  });
});

describe("monthlyReturns", () => {
  it("compounds days within each month", () => {
    const months = monthlyReturns([
      { date: "2024-06-03", equityStart: 1, equityEnd: 1.1, ret: 0.1, exposure: 1 },
      { date: "2024-06-04", equityStart: 1, equityEnd: 0.9, ret: -0.1, exposure: 1 },
      { date: "2024-07-01", equityStart: 1, equityEnd: 1.02, ret: 0.02, exposure: 1 },
    ]);
    expect(months.get("2024-06")).toBeCloseTo(-0.01, 12);
    expect(months.get("2024-07")).toBeCloseTo(0.02, 12);
  });
});

describe("runReplication", () => {
  const sessions = randomWalkSessions({ days: 1300, seed: 11 });
  const outcome = runReplication(sessions);

  it("runs both readings of the paper's stop timing, one of them this tool's default", () => {
    expect(outcome.variants).toHaveLength(2);
    expect(outcome.defaultVariant.strategy).toMatchObject({
      lookbackDays: 14,
      bandMultiplier: 1,
      decisionEveryMinutes: 30,
      exitRule: "band_vwap",
      stopCheck: "decision",
    });
    expect(outcome.variants.map((v) => v.strategy.stopCheck).sort()).toEqual([
      "decision",
      "minute",
    ]);
    expect(outcome.variants.every((v) => v.sizing.kind === "volTarget")).toBe(true);
    expect(outcome.variants).toContain(outcome.best);
  });

  it("compares full years only", () => {
    for (const v of outcome.variants) {
      expect(v.yearly.length).toBeGreaterThanOrEqual(4);
      expect(v.yearly.every((y) => y.days >= 200)).toBe(true);
    }
    expect(outcome.defaultVariant.yearly.map((y) => y.year)).not.toContain(2021); // 35 days
  });

  it("does not call random prices a match", () => {
    for (const v of outcome.variants) {
      expect(v.months.months).toBeGreaterThanOrEqual(50);
      expect(v.months.verdict).toBe("mismatch");
    }
  });

  it("compares full months only", () => {
    for (const v of outcome.variants) {
      expect(v.monthly.has(sessions[0].date.slice(0, 7))).toBe(false); // warm-up month
      expect(v.monthly.has(sessions.at(-1)!.date.slice(0, 7))).toBe(false);
    }
  });

  it("renders every paper year and reading", () => {
    const markdown = renderReplication(outcome, { dataNote: "Random data.", holdoutNote: "none" });
    expect(markdown).toContain("## The two readings");
    for (const year of Object.keys(PAPER_YEARLY)) expect(markdown).toContain(`| ${year} `);
    expect(markdown).toContain("not in data"); // 2021-2024 are not in this sample
  });
});
