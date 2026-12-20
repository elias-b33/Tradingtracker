import { runBacktest } from "./engine.ts";
import { noiseSigmas } from "./noise-area.ts";
import { yearOf } from "./sessions.ts";
import { sharpe } from "./stats.ts";
import type {
  BacktestConfig,
  BacktestResult,
  DayResult,
  Session,
  StrategyParams,
  Trade,
} from "./types.ts";

/**
 * The parameter grid searched during walk-forward. Kept deliberately small
 * (12 variants, under the ~45 the DSR literature tolerates for five years of
 * daily data). Note that the paper's own FAQ reported 90 days and 1.5x as its
 * best settings over 2007–2024, so this grid is not free of hindsight.
 */
export const LOOKBACKS = [14, 30, 60, 90] as const;
export const BAND_MULTIPLIERS = [1, 1.25, 1.5] as const;

export function parameterGrid(base: StrategyParams): StrategyParams[] {
  const grid: StrategyParams[] = [];
  for (const lookbackDays of LOOKBACKS) {
    for (const bandMultiplier of BAND_MULTIPLIERS) {
      grid.push({ ...base, lookbackDays, bandMultiplier });
    }
  }
  return grid;
}

export function strategyLabel(p: StrategyParams): string {
  const stop = p.protectiveStopPct == null ? "" : ` stop${(p.protectiveStopPct * 100).toFixed(2)}%`;
  const flat = p.flattenMinutesBeforeClose ? ` flat-${p.flattenMinutesBeforeClose}m` : "";
  const trail = p.stopCheck === "minute" ? " minute-exits" : "";
  const fill = p.fillAt === "same_close" ? " fill@signal-close" : "";
  return `${p.lookbackDays}d x${p.bandMultiplier.toFixed(2)} ${p.exitRule}${p.allowShorts ? "" : " long-only"} every${p.decisionEveryMinutes}m${trail}${fill}${stop}${flat}`;
}

export interface GridRun {
  strategy: StrategyParams;
  result: BacktestResult;
  /** Per-day Sharpe over the whole in-sample period (a trial for the DSR). */
  dailySharpe: number;
}

export interface Fold {
  year: number;
  chosen: StrategyParams;
  trainFrom: string;
  trainTo: string;
  trainSharpe: number;
  testReturn: number;
  testDays: number;
}

export interface WalkForwardResult {
  runs: GridRun[];
  folds: Fold[];
  /** Out-of-sample days only, stitched from each fold's test year. */
  oosDays: DayResult[];
  /** The trades behind `oosDays`. */
  oosTrades: Trade[];
}

/** Run every grid variant once over the in-sample sessions. */
export function runGrid(
  sessions: readonly Session[],
  base: BacktestConfig,
  grid: readonly StrategyParams[],
): GridRun[] {
  const sigmaCache = new Map<number, Array<Float64Array | null>>();
  return grid.map((strategy) => {
    let sigmas = sigmaCache.get(strategy.lookbackDays);
    if (!sigmas) {
      sigmas = noiseSigmas(sessions, strategy.lookbackDays);
      sigmaCache.set(strategy.lookbackDays, sigmas);
    }
    const result = runBacktest(sessions, { ...base, strategy }, { sigmas });
    return { strategy, result, dailySharpe: sharpe(result.days.map((d) => d.ret)) };
  });
}

/**
 * Anchored (expanding-window) walk-forward. For each test year, every variant
 * is scored ONLY on days before 1 January of that year; the best training
 * Sharpe is then traded, frozen, through the test year. The noise area itself
 * only ever looks at earlier sessions, so running each variant once over the
 * whole period and slicing by date is equivalent to re-running each fold.
 */
export function walkForward(
  runs: readonly GridRun[],
  options: { minTrainYears: number },
): Omit<WalkForwardResult, "runs"> {
  if (!runs.length) return { folds: [], oosDays: [], oosTrades: [] };
  const years = [...new Set(runs[0].result.days.map((d) => yearOf(d.date)))].sort((a, b) => a - b);
  const folds: Fold[] = [];
  const oosDays: DayResult[] = [];
  const oosTrades: Trade[] = [];

  for (const year of years) {
    let best: { run: GridRun; trainSharpe: number; train: DayResult[] } | null = null;
    for (const run of runs) {
      const train = run.result.days.filter((d) => yearOf(d.date) < year);
      const trainYears = new Set(train.map((d) => yearOf(d.date))).size;
      if (trainYears < options.minTrainYears) continue;
      const trainSharpe = sharpe(train.map((d) => d.ret));
      if (!best || trainSharpe > best.trainSharpe) best = { run, trainSharpe, train };
    }
    if (!best) continue;
    const test = best.run.result.days.filter((d) => yearOf(d.date) === year);
    if (!test.length) continue;
    oosDays.push(...test);
    oosTrades.push(...best.run.result.trades.filter((t) => yearOf(t.date) === year));
    folds.push({
      year,
      chosen: best.run.strategy,
      trainFrom: best.train[0].date,
      trainTo: best.train[best.train.length - 1].date,
      trainSharpe: best.trainSharpe,
      testReturn: test.reduce((g, d) => g * (1 + d.ret), 1) - 1,
      testDays: test.length,
    });
  }
  return { folds, oosDays, oosTrades };
}

/** The variant walk-forward would trade next: best Sharpe over all in-sample days. */
export function finalChoice(runs: readonly GridRun[]): GridRun | null {
  let best: GridRun | null = null;
  for (const run of runs) if (!best || run.dailySharpe > best.dailySharpe) best = run;
  return best;
}
