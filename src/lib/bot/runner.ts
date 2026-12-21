import type { CalendarDay, Session } from "../backtest/types.ts";
import { newYorkMinuteToUtcMs, parseHm } from "../backtest/sessions.ts";
import {
  evaluate,
  exitTimeMs,
  historyNeeded,
  isDecisionMinute,
  lastLiveMinute,
  partialSession,
  planDay,
  sharesFor,
  sign,
  stopPriceFor,
  type DayPlan,
} from "./day.ts";
import { shiftDate } from "./market.ts";
import type {
  Broker,
  BotSettings,
  Clock,
  JournalEvent,
  JournalSink,
  MarketData,
  OrderState,
} from "./types.ts";

/**
 * Runs the strategy against the broker one trading day at a time.
 *
 * Safety rules:
 * - The broker's position is the truth. It is read before every decision and
 *   any surprise (a protective stop that filled, a manual trade) is journaled.
 * - Any position found when a day starts is closed first; the bot never
 *   holds overnight.
 * - Losing `maxDailyLoss` of the day's starting equity, hitting the order cap,
 *   any unexpected error, or the kill switch: close everything and stop
 *   trading for the day (the kill switch also ends the run).
 * - Everything ends flat before the close.
 */

export interface RunnerDeps {
  broker: Broker;
  market: MarketData;
  clock: Clock;
  journal: JournalSink;
  /**
   * Truthy once the bot should stop (the STOP file, Ctrl-C, the window
   * closing): true, or a short reason to journal.
   */
  stopRequested: () => boolean | string;
  /** Distinguishes this run's orders from any earlier run's. */
  runId: string;
  log?: (line: string) => void;
  /** How often to poll an order until it fills (default 500 ms). */
  pollMs?: number;
}

export type DayOutcome = "done" | "skipped" | "halted" | "stopped";

export interface DaySummary {
  date: string;
  outcome: DayOutcome;
  reason?: string;
  orders: number;
  equityStart: number | null;
  equityEnd: number | null;
}

class Halt extends Error {
  readonly kind: "halted" | "stopped";

  constructor(kind: "halted" | "stopped", reason: string) {
    super(reason);
    this.kind = kind;
  }
}

const TERMINAL = new Set([
  "canceled",
  "expired",
  "rejected",
  "suspended",
  "done_for_day",
  "stopped",
]);

