import { describe, expect, it } from "vitest";
import {
  deflatedSharpe,
  expectedMaxSharpe,
  kurtosis,
  normCdf,
  normInv,
  probabilisticSharpe,
  sharpe,
  skewness,
} from "./stats.ts";

describe("normal distribution", () => {
  it("matches standard table values", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7);
    expect(normCdf(1.959964)).toBeCloseTo(0.975, 6);
    expect(normCdf(-1.644854)).toBeCloseTo(0.05, 6);
  });

  it("inverts the CDF", () => {
    for (const p of [0.001, 0.025, 0.3, 0.5, 0.9, 0.99, 0.9999]) {
      expect(normCdf(normInv(p))).toBeCloseTo(p, 6);
    }
  });
});

describe("moments", () => {
  it("gives zero skew and the population kurtosis for a symmetric sample", () => {
    const xs = [-2, -1, 0, 1, 2];
    expect(skewness(xs)).toBeCloseTo(0, 10);
    expect(kurtosis(xs)).toBeCloseTo(1.7, 10);
  });

  it("computes a per-period Sharpe", () => {
    expect(sharpe([0.01, 0.03])).toBeCloseTo(0.02 / Math.SQRT2 / 0.01, 10);
    expect(sharpe([0, 0, 0])).toBe(0);
  });
});

describe("Deflated Sharpe Ratio (Bailey & López de Prado 2014 worked example)", () => {
  // Annualized SR 2.5 on 5 years of daily data (T = 1250, 250 days a year),
  // 100 trials whose Sharpes have annualized variance 0.5, skew −3, kurtosis 10.
  const sr = 2.5 / Math.sqrt(250);
  const variance = 0.5 / 250;

  it("reproduces the expected maximum Sharpe of 0.1132", () => {
    expect(expectedMaxSharpe(100, variance)).toBeCloseTo(0.1132, 4);
  });

  it("reproduces DSR ≈ 0.90 for 100 trials and ≈ 0.9505 for 46", () => {
    const at = (trials: number) =>
      deflatedSharpe({
        sr,
        observations: 1250,
        skew: -3,
        kurt: 10,
        trials,
        trialSharpeVariance: variance,
      }).dsr;
    expect(at(100)).toBeCloseTo(0.9004, 3);
    expect(at(46)).toBeCloseTo(0.9505, 3);
  });

  it("falls back to the plain PSR for a single trial", () => {
    const one = deflatedSharpe({
      sr,
      observations: 1250,
      skew: 0,
      kurt: 3,
      trials: 1,
      trialSharpeVariance: 0,
    });
    expect(one.benchmark).toBe(0);
    expect(one.dsr).toBeCloseTo(probabilisticSharpe(sr, 1250, 0, 3, 0), 12);
  });
});
