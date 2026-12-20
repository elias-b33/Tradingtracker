import type { ExitRule, Session } from "./types.ts";

/**
 * The "noise area" from Zarattini, Aziz & Barbon (2024), "Beat the Market: An
 * Effective Intraday Momentum Strategy for S&P500 ETF (SPY)".
 *
 * For each minute k after the open, σ[k] is the average over the prior
 * `lookbackDays` sessions of |price at k ÷ that day's open − 1|. The price "at"
 * minute k is the close of bar k − 1, which is the last price known when the
 * clock reads open + k.
 *
 * Returns one array per session, or null while there is not yet enough
 * history. σ[k] is NaN where too few prior sessions reached minute k (for
 * example right after an early close).
 */
export function noiseSigmas(
  sessions: readonly Session[],
  lookbackDays: number,
): Array<Float64Array | null> {
  const minObservations = Math.max(1, Math.ceil(lookbackDays * 0.7));
  const maxLength = sessions.reduce((max, s) => Math.max(max, s.bars.length), 0);
  const sum = new Float64Array(maxLength + 1);
  const count = new Int32Array(maxLength + 1);
  const moves: Float64Array[] = sessions.map((session) => {
    const open = session.bars[0].o;
    const out = new Float64Array(session.bars.length + 1);
    out[0] = Number.NaN;
    for (let k = 1; k <= session.bars.length; k++) {
      out[k] = Math.abs(session.bars[k - 1].c / open - 1);
    }
    return out;
  });

  const result: Array<Float64Array | null> = new Array(sessions.length).fill(null);
  for (let s = 0; s < sessions.length; s++) {
    if (s >= lookbackDays) {
      const sigma = new Float64Array(sessions[s].bars.length + 1);
      sigma[0] = Number.NaN;
      for (let k = 1; k < sigma.length; k++) {
        sigma[k] = count[k] >= minObservations ? sum[k] / count[k] : Number.NaN;
      }
      result[s] = sigma;
    }
    // Slide the window: add today, drop the day that falls out.
    const added = moves[s];
    for (let k = 1; k < added.length; k++) {
      sum[k] += added[k];
      count[k] += 1;
    }
    if (s >= lookbackDays) {
      const removed = moves[s - lookbackDays];
      for (let k = 1; k < removed.length; k++) {
        sum[k] -= removed[k];
        count[k] -= 1;
      }
    }
  }
  return result;
}

/** Upper and lower band at one minute, anchored on today's open and yesterday's close. */
export function noiseBands(
  sigma: number,
  open: number,
  previousClose: number,
  multiplier: number,
): { upper: number; lower: number } {
  const width = sigma * multiplier;
  return {
    upper: Math.max(open, previousClose) * (1 + width),
    lower: Math.min(open, previousClose) * (1 - width),
  };
}

/**
 * Target position (+1 long, −1 short, 0 flat) at a decision time.
 *
 * - "band_vwap" (the paper's improved version): long while the price is above
 *   both the upper band and VWAP, short while below both the lower band and
 *   VWAP, otherwise flat. This is the same as entering on a band break and
 *   trailing a stop at max(upper band, VWAP) for longs, min(lower band, VWAP)
 *   for shorts, when both are checked on the same clock.
 * - "opposite_band" (the paper's baseline): enter on a band break and hold
 *   until the price crosses the other band.
 */
export function targetPosition(input: {
  rule: ExitRule;
  price: number;
  upper: number;
  lower: number;
  vwap: number;
  current: -1 | 0 | 1;
  allowShorts: boolean;
}): -1 | 0 | 1 {
  const { rule, price, upper, lower, vwap, current, allowShorts } = input;
  if (rule === "band_vwap") {
    if (price > Math.max(upper, vwap)) return 1;
    if (allowShorts && price < Math.min(lower, vwap)) return -1;
    return 0;
  }
  if (current === 1) {
    if (price < lower) return allowShorts ? -1 : 0;
    return 1;
  }
  if (current === -1) return price > upper ? 1 : -1;
  if (price > upper) return 1;
  if (allowShorts && price < lower) return -1;
  return 0;
}
