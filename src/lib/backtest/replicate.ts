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

/** Monthly returns in percent, January to December (FAQ Q24 table). */
const PAPER_MONTH_ROWS: Readonly<Record<number, readonly number[]>> = {
  2016: [-1.0, -1.9, 1.3, -1.4, 0.4, -7.3, -3.1, -5.2, 8.4, -5.0, 1.4, 0.7],
  2017: [-3.3, 0.9, 1.7, -3.3, -2.4, 0.4, -1.8, 3.6, -1.1, 2.9, -2.2, -2.3],
  2018: [3.5, 8.9, 7.2, 3.5, -4.7, 2.0, 6.2, -1.7, -3.5, 13.4, 3.0, 12.5],
  2019: [0.9, -0.7, 2.9, 0.9, -5.1, -0.5, 1.4, 6.8, -1.4, 2.6, -1.7, 1.0],
  2020: [5.3, 1.9, -0.5, -1.8, -0.2, 8.0, 0.1, -1.8, 14.3, 2.8, -1.1, -1.9],
  2021: [7.8, 3.1, 0.7, 6.1, 2.6, -1.0, 2.8, 1.7, 2.8, 3.3, -3.2, 4.1],
  2022: [-5.5, 2.8, 0.2, 9.0, 2.1, 0.5, 0.2, 6.3, -1.0, 5.8, 1.6, 0.7],
  2023: [2.9, -1.3, 7.8, 1.8, 2.9, 4.1, 2.2, 6.0, 2.9, -1.1, 0.5, 3.8],
  2024: [8.8, -1.5, -0.4, 5.8, -4.3, 1.6, 8.2, -2.8, 4.1, 6.7, -2.6, 5.7],
  2025: [-1.2],
};

/**
 * Every published month from January 2016 (where Alpaca's history starts)
 * to January 2025, keyed "YYYY-MM", in return units. Earlier years are in
 * the PDF too but cannot be compared.
 */
export const PAPER_MONTHS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(PAPER_MONTH_ROWS).flatMap(([year, row]) =>
    row.map((pct, i) => [`${year}-${String(i + 1).padStart(2, "0")}`, pct / 100] as const),
  ),
);

/** The months after the paper's original backtest (May 2024 to January 2025). */
export const PAPER_MONTHLY: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(PAPER_MONTHS).filter(([month]) => month > PAPER_SAMPLE_END),
);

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

/**
 * Cut-offs for how well our monthly returns track the paper's. They are
 * judgement, not statistics. A faithful copy on slightly different minute
 * data should track month by month (0.8 or more); a different strategy,
 * or random prices, should not (with 24+ months, a correlation of 0.5
 * almost never happens by chance). The level check catches a copy that
 * moves with the paper but earns much less, such as one with heavier costs.
 */
export const MATCH_RULES = {
  minMonths: 24,
  closeCorrelation: 0.8,
  roughCorrelation: 0.5,
  /** Largest gap in the average monthly return, for "close" (0.5 points ≈ 6 points a year). */
  closeMeanGap: 0.005,
} as const;

export interface MonthScore {
  months: number;
  /** Months where both made money or both lost it. */
  signAgree: number;
  correlation: number;
  /** Average monthly return over the compared months. */
  oursMean: number;
  paperMean: number;
  verdict: MatchVerdict;
}

/** Score our monthly returns against the paper's; this decides the verdict. */
export function compareMonths(
  ours: ReadonlyArray<{ month: string; ret: number }>,
  paper: Readonly<Record<string, number>> = PAPER_MONTHS,
): MonthScore {
  const pairs = ours
    .filter((m) => paper[m.month] !== undefined)
    .map((m) => [m.ret, paper[m.month]] as const);
  const months = pairs.length;
  const xs = pairs.map(([a]) => a);
  const ys = pairs.map(([, b]) => b);
  const score = {
    months,
    signAgree: pairs.filter(([a, b]) => Math.sign(a) === Math.sign(b)).length,
    correlation: months >= 3 ? pearson(xs, ys) : Number.NaN,
    oursMean: months ? mean(xs) : Number.NaN,
    paperMean: months ? mean(ys) : Number.NaN,
  };
  const verdict: MatchVerdict =
    months < MATCH_RULES.minMonths
      ? "too little data"
      : score.correlation >= MATCH_RULES.closeCorrelation &&
          Math.abs(score.oursMean - score.paperMean) <= MATCH_RULES.closeMeanGap
        ? "close"
        : score.correlation >= MATCH_RULES.roughCorrelation
          ? "rough"
          : "mismatch";
  return { ...score, verdict };
}

