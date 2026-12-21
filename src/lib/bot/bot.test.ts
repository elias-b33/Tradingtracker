import { describe, expect, it } from "vitest";
import { PAPER_STRATEGY } from "../backtest/check.ts";
import { runBacktest } from "../backtest/engine.ts";
import { newYorkMinuteToUtcMs } from "../backtest/sessions.ts";
import { randomWalkSessions } from "../backtest/synthetic.ts";
import type { CostModel, Session, Sizing, StrategyParams } from "../backtest/types.ts";
import { FakeBroker, FakeClock, FakeMarket } from "./fakes.ts";
import { MemoryJournal } from "./journal.ts";
import { reconcile, tradesFromFills } from "./reconcile.ts";
import { runBot, type DaySummary, type RunnerDeps } from "./runner.ts";
import { DEFAULT_LIMITS, type BotSettings } from "./types.ts";

const ZERO: CostModel = {
  commissionPerShare: 0,
  halfSpreadPerShare: 0,
  slippagePerShare: 0,
  secFeeRate: 0,
  tafPerShare: 0,
  tafMaxPerTrade: 0,
};

const SIZING: Sizing = { kind: "fixed", leverage: 1 };
// Spans the March 2016 daylight-saving change, so New York times are tested too.
const SESSIONS = randomWalkSessions({ days: 70, seed: 11 });
const FIRST_BOT_DAY = 20;

interface Harness {
  sessions: Session[];
  clock: FakeClock;
  market: FakeMarket;
  broker: FakeBroker;
  journal: MemoryJournal;
  deps: RunnerDeps;
  settings: BotSettings;
  logs: string[];
}

function harness(
  strategy: Partial<StrategyParams> = {},
  limits: Partial<BotSettings> = {},
  stopAtMs: number | null = null,
): Harness {
  const sessions = SESSIONS;
  const clock = new FakeClock(newYorkMinuteToUtcMs(sessions[FIRST_BOT_DAY].date, 8 * 60));
  const market = new FakeMarket(sessions, clock);
  const broker = new FakeBroker(sessions, clock);
  const journal = new MemoryJournal();
  const logs: string[] = [];
  const deps: RunnerDeps = {
    broker,
    market,
    clock,
    journal,
    runId: "test",
    pollMs: 100,
    stopRequested: () =>
      stopAtMs !== null && clock.now() >= stopAtMs ? "the bot's window was closed" : false,
    log: (line) => logs.push(line),
  };
  const settings: BotSettings = {
    symbol: "SPY",
    strategy: { ...PAPER_STRATEGY, ...strategy },
    sizing: SIZING,
    capital: null,
    ...DEFAULT_LIMITS,
    maxDailyLoss: 1,
    maxOrdersPerDay: 100,
    ...limits,
  };
  return { sessions, clock, market, broker, journal, deps, settings, logs };
}

function openMsOf(session: Session): number {
  return newYorkMinuteToUtcMs(session.date, session.openMinute);
}

/** Every bot trade must be the backtest's trade: same side, minute and price. */
async function expectSameTrades(h: Harness, summaries: DaySummary[], stopTolerance = 0) {
  const engine = runBacktest(h.sessions, {
    strategy: h.settings.strategy,
    sizing: SIZING,
    costs: ZERO,
    costMultiplier: 0,
    startingEquity: 100_000,
  });
  let total = 0;
  for (const summary of summaries) {
    const session = h.sessions.find((s) => s.date === summary.date)!;
    const bot = tradesFromFills(await h.broker.fills(summary.date), openMsOf(session));
    const backtest = engine.trades.filter((t) => t.date === summary.date);
    expect(bot.map((t) => [t.side, t.entryIndex])).toEqual(
      backtest.map((t) => [t.side, t.entryIndex]),
    );
    backtest.forEach((bt, i) => {
      const trade = bot[i];
      expect(trade.entryPrice).toBeCloseTo(bt.entryPrice, 9);
      expect(trade.exitIndex).toBe(bt.exitIndex);
      if (bt.exitReason === "close" && bt.exitIndex === session.bars.length - 1) {
        // Held to the bell: the bot leaves a minute early, at the open of the last bar.
        expect(trade.exitPrice).toBeCloseTo(session.bars[session.bars.length - 1].o, 9);
      } else if (bt.exitReason === "stop") {
        expect(Math.abs((trade.exitPrice ?? 0) - bt.exitPrice)).toBeLessThanOrEqual(
          stopTolerance + 1e-9,
        );
      } else {
        expect(trade.exitPrice).toBeCloseTo(bt.exitPrice, 9);
      }
    });
    total += backtest.length;
  }
  return { total, engine };
}

