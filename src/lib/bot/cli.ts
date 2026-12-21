/**
 * Paper-trading bot command line. Run from the project root:
 *
 *   npm run bot -- run        trade the strategy on Alpaca's PAPER account (fake money) until stopped
 *   npm run bot -- status     account, position, and whether the bot or the kill switch is on
 *   npm run bot -- stop       kill switch: a running bot closes its position and exits
 *   npm run bot -- resume     turn the kill switch off again
 *   npm run bot -- flatten    close the position now
 *   npm run bot -- report     compare a day's trades with the backtest on the same day
 *
 * There is no live mode. Orders only ever go to paper-api.alpaca.markets.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { credentialsFromEnv, type AlpacaCredentials } from "../backtest/alpaca.ts";
import { PAPER_STRATEGY } from "../backtest/check.ts";
import type { Session, Sizing, StrategyParams } from "../backtest/types.ts";
import { AlpacaPaperBroker } from "./broker.ts";
import { historyNeeded } from "./day.ts";
import {
  botDir,
  FileJournal,
  journalDates,
  readJournal,
  saveBotReport,
  stopFile,
} from "./journal.ts";
import { AlpacaMarket, shiftDate } from "./market.ts";
import { reconcile, renderReconciliation, settingsFromJournal } from "./reconcile.ts";
import { newYorkDate, newYorkTime, runBot } from "./runner.ts";
import { describeSignal, handleStopSignals } from "./signals.ts";
import { DEFAULT_LIMITS, type BotSettings, type Clock } from "./types.ts";

const HELP = `Usage: npm run bot -- <command> [options]

Paper trading only: orders go to Alpaca's paper account (fake money). There is no live mode.

Commands
  run       Trade every market day until stopped (sleeps until 10 minutes before each open).
            Keep the computer awake from 9:20 to 16:00 New York time. Ctrl-C, closing the
            window or shutting down closes the position first
  status    Paper account, position, and whether the bot or the kill switch is on
  stop      Kill switch: a running bot closes its position within seconds and exits.
            It stays on (run refuses to start) until "resume"
  resume    Turn the kill switch off
  flatten   Cancel open orders and close the position now (market hours only)
  report    Compare a day's trades with the backtest on the same day. Run it at least
            15 minutes after the close (the free data plan delays the full tape)

Options for run
  --once                  Trade one day, then exit
  --symbol SPY            Symbol to trade (default SPY)
  --long-only             Never sell short
  --exit band_vwap        Exit rule: band_vwap or opposite_band
  --every 30              Minutes between decisions (default 30)
  --stop-check decision   decision (default) or minute: when the VWAP exit is checked
  --flatten 0             Leave this many minutes before the close (default 0: a minute before)
  --stop 3                Protective stop at the broker, in percent of the fill (default 3; 0 for none).
                          Test the same setting in the backtester with --stop 3
  --leverage 1            Fixed leverage (default 1, at most 4)
  --vol-target 2          Size to this daily volatility in percent instead (at most 4x)
  --capital 10000         Size as if the account held at most this much
  --max-daily-loss 3      Close everything and stop for the day after losing this percent (default 3)
  --max-orders 30         Stop for the day after this many orders (default 30)
  --feed iex              Today's prices: iex (free, real time) or sip (paid plan)

Options for report
  --date 2026-12-21       Trading day to report on (default: the latest one the bot traded)

Needs ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY in .env, from the PAPER account
(live keys are rejected by the paper API). Journals and reports go to .cache/bot/.`;

function parse() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      once: { type: "boolean", default: false },
      symbol: { type: "string", default: "SPY" },
      "long-only": { type: "boolean", default: false },
      exit: { type: "string", default: "band_vwap" },
      every: { type: "string", default: "30" },
      "stop-check": { type: "string", default: "decision" },
      flatten: { type: "string", default: "0" },
      stop: { type: "string", default: "3" },
      leverage: { type: "string", default: "1" },
      "vol-target": { type: "string" },
      capital: { type: "string" },
      "max-daily-loss": { type: "string", default: "3" },
      "max-orders": { type: "string", default: "30" },
      feed: { type: "string", default: "iex" },
      date: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  return { command: positionals[0] ?? "help", values };
}

type Values = ReturnType<typeof parse>["values"];

function numberIn(raw: string | undefined, name: string, min: number, max: number): number {
  const n = Number(raw);
  if (raw === undefined || !Number.isFinite(n) || n < min || n > max) {
    throw new Error(`--${name} must be a number from ${min} to ${max}`);
  }
  return n;
}

function settingsFrom(values: Values): BotSettings {
  const symbol = String(values.symbol).toUpperCase();
  if (!/^[A-Z][A-Z.]{0,9}$/.test(symbol)) throw new Error(`Bad symbol "${values.symbol}"`);
  const exit = String(values.exit);
  if (exit !== "band_vwap" && exit !== "opposite_band") {
    throw new Error("--exit must be band_vwap or opposite_band");
  }
  const stopCheck = String(values["stop-check"]);
  if (stopCheck !== "decision" && stopCheck !== "minute") {
    throw new Error("--stop-check must be decision or minute");
  }
  const every = numberIn(values.every, "every", 1, 120);
  if (!Number.isInteger(every)) throw new Error("--every must be a whole number of minutes");
  const stopPct = numberIn(values.stop, "stop", 0, 20);
  const strategy: StrategyParams = {
    ...PAPER_STRATEGY,
    exitRule: exit,
    stopCheck,
    allowShorts: !values["long-only"],
    decisionEveryMinutes: every,
    flattenMinutesBeforeClose: Math.round(numberIn(values.flatten, "flatten", 0, 120)),
    protectiveStopPct: stopPct > 0 ? stopPct / 100 : null,
  };
  const sizing: Sizing =
    values["vol-target"] !== undefined
      ? {
          kind: "volTarget",
          dailyTarget: numberIn(values["vol-target"], "vol-target", 0.1, 10) / 100,
          maxLeverage: 4,
          lookbackDays: 14,
        }
      : { kind: "fixed", leverage: numberIn(values.leverage, "leverage", 0.01, 4) };
  return {
    symbol,
    strategy,
    sizing,
    capital: values.capital === undefined ? null : numberIn(values.capital, "capital", 1, 1e9),
    ...DEFAULT_LIMITS,
    maxDailyLoss: numberIn(values["max-daily-loss"], "max-daily-loss", 0.1, 50) / 100,
    maxOrdersPerDay: Math.round(numberIn(values["max-orders"], "max-orders", 2, 500)),
  };
}

function credentials(): AlpacaCredentials {
  const creds = credentialsFromEnv(process.env);
  if (!creds) {
    throw new Error(
      "Set ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY in .env (keys from the Alpaca PAPER account).",
    );
  }
  return creds;
}

function money(x: number): string {
  const sign = x < 0 ? "-" : "";
  return `${sign}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function describeSettings(s: BotSettings): string {
  const st = s.strategy;
  const sizing =
    s.sizing.kind === "fixed"
      ? `${s.sizing.leverage}x leverage`
      : `sized to ${(s.sizing.dailyTarget * 100).toFixed(1)}% daily volatility (at most ${s.sizing.maxLeverage}x)`;
  return [
    `${s.symbol}, ${st.allowShorts ? "long and short" : "long only"}, decisions every ${st.decisionEveryMinutes} minutes, ` +
      `${st.exitRule === "band_vwap" ? "VWAP exit" : "opposite-band exit"} checked ${st.stopCheck === "minute" ? "every minute" : "at decision times"}.`,
    `${sizing}${s.capital !== null ? `, on at most ${money(s.capital)}` : ""}; ` +
      `${st.protectiveStopPct ? `${(st.protectiveStopPct * 100).toFixed(1)}% protective stop` : "no protective stop"}; ` +
      `stops for the day after losing ${(s.maxDailyLoss * 100).toFixed(1)}% or ${s.maxOrdersPerDay} orders.`,
  ].join("\n");
}

// ------------------------------------------------------------------ run lock

interface RunLock {
  pid: number;
  startedAt: string;
}

function lockFile(dir: string): string {
  return join(dir, "run.lock");
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function readLock(dir: string): Promise<RunLock | null> {
  try {
    const lock = JSON.parse(await readFile(lockFile(dir), "utf8")) as RunLock;
    return isAlive(lock.pid) ? lock : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ commands

async function commandRun(values: Values) {
  const settings = settingsFrom(values);
  const feed = String(values.feed);
  if (feed !== "iex" && feed !== "sip") throw new Error("--feed must be iex or sip");
  const creds = credentials();
  const dir = botDir();
  if (existsSync(stopFile(dir))) {
    throw new Error('The kill switch is on. Run "npm run bot -- resume" to turn it off first.');
  }
  const running = await readLock(dir);
  if (running) {
    throw new Error(
      `The bot is already running (process ${running.pid}, since ${running.startedAt}).`,
    );
  }

  const broker = new AlpacaPaperBroker(creds);
  const market = new AlpacaMarket(creds, feed);
  const account = await broker.account();
  if (account.blocked) throw new Error(`The paper account is blocked (${account.status}).`);
  if (settings.strategy.allowShorts && !account.shortingEnabled) {
    throw new Error(
      "Shorting is off on this paper account (Alpaca needs $2,000 of equity for it). Run with --long-only.",
    );
  }
  const brokerClock = await broker.clock();
  const offset = Number.isFinite(brokerClock.timestamp) ? brokerClock.timestamp - Date.now() : 0;
  if (Math.abs(offset) > 2_000) {
    console.log(
      `This computer's clock is ${(offset / 1000).toFixed(1)} s off Alpaca's; using Alpaca's.`,
    );
  }
  const clock: Clock = {
    now: () => Date.now() + offset,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };

  await mkdir(dir, { recursive: true });
  await writeFile(
    lockFile(dir),
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
  );
  // Ctrl-C, Ctrl-Break, closing the window and a system shutdown all close
  // the position before exiting.
  let stopReason: string | null = null;
  let windowGone = false;
  const say = (line: string) => {
    if (!windowGone) console.log(line);
  };
  // Writing to a window that is closing can fail; that must not stop the flatten.
  process.stdout.on("error", () => undefined);
  process.stderr.on("error", () => undefined);
  handleStopSignals(
    process,
    (signal) => {
      stopReason = describeSignal(signal);
      if (signal === "SIGHUP") {
        windowGone = true;
        return;
      }
      say(
        signal === "SIGTERM"
          ? "\nShutting down: closing any position first."
          : "\nStopping: closing any position first. Press Ctrl-C again to exit at once.",
      );
    },
    () => {
      say("\nExiting at once. CHECK THE ALPACA PAPER DASHBOARD for an open position.");
      process.exit(130);
    },
  );

  console.log(`PAPER TRADING (fake money). Account equity ${money(account.equity)}.`);
  console.log(describeSettings(settings));
  console.log(
    `Today's prices from the ${feed.toUpperCase()} feed. Stop with Ctrl-C or "npm run bot -- stop".\n`,
  );
  try {
    const summaries = await runBot(
      settings,
      {
        broker,
        market,
        clock,
        journal: new FileJournal(dir),
        runId: randomUUID().slice(0, 8),
        stopRequested: () =>
          stopReason ??
          (existsSync(stopFile(dir)) ? 'the kill switch ("npm run bot -- stop")' : false),
        log: say,
      },
      { once: Boolean(values.once) },
    );
    const last = summaries[summaries.length - 1];
    if (stopReason) {
      say(`Stopped (${stopReason}).`);
    } else if (existsSync(stopFile(dir))) {
      say('Stopped by the kill switch. It stays on until "npm run bot -- resume".');
    } else if (last) {
      say(`Finished after ${summaries.length} day(s); last day ${last.date}: ${last.outcome}.`);
    }
    if (last && last.orders > 0) {
      say('Compare with the backtest 15 minutes after the close: "npm run bot -- report".');
    }
  } finally {
    await rm(lockFile(dir), { force: true });
  }
}

async function commandStatus(values: Values) {
  const symbol = String(values.symbol).toUpperCase();
  const dir = botDir();
  const running = await readLock(dir);
  console.log(
    running
      ? `Bot: running (process ${running.pid}, since ${running.startedAt}).`
      : "Bot: not running.",
  );
  console.log(
    `Kill switch: ${existsSync(stopFile(dir)) ? 'ON (run "npm run bot -- resume" to turn it off)' : "off"}.`,
  );
  const broker = new AlpacaPaperBroker(credentials());
  const [account, clock, position] = await Promise.all([
    broker.account(),
    broker.clock(),
    broker.position(symbol),
  ]);
  console.log(
    `Paper account: equity ${money(account.equity)}, today ${money(account.equity - account.lastEquity)}` +
      `${account.shortingEnabled ? "" : ", shorting off"}${account.blocked ? ", BLOCKED" : ""}.`,
  );
  console.log(
    `Market: ${clock.isOpen ? "open" : "closed"} (${newYorkTime(clock.timestamp)} New York).`,
  );
  console.log(`Position in ${symbol}: ${position === 0 ? "none" : `${position} shares`}.`);
  const dates = await journalDates(dir);
  if (dates.length) {
    const events = await readJournal(dir, dates[dates.length - 1]);
    const end = [...events].reverse().find((e) => e.type === "end");
    console.log(
      `Last day traded: ${dates[dates.length - 1]}` +
        (end
          ? `, ${String(end.outcome)}${end.reason ? ` (${String(end.reason)})` : ""}.`
          : ", still going or cut short."),
    );
  }
}

async function commandStop() {
  const dir = botDir();
  await mkdir(dir, { recursive: true });
  await writeFile(stopFile(dir), `Stop requested at ${new Date().toISOString()}\n`);
  const running = await readLock(dir);
  console.log(
    running
      ? "Kill switch on. The running bot will close its position and exit within a few seconds."
      : "Kill switch on. The bot is not running; it will refuse to start until you resume.",
  );
  console.log('Turn it off with "npm run bot -- resume".');
}

async function commandResume() {
  await rm(stopFile(botDir()), { force: true });
  console.log("Kill switch off.");
}

async function commandFlatten(values: Values) {
  const symbol = String(values.symbol).toUpperCase();
  const broker = new AlpacaPaperBroker(credentials());
  const clock = await broker.clock();
  if (!clock.isOpen) {
    throw new Error(
      "The market is closed, so a market order would not fill now. Nothing was sent.",
    );
  }
  const cancelled = await broker.cancelOpenOrders(symbol);
  const held = await broker.position(symbol);
  if (held === 0) {
    console.log(
      `No ${symbol} position.${cancelled ? ` Cancelled ${cancelled} open order(s).` : ""}`,
    );
    return;
  }
  const date = newYorkDate(clock.timestamp);
  const order = await broker.submitOrder({
    symbol,
    side: held > 0 ? "sell" : "buy",
    qty: Math.abs(held),
    type: "market",
    clientOrderId: `aether-${date}-manual-flatten-${randomUUID().slice(0, 8)}`,
  });
  const journal = new FileJournal(botDir());
  await journal.append(date, {
    type: "order",
    at: new Date().toISOString(),
    purpose: "manual",
    side: order.side,
    qty: order.qty,
    orderType: "market",
    id: order.id,
    clientOrderId: order.clientOrderId,
  });
  let state = order;
  for (let i = 0; i < 60 && state.status !== "filled"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    state = await broker.order(order.id);
  }
  if (state.status !== "filled" || state.filledAvgPrice === null) {
    throw new Error(`The closing order is "${state.status}". Check the Alpaca paper dashboard.`);
  }
  await journal.append(date, {
    type: "fill",
    at: new Date().toISOString(),
    purpose: "manual",
    side: state.side,
    qty: state.filledQty,
    price: state.filledAvgPrice,
    orderId: state.id,
  });
  console.log(`Closed ${Math.abs(held)} ${symbol} at ${state.filledAvgPrice.toFixed(2)}.`);
  if (await readLock(botDir())) {
    console.log(
      'The bot is still running and may trade again at its next check. Use "stop" to end it.',
    );
  }
}

async function commandReport(values: Values) {
  const dir = botDir();
  const dates = await journalDates(dir);
  const date = values.date ?? dates[dates.length - 1];
  if (!date) throw new Error("The bot has not traded yet: no journal in .cache/bot/journal.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("--date must be YYYY-MM-DD");
  const journal = await readJournal(dir, date);
  const settings = settingsFromJournal(journal);
  if (!settings) throw new Error(`No bot journal with settings for ${date}.`);
  const creds = credentials();
  const market = new AlpacaMarket(creds, "sip");
  const broker = new AlpacaPaperBroker(creds);
  let sessions: Session[];
  try {
    sessions = await market.history(
      settings.symbol,
      shiftDate(date, 1),
      historyNeeded(settings.strategy, settings.sizing) + 6,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not load the day's full-tape bars (${message}). The free plan only serves them 15 minutes after the fact; try again later.`,
    );
  }
  const brokerFills = await broker.fills(date, settings.symbol);
  const result = reconcile({ date, ...settings, sessions, brokerFills, journal });
  const session = sessions.find((s) => s.date === date);
  const markdown = renderReconciliation(result, session?.openMinute);
  const file = await saveBotReport(dir, date, markdown);
  console.log(markdown);
  console.log(`Saved to ${file}`);
}

async function main() {
  const { command, values } = parse();
  if (values.help || command === "help") {
    console.log(HELP);
    return;
  }
  if (command === "run") return commandRun(values);
  if (command === "status") return commandStatus(values);
  if (command === "stop") return commandStop();
  if (command === "resume") return commandResume();
  if (command === "flatten") return commandFlatten(values);
  if (command === "report") return commandReport(values);
  console.error(`Unknown command "${command}".\n\n${HELP}`);
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
