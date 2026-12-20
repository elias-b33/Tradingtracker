import { describe, expect, it } from "vitest";
import { renderReplication } from "./report.ts";
import {
  compareToPaper,
  monthlyReturns,
  PAPER_MONTHLY,
  PAPER_SAMPLE_END,
  PAPER_YEARLY,
  runReplication,
} from "./replicate.ts";
import { randomWalkSessions } from "./synthetic.ts";

const paperYears = Object.entries(PAPER_YEARLY).map(([year, ret]) => ({
  year: Number(year),
  ret,
}));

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
    // The 2024 months compound to the published year, a check on the transcription.
    const months2024 = [0.088, -0.015, -0.004, 0.058, ...Object.values(PAPER_MONTHLY).slice(0, 8)];
    const year = months2024.reduce((g, m) => g * (1 + m), 1) - 1;
    expect(year).toBeCloseTo(PAPER_YEARLY[2024], 2);
  });

  it("list every month after the original backtest, starting May 2024", () => {
    const months = Object.keys(PAPER_MONTHLY);
    expect(PAPER_SAMPLE_END).toBe("2024-04");
    expect(months[0]).toBe("2024-05");
    expect(months).toHaveLength(9);
    expect(months.every((m) => m > PAPER_SAMPLE_END)).toBe(true);
  });
});

describe("compareToPaper", () => {
  it("calls an exact copy close", () => {
    const score = compareToPaper(paperYears);
    expect(score).toMatchObject({ years: 9, signAgree: 9, medianGap: 0, verdict: "close" });
    expect(score.correlation).toBeCloseTo(1, 12);
  });

  it("tolerates a small, steady gap", () => {
    const score = compareToPaper(paperYears.map((y) => ({ ...y, ret: y.ret + 0.05 })));
    expect(score.medianGap).toBeCloseTo(0.05, 12);
    expect(score.verdict).toBe("close");
  });

  it("calls the right shape with much smaller numbers rough", () => {
    const score = compareToPaper(paperYears.map((y) => ({ ...y, ret: y.ret * 0.3 })));
    expect(score.signAgree).toBe(9);
    expect(score.medianGap).toBeGreaterThan(0.1);
    expect(score.verdict).toBe("rough");
  });

  it("calls opposite results a mismatch", () => {
    expect(compareToPaper(paperYears.map((y) => ({ ...y, ret: -y.ret }))).verdict).toBe("mismatch");
  });

  it("needs at least four overlapping years", () => {
    const score = compareToPaper([...paperYears.slice(0, 3), { year: 2030, ret: 0.1 }]);
    expect(score.years).toBe(3);
    expect(score.verdict).toBe("too little data");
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

  it("renders every paper year and reading", () => {
    const markdown = renderReplication(outcome, { dataNote: "Random data.", holdoutNote: "none" });
    expect(markdown).toContain("## The two readings");
    for (const year of Object.keys(PAPER_YEARLY)) expect(markdown).toContain(`| ${year} `);
    expect(markdown).toContain("not in data"); // 2021-2024 are not in this sample
  });
});
