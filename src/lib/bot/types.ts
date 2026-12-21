import type { RawBar } from "../backtest/sessions.ts";
import type { CalendarDay, Session, Sizing, StrategyParams } from "../backtest/types.ts";

/** What the bot needs from a broker. The only real one is Alpaca's paper API. */
export interface Broker {
  clock(): Promise<{ timestamp: number; isOpen: boolean }>;
  account(): Promise<Account>;
  /** Signed shares held: positive long, negative short, 0 flat. */
  position(symbol: string): Promise<number>;
  /** Cancel every open order in the symbol; resolves once none are left open. */
  cancelOpenOrders(symbol: string): Promise<number>;
  submitOrder(order: OrderRequest): Promise<OrderState>;
  order(id: string): Promise<OrderState>;
  /** Every fill in the symbol on a trading date, oldest first. */
  fills(date: string, symbol: string): Promise<Fill[]>;
}

export interface Account {
  equity: number;
  /** Equity at the previous close. */
  lastEquity: number;
  shortingEnabled: boolean;
  blocked: boolean;
  status: string;
}

export interface OrderRequest {
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  type: "market" | "stop";
  /** Required for stop orders. */
  stopPrice?: number;
  /** Unique per order; lets a retried submission find the first attempt. */
  clientOrderId: string;
}

export interface OrderState {
  id: string;
  clientOrderId: string;
  status: string;
  side: "buy" | "sell";
  qty: number;
  filledQty: number;
  filledAvgPrice: number | null;
  filledAt: string | null;
}

export interface Fill {
  orderId: string;
  time: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
}

/** Where the bot gets prices. */
export interface MarketData {
  calendar(start: string, end: string): Promise<CalendarDay[]>;
  /** Up to `count` complete regular-hours sessions before `date` (consolidated SIP data). */
  history(symbol: string, date: string, count: number): Promise<Session[]>;
  /** Today's 1-minute bars from the open up to (not including) `untilMs`. */
  todayBars(symbol: string, day: CalendarDay, untilMs: number): Promise<RawBar[]>;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface JournalSink {
  append(date: string, event: JournalEvent): Promise<void>;
}

export interface JournalEvent {
  type: string;
  at: string;
  [key: string]: unknown;
}

export interface BotSettings {
  symbol: string;
  strategy: StrategyParams;
  sizing: Sizing;
  /** Size as if the account held at most this much (null: the whole account). */
  capital: number | null;
  /** Flatten and stop for the day after losing this share of the day's starting equity. */
  maxDailyLoss: number;
  /** Flatten and stop for the day after this many orders (guards against a runaway loop). */
  maxOrdersPerDay: number;
  /** Wait after a minute ends before reading its bar. */
  settleMs: number;
  /** Extra time to wait for the latest bar before treating the minute as having no trades. */
  barWaitMs: number;
  /** Close everything this long before the closing bell (when the rules hold to the close). */
  exitLeadMs: number;
  /** Longest to wait for a market order to fill before giving up for the day. */
  fillTimeoutMs: number;
  /**
   * A check this late (the computer slept, or the bot stalled) is skipped: its
   * prices are out of date, and acting on them would trade on old news.
   */
  staleAfterMs: number;
}

export const DEFAULT_LIMITS = {
  maxDailyLoss: 0.03,
  maxOrdersPerDay: 30,
  settleMs: 2_000,
  barWaitMs: 6_000,
  exitLeadMs: 60_000,
  fillTimeoutMs: 30_000,
  staleAfterMs: 30_000,
} as const;
