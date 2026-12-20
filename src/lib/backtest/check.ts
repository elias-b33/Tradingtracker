import {
  expectedRange,
  placeInRange,
  regimeBreakdown,
  volatilityRegimes,
  type ExpectedRange,
  type RangeVerdict,
  type RegimeRow,
} from "./analysis.ts";
import { runBacktest } from "./engine.ts";
import {
  buyAndHoldDays,
  deflate,
  summarize,
  summarizeTrades,
  yearlyReturns,
  type PerformanceSummary,
  type TradeSummary,
} from "./metrics.ts";
import { yearOf } from "./sessions.ts";
import { sharpe } from "./stats.ts";
import type {
  BacktestConfig,
  CostModel,
  DayResult,
  Session,
  Sizing,
  StrategyParams,
} from "./types.ts";
import {
  finalChoice,
  parameterGrid,
  runGrid,
  strategyLabel,
  walkForward,
  type Fold,
  type GridRun,
} from "./walk-forward.ts";

/** The paper's rules: 14-day noise area, x1 band, half-hourly, VWAP trailing stop. */
export const PAPER_STRATEGY: StrategyParams = {
  lookbackDays: 14,
  bandMultiplier: 1,
  decisionEveryMinutes: 30,
  exitRule: "band_vwap",
  stopCheck: "decision",
  allowShorts: true,
  flattenMinutesBeforeClose: 0,
  protectiveStopPct: null,
};

/**
 * Cost estimate for SPY market orders at Alpaca, per share and per fill.
 * SPY's spread is usually one cent, so half of it is paid on each fill, plus
 * slippage (the paper measured $0.001/share live; this assumes three times
 * that). Sells add the SEC fee ($20.60 per $1M from April 2026) and FINRA's
 * TAF ($0.000166/share, capped at $8.30, as last published by Alpaca). The
 * CAT fee ($0.000046/share) is booked as commission. Alpaca charges no
 * commission on stocks.
 */
export const ALPACA_SPY_COSTS: CostModel = {
  commissionPerShare: 0.000046,
  halfSpreadPerShare: 0.005,
  slippagePerShare: 0.003,
  secFeeRate: 20.6e-6,
  tafPerShare: 0.000166,
  tafMaxPerTrade: 8.3,
};

export const COST_MULTIPLIERS = [0.5, 1, 2, 3] as const;

export interface CheckOptions {
  symbol: string;
  strategy: StrategyParams;
  sizing: Sizing;
  costs: CostModel;
  startingEquity: number;
  /** Used only when no holdoutStart is given. */
  holdoutMonths: number;
  /** First holdout date, once locked. Overrides holdoutMonths. */
  holdoutStart?: string;
  minTrainYears: number;
}

export interface HoldoutSplit {
  inSample: Session[];
  holdout: Session[];
  holdoutStart: string | null;
}

/** Keep the most recent `months` of sessions aside, untouched, for one final test. */
export function splitHoldout(sessions: readonly Session[], months: number): HoldoutSplit {
  if (!sessions.length || months <= 0) {
    return { inSample: [...sessions], holdout: [], holdoutStart: null };
  }
  const last = sessions[sessions.length - 1].date;
  const [y, m, d] = last.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1 - months, d + 1));
  const holdoutStart = start.toISOString().slice(0, 10);
  return {
    inSample: sessions.filter((s) => s.date < holdoutStart),
    holdout: sessions.filter((s) => s.date >= holdoutStart),
    holdoutStart,
  };
}

/** Split at a fixed first holdout date. */
export function splitAt(sessions: readonly Session[], holdoutStart: string): HoldoutSplit {
  return {
    inSample: sessions.filter((s) => s.date < holdoutStart),
    holdout: sessions.filter((s) => s.date >= holdoutStart),
    holdoutStart,
  };
}

export function splitFor(sessions: readonly Session[], options: CheckOptions): HoldoutSplit {
  return options.holdoutStart
    ? splitAt(sessions, options.holdoutStart)
    : splitHoldout(sessions, options.holdoutMonths);
}

/**
 * The first holdout date to use. The first time, it is set from
 * `requestedMonths` (default 12) and must then be saved as the lock. After
 * that the lock wins: asking for a different length is refused, because
 * moving the date would pull holdout days into the data being studied.
 */