describe("paper bot against the backtest engine", () => {
  it("makes exactly the backtest's trades with half-hourly decisions", async () => {
    const h = harness();
    const summaries = await runBot(h.settings, h.deps, { maxDays: 40 });
    expect(summaries).toHaveLength(40);
    expect(summaries.every((s) => s.outcome === "done")).toBe(true);
    const { total } = await expectSameTrades(h, summaries);
    expect(total).toBeGreaterThan(10);
    expect(await h.broker.position()).toBe(0);
  });

  it("matches the minute-by-minute exit reading too", async () => {
    const h = harness({ stopCheck: "minute" });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 30 });
    const { total, engine } = await expectSameTrades(h, summaries);
    expect(total).toBeGreaterThan(10);
    expect(engine.trades.some((t) => t.exitReason === "trail")).toBe(true);
  });

  it("matches with a protective stop at the broker, to the cent", async () => {
    const h = harness({ protectiveStopPct: 0.002 });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 30 });
    const { engine } = await expectSameTrades(h, summaries, 0.01);
    const stops = engine.trades.filter(
      (t) => t.exitReason === "stop" && summaries.some((s) => s.date === t.date),
    );
    expect(stops.length).toBeGreaterThan(0);
    const events = summaries.flatMap((s) => h.journal.all(s.date));
    expect(events.some((e) => e.type === "position_changed")).toBe(true);
    const stopOrders = h.broker.submitted.filter((o) => o.type === "stop");
    expect(stopOrders.length).toBeGreaterThan(0);
    expect(stopOrders.every((o) => Number.isInteger(Math.round((o.stopPrice ?? 0) * 100)))).toBe(
      true,
    );
  });

  it("matches when the rules leave before the close", async () => {
    const h = harness({ flattenMinutesBeforeClose: 30 });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 25 });
    const { engine } = await expectSameTrades(h, summaries);
    const closes = engine.trades.filter(
      (t) => t.exitReason === "close" && summaries.some((s) => s.date === t.date),
    );
    expect(closes.length).toBeGreaterThan(0);
    expect(closes.every((t) => t.exitIndex === 360)).toBe(true);
  });

  it("matches long-only trading", async () => {
    const h = harness({ allowShorts: false });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 25 });
    await expectSameTrades(h, summaries);
    expect(h.broker.submitted.filter((o) => o.side === "sell").length).toBe(
      h.broker.submitted.filter((o) => o.side === "buy").length,
    );
  });

  it("the daily report agrees with itself when nothing went wrong", async () => {
    const h = harness();
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });
    const traded = summaries.find((s) => s.orders > 0)!;
    const index = h.sessions.findIndex((s) => s.date === traded.date);
    const report = reconcile({
      date: traded.date,
      symbol: "SPY",
      strategy: h.settings.strategy,
      sizing: h.settings.sizing,
      sessions: h.sessions.slice(0, index + 1),
      brokerFills: await h.broker.fills(traded.date),
      journal: h.journal.all(traded.date),
    });
    expect(report.botOnly).toEqual([]);
    expect(report.backtestOnly).toEqual([]);
    expect(report.pairs.length).toBeGreaterThan(0);
    for (const pair of report.pairs) {
      expect(pair.entrySlip).toBeCloseTo(0, 9);
    }
    expect(report.fillCheck.unknown).toEqual([]);
    expect(report.fillCheck.missing).toEqual([]);
    expect(report.fillCheck.bought).toBe(report.fillCheck.sold);
    expect(report.outcome).toBe("done");
  });
});

