import { PAPER_STRATEGY } from "./check.ts";
import { runBacktest } from "./engine.ts";
import { summarize, yearlyReturns, type PerformanceSummary } from "./metrics.ts";
import { mean, sharpe } from "./stats.ts";
import type {
  BacktestConfig,
  CostModel,
  DayResult,
  Session,
  Sizing,
  StrategyParams,
} from "./types.ts";
import { strategyLabel } from "./walk-forward.ts";

/**
 * Published results to check our implementation against: the volatility-
 * targeted version of the strategy in Zarattini, Aziz & Barbon, "Beat the
 * Market: An Effective Intraday Momentum Strategy for S&P500 ETF (SPY)",
 * SSRN 4824172, version of February 3, 2025 (first version May 10, 2024).
 *
 * All figures are from the monthly and yearly table under FAQ Q24 (page 42),
 * checked against the PDF on 2026-12-20. The paper's own backtest used IQFeed
 * data from May 2007 to April 2024; Q24 extends the same table to January
 * 2025. So 2024 is a full year in that table, but only its January-April part
 * (+12.9%, as in the FAQ Q4 table) was inside the original backtest.
 */
export const PAPER_SOURCE =
  "Zarattini, Aziz & Barbon, SSRN 4824172, version of Feb 3, 2025: table under FAQ Q24";

/** The paper's original backtest ended here; later months are out of sample for its authors. */
export const PAPER_SAMPLE_END = "2024-04";

export const PAPER_YEARLY: Readonly<Record<number, number>> = {
  2016: -0.128,
  2017: -0.069,
  2018: 0.611,
  2019: 0.069,
  2020: 0.268,
  2021: 0.348,
  2022: 0.244,
  2023: 0.372,
  2024: 0.322,
};

/** The months after the paper's original backtest (May 2024 to January 2025). */
export const PAPER_MONTHLY: Readonly<Record<string, number>> = {
  "2024-05": -0.043,
  "2024-06": 0.016,
  "2024-07": 0.082,
  "2024-08": -0.028,
  "2024-09": 0.041,
  "2024-10": 0.067,
  "2024-11": -0.026,
  "2024-12": 0.057,
  "2025-01": -0.012,
};

/** The paper's own cost assumptions: $0.0035/share commission, $0.001/share slippage. */
export const PAPER_COSTS: CostModel = {
  commissionPerShare: 0.0035,
  halfSpreadPerShare: 0,
  slippagePerShare: 0.001,
  secFeeRate: 0,
  tafPerShare: 0,
  tafMaxPerTrade: 0,
};

/** 2% daily volatility target from 14 days of realized volatility, at most 4x. */
export const PAPER_SIZING: Sizing = {
  kind: "volTarget",
  dailyTarget: 0.02,
  maxLeverage: 4,
  lookbackDays: 14,
};

export type MatchVerdict = "close" | "rough" | "mismatch" | "too little data";

export interface MatchScore {
  years: number;
  signAgree: number;
  /** Median of |ours − paper| across years, in return units (0.1 = 10 points). */
  medianGap: number;
  correlation: number;
  verdict: MatchVerdict;
}

/**
 * How closely yearly returns track the paper's. Data vendors, fills and costs
 * differ, so exact equality is not expected; the thresholds are judgement:
 * "close" = signs agree in all but one year, median gap ≤ 10 points and
 * correlation ≥ 0.7; "rough" = signs agree in ≥ 70% of years and
 * correlation ≥ 0.4.
 */
export function compareToPaper(
  ours: ReadonlyArray<{ year: number; ret: number }>,
  paper: Readonly<Record<number, number>> = PAPER_YEARLY,
): MatchScore {
  const pairs = ours
    .filter((y) => paper[y.year] !== undefined)
    .map((y) => [y.ret, paper[y.year]] as const);
  const years = pairs.length;
  if (years < 4) {
    return {
      years,
      signAgree: 0,
      medianGap: Number.NaN,
      correlation: Number.NaN,
      verdict: "too little data",
    };
  }
  const signAgree = pairs.filter(([a, b]) => Math.sign(a) === Math.sign(b)).length;
  const gaps = pairs.map(([a, b]) => Math.abs(a - b)).sort((x, y) => x - y);
  const medianGap = years % 2 ? gaps[(years - 1) / 2] : (gaps[years / 2 - 1] + gaps[years / 2]) / 2;
  const correlation = pearson(
    pairs.map(([a]) => a),
    pairs.map(([, b]) => b),
  );
  const verdict: MatchVerdict =
    signAgree >= years - 1 && medianGap <= 0.1 && correlation >= 0.7
      ? "close"
      : signAgree / years >= 0.7 && correlation >= 0.4
        ? "rough"
        : "mismatch";
  return { years, signAgree, medianGap, correlation, verdict };
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : Number.NaN;
}