export function holdoutStartFor(
  sessions: readonly Session[],
  lock: { start: string; months: number; lockedAt: string } | null,
  requestedMonths: number | undefined,
): { start: string; months: number; isNew: boolean } {
  if (lock) {
    if (requestedMonths !== undefined && requestedMonths !== lock.months) {
      throw new Error(
        `The holdout is locked to start on ${lock.start} (set on ${lock.lockedAt.slice(0, 10)} with --holdout-months ${lock.months}). ` +
          "Changing it would mix days already studied with held-out days, so --holdout-months can't change it now.",
      );
    }
    return { start: lock.start, months: lock.months, isNew: false };
  }
  const months = requestedMonths ?? 12;
  if (!Number.isInteger(months) || months < 1) {
    throw new Error(
      "--holdout-months must be a whole number of at least 1; the holdout can't be turned off.",
    );
  }
  const split = splitHoldout(sessions, months);
  if (!split.holdoutStart || !split.holdout.length || !split.inSample.length) {
    throw new Error("Not enough data to set a holdout aside.");
  }
  return { start: split.holdoutStart, months, isNew: true };
}

export interface CostScenario {
  multiplier: number;
  oos: PerformanceSummary;
  trades: TradeSummary;
  folds: Fold[];
  oosDays: DayResult[];
}

export interface TrialRecord {
  strategy: StrategyParams;
  sizing: Sizing;
  label: string;
  dailySharpe: number;
  days: number;
}

export interface YearRow {
  year: number;
  days: number;
  paperRules: number;
  /** Null for years walk-forward uses only for training. */
  walkForward: number | null;
  buyHold: number;
  stressedShare: number;
}

export interface GateItem {
  name: string;
  value: string;
  pass: boolean;
}

export interface CheckOutcome {
  options: CheckOptions;
  inSample: { from: string; to: string; sessions: number };
  holdout: { from: string; to: string; sessions: number } | null;
  scenarios: CostScenario[];
  main: CostScenario;
  buyHold: PerformanceSummary;
  buyHoldYears: Array<{ year: number; ret: number }>;
  oosYears: Array<{ year: number; ret: number }>;
  baselines: Array<{ label: string; summary: PerformanceSummary }>;
  /**
   * Every in-sample year, including the first ones walk-forward only trains
   * on: the paper's fixed rules (no choosing, so nothing to leak), the
   * walk-forward result where there is one, buy-and-hold, and the share of
   * stressed days.
   */
  allYears: YearRow[];
  /** Walk-forward results split by market mood (volatility known before each open). */
  regimes: RegimeRow[];
  /**
   * The range of holdout results the walk-forward years make plausible,
   * computed before the holdout is looked at. Null without a holdout.
   */
  expectedHoldout: ExpectedRange | null;
  /** Variants evaluated by this run, to be appended to the trial log. */
  trials: TrialRecord[];
  dsr: { dsr: number; benchmark: number; trials: number };
  nextChoice: { label: string; strategy: StrategyParams } | null;
  gate: GateItem[];
  readyForHoldout: boolean;
}

/**
 * The full stage-1 evaluation on in-sample data: the walk-forward grid at
 * several cost levels, the paper's two baselines, the Deflated Sharpe Ratio
 * over every variant ever tried, and the go/no-go gate. The holdout period is
 * never looked at here.
 */
