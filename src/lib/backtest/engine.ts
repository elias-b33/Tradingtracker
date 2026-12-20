import { noiseBands, noiseSigmas, targetPosition } from "./noise-area.ts";
import { stdev } from "./stats.ts";
import type {
  BacktestConfig,
  BacktestResult,
  CostModel,
  DayResult,
  ExitReason,
  Session,
  Trade,
} from "./types.ts";

/**
 * Event-loop simulation of the noise-area strategy on minute bars.
 *
 * Honesty rules (from the stage-1 research):
 * - A decision only sees bars that have closed. It is made at the close of bar
 *   i and fills at the OPEN of bar i + 1, never at the price that triggered it
 *   (unless `fillAt` is "same_close", which exists only to mimic the paper).
 * - Every fill pays half the spread plus slippage; sells also pay the SEC and
 *   FINRA fees. `costMultiplier` scales all of them.
 * - The optional protective stop is checked inside every bar. If the bar opens
 *   past the stop (a gap), it fills at the open, not at the stop price.
 * - A stop that triggers in the same bar as an entry is assumed to hit, so the
 *   simulation never assumes the favourable ordering inside a bar.
 * - Positions never stay open overnight.
 */
export function runBacktest(
  sessions: readonly Session[],
  config: BacktestConfig,
  precomputed?: { sigmas?: Array<Float64Array | null> },
): BacktestResult {
  const { strategy, sizing } = config;
  const sigmas = precomputed?.sigmas ?? noiseSigmas(sessions, strategy.lookbackDays);
  const costs = scaledCosts(config.costs, config.costMultiplier);
  const days: DayResult[] = [];
  const trades: Trade[] = [];
  let equity = config.startingEquity;

  for (let s = 1; s < sessions.length; s++) {
    const sigma = sigmas[s];
    if (!sigma) continue;
    const session = sessions[s];
    const bars = session.bars;
    const n = bars.length;
    const previousClose = sessions[s - 1].bars[sessions[s - 1].bars.length - 1].c;
    const dayOpen = bars[0].o;

    let leverage: number;
    if (sizing.kind === "fixed") {
      leverage = sizing.leverage;
    } else {
      if (s < sizing.lookbackDays + 1) continue;
      const rets: number[] = [];
      for (let j = s - sizing.lookbackDays; j < s; j++) {
        const a = sessions[j - 1].bars[sessions[j - 1].bars.length - 1].c;
        const b = sessions[j].bars[sessions[j].bars.length - 1].c;
        rets.push(b / a - 1);
      }
      const vol = stdev(rets);
      leverage = vol > 0 ? Math.min(sizing.maxLeverage, sizing.dailyTarget / vol) : 0;
    }

    const equityStart = equity;
    const shares = Math.floor((equityStart * leverage) / dayOpen);
    const flatten = Math.max(0, Math.min(strategy.flattenMinutesBeforeClose, n - 1));
    const lastFillIndex = flatten > 0 ? n - flatten : n; // first index where we must be flat

    // Mutable per-day state lives on one object so the helpers below can
    // update it without TypeScript narrowing stale copies.
    const st = {
      position: 0 as -1 | 0 | 1,
      entryIndex: 0,
      entryPrice: 0,
      stopLevel: null as number | null,
      pending: null as -1 | 0 | 1 | null,
      pendingReason: "signal" as ExitReason,
    };
    let cumPv = 0;
    let cumV = 0;
    let exposed = 0;

    const open = (side: 1 | -1, index: number, price: number) => {
      st.position = side;
      st.entryIndex = index;
      st.entryPrice = price;
      st.stopLevel =
        strategy.protectiveStopPct == null
          ? null
          : side === 1
            ? price * (1 - strategy.protectiveStopPct)
            : price * (1 + strategy.protectiveStopPct);
    };
    const close = (index: number, price: number, reason: ExitReason) => {
      if (st.position === 0) return;
      const trade = settleTrade({
        date: session.date,
        side: st.position,
        shares,
        entryIndex: st.entryIndex,
        exitIndex: index,
        entryPrice: st.entryPrice,
        exitPrice: price,
        exitReason: reason,
        costs,
      });
      trades.push(trade);
      equity += trade.netPnl;
      st.position = 0;
      st.stopLevel = null;
    };

    /** Move to `target` at `price`, closing first and reversing if needed. */
    const execute = (target: -1 | 0 | 1, index: number, price: number, reason: ExitReason) => {
      if (target === st.position) return;
      if (st.position !== 0) close(index, price, target === -st.position ? "reverse" : reason);
      if (target !== 0) open(target, index, price);
    };

    for (let i = 0; i < n; i++) {
      const bar = bars[i];

      if (i === lastFillIndex && st.position !== 0) {
        close(i, bar.o, "close");
        st.pending = null;
      }
      if (st.pending !== null && i < lastFillIndex && shares > 0) {
        execute(st.pending, i, bar.o, st.pendingReason);
        st.pending = null;
      }

      const stop = st.stopLevel;
      if (st.position === 1 && stop !== null && bar.l <= stop) {
        close(i, Math.min(stop, bar.o), "stop");
      } else if (st.position === -1 && stop !== null && bar.h >= stop) {
        close(i, Math.max(stop, bar.o), "stop");
      }
      if (st.position !== 0) exposed += 1;

      cumPv += bar.vw * bar.v;
      cumV += bar.v;

      const k = i + 1; // minutes since the open, once this bar has closed
      if (k >= lastFillIndex) continue;
      const isDecision =
        k % strategy.decisionEveryMinutes === 0 && k >= strategy.decisionEveryMinutes;
      const isTrailCheck = !isDecision && strategy.stopCheck === "minute" && st.position !== 0;
      if (!isDecision && !isTrailCheck) continue;
      const sig = sigma[k];
      if (!Number.isFinite(sig)) continue;
      const { upper, lower } = noiseBands(sig, dayOpen, previousClose, strategy.bandMultiplier);
      let target = targetPosition({
        rule: strategy.exitRule,
        price: bar.c,
        upper,
        lower,
        vwap: cumV > 0 ? cumPv / cumV : bar.c,
        current: st.position,
        allowShorts: strategy.allowShorts,
      });
      // Between decision times the rule may only close a position, never open or flip one.
      if (isTrailCheck && target !== st.position) target = 0;
      if (target === st.position) {
        st.pending = null;
        continue;
      }
      const reason: ExitReason = isTrailCheck ? "trail" : "signal";
      if (strategy.fillAt === "same_close") {
        if (shares > 0) execute(target, i, bar.c, reason);
      } else {
        st.pending = target;
        st.pendingReason = reason;
      }
    }
    if (st.position !== 0) close(n - 1, bars[n - 1].c, "close");

    days.push({
      date: session.date,
      equityStart,
      equityEnd: equity,
      ret: equityStart > 0 ? equity / equityStart - 1 : 0,
      exposure: n > 0 ? exposed / n : 0,
    });
  }

  return { config, days, trades };
}

