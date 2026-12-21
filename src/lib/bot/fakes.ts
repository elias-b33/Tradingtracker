import { newYorkMinuteToUtcMs, formatMinute, type RawBar } from "../backtest/sessions.ts";
import type { CalendarDay, Session } from "../backtest/types.ts";
import type {
  Account,
  Broker,
  Clock,
  Fill,
  MarketData,
  OrderRequest,
  OrderState,
} from "./types.ts";

/**
 * Test doubles: a virtual clock, a market that replays sessions minute by
 * minute, and a broker that fills the way the backtest engine assumes.
 * They let a whole month of bot trading run in a fraction of a second.
 */

export class FakeClock implements Clock {
  private ms: number;
  private stall: { atMs: number; forMs: number } | null = null;

  constructor(startMs: number) {
    this.ms = startMs;
  }

  now(): number {
    return this.ms;
  }

  /** Act like a computer going to sleep: the first sleep that reaches `atMs` wakes `forMs` late. */
  stallAt(atMs: number, forMs: number): void {
    this.stall = { atMs, forMs };
  }

  async sleep(ms: number): Promise<void> {
    const target = this.ms + Math.max(0, ms);
    if (this.stall && this.ms < this.stall.atMs && target >= this.stall.atMs) {
      this.ms = target + this.stall.forMs;
      this.stall = null;
      return;
    }
    this.ms = target;
  }
}

export function calendarOf(sessions: readonly Session[]): CalendarDay[] {
  return sessions.map((s) => ({
    date: s.date,
    open: formatMinute(s.openMinute),
    close: formatMinute(s.closeMinute),
  }));
}

function sessionOpenMs(session: Session): number {
  return newYorkMinuteToUtcMs(session.date, session.openMinute);
}

/** Replays sessions; a bar only exists once its minute is over. */
export class FakeMarket implements MarketData {
  private readonly sessions: readonly Session[];
  private readonly clock: Clock;
  /** Minutes (bar indexes) to leave out of today's feed, by date. */
  readonly missing = new Map<string, Set<number>>();

  constructor(sessions: readonly Session[], clock: Clock) {
    this.sessions = sessions;
    this.clock = clock;
  }

  async calendar(start: string, end: string): Promise<CalendarDay[]> {
    return calendarOf(this.sessions.filter((s) => s.date >= start && s.date <= end));
  }

  async history(_symbol: string, date: string, count: number): Promise<Session[]> {
    return this.sessions.filter((s) => s.date < date).slice(-count);
  }

  async todayBars(_symbol: string, day: CalendarDay, untilMs: number): Promise<RawBar[]> {
    const session = this.sessions.find((s) => s.date === day.date);
    if (!session) return [];
    const openMs = sessionOpenMs(session);
    const skip = this.missing.get(day.date);
    const out: RawBar[] = [];
    session.bars.forEach((bar, i) => {
      const t = openMs + i * 60_000;
      if (t >= untilMs || t + 60_000 > this.clock.now() || skip?.has(i)) return;
      out.push({ t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v, vw: bar.vw });
    });
    return out;
  }
}

interface FakeOrder extends OrderState {
  type: "market" | "stop";
  stopPrice: number | null;
  /** First bar index the stop watches. */
  fromIndex: number;
  date: string;
}

/**
 * Fills market orders at the open of the minute they arrive in, and triggers
 * stop orders on any later or same-minute bar that trades through them,
 * filling at the stop or at the bar's open if it gapped past: the engine's
 * assumptions exactly.
 */
export class FakeBroker implements Broker {
  private readonly sessions: readonly Session[];
  private readonly time: Clock;
  private cash: number;
  private shares = 0;
  private lastEquityValue: number;
  private equityDate = "";
  private readonly orders: FakeOrder[] = [];
  private readonly fillLog: Array<Fill & { date: string }> = [];
  private nextId = 1;
  /** Barred minutes: a market order submitted during one is never filled. */
  readonly stuckMinutes = new Set<string>();
  shortingEnabled = true;
  blocked = false;
  submitted: OrderRequest[] = [];

  constructor(sessions: readonly Session[], clock: Clock, startingCash = 100_000) {
    this.sessions = sessions;
    this.time = clock;
    this.cash = startingCash;
    this.lastEquityValue = startingCash;
  }

  /** Open a position directly, as if left over from an earlier run. */
  seedPosition(shares: number, price: number): void {
    this.shares += shares;
    this.cash -= shares * price;
  }

  private where(ms: number): { session: Session; index: number } | null {
    for (const session of this.sessions) {
      const openMs = sessionOpenMs(session);
      const index = Math.floor((ms - openMs) / 60_000);
      if (index >= 0 && index < session.bars.length) return { session, index };
    }
    return null;
  }

