/**
 * Shared types for the stage-1 backtester.
 *
 * Every module in this folder imports siblings with explicit `.ts` extensions
 * and no `@/` aliases so the CLI can run under Node's built-in type stripping
 * (`node src/lib/backtest/cli.ts`) without a bundler.
 */

/** One regular-session minute bar. Prices are split-adjusted, not dividend-adjusted. */
export interface MinuteBar {
  o: number;
  h: number;
  l: number;
  c: number;
  /** Volume. Zero for minutes that had no trades and were forward-filled. */
  v: number;
  /** The bar's own volume-weighted price, or the close when unknown. */
  vw: number;
}

/**
 * One trading day, regular hours only. `bars[i]` is the minute that starts
 * `openMinute + i` minutes after midnight New York time.
 */
export interface Session {
  /** New York calendar date, YYYY-MM-DD. */
  date: string;
  /** Minutes after New York midnight, e.g. 570 for 09:30. */
  openMinute: number;
  /** Minutes after New York midnight, e.g. 960 for 16:00 or 780 on early closes. */
  closeMinute: number;
  bars: MinuteBar[];
  /** How many minutes were missing from the source and forward-filled. */
  filledMinutes: number;
}

/** One trading day from the exchange calendar. */
export interface CalendarDay {
  date: string;
  /** "HH:MM" New York time. */
  open: string;
  /** "HH:MM" New York time. */
  close: string;
}

export type ExitRule = "band_vwap" | "opposite_band";

/**
 * When an open position's exit rule is checked. The paper's text does not pin
 * this down, so both readings are available and `replicate` compares them.
 * - "decision": only at the half-hourly decision times.
 * - "minute": also at every minute in between (exits only, never entries).
 */
export type StopCheck = "decision" | "minute";

/**
 * Where a decision fills.
 * - "next_open": the next minute's open, the honest default.
 * - "same_close": the close of the bar that triggered it. Optimistic, as many
 *   published backtests do; used only by `replicate` to compare with the paper.
 */
export type FillAt = "next_open" | "same_close";

/** Strategy parameters. Changing any of these is a new trial. */
export interface StrategyParams {
  /** Days of history averaged into the noise area at each minute. Paper: 14. */
  lookbackDays: number;
  /** Multiplier on the noise area width. Paper: 1. */
  bandMultiplier: number;
  /** Minutes between decisions, counted from the open. Paper: 30. */
  decisionEveryMinutes: number;
  /** "band_vwap" is the paper's improved stop; "opposite_band" its baseline. */
  exitRule: ExitRule;
  stopCheck: StopCheck;
  fillAt: FillAt;
  /** Allow short positions. The paper trades both sides. */
  allowShorts: boolean;
  /** Leave the position this many minutes before the close. Paper: 0. */
  flattenMinutesBeforeClose: number;
  /**
   * Optional protective stop resting at the broker, as a fraction of the fill
   * price (0.01 = 1%). Checked inside every bar. Null disables it.
   */
  protectiveStopPct: number | null;
}

/** Position sizing. Changing this is also a new trial. */
export type Sizing =
  | { kind: "fixed"; leverage: number }
  | { kind: "volTarget"; dailyTarget: number; maxLeverage: number; lookbackDays: number };

/** Trading costs per fill. All per-share values are in dollars. */
export interface CostModel {
  commissionPerShare: number;
  /** Half the bid-ask spread, paid on every fill. */
  halfSpreadPerShare: number;
  /** Extra slippage beyond the spread, paid on every fill. */
  slippagePerShare: number;
  /** SEC Section 31 fee as a fraction of sell notional (20.6e-6 from April 2026). */
  secFeeRate: number;
  /** FINRA trading activity fee per share sold. */
  tafPerShare: number;
  /** Cap on the FINRA fee per sell fill. */
  tafMaxPerTrade: number;
}

export interface BacktestConfig {
  strategy: StrategyParams;
  sizing: Sizing;
  costs: CostModel;
  /** Scales every cost above. 2 means "assume costs are twice my estimate". */
  costMultiplier: number;
  startingEquity: number;
}

/** "trail" is an exit between decision times, when `stopCheck` is "minute". */
export type ExitReason = "signal" | "trail" | "reverse" | "stop" | "close";

export interface Trade {
  date: string;
  side: 1 | -1;
  shares: number;
  /** Bar index (minutes after the open) of the entry fill. */
  entryIndex: number;
  exitIndex: number;
  /** Bar price before costs. */
  entryPrice: number;
  exitPrice: number;
  /** Price after spread and slippage. */
  entryFill: number;
  exitFill: number;
  /** Profit before any cost, from the raw prices. */
  grossPnl: number;
  /** Spread, slippage, commission and regulatory fees for both fills. */
  costs: number;
  netPnl: number;
  exitReason: ExitReason;
}

export interface DayResult {
  date: string;
  equityStart: number;
  equityEnd: number;
  /** Net return for the day. Zero on days with no trades. */
  ret: number;
  /** Fraction of the session's minutes spent holding a position. */
  exposure: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  days: DayResult[];
  trades: Trade[];
}
