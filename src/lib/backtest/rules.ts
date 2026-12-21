import { noiseBands, targetPosition } from "./noise-area.ts";
import { stdev } from "./stats.ts";
import type { Sizing, StrategyParams } from "./types.ts";

/**
 * The strategy's rules at one moment, shared by the backtest engine and the
 * paper-trading bot so both make exactly the same decisions from the same
 * prices.
 */

export interface MinuteInput {
  strategy: StrategyParams;
  /** Minutes since the open, once bar k − 1 has closed. */
  k: number;
  /** First minute index at which the position must already be flat. */
  lastFillIndex: number;
  /** The noise area at minute k (NaN if not enough history). */
  sigma: number;
  dayOpen: number;
  previousClose: number;
  /** Close of bar k − 1: the last price known at open + k. */
  price: number;
  /** Today's volume-weighted average price up to bar k − 1. */
  vwap: number;
  position: -1 | 0 | 1;
}

export interface MinuteDecision {
  /** Position the rules want from the next minute on (may equal the current one). */
  target: -1 | 0 | 1;
  /** "signal" at a decision time; "trail" for a between-times exit check. */
  reason: "signal" | "trail";
}

/**
 * Whether the rules look at the market at minute k, and what they want.
 * Returns null when minute k is not a check time, or the noise area is not
 * known yet. Between decision times (minute checks only) the rules may close
 * a position but never open or flip one.
 */
export function decideAt(input: MinuteInput): MinuteDecision | null {
  const { strategy, k, position } = input;
  if (k >= input.lastFillIndex) return null;
  const every = strategy.decisionEveryMinutes;
  const isDecision = k % every === 0 && k >= every;
  const isTrailCheck = !isDecision && strategy.stopCheck === "minute" && position !== 0;
  if (!isDecision && !isTrailCheck) return null;
  if (!Number.isFinite(input.sigma)) return null;
  const { upper, lower } = noiseBands(
    input.sigma,
    input.dayOpen,
    input.previousClose,
    strategy.bandMultiplier,
  );
  let target = targetPosition({
    rule: strategy.exitRule,
    price: input.price,
    upper,
    lower,
    vwap: input.vwap,
    current: position,
    allowShorts: strategy.allowShorts,
  });
  if (isTrailCheck && target !== position) target = 0;
  return { target, reason: isTrailCheck ? "trail" : "signal" };
}

/**
 * The day's leverage. Fixed sizing returns its leverage. Volatility targeting
 * needs the closes of the last `lookbackDays + 1` sessions before today and
 * returns null without them.
 */
export function dayLeverage(sizing: Sizing, priorCloses: readonly number[]): number | null {
  if (sizing.kind === "fixed") return sizing.leverage;
  if (priorCloses.length < sizing.lookbackDays + 1) return null;
  const recent = priorCloses.slice(-(sizing.lookbackDays + 1));
  const rets: number[] = [];
  for (let j = 1; j < recent.length; j++) rets.push(recent[j] / recent[j - 1] - 1);
  const vol = stdev(rets);
  return vol > 0 ? Math.min(sizing.maxLeverage, sizing.dailyTarget / vol) : 0;
}