export function monthlyReturns(days: readonly DayResult[]): Map<string, number> {
  const growth = new Map<string, number>();
  for (const d of days) {
    const month = d.date.slice(0, 7);
    growth.set(month, (growth.get(month) ?? 1) * (1 + d.ret));
  }
  return new Map([...growth].map(([m, g]) => [m, g - 1]));
}

export interface ReplicationVariant {
  label: string;
  description: string;
  strategy: StrategyParams;
  sizing: Sizing;
  isDefault: boolean;
  yearly: Array<{ year: number; ret: number; days: number }>;
  monthly: Map<string, number>;
  score: MatchScore;
  summary: PerformanceSummary;
  dailySharpe: number;
}

export interface ReplicationOutcome {
  variants: ReplicationVariant[];
  best: ReplicationVariant;
  defaultVariant: ReplicationVariant;
  from: string;
  to: string;
}

/**
 * The one detail the paper leaves open. (It does settle fill timing: orders
 * go in just before minute HH:MM and slippage is measured against that
 * minute's open, which is what the engine always does.)
 */
const READINGS: ReadonlyArray<{ stopCheck: StrategyParams["stopCheck"]; description: string }> = [
  {
    stopCheck: "decision",
    description: "VWAP stop checked only at the half-hour decision times (this tool's default)",
  },
  {
    stopCheck: "minute",
    description: "VWAP stop checked every minute, exiting at the next minute's open",
  },
];

/**
 * Run the paper's exact settings, under each reading of the detail its text
 * leaves open, and score each against the published yearly returns. Only
 * in-sample sessions are passed in, so the holdout is never touched.
 */
export function runReplication(sessions: readonly Session[]): ReplicationOutcome {
  const variants = READINGS.map((reading): ReplicationVariant => {
    const strategy: StrategyParams = { ...PAPER_STRATEGY, stopCheck: reading.stopCheck };
    const config: BacktestConfig = {
      strategy,
      sizing: PAPER_SIZING,
      costs: PAPER_COSTS,
      costMultiplier: 1,
      startingEquity: 100_000,
    };
    const result = runBacktest(sessions, config);
    const counts = new Map<number, number>();
    for (const d of result.days) {
      const year = Number(d.date.slice(0, 4));
      counts.set(year, (counts.get(year) ?? 0) + 1);
    }
    // Only compare full-ish years; the first year loses its warm-up weeks.
    const yearly = yearlyReturns(result.days)
      .map((y) => ({ ...y, days: counts.get(y.year) ?? 0 }))
      .filter((y) => y.days >= 200);
    return {
      label: strategyLabel(strategy),
      description: reading.description,
      strategy,
      sizing: PAPER_SIZING,
      isDefault: reading.stopCheck === "decision",
      yearly,
      monthly: monthlyReturns(result.days),
      score: compareToPaper(yearly),
      summary: summarize(result.days),
      dailySharpe: sharpe(result.days.map((d) => d.ret)),
    };
  });
  const rank: Record<MatchVerdict, number> = {
    close: 0,
    rough: 1,
    mismatch: 2,
    "too little data": 3,
  };
  const gap = (v: ReplicationVariant) =>
    Number.isFinite(v.score.medianGap) ? v.score.medianGap : Infinity;
  const best = [...variants].sort(
    (a, b) => rank[a.score.verdict] - rank[b.score.verdict] || gap(a) - gap(b),
  )[0];
  return {
    variants,
    best,
    defaultVariant: variants.find((v) => v.isDefault)!,
    from: sessions[0]?.date ?? "",
    to: sessions[sessions.length - 1]?.date ?? "",
  };
}