describe("paper bot safety limits", () => {
  it("halts for the day at the loss limit and ends flat", async () => {
    const h = harness({}, { maxDailyLoss: 0.00001 });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 30 });
    const halted = summaries.filter((s) => s.outcome === "halted");
    expect(halted.length).toBeGreaterThan(0);
    for (const day of halted) {
      const events = h.journal.all(day.date);
      expect(events.some((e) => e.type === "loss_limit")).toBe(true);
      const fills = await h.broker.fills(day.date);
      const net = fills.reduce((s, f) => s + (f.side === "buy" ? f.qty : -f.qty), 0);
      expect(net).toBe(0);
      // Nothing is opened after the halt.
      const haltAt = events.findIndex((e) => e.type === "halt");
      expect(events.slice(haltAt).some((e) => e.type === "order" && e.purpose === "entry")).toBe(
        false,
      );
    }
    expect(await h.broker.position()).toBe(0);
  });

  it("stops on the kill switch: flattens, ends the run", async () => {
    // Find a day with a trade, and pull the switch while it is held.
    const probe = harness();
    const probeDays = await runBot(probe.settings, probe.deps, { maxDays: 15 });
    const traded = probeDays.find((s) => s.orders > 0)!;
    const entry = probe.journal
      .all(traded.date)
      .find((e) => e.type === "fill" && e.purpose === "entry")!;
    const stopAt = Date.parse(entry.at) + 60_000;

    const h = harness({}, {}, stopAt);
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });
    const last = summaries[summaries.length - 1];
    expect(last.date).toBe(traded.date);
    expect(last.outcome).toBe("stopped");
    const stopped = h.journal.all(last.date).find((e) => e.type === "stopped");
    expect(stopped?.reason).toBe("the bot's window was closed");
    expect(await h.broker.position()).toBe(0);
    const flatten = h.journal
      .all(last.date)
      .find((e) => e.type === "fill" && e.purpose === "flatten");
    expect(flatten).toBeDefined();
    expect(Date.parse(flatten!.at)).toBeLessThan(stopAt + 2_000);
  });

  it("stops trading at the order cap but still closes the position", async () => {
    const h = harness({}, { maxOrdersPerDay: 1 });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 30 });
    const capped = summaries.filter((s) => s.reason?.includes("cap"));
    expect(capped.length).toBeGreaterThan(0);
    for (const day of summaries) {
      const entries = h.journal
        .all(day.date)
        .filter((e) => e.type === "order" && e.purpose === "entry");
      expect(entries.length).toBeLessThanOrEqual(1);
    }
    expect(await h.broker.position()).toBe(0);
  });

  it("closes a position left over from an earlier run at the open", async () => {
    const h = harness();
    h.broker.seedPosition(25, h.sessions[FIRST_BOT_DAY - 1].bars[389].c);
    const summaries = await runBot(h.settings, h.deps, { maxDays: 1 });
    const events = h.journal.all(summaries[0].date);
    expect(events.some((e) => e.type === "leftover" && e.shares === 25)).toBe(true);
    const fill = events.find((e) => e.type === "fill" && e.purpose === "leftover")!;
    expect(fill.k).toBe(0);
    expect(fill.side).toBe("sell");
    expect(await h.broker.position()).toBe(0);
  });

  it("refuses to short on an account that cannot", async () => {
    const h = harness();
    h.broker.shortingEnabled = false;
    const summaries = await runBot(h.settings, h.deps, { maxDays: 1 });
    expect(summaries[0].outcome).toBe("halted");
    expect(summaries[0].reason).toMatch(/long-only/);
    expect(h.broker.submitted).toEqual([]);
  });

  it("gives up on an order that does not fill and halts flat", async () => {
    const probe = harness();
    const probeDays = await runBot(probe.settings, probe.deps, { maxDays: 15 });
    const traded = probeDays.find((s) => s.orders > 0)!;
    const entry = probe.journal
      .all(traded.date)
      .find((e) => e.type === "fill" && e.purpose === "entry")!;

    const h = harness();
    h.broker.stuckMinutes.add(`${traded.date}:${String(entry.k)}`);
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });
    const day = summaries.find((s) => s.date === traded.date)!;
    expect(day.outcome).toBe("halted");
    expect(day.reason).toMatch(/did not fill/);
    expect(await h.broker.position()).toBe(0);
    // The run carries on the next day.
    expect(summaries[summaries.length - 1].date > traded.date).toBe(true);
  });

  it("waits briefly for a late bar, then fills the gap like the backtest", async () => {
    const h = harness();
    const date = h.sessions[FIRST_BOT_DAY].date;
    h.market.missing.set(date, new Set([29]));
    await runBot(h.settings, h.deps, { maxDays: 1 });
    const missing = h.journal.all(date).find((e) => e.type === "bar_missing");
    expect(missing?.k).toBe(30);
  });

  it("skips a day without enough history but still checks for leftovers", async () => {
    const sessions = SESSIONS.slice(0, 30);
    const clock = new FakeClock(newYorkMinuteToUtcMs(sessions[5].date, 8 * 60));
    const broker = new FakeBroker(sessions, clock);
    const journal = new MemoryJournal();
    const deps: RunnerDeps = {
      broker,
      market: new FakeMarket(sessions, clock),
      clock,
      journal,
      runId: "t",
      stopRequested: () => false,
    };
    const settings: BotSettings = {
      symbol: "SPY",
      strategy: PAPER_STRATEGY,
      sizing: SIZING,
      capital: null,
      ...DEFAULT_LIMITS,
    };
    const summaries = await runBot(settings, deps, { maxDays: 1 });
    expect(summaries[0].outcome).toBe("skipped");
    expect(summaries[0].reason).toMatch(/history/);
  });

  it("sizes from the smaller of the capital setting and the account", async () => {
    const h = harness({}, { capital: 10_000 });
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });
    const traded = summaries.find((s) => s.orders > 0)!;
    const shares = h.journal.all(traded.date).find((e) => e.type === "shares")!;
    expect(shares.shares).toBe(Math.floor(10_000 / Number(shares.dayOpen)));
    expect(traded.equityStart).toBe(10_000);
  });
});