function scaledCosts(costs: CostModel, multiplier: number): CostModel {
  const m = Math.max(0, multiplier);
  return {
    commissionPerShare: costs.commissionPerShare * m,
    halfSpreadPerShare: costs.halfSpreadPerShare * m,
    slippagePerShare: costs.slippagePerShare * m,
    secFeeRate: costs.secFeeRate * m,
    tafPerShare: costs.tafPerShare * m,
    tafMaxPerTrade: costs.tafMaxPerTrade * m,
  };
}

/** Price after crossing half the spread and slipping, for a buy or a sell. */
export function fillPrice(price: number, isBuy: boolean, costs: CostModel): number {
  const impact = costs.halfSpreadPerShare + costs.slippagePerShare;
  return isBuy ? price + impact : Math.max(0, price - impact);
}

/** Commission plus, on sells, the SEC fee and the capped FINRA fee. */
export function fillFees(isBuy: boolean, shares: number, fill: number, costs: CostModel): number {
  let fees = costs.commissionPerShare * shares;
  if (!isBuy) {
    fees += costs.secFeeRate * shares * fill;
    fees += Math.min(costs.tafPerShare * shares, costs.tafMaxPerTrade);
  }
  return fees;
}

export function settleTrade(input: {
  date: string;
  side: 1 | -1;
  shares: number;
  entryIndex: number;
  exitIndex: number;
  entryPrice: number;
  exitPrice: number;
  exitReason: ExitReason;
  costs: CostModel;
}): Trade {
  const { side, shares, entryPrice, exitPrice, costs } = input;
  const entryIsBuy = side === 1;
  const entryFill = fillPrice(entryPrice, entryIsBuy, costs);
  const exitFill = fillPrice(exitPrice, !entryIsBuy, costs);
  const grossPnl = side * shares * (exitPrice - entryPrice);
  const fillPnl = side * shares * (exitFill - entryFill);
  const fees =
    fillFees(entryIsBuy, shares, entryFill, costs) + fillFees(!entryIsBuy, shares, exitFill, costs);
  const netPnl = fillPnl - fees;
  return {
    date: input.date,
    side,
    shares,
    entryIndex: input.entryIndex,
    exitIndex: input.exitIndex,
    entryPrice,
    exitPrice,
    entryFill,
    exitFill,
    grossPnl,
    costs: grossPnl - netPnl,
    netPnl,
    exitReason: input.exitReason,
  };
}
