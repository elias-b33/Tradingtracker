import { describe, expect, it } from "vitest";
import { renderReplication } from "./report.ts";
import { compareToPaper, monthlyReturns, PAPER_YEARLY, runReplication } from "./replicate.ts";
import { randomWalkSessions } from "./synthetic.ts";

const paperYears = Object.entries(PAPER_YEARLY).map(([year, ret]) => ({
  year: Number(year),
  ret,
}));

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

  it("runs all four readings of the paper's rules, one of them this tool's default", () => {
    expect(outcome.variants).toHaveLength(4);
    expect(outcome.variants.filter((v) => v.isDefault)).toHaveLength(1);
    expect(outcome.defaultVariant.strategy).toMatchObject({
      lookbackDays: 14,
      bandMultiplier: 1,
      decisionEveryMinutes: 30,
      exitRule: "band_vwap",
      stopCheck: "decision",
      fillAt: "next_open",
    });
    const readings = new Set(
      outcome.variants.map((v) => `${v.strategy.stopCheck}/${v.strategy.fillAt}`),
    );
    expect(readings.size).toBe(4);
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
    expect(markdown).toContain("## The four readings");
    for (const year of Object.keys(PAPER_YEARLY)) expect(markdown).toContain(`| ${year} `);
    expect(markdown).toContain("not in data"); // 2021-2024 are not in this sample
  });
});