/** The first day the default bot trades, with its first entry's decision minute. */
async function firstEntry() {
  const probe = harness();
  const days = await runBot(probe.settings, probe.deps, { maxDays: 15 });
  const day = days.find((s) => s.orders > 0)!;
  const entry = probe.journal
    .all(day.date)
    .find((e) => e.type === "fill" && e.purpose === "entry")!;
  const session = probe.sessions.find((s) => s.date === day.date)!;
  return { date: day.date, k: Number(entry.k), openMs: openMsOf(session), days };
}

describe("paper bot after a stall (the computer slept)", () => {
  it("skips the checks it missed instead of trading on old prices", async () => {
    const { date, k, openMs } = await firstEntry();
    const h = harness();
    // Asleep from five minutes before the entry decision until seven after it.
    h.clock.stallAt(openMs + (k - 5) * 60_000, 12 * 60_000);
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });

    const events = h.journal.all(date);
    const missed = events.find((e) => e.type === "missed_checks");
    expect(missed).toBeDefined();
    expect(missed!.decisions).toContain(k);
    expect(events.some((e) => e.type === "order" && e.k === k)).toBe(false);
    // Every order went in within seconds of the minute it was decided for.
    for (const day of summaries) {
      const session = h.sessions.find((s) => s.date === day.date)!;
      for (const e of h.journal.all(day.date)) {
        if (e.type !== "order" || e.purpose === "leftover") continue;
        const due = openMsOf(session) + Number(e.k) * 60_000;
        expect(Date.parse(e.at) - due).toBeLessThan(30_000);
      }
    }
    expect(await h.broker.position()).toBe(0);
  });

  it("says so when it wakes after the close still holding, and closes at the next open", async () => {
    const probe = harness();
    const probeDays = await runBot(probe.settings, probe.deps, { maxDays: 20 });
    const heldToClose = probeDays.find((s) =>
      probe.journal.all(s.date).some((e) => e.type === "fill" && e.purpose === "close"),
    )!;
    const index = probeDays.indexOf(heldToClose);
    const session = probe.sessions.find((s) => s.date === heldToClose.date)!;
    const closeMs = openMsOf(session) + session.bars.length * 60_000;

    const h = harness();
    h.clock.stallAt(closeMs - 5 * 60_000, 25 * 60_000);
    const summaries = await runBot(h.settings, h.deps, { maxDays: index + 2 });
    const day = summaries[index];
    expect(day.date).toBe(heldToClose.date);
    expect(day.outcome).toBe("halted");
    expect(day.reason).toMatch(/closed/);
    const events = h.journal.all(day.date);
    expect(events.some((e) => e.type === "open_overnight")).toBe(true);
    expect(events.filter((e) => e.type === "order").every((e) => Date.parse(e.at) < closeMs)).toBe(
      true,
    );

    const next = h.journal.all(summaries[index + 1].date);
    expect(next.some((e) => e.type === "leftover")).toBe(true);
    expect(next.find((e) => e.type === "fill" && e.purpose === "leftover")?.k).toBe(0);
    expect(await h.broker.position()).toBe(0);
  });

  it("stops while waiting for a late bar without opening a position", async () => {
    const { date, k, openMs } = await firstEntry();
    const stopAt = openMs + k * 60_000 + 4_000; // inside the wait for bar k − 1
    const h = harness({}, {}, stopAt);
    h.market.missing.set(date, new Set([k - 1]));
    const summaries = await runBot(h.settings, h.deps, { maxDays: 15 });
    const last = summaries[summaries.length - 1];
    expect(last.date).toBe(date);
    expect(last.outcome).toBe("stopped");
    expect(h.journal.all(date).some((e) => e.type === "order")).toBe(false);
    expect(await h.broker.position()).toBe(0);
  });
});
