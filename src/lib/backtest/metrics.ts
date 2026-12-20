import { yearOf } from "./sessions.ts";
import {
  deflatedSharpe,
  kurtosis,
  mean,
  probabilisticSharpe,
  sharpe,
  skewness,
  stdev,
} from "./stats.ts";
import type { DayResult, Session, Trade } from "./types.ts";

export const TRADING_DAYS_PER_YEAR = 252;

export interface PerformanceSummary {
  days: number;
  firstDate: string | null;
  lastDate: string | null;
  totalReturn: number;
  cagr: number;
  annualVol: number;
  /** Annualized Sharpe (√252 × daily), risk-free rate taken as zero. */
  sharpe: number;
  /** Per-day Sharpe, the unit the PSR/DSR formulas use. */
  dailySharpe: number;
  sortino: number;
  maxDrawdown: number;
  /** Longest stretch, in trading days, spent below a previous equity high. */
  longestDrawdownDays: number;
  worstDay: number;
  bestDay: number;
  skew: number;
  kurtosis: number;
  /** Probability the true Sharpe is above zero, before any multiple-testing correction. */
  psr: number;
  exposure: number;
}

export interface TradeSummary {
  count: number;
  perDay: number;
  winRate: number;
  profitFactor: number;
  /** Average result per trade as a fraction of the position's value, before costs. */
  avgGrossReturn: number;
  /** Average cost per trade as a fraction of the position's value. */
  avgCostReturn: number;
  avgNetReturn: number;
  /** Net return per trade divided by its standard deviation, and the t-stat it implies. */
  tStat: number;
  byExit: Record<string, number>;
}

/** Summary statistics for a run of daily returns. */
export function summarize(days: readonly DayResult[]): PerformanceSummary {
  const rets = days.map((d) => d.ret);
  let equity = 1;
  let peak = 1;
  let maxDrawdown = 0;
  let underwater = 0;
  let longestDrawdownDays = 0;
  for (const r of rets) {
    equity *= 1 + r;
    if (equity >= peak) {
      peak = equity;
      underwater = 0;
    } else {
      underwater += 1;
      longestDrawdownDays = Math.max(longestDrawdownDays, underwater);
      maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
    }
  }
  const years = rets.length / TRADING_DAYS_PER_YEAR;
  const dailySharpe = sharpe(rets);
  const downside = rets.filter((r) => r < 0);
  const downsideDev = Math.sqrt(
    downside.reduce((sum, r) => sum + r * r, 0) / Math.max(1, rets.length),
  );
  const skew = skewness(rets);
  const kurt = kurtosis(rets);
  return {
    days: rets.length,
    firstDate: days[0]?.date ?? null,
    lastDate: days[days.length - 1]?.date ?? null,
    totalReturn: equity - 1,
    cagr: years > 0 && equity > 0 ? equity ** (1 / years) - 1 : 0,
    annualVol: stdev(rets) * Math.sqrt(TRADING_DAYS_PER_YEAR),
    sharpe: dailySharpe * Math.sqrt(TRADING_DAYS_PER_YEAR),
    dailySharpe,
    sortino: downsideDev > 0 ? (mean(rets) / downsideDev) * Math.sqrt(TRADING_DAYS_PER_YEAR) : 0,
    maxDrawdown,
    longestDrawdownDays,
    worstDay: rets.length ? Math.min(...rets) : 0,
    bestDay: rets.length ? Math.max(...rets) : 0,
    skew,
    kurtosis: kurt,
    psr: probabilisticSharpe(dailySharpe, rets.length, skew, kurt, 0),
    exposure: days.length ? mean(days.map((d) => d.exposure)) : 0,
  };
}

export function summarizeTrades(trades: readonly Trade[], dayCount: number): TradeSummary {
  const notional = (t: Trade) => t.shares * t.entryPrice;
  const gross = trades.map((t) => t.grossPnl / notional(t));
  const cost = trades.map((t) => t.costs / notional(t));
  const net = trades.map((t) => t.netPnl / notional(t));
  const wins = trades.filter((t) => t.netPnl > 0);
  const profit = wins.reduce((sum, t) => sum + t.netPnl, 0);
  const loss = trades.filter((t) => t.netPnl < 0).reduce((sum, t) => sum - t.netPnl, 0);
  const sd = stdev(net);
  const byExit: Record<string, number> = {};
  for (const t of trades) byExit[t.exitReason] = (byExit[t.exitReason] ?? 0) + 1;
  return {
    count: trades.length,
    perDay: dayCount ? trades.length / dayCount : 0,
    winRate: trades.length ? wins.length / trades.length : 0,
    profitFactor: loss > 0 ? profit / loss : profit > 0 ? Infinity : 0,
    avgGrossReturn: mean(gross),
    avgCostReturn: mean(cost),
    avgNetReturn: mean(net),
    tStat: sd > 0 ? (mean(net) / sd) * Math.sqrt(net.length) : 0,
    byExit,
  };
}

/** Compounded return per calendar year. */
export function yearlyReturns(days: readonly DayResult[]): Array<{ year: number; ret: number }> {
  const byYear = new Map<number, number>();
  for (const d of days) {
    const year = yearOf(d.date);
    byYear.set(year, (byYear.get(year) ?? 1) * (1 + d.ret));
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, growth]) => ({ year, ret: growth - 1 }));
}

/**
 * Buy-and-hold on the same days, close to close, price only (dividends are not
 * included, which understates buy-and-hold by roughly 1.5% a year for SPY).
 */
export function buyAndHoldDays(
  sessions: readonly Session[],
  dates: ReadonlySet<string>,
): DayResult[] {
  const out: DayResult[] = [];
  for (let s = 1; s < sessions.length; s++) {
    if (!dates.has(sessions[s].date)) continue;
    const prev = sessions[s - 1].bars[sessions[s - 1].bars.length - 1].c;
    const last = sessions[s].bars[sessions[s].bars.length - 1].c;
    out.push({
      date: sessions[s].date,
      equityStart: 1,
      equityEnd: last / prev,
      ret: last / prev - 1,
      exposure: 1,
    });
  }
  return out;
}

/**
 * Deflated Sharpe Ratio of a daily-return series, given every strategy variant
 * that was tried (their per-day Sharpes) on the same data.
 */
export function deflate(
  days: readonly DayResult[],
  trialDailySharpes: readonly number[],
): { dsr: number; benchmark: number; trials: number } {
  const rets = days.map((d) => d.ret);
  const trials = Math.max(1, trialDailySharpes.length);
  const variance = trialDailySharpes.length > 1 ? stdev(trialDailySharpes) ** 2 : 0;
  const { dsr, benchmark } = deflatedSharpe({
    sr: sharpe(rets),
    observations: rets.length,
    skew: skewness(rets),
    kurt: kurtosis(rets),
    trials,
    trialSharpeVariance: variance,
  });
  return { dsr, benchmark, trials };
}