  private lastPrice(ms: number): number {
    let price = 0;
    for (const session of this.sessions) {
      const openMs = sessionOpenMs(session);
      if (openMs > ms) break;
      const done = Math.min(session.bars.length, Math.floor((ms - openMs) / 60_000));
      price = done > 0 ? session.bars[done - 1].c : session.bars[0].o;
    }
    return price;
  }

  private dateOf(ms: number): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
  }

  /** Bring stops and the day's starting equity up to the current time. */
  private advance(): void {
    const now = this.time.now();
    const date = this.dateOf(now);
    if (date !== this.equityDate) {
      // Equity at the previous close: the last price before today's open.
      this.lastEquityValue = this.cash + this.shares * this.lastPrice(now);
      this.equityDate = date;
    }
    for (const order of this.orders) {
      if (order.type !== "stop" || order.status !== "new" || order.stopPrice === null) continue;
      const session = this.sessions.find((s) => s.date === order.date);
      if (!session) continue;
      const done = Math.min(
        session.bars.length,
        Math.floor((now - sessionOpenMs(session)) / 60_000),
      );
      for (let i = order.fromIndex; i < done; i++) {
        const bar = session.bars[i];
        const hit = order.side === "sell" ? bar.l <= order.stopPrice : bar.h >= order.stopPrice;
        if (!hit) continue;
        const price =
          order.side === "sell"
            ? Math.min(order.stopPrice, bar.o)
            : Math.max(order.stopPrice, bar.o);
        this.execute(order, price, sessionOpenMs(session) + i * 60_000 + 30_000);
        break;
      }
    }
  }

  private execute(order: FakeOrder, price: number, atMs: number): void {
    const signed = order.side === "buy" ? order.qty : -order.qty;
    this.shares += signed;
    this.cash -= signed * price;
    order.status = "filled";
    order.filledQty = order.qty;
    order.filledAvgPrice = price;
    order.filledAt = new Date(atMs).toISOString();
    this.fillLog.push({
      date: order.date,
      orderId: order.id,
      time: order.filledAt,
      side: order.side,
      qty: order.qty,
      price,
    });
  }

  private snapshot(order: FakeOrder): OrderState {
    const { id, clientOrderId, status, side, qty, filledQty, filledAvgPrice, filledAt } = order;
    return { id, clientOrderId, status, side, qty, filledQty, filledAvgPrice, filledAt };
  }

  async clock(): Promise<{ timestamp: number; isOpen: boolean }> {
    return { timestamp: this.time.now(), isOpen: this.where(this.time.now()) !== null };
  }

  async account(): Promise<Account> {
    this.advance();
    return {
      equity: this.cash + this.shares * this.lastPrice(this.time.now()),
      lastEquity: this.lastEquityValue,
      shortingEnabled: this.shortingEnabled,
      blocked: this.blocked,
      status: "ACTIVE",
    };
  }

  async position(): Promise<number> {
    this.advance();
    return this.shares;
  }

  async cancelOpenOrders(): Promise<number> {
    this.advance();
    let count = 0;
    for (const order of this.orders) {
      if (order.status === "new") {
        order.status = "canceled";
        count += 1;
      }
    }
    return count;
  }

  async submitOrder(request: OrderRequest): Promise<OrderState> {
    this.advance();
    this.submitted.push(request);
    const now = this.time.now();
    const at = this.where(now);
    const order: FakeOrder = {
      id: `o${this.nextId++}`,
      clientOrderId: request.clientOrderId,
      status: "new",
      side: request.side,
      qty: request.qty,
      filledQty: 0,
      filledAvgPrice: null,
      filledAt: null,
      type: request.type,
      stopPrice: request.stopPrice ?? null,
      fromIndex: at ? at.index : 0,
      date: at ? at.session.date : this.dateOf(now),
    };
    this.orders.push(order);
    if (
      request.type === "market" &&
      at &&
      !this.stuckMinutes.has(`${at.session.date}:${at.index}`)
    ) {
      this.execute(order, at.session.bars[at.index].o, now);
    }
    return this.snapshot(order);
  }

  async order(id: string): Promise<OrderState> {
    this.advance();
    const order = this.orders.find((o) => o.id === id);
    if (!order) throw new Error(`no order ${id}`);
    return this.snapshot(order);
  }

  async fills(date: string): Promise<Fill[]> {
    this.advance();
    return this.fillLog
      .filter((f) => f.date === date)
      .map(({ orderId, time, side, qty, price }) => ({ orderId, time, side, qty, price }));
  }
}