export interface YearScore {
  years: number;
  signAgree: number;
  /** Median of |ours − paper| across years, in return units (0.1 = 10 points). */
  medianGap: number;
  correlation: number;
}

/** Yearly comparison, shown for reading; too few years to decide anything on its own. */
export function compareYears(
  ours: ReadonlyArray<{ year: number; ret: number }>,
  paper: Readonly<Record<number, number>> = PAPER_YEARLY,
): YearScore {
  const pairs = ours
    .filter((y) => paper[y.year] !== undefined)
    .map((y) => [y.ret, paper[y.year]] as const);
  const years = pairs.length;
  const gaps = pairs.map(([a, b]) => Math.abs(a - b)).sort((x, y) => x - y);
  return {
    years,
    signAgree: pairs.filter(([a, b]) => Math.sign(a) === Math.sign(b)).length,
    medianGap: !years
      ? Number.NaN
      : years % 2
        ? gaps[(years - 1) / 2]
        : (gaps[years / 2 - 1] + gaps[years / 2]) / 2,
    correlation:
      years >= 3
        ? pearson(
            pairs.map(([a]) => a),
            pairs.map(([, b]) => b),
          )
        : Number.NaN,
  };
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

/**
 * Months that can be compared: traded on every session in the data, with at
 * least 15 sessions, and not the first or last month of the data, which may
 * be cut short (warm-up at the start, the holdout at the end).
 */
export function fullMonths(
  sessions: readonly Session[],
  days: readonly DayResult[],
): Array<{ month: string; ret: number; days: number }> {
  const count = (dates: readonly string[]) => {
    const out = new Map<string, number>();
    for (const date of dates) out.set(date.slice(0, 7), (out.get(date.slice(0, 7)) ?? 0) + 1);
    return out;
  };
  const sessionCounts = count(sessions.map((s) => s.date));
  const dayCounts = count(days.map((d) => d.date));
  const first = sessions[0]?.date.slice(0, 7);
  const last = sessions[sessions.length - 1]?.date.slice(0, 7);
  return [...monthlyReturns(days)]
    .map(([month, ret]) => ({ month, ret, days: dayCounts.get(month) ?? 0 }))
    .filter(
      (m) =>
        m.month !== first &&
        m.month !== last &&
        m.days >= 15 &&
        m.days === sessionCounts.get(m.month),
    );
}

export interface ReplicationVariant {
  label: string;
  description: string;
  strategy: StrategyParams;
  sizing: Sizing;
  isDefault: boolean;
  yearly: Array<{ year: number; ret: number; days: number }>;
  /** Full months only (see fullMonths). */
  monthly: Map<string, number>;
  months: MonthScore;
  years: YearScore;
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
 * leaves open, and score each against the published monthly returns. Only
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
    const months = fullMonths(sessions, result.days);
    return {
      label: strategyLabel(strategy),
      description: reading.description,
      strategy,
      sizing: PAPER_SIZING,
      isDefault: reading.stopCheck === "decision",
      yearly,
      monthly: new Map(months.map((m) => [m.month, m.ret])),
      months: compareMonths(months),
      years: compareYears(yearly),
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
  const corr = (v: ReplicationVariant) =>
    Number.isFinite(v.months.correlation) ? v.months.correlation : -Infinity;
  const best = [...variants].sort(
    (a, b) => rank[a.months.verdict] - rank[b.months.verdict] || corr(b) - corr(a),
  )[0];
  return {
    variants,
    best,
    defaultVariant: variants.find((v) => v.isDefault)!,
    from: sessions[0]?.date ?? "",
    to: sessions[sessions.length - 1]?.date ?? "",
  };
}