export function runCheck(
  sessions: readonly Session[],
  options: CheckOptions,
  priorTrials: ReadonlyArray<{ key: string; dailySharpe: number }>,
  keyOf: (strategy: StrategyParams, sizing: Sizing) => string,
): CheckOutcome {
  const split = splitFor(sessions, options);
  const inSample = split.inSample;
  if (inSample.length < 300) {
    throw new Error(
      `Only ${inSample.length} in-sample sessions; at least 300 are needed (fetch more history or shorten the holdout).`,
    );
  }
  const base: BacktestConfig = {
    strategy: options.strategy,
    sizing: options.sizing,
    costs: options.costs,
    costMultiplier: 1,
    startingEquity: options.startingEquity,
  };
  const grid = parameterGrid(options.strategy);

  let mainRuns: GridRun[] = [];
  const scenarios: CostScenario[] = COST_MULTIPLIERS.map((multiplier) => {
    const runs = runGrid(inSample, { ...base, costMultiplier: multiplier }, grid);
    if (multiplier === 1) mainRuns = runs;
    const wf = walkForward(runs, { minTrainYears: options.minTrainYears });
    return {
      multiplier,
      oos: summarize(wf.oosDays),
      trades: summarizeTrades(wf.oosTrades, wf.oosDays.length),
      folds: wf.folds,
      oosDays: wf.oosDays,
    };
  });
  const main = scenarios.find((s) => s.multiplier === 1)!;

  const baselineStrategies: StrategyParams[] = [
    { ...options.strategy, lookbackDays: 14, bandMultiplier: 1, exitRule: "band_vwap" },
    { ...options.strategy, lookbackDays: 14, bandMultiplier: 1, exitRule: "opposite_band" },
  ];
  const oosDates = new Set(main.oosDays.map((d) => d.date));
  const baselines = baselineStrategies.map((strategy) => {
    const result = runBacktest(inSample, { ...base, strategy });
    return {
      label: `${strategyLabel(strategy)} (paper ${strategy.exitRule === "band_vwap" ? "rules" : "baseline"})`,
      strategy,
      result,
      summary: summarize(result.days.filter((d) => oosDates.has(d.date))),
    };
  });

  const trials: TrialRecord[] = [
    ...mainRuns.map((run) => ({
      strategy: run.strategy,
      sizing: options.sizing,
      label: strategyLabel(run.strategy),
      dailySharpe: run.dailySharpe,
      days: run.result.days.length,
    })),
    ...baselines
      .filter((b) => b.strategy.exitRule === "opposite_band")
      .map((b) => ({
        strategy: b.strategy,
        sizing: options.sizing,
        label: strategyLabel(b.strategy),
        dailySharpe: sharpe(b.result.days.map((d) => d.ret)),
        days: b.result.days.length,
      })),
  ];

  // Every distinct variant ever tried counts, including earlier runs' flags.
  const sharpeByKey = new Map<string, number>();
  for (const t of priorTrials) sharpeByKey.set(t.key, t.dailySharpe);
  for (const t of trials) sharpeByKey.set(keyOf(t.strategy, t.sizing), t.dailySharpe);
  const dsr = deflate(main.oosDays, [...sharpeByKey.values()]);

  const buyHoldDays = buyAndHoldDays(inSample, oosDates);
  const regimes = volatilityRegimes(inSample);
  const allYears = yearTable(
    baselines[0].result.days,
    main.oosDays,
    buyAndHoldDays(inSample, new Set(inSample.map((s) => s.date))),
    regimes,
  );
  const twoX = scenarios.find((s) => s.multiplier === 2)!;
  const oosYears = yearlyReturns(main.oosDays);
  const positiveYears = oosYears.filter((y) => y.ret > 0).length;
  const choice = finalChoice(mainRuns);

  const gate: GateItem[] = [
    {
      name: "Net profitable at 2x estimated costs (walk-forward)",
      value: `${fmtPct(twoX.oos.cagr)} a year`,
      pass: twoX.oos.cagr > 0 && twoX.oos.days > 0,
    },
    {
      name: "Most walk-forward years profitable (1x costs)",
      value: `${positiveYears} of ${oosYears.length}`,
      pass: oosYears.length > 0 && positiveYears / oosYears.length > 0.5,
    },
    {
      name: "Deflated Sharpe ratio at least 0.95",
      value: `${dsr.dsr.toFixed(2)} after ${dsr.trials} variants`,
      pass: dsr.dsr >= 0.95,
    },
    {
      name: "Variants tried stays under about 45",
      value: String(dsr.trials),
      pass: dsr.trials <= 45,
    },
  ];

  return {
    options,
    inSample: {
      from: inSample[0].date,
      to: inSample[inSample.length - 1].date,
      sessions: inSample.length,
    },
    holdout: split.holdout.length
      ? {
          from: split.holdout[0].date,
          to: split.holdout[split.holdout.length - 1].date,
          sessions: split.holdout.length,
        }
      : null,
    scenarios,
    main,
    buyHold: summarize(buyHoldDays),
    buyHoldYears: yearlyReturns(buyHoldDays),
    oosYears,
    baselines: baselines.map((b) => ({ label: b.label, summary: b.summary })),
    allYears,
    regimes: regimeBreakdown(main.oosDays, buyHoldDays, regimes),
    expectedHoldout: split.holdout.length
      ? expectedRange(
          main.oosDays.map((d) => d.ret),
          split.holdout.length,
        )
      : null,
    trials,
    dsr,
    nextChoice: choice
      ? { label: strategyLabel(choice.strategy), strategy: choice.strategy }
      : null,
    gate,
    readyForHoldout: gate.every((g) => g.pass),
  };
}

