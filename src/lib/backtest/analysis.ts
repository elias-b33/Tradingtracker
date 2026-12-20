import { TRADING_DAYS_PER_YEAR } from "./metrics.ts";
import { mean, seededRandom, sharpe, stdev } from "./stats.ts";
import type { DayResult, Session } from "./types.ts";

// ------------------------------------------------------------ market mood

export type Regime = "calm" | "normal" | "stressed";

export const REGIMES: readonly Regime[] = ["calm", "normal", "stressed"];

/** Annualized volatility thresholds between calm/normal and normal/stressed. */
export const REGIME_THRESHOLDS = { calm: 0.12, stressed: 0.2 } as const;

/**
 * Label each session by SPY's realized volatility over the PRIOR `lookback`
 * sessions (close to close, annualized): known before the open, so no
 * hindsight. Under 12% is calm, over 20% is stressed.
 */
export function volatilityRegimes(
  sessions: readonly Session[],
  lookback = 20,
): Map<string, { vol: number; regime: Regime }> {
  const out = new Map<string, { vol: number; regime: Regime }>();
  const closes = sessions.map((s) => s.bars[s.bars.length - 1].c);
  for (let s = lookback + 1; s < sessions.length; s++) {
    const rets: number[] = [];
    for (let j = s - lookback; j < s; j++) rets.push(closes[j] / closes[j - 1] - 1);
    const vol = stdev(rets) * Math.sqrt(TRADING_DAYS_PER_YEAR);
    const regime: Regime =
      vol < REGIME_THRESHOLDS.calm
        ? "calm"
        : vol > REGIME_THRESHOLDS.stressed
          ? "stressed"
          : "normal";
    out.set(sessions[s].date, { vol, regime });
  }
  return out;
}

export interface RegimeRow {
  regime: Regime;
  days: number;
  share: number;
  /** Average daily return × 252 (simple, not compounded). */
  strategyAnnual: number;
  strategySharpe: number;
  buyHoldAnnual: number;
  buyHoldSharpe: number;
}

export function regimeBreakdown(
  strategyDays: readonly DayResult[],
  buyHoldDays: readonly DayResult[],
  regimes: ReadonlyMap<string, { regime: Regime }>,
): RegimeRow[] {
  const holdByDate = new Map(buyHoldDays.map((d) => [d.date, d.ret]));
  const labelled = strategyDays.filter((d) => regimes.has(d.date));
  return REGIMES.map((regime) => {
    const days = labelled.filter((d) => regimes.get(d.date)!.regime === regime);
    const strat = days.map((d) => d.ret);
    const hold = days
      .map((d) => holdByDate.get(d.date))
      .filter((r): r is number => r !== undefined);
    return {
      regime,
      days: days.length,
      share: labelled.length ? days.length / labelled.length : 0,
      strategyAnnual: mean(strat) * TRADING_DAYS_PER_YEAR,
      strategySharpe: sharpe(strat) * Math.sqrt(TRADING_DAYS_PER_YEAR),
      buyHoldAnnual: mean(hold) * TRADING_DAYS_PER_YEAR,
      buyHoldSharpe: sharpe(hold) * Math.sqrt(TRADING_DAYS_PER_YEAR),
    };
  });
}

// ----------------------------------------------------- expected range

export interface ExpectedRange {
  horizonDays: number;
  samples: number;
  /** Compounded return over the horizon at the 5th, 50th and 95th percentiles. */
  p5: number;
  p50: number;
  p95: number;
  /** Share of simulated periods that lost money. */
  probLoss: number;
  /** Sorted simulated outcomes, for placing an actual result. */
  distribution: number[];
}

/**
 * What a period of `horizonDays` could plausibly look like if the strategy
 * keeps behaving as it did in `dailyReturns`. Uses a moving-block bootstrap
 * (blocks of consecutive days, so calm and stormy stretches stay together).
 */
export function expectedRange(
  dailyReturns: readonly number[],
  horizonDays: number,
  options: { samples?: number; blockDays?: number; seed?: number } = {},
): ExpectedRange {
  const samples = options.samples ?? 5000;
  const block = Math.max(1, Math.min(options.blockDays ?? 20, dailyReturns.length));
  const rand = seededRandom(options.seed ?? 20_261_220);
  const outcomes: number[] = [];
  if (dailyReturns.length && horizonDays > 0) {
    const starts = dailyReturns.length - block + 1;
    for (let n = 0; n < samples; n++) {
      let growth = 1;
      let filled = 0;
      while (filled < horizonDays) {
        const start = Math.floor(rand() * starts);
        for (let j = 0; j < block && filled < horizonDays; j++, filled++) {
          growth *= 1 + dailyReturns[start + j];
        }
      }
      outcomes.push(growth - 1);
    }
  }
  outcomes.sort((a, b) => a - b);
  return {
    horizonDays,
    samples: outcomes.length,
    p5: quantile(outcomes, 0.05),
    p50: quantile(outcomes, 0.5),
    p95: quantile(outcomes, 0.95),
    probLoss: outcomes.length ? outcomes.filter((x) => x < 0).length / outcomes.length : 0,
    distribution: outcomes,
  };
}

/** Linear-interpolated quantile of an ascending array. */
export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return Number.NaN;
  const pos = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export type RangeVerdict = "below" | "within" | "above";

/**
 * Where an actual result sits in the expected distribution. Below the 5th
 * percentile fails: the strategy did worse than its own history says is
 * plausible, so it is broken or its edge is gone.
 */
export function placeInRange(
  actual: number,
  range: ExpectedRange,
): { percentile: number; verdict: RangeVerdict } {
  const d = range.distribution;
  if (!d.length) return { percentile: Number.NaN, verdict: "within" };
  let below = 0;
  while (below < d.length && d[below] <= actual) below += 1;
  const percentile = below / d.length;
  return {
    percentile,
    verdict: actual < range.p5 ? "below" : actual > range.p95 ? "above" : "within",
  };
}