/** New York wall-clock time for log lines. */
export function newYorkTime(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

export function newYorkDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function stopReason(deps: RunnerDeps): string {
  const requested = deps.stopRequested();
  return typeof requested === "string" && requested ? requested : "kill switch";
}

/** Sleep until `ms`, waking at least once a second to check the kill switch. */
async function waitUntil(deps: RunnerDeps, ms: number): Promise<boolean> {
  for (;;) {
    if (deps.stopRequested()) return false;
    const remaining = ms - deps.clock.now();
    if (remaining <= 0) return true;
    await deps.clock.sleep(Math.min(remaining, 1_000));
  }
}

class DayRunner {
  private readonly day: CalendarDay;
  private readonly settings: BotSettings;
  private readonly deps: RunnerDeps;
  private plan: DayPlan | null = null;
  /** Side the bot believes it holds, refreshed from the broker at every check. */
  private position: -1 | 0 | 1 = 0;
  /** Shares per trade, fixed at the day's first entry. */
  private shares: number | null = null;
  private entryPrice: number | null = null;
  private orders = 0;
  private sequence = 0;
  private equityStart: number | null = null;
  private lossLimit = Number.POSITIVE_INFINITY;

  constructor(day: CalendarDay, settings: BotSettings, deps: RunnerDeps) {
    this.day = day;
    this.settings = settings;
    this.deps = deps;
  }

  private get symbol(): string {
    return this.settings.symbol;
  }

  private async emit(type: string, fields: Record<string, unknown> = {}): Promise<void> {
    const event: JournalEvent = {
      type,
      at: new Date(this.deps.clock.now()).toISOString(),
      ...fields,
    };
    await this.deps.journal.append(this.day.date, event);
  }

  private log(line: string): void {
    this.deps.log?.(`${newYorkTime(this.deps.clock.now())} ${line}`);
  }

  async run(): Promise<DaySummary> {
    const { strategy, sizing } = this.settings;
    let outcome: DayOutcome = "done";
    let reason: string | undefined;
    await this.emit("start", { runId: this.deps.runId, settings: this.settings });
    try {
      const account = await this.deps.broker.account();
      if (account.blocked)
        throw new Halt("halted", `the paper account is blocked (${account.status})`);
      if (strategy.allowShorts && !account.shortingEnabled) {
        throw new Halt(
          "halted",
          "shorting is off on this paper account (it needs $2,000 of equity); run with --long-only",
        );
      }
      this.equityStart = Math.min(
        this.settings.capital ?? Number.POSITIVE_INFINITY,
        account.lastEquity,
      );
      this.lossLimit = this.settings.maxDailyLoss * this.equityStart;

      const history = await this.deps.market.history(
        this.symbol,
        this.day.date,
        historyNeeded(strategy, sizing) + 5,
      );
      const plan = planDay(this.day, history, strategy, sizing);
      if ("skip" in plan) {
        // Still make sure nothing is left over from an earlier run.
        if (await waitUntil(this.deps, this.openMs() + this.settings.settleMs)) {
          await this.closeLeftover();
        }
        await this.emit("skip", { reason: plan.skip });
        this.log(`No trading today: ${plan.skip}`);
        return this.finish("skipped", plan.skip);
      }
      this.plan = plan;
      await this.emit("plan", {
        leverage: plan.leverage,
        previousClose: plan.previousClose,
        minutes: plan.minutes,
        lastFillIndex: plan.lastFillIndex,
        equityStart: this.equityStart,
        lossLimit: this.lossLimit,
        historyDays: history.length,
      });
      this.log(
        `${this.day.date}: leverage ${plan.leverage.toFixed(2)}x, sizing on $${fmt(this.equityStart)}, ` +
          `daily loss limit $${fmt(this.lossLimit)}`,
      );

      if (!(await waitUntil(this.deps, plan.openMs + this.settings.settleMs))) {
        throw new Halt("stopped", `${stopReason(this.deps)}, before the open`);
      }
      await this.closeLeftover();
      await this.tradeSession(plan);
    } catch (error) {
      if (error instanceof Halt) {
        outcome = error.kind;
        reason = error.message;
        await this.emit(error.kind === "stopped" ? "stopped" : "halt", { reason });
      } else {
        outcome = "halted";
        reason = error instanceof Error ? error.message : String(error);
        await this.emit("error", { message: reason });
      }
      this.log(`${outcome === "stopped" ? "Stopped" : "Halted for the day"}: ${reason}`);
      await this.emergencyFlatten();
    }
    return this.finish(outcome, reason);
  }

  private openMs(): number {
    return newYorkMinuteToUtcMs(this.day.date, parseHm(this.day.open));
  }

  private closeMs(): number {
    return newYorkMinuteToUtcMs(this.day.date, parseHm(this.day.close));
  }

  private async tradeSession(plan: DayPlan): Promise<void> {
    const { strategy, settleMs, exitLeadMs, staleAfterMs } = this.settings;
    const lastK = lastLiveMinute(plan, exitLeadMs, settleMs);
    const exitMs = exitTimeMs(plan, exitLeadMs);
    const firstK = Math.max(
      1,
      Math.ceil((this.deps.clock.now() - plan.openMs - settleMs) / 60_000),
    );

    for (let k = firstK; k <= lastK; k++) {
      const decisionTime = isDecisionMinute(strategy, k);
      // While holding, look every minute: for the daily loss limit, for a
      // protective stop that filled, and for the minute-by-minute exit rule.
      if (!decisionTime && this.position === 0) continue;
      const dueMs = plan.openMs + k * 60_000 + settleMs;
      if (!(await waitUntil(this.deps, dueMs))) throw new Halt("stopped", stopReason(this.deps));
      if (this.deps.clock.now() - dueMs > staleAfterMs) {
        // The computer slept or the bot stalled: skip what was missed and pick
        // up at the current minute rather than act on old prices.
        k = (await this.skipMissed(plan, k, lastK)) - 1;
        continue;
      }
      await this.syncPosition(k);
      await this.checkLoss(k);
      const trail = strategy.stopCheck === "minute" && this.position !== 0;
      if (!decisionTime && !trail) continue;

      const today = await this.barsThrough(plan, k);
      if (!today) {
        await this.emit("no_bars", { k });
        continue;
      }
      const ev = evaluate(plan, today, k, this.position, strategy);
      const acts = ev.decision !== null && ev.decision.target !== this.position;
      if (decisionTime || acts) {
        await this.emit("check", {
          k,
          price: ev.price,
          vwap: ev.vwap,
          upper: ev.upper,
          lower: ev.lower,
          position: this.position,
          target: ev.decision?.target ?? null,
          reason: ev.decision?.reason ?? null,
        });
      }
      if (decisionTime) {
        this.log(
          `check: ${this.symbol} ${ev.price.toFixed(2)}, bands ${ev.lower.toFixed(2)}–${ev.upper.toFixed(2)}, ` +
            `VWAP ${ev.vwap.toFixed(2)} → ${describe(ev.decision?.target ?? this.position)}`,
        );
      }
      if (!ev.decision || !acts) continue;
      if (this.deps.stopRequested()) throw new Halt("stopped", stopReason(this.deps));
      if (this.deps.clock.now() - dueMs > staleAfterMs) {
        k = (await this.skipMissed(plan, k, lastK)) - 1;
        continue;
      }
      await this.moveTo(ev.decision.target, k, ev.dayOpen);
    }

    if (!(await waitUntil(this.deps, exitMs))) throw new Halt("stopped", stopReason(this.deps));
    await this.flatten(this.exitIndex(plan, exitMs), "close");
    this.log("Flat for the day.");
  }

  /**
   * Journal the checks a stall made the bot miss, from minute k on, and
   * return the first minute that is still current.
   */
  private async skipMissed(plan: DayPlan, k: number, lastK: number): Promise<number> {
    const { settleMs, staleAfterMs, strategy } = this.settings;
    const now = this.deps.clock.now();
    const resume = Math.max(
      k + 1,
      Math.ceil((now - staleAfterMs - plan.openMs - settleMs) / 60_000),
    );
    const decisions: number[] = [];
    for (let j = k; j < resume && j <= lastK; j++) {
      if (isDecisionMinute(strategy, j)) decisions.push(j);
    }
    if (decisions.length || this.position !== 0) {
      const lateMs = now - (plan.openMs + k * 60_000 + settleMs);
      await this.emit("missed_checks", { from: k, to: resume - 1, lateMs, decisions });
      this.log(
        `Running ${Math.round(lateMs / 1000)} s late (was the computer asleep?). ` +
          `Skipped ${decisions.length} decision${decisions.length === 1 ? "" : "s"} rather than ` +
          "trade on old prices; carrying on from the current minute.",
      );
    }
    return resume;
  }

  private exitIndex(plan: DayPlan, ms: number): number {
    return Math.max(0, Math.floor((ms - plan.openMs) / 60_000));
  }

  /** Read the broker's position; journal it if it is not what the bot expected. */
  private async syncPosition(k: number): Promise<void> {
    const held = await this.deps.broker.position(this.symbol);
    const side = sign(held);
    if (side !== this.position) {
      await this.emit("position_changed", { k, expected: this.position, shares: held });
      this.log(
        `Position changed at the broker: now ${held} shares (a protective stop may have filled).`,
      );
      this.position = side;
      if (side === 0) this.entryPrice = null;
    }
  }

  private async checkLoss(k: number): Promise<void> {
    const account = await this.deps.broker.account();
    const loss = account.lastEquity - account.equity;
    if (loss >= this.lossLimit) {
      await this.emit("loss_limit", {
        k,
        equity: account.equity,
        lastEquity: account.lastEquity,
        loss,
      });
      throw new Halt(
        "halted",
        `down $${fmt(loss)} today, at or past the $${fmt(this.lossLimit)} daily loss limit`,
      );
    }
  }

  /** Today's bars through minute k − 1, waiting briefly for the latest one. */
  private async barsThrough(plan: DayPlan, k: number): Promise<Session | null> {
    const until = plan.openMs + k * 60_000;
    const deadline = until + this.settings.settleMs + this.settings.barWaitMs;
    for (;;) {
      if (this.deps.stopRequested()) throw new Halt("stopped", stopReason(this.deps));
      const raw = await this.deps.market.todayBars(this.symbol, this.day, until);
      const hasLatest = raw.some((bar) => bar.t === until - 60_000);
      if (hasLatest || this.deps.clock.now() >= deadline) {
        if (!hasLatest && raw.length) await this.emit("bar_missing", { k, bars: raw.length });
        return partialSession(this.day, raw, k);
      }
      await this.deps.clock.sleep(1_000);
    }
  }

  /** Move to `target` (−1, 0 or +1): cancel the resting stop, close, then open. */
  private async moveTo(target: -1 | 0 | 1, k: number, dayOpen: number): Promise<void> {
    const { broker } = this.deps;
    await broker.cancelOpenOrders(this.symbol);
    let held = await broker.position(this.symbol);
    if (held !== 0 && sign(held) !== target) {
      await this.order(k, "exit", held > 0 ? "sell" : "buy", Math.abs(held), true);
      held = 0;
      this.position = 0;
      this.entryPrice = null;
    }
    if (target === 0) return;
    if (held !== 0) {
      // Already on the target side (the broker moved first); restore the stop.
      this.position = target;
      await this.placeStop(k, target, Math.abs(held));
      return;
    }
    if (this.shares === null) {
      this.shares = sharesFor(this.equityStart ?? 0, this.plan?.leverage ?? 0, dayOpen);
      await this.emit("shares", { k, shares: this.shares, dayOpen });
    }
    if (this.shares <= 0) {
      await this.emit("no_entry", { k, reason: "position size rounds to zero shares" });
      return;
    }
    const fill = await this.order(k, "entry", target === 1 ? "buy" : "sell", this.shares, false);
    this.position = target;
    this.entryPrice = fill.price;
    await this.placeStop(k, target, fill.qty);
  }

  private async placeStop(k: number, side: 1 | -1, qty: number): Promise<void> {
    const pct = this.settings.strategy.protectiveStopPct;
    if (pct == null || this.entryPrice === null || qty <= 0) return;
    const stopPrice = stopPriceFor(side, this.entryPrice, pct);
    const state = await this.submit(k, "stop", {
      side: side === 1 ? "sell" : "buy",
      qty,
      type: "stop",
      stopPrice,
      essential: false,
    });
    this.log(`protective stop ${state.side} ${qty} at ${stopPrice.toFixed(2)}`);
  }

  /** Submit a market order and wait for it to fill. */
  private async order(
    k: number,
    purpose: string,
    side: "buy" | "sell",
    qty: number,
    essential: boolean,
  ): Promise<{ qty: number; price: number }> {
    if (this.deps.clock.now() >= this.closeMs()) {
      // A market order now would only fill at the next open.
      throw new Halt(
        "halted",
        `the market had closed by the time the ${purpose} order was due (was the computer asleep?)`,
      );
    }
    const state = await this.submit(k, purpose, { side, qty, type: "market", essential });
    const fill = await this.waitFill(state, purpose);
    await this.emit("fill", {
      k,
      purpose,
      side,
      qty: fill.qty,
      price: fill.price,
      filledAt: fill.at,
      orderId: state.id,
    });
    this.log(
      `${side.toUpperCase()} ${fill.qty} ${this.symbol} filled at ${fill.price.toFixed(2)} (${purpose})`,
    );
    return fill;
  }

  private async submit(
    k: number,
    purpose: string,
    order: {
      side: "buy" | "sell";
      qty: number;
      type: "market" | "stop";
      stopPrice?: number;
      essential: boolean;
    },
  ): Promise<OrderState> {
    if (!order.essential && this.orders >= this.settings.maxOrdersPerDay) {
      throw new Halt(
        "halted",
        `reached the cap of ${this.settings.maxOrdersPerDay} orders for the day`,
      );
    }
    this.sequence += 1;
    const clientOrderId = `aether-${this.day.date}-${this.sequence}-k${k}-${purpose}-${this.deps.runId}`;
    const state = await this.deps.broker.submitOrder({
      symbol: this.symbol,
      side: order.side,
      qty: order.qty,
      type: order.type,
      stopPrice: order.stopPrice,
      clientOrderId,
    });
    this.orders += 1;
    await this.emit("order", {
      k,
      purpose,
      side: order.side,
      qty: order.qty,
      orderType: order.type,
      stopPrice: order.stopPrice ?? null,
      clientOrderId,
      id: state.id,
      status: state.status,
    });
    return state;
  }

  private async waitFill(
    first: OrderState,
    purpose: string,
  ): Promise<{ qty: number; price: number; at: string | null }> {
    const { clock, broker } = this.deps;
    const deadline = clock.now() + this.settings.fillTimeoutMs;
    let state = first;
    for (;;) {
      if (state.status === "filled" && state.filledAvgPrice !== null) {
        return { qty: state.filledQty, price: state.filledAvgPrice, at: state.filledAt };
      }
      if (TERMINAL.has(state.status)) {
        throw new Halt("halted", `the ${purpose} order ended "${state.status}" without filling`);
      }
      if (clock.now() >= deadline) {
        await broker.cancelOpenOrders(this.symbol).catch(() => 0);
        throw new Halt(
          "halted",
          `the ${purpose} order did not fill within ${Math.round(this.settings.fillTimeoutMs / 1000)} s`,
        );
      }
      await clock.sleep(this.deps.pollMs ?? 500);
      state = await broker.order(state.id);
    }
  }

  /** Cancel resting orders and close whatever is held. */
  private async flatten(k: number, purpose: string): Promise<void> {
    await this.deps.broker.cancelOpenOrders(this.symbol);
    const held = await this.deps.broker.position(this.symbol);
    if (held !== 0) await this.order(k, purpose, held > 0 ? "sell" : "buy", Math.abs(held), true);
    this.position = 0;
    this.entryPrice = null;
  }

  private async closeLeftover(): Promise<void> {
    await this.deps.broker.cancelOpenOrders(this.symbol);
    const held = await this.deps.broker.position(this.symbol);
    if (held === 0) return;
    await this.emit("leftover", { shares: held });
    this.log(`Found ${held} ${this.symbol} shares from before; closing them first.`);
    await this.order(0, "leftover", held > 0 ? "sell" : "buy", Math.abs(held), true);
  }

  /** Best effort after a halt: never throws, says loudly if it could not flatten. */
  private async emergencyFlatten(): Promise<void> {
    const now = this.deps.clock.now();
    if (now < this.openMs()) return; // nothing can fill before the open
    if (now >= this.closeMs()) {
      await this.reportOpenAfterClose();
      return;
    }
    const plan = this.plan;
    const k = plan ? this.exitIndex(plan, now) : 0;
    try {
      await this.flatten(k, "flatten");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.emit("flatten_failed", { message }).catch(() => undefined);
      this.log(
        `COULD NOT CLOSE THE POSITION: ${message}. Check the Alpaca paper dashboard and close it there.`,
      );
    }
  }

  /** After the close nothing can be sold today: say what is still held. */
  private async reportOpenAfterClose(): Promise<void> {
    try {
      const held = await this.deps.broker.position(this.symbol);
      if (held === 0) return;
      await this.emit("open_overnight", { shares: held });
      this.log(
        `STILL HOLDING ${held} ${this.symbol} SHARES AFTER THE CLOSE. The bot closes them at the ` +
          "next open if it is running then; otherwise close them in the Alpaca paper dashboard.",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.emit("flatten_failed", { message }).catch(() => undefined);
      this.log(
        `Could not check the position after the close: ${message}. Check the Alpaca dashboard.`,
      );
    }
  }

  private async finish(outcome: DayOutcome, reason?: string): Promise<DaySummary> {
    let equityEnd: number | null = null;
    try {
      const fills = await this.deps.broker.fills(this.day.date, this.symbol);
      await this.emit("fills", { fills });
      const account = await this.deps.broker.account();
      equityEnd = account.equity;
      await this.emit("end", {
        outcome,
        reason: reason ?? null,
        orders: this.orders,
        equity: account.equity,
        lastEquity: account.lastEquity,
        pnl: account.equity - account.lastEquity,
      });
      this.log(
        `Day over (${outcome}). ${this.orders} orders, P&L $${fmt(account.equity - account.lastEquity)}.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.emit("end", {
        outcome,
        reason: reason ?? null,
        orders: this.orders,
        error: message,
      }).catch(() => undefined);
    }
    return {
      date: this.day.date,
      outcome,
      reason,
      orders: this.orders,
      equityStart: this.equityStart,
      equityEnd,
    };
  }
}

function describe(side: -1 | 0 | 1): string {
  return side === 1 ? "long" : side === -1 ? "short" : "flat";
}

function fmt(x: number): string {
  return x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Trade one day. Never throws for trading problems: they end the day instead. */
export function runDay(
  day: CalendarDay,
  settings: BotSettings,
  deps: RunnerDeps,
): Promise<DaySummary> {
  return new DayRunner(day, settings, deps).run();
}

/**
 * Trade every trading day until stopped: sleep until ten minutes before the
 * next open, run the day, repeat. `once` stops after one day.
 */
export async function runBot(
  settings: BotSettings,
  deps: RunnerDeps,
  options: { once?: boolean; maxDays?: number } = {},
): Promise<DaySummary[]> {
  const summaries: DaySummary[] = [];
  const { clock, market } = deps;
  while (!deps.stopRequested()) {
    const today = newYorkDate(clock.now());
    const days = await market.calendar(today, shiftDate(today, 10));
    const next = days.find((d) => {
      const open = newYorkMinuteToUtcMs(d.date, parseHm(d.open));
      const close = newYorkMinuteToUtcMs(d.date, parseHm(d.close));
      return d.date >= today && close - settings.exitLeadMs > clock.now() && close > open;
    });
    if (!next) {
      deps.log?.("No trading day in the next ten days; checking again in six hours.");
      if (!(await waitUntil(deps, clock.now() + 6 * 3_600_000))) break;
      continue;
    }
    const openMs = newYorkMinuteToUtcMs(next.date, parseHm(next.open));
    const closeMs = newYorkMinuteToUtcMs(next.date, parseHm(next.close));
    if (clock.now() < openMs - 10 * 60_000) {
      deps.log?.(
        `Next session ${next.date} opens at ${newYorkTime(openMs).slice(0, 5)} New York time; waiting.`,
      );
    }
    if (!(await waitUntil(deps, openMs - 10 * 60_000))) break;
    const summary = await runDay(next, settings, deps);
    summaries.push(summary);
    if (summary.outcome === "stopped" || options.once) break;
    if (options.maxDays !== undefined && summaries.length >= options.maxDays) break;
    if (!(await waitUntil(deps, closeMs + 60_000))) break;
  }
  return summaries;
}