function yearTable(
  paperDays: readonly DayResult[],
  walkForwardDays: readonly DayResult[],
  buyHoldDays: readonly DayResult[],
  regimes: ReadonlyMap<string, { regime: string }>,
): YearRow[] {
  const paper = yearlyReturns(paperDays);
  const wf = new Map(yearlyReturns(walkForwardDays).map((y) => [y.year, y.ret]));
  const hold = new Map(yearlyReturns(buyHoldDays).map((y) => [y.year, y.ret]));
  return paper.map(({ year, ret }) => {
    const days = paperDays.filter((d) => yearOf(d.date) === year);
    const labelled = days.filter((d) => regimes.has(d.date));
    const stressed = labelled.filter((d) => regimes.get(d.date)!.regime === "stressed").length;
    return {
      year,
      days: days.length,
      paperRules: ret,
      walkForward: wf.get(year) ?? null,
      buyHold: hold.get(year) ?? Number.NaN,
      stressedShare: labelled.length ? stressed / labelled.length : Number.NaN,
    };
  });
}

export interface HoldoutOutcome {
  label: string;
  strategy: StrategyParams;
  from: string;
  to: string;
  oneX: PerformanceSummary;
  twoX: PerformanceSummary;
  trades: TradeSummary;
  buyHold: PerformanceSummary;
  /** What the walk-forward years said a period this long could plausibly return. */
  expected: ExpectedRange;
  /** Where the actual 1x result landed in that range. */
  percentile: number;
  verdict: RangeVerdict;
  /**
   * True if the walk-forward years expect a profit (median above zero) and
   * the result did not fall below the 5th percentile of the expected range.
   */
  passed: boolean;
}

/**
 * The one-time test on the untouched holdout: the variant walk-forward would
 * trade next (best Sharpe over all in-sample data), frozen, run once. It is
 * judged against the range of results the walk-forward years make plausible
 * for a period this long, not against zero: a real edge can still lose over
 * one year, and a dead one can still get lucky.
 */
export function runHoldout(sessions: readonly Session[], options: CheckOptions): HoldoutOutcome {
  const split = splitFor(sessions, options);
  if (!split.holdout.length || !split.holdoutStart)
    throw new Error("There is no holdout period to test.");
  const base: BacktestConfig = {
    strategy: options.strategy,
    sizing: options.sizing,
    costs: options.costs,
    costMultiplier: 1,
    startingEquity: options.startingEquity,
  };
  const runs = runGrid(split.inSample, base, parameterGrid(options.strategy));
  const choice = finalChoice(runs);
  if (!choice) throw new Error("No strategy variant could be evaluated in-sample.");
  const wf = walkForward(runs, { minTrainYears: options.minTrainYears });
  if (!wf.oosDays.length)
    throw new Error("Walk-forward produced no out-of-sample years to compare with.");
  const warmup = Math.max(choice.strategy.lookbackDays, sizingLookback(options.sizing)) + 5;
  const firstHoldoutIndex = sessions.findIndex((s) => s.date >= split.holdoutStart!);
  const window = sessions.slice(Math.max(0, firstHoldoutIndex - warmup));
  const inHoldout = (d: DayResult) => d.date >= split.holdoutStart!;
  const one = runBacktest(window, { ...base, strategy: choice.strategy });
  const two = runBacktest(window, { ...base, strategy: choice.strategy, costMultiplier: 2 });
  const oneDays = one.days.filter(inHoldout);
  const dates = new Set(oneDays.map((d) => d.date));
  const oneX = summarize(oneDays);
  const expected = expectedRange(
    wf.oosDays.map((d) => d.ret),
    oneDays.length,
  );
  const placed = placeInRange(oneX.totalReturn, expected);
  return {
    label: strategyLabel(choice.strategy),
    strategy: choice.strategy,
    from: split.holdout[0].date,
    to: split.holdout[split.holdout.length - 1].date,
    oneX,
    twoX: summarize(two.days.filter(inHoldout)),
    trades: summarizeTrades(
      one.trades.filter((t) => t.date >= split.holdoutStart!),
      oneDays.length,
    ),
    buyHold: summarize(buyAndHoldDays(window, dates)),
    expected,
    percentile: placed.percentile,
    verdict: placed.verdict,
    passed: placed.verdict !== "below" && expected.p50 > 0,
  };
}

function sizingLookback(sizing: Sizing): number {
  return sizing.kind === "volTarget" ? sizing.lookbackDays + 1 : 0;
}

function fmtPct(x: number): string {
  return `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
}
