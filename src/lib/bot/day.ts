import { noiseBands, noiseSigmas } from "../backtest/noise-area.ts";
import { dayLeverage, decideAt, type MinuteDecision } from "../backtest/rules.ts";
import {
  buildSessions,
  formatMinute,
  newYorkMinuteToUtcMs,
  parseHm,
  type RawBar,
} from "../backtest/sessions.ts";
import type { CalendarDay, Session, Sizing, StrategyParams } from "../backtest/types.ts";

/**
 * Turns the backtest's rules into what the bot does on one trading day:
 * which minutes it looks at, what it knows at each of them, and what the
 * rules want. All decisions go through `decideAt`, the same function the
 * backtest engine uses.
 */

export interface DayPlan {
  day: CalendarDay;
  openMs: number;
  closeMs: number;
  /** Regular-session minutes today (390, or 210 on an early close). */
  minutes: number;
  /** First minute index at which the rules must already be flat. */
  lastFillIndex: number;
  /** Noise area for each minute k after the open (index 0 unused). */
  sigma: Float64Array;
  previousClose: number;
  leverage: number;
}

/** Sessions of history the plan needs before today. */
export function historyNeeded(strategy: StrategyParams, sizing: Sizing): number {
  return Math.max(strategy.lookbackDays, sizing.kind === "volTarget" ? sizing.lookbackDays + 1 : 1);
}

/**
 * Everything about today that is known before the open. `history` holds
 * complete sessions before today, oldest first. Returns a reason instead when
 * the rules cannot trade today.
 */
export function planDay(
  day: CalendarDay,
  history: readonly Session[],
  strategy: StrategyParams,
  sizing: Sizing,
): DayPlan | { skip: string } {
  const prior = history.filter((s) => s.date < day.date);
  const needed = historyNeeded(strategy, sizing);
  if (prior.length < needed) {
    return { skip: `only ${prior.length} days of history before ${day.date}; ${needed} needed` };
  }
  const openMinute = parseHm(day.open);
  const closeMinute = parseHm(day.close);
  const minutes = closeMinute - openMinute;
  if (minutes <= 1) return { skip: `the calendar gives ${day.date} no trading session` };

  // σ for today only depends on the previous `lookbackDays` sessions, so a
  // placeholder for today's prices gives exactly the backtest's numbers.
  const window = prior.slice(-strategy.lookbackDays);
  const placeholder: Session = {
    date: day.date,
    openMinute,
    closeMinute,
    bars: Array.from({ length: minutes }, () => ({ o: 1, h: 1, l: 1, c: 1, v: 0, vw: 1 })),
    filledMinutes: 0,
  };
  const sigma = noiseSigmas([...window, placeholder], strategy.lookbackDays).at(-1);
  if (!sigma) return { skip: "not enough history for the noise area" };

  const closes = prior.map((s) => s.bars[s.bars.length - 1].c);
  const leverage = dayLeverage(sizing, closes);
  if (leverage === null) return { skip: "not enough history for volatility sizing" };

  const flatten = Math.max(0, Math.min(strategy.flattenMinutesBeforeClose, minutes - 1));
  const openMs = newYorkMinuteToUtcMs(day.date, openMinute);
  return {
    day,
    openMs,
    closeMs: openMs + minutes * 60_000,
    minutes,
    lastFillIndex: flatten > 0 ? minutes - flatten : minutes,
    sigma,
    previousClose: closes[closes.length - 1],
    leverage,
  };
}

/**
 * When the bot closes whatever it holds for the day: at the rules' flatten
 * minute if they have one, otherwise `exitLeadMs` before the closing bell
 * (market orders after the close would not fill today).
 */
export function exitTimeMs(plan: DayPlan, exitLeadMs: number): number {
  if (plan.lastFillIndex < plan.minutes) return plan.openMs + plan.lastFillIndex * 60_000;
  return plan.closeMs - exitLeadMs;
}

/**
 * The last minute at which the rules may still act: its orders have to go in
 * before the day's exit.
 */
export function lastLiveMinute(plan: DayPlan, exitLeadMs: number, settleMs: number): number {
  const exitMs = exitTimeMs(plan, exitLeadMs);
  const byTime = Math.ceil((exitMs - settleMs - plan.openMs) / 60_000) - 1;
  return Math.min(plan.lastFillIndex - 1, byTime);
}

/** Whether minute k is one of the rules' half-hourly (or every-N) decision times. */
export function isDecisionMinute(strategy: StrategyParams, k: number): boolean {
  const every = strategy.decisionEveryMinutes;
  return k >= every && k % every === 0;
}

/**
 * Today's bars 0 … k − 1 as a session, with missing minutes forward-filled
 * exactly as the backtest fills them. Null if there is no bar at all yet.
 */
export function partialSession(
  day: CalendarDay,
  rawBars: readonly RawBar[],
  k: number,
): Session | null {
  if (k < 1) return null;
  const partial: CalendarDay = {
    date: day.date,
    open: day.open,
    close: formatMinute(parseHm(day.open) + k),
  };
  const { sessions } = buildSessions([partial], rawBars, { minCoverage: 0 });
  return sessions[0] ?? null;
}

export interface Evaluation {
  k: number;
  price: number;
  vwap: number;
  dayOpen: number;
  sigma: number;
  upper: number;
  lower: number;
  decision: MinuteDecision | null;
}

/** What the rules want at minute k, from today's bars so far. */
export function evaluate(
  plan: DayPlan,
  today: Session,
  k: number,
  position: -1 | 0 | 1,
  strategy: StrategyParams,
): Evaluation {
  const bars = today.bars.slice(0, k);
  const dayOpen = bars[0].o;
  const price = bars[bars.length - 1].c;
  let pv = 0;
  let v = 0;
  for (const bar of bars) {
    pv += bar.vw * bar.v;
    v += bar.v;
  }
  const vwap = v > 0 ? pv / v : price;
  const sigma = plan.sigma[k] ?? Number.NaN;
  const { upper, lower } = Number.isFinite(sigma)
    ? noiseBands(sigma, dayOpen, plan.previousClose, strategy.bandMultiplier)
    : { upper: Number.NaN, lower: Number.NaN };
  const decision = decideAt({
    strategy,
    k,
    lastFillIndex: plan.lastFillIndex,
    sigma,
    dayOpen,
    previousClose: plan.previousClose,
    price,
    vwap,
    position,
  });
  return { k, price, vwap, dayOpen, sigma, upper, lower, decision };
}

/** Whole shares for the day, fixed at the first entry like the backtest. */
export function sharesFor(equity: number, leverage: number, dayOpen: number): number {
  if (!(equity > 0) || !(leverage > 0) || !(dayOpen > 0)) return 0;
  return Math.floor((equity * leverage) / dayOpen);
}

/** Protective stop price, rounded to the cent away from the market. */
export function stopPriceFor(side: 1 | -1, fillPrice: number, pct: number): number {
  const raw = side === 1 ? fillPrice * (1 - pct) : fillPrice * (1 + pct);
  const cents = raw * 100;
  // Guard against float noise such as 4.000000001 cents before rounding.
  const rounded = side === 1 ? Math.floor(cents + 1e-6) : Math.ceil(cents - 1e-6);
  return rounded / 100;
}

export function sign(shares: number): -1 | 0 | 1 {
  return shares > 0 ? 1 : shares < 0 ? -1 : 0;
}
