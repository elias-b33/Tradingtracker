/**
 * Stage-1 backtester command line. Run from the project root:
 *
 *   npm run backtest -- fetch      download SPY minute bars + calendar (needs Alpaca keys in .env)
 *   npm run backtest -- replicate  run the paper's exact settings and compare with its published years
 *   npm run backtest -- check      walk-forward test, cost sweep and go/no-go gate
 *   npm run backtest -- holdout    the one-time test on the untouched final year
 *   npm run backtest -- demo       the same check on random data (should FAIL)
 *
 * This only reads market data. It never places orders.
 */
import { parseArgs } from "node:util";
import { credentialsFromEnv, fetchCalendar, fetchMinuteBars } from "./alpaca.ts";
import {
  ALPACA_SPY_COSTS,
  PAPER_STRATEGY,
  runCheck,
  holdoutStartFor,
  runHoldout,
  splitAt,
  type CheckOptions,
} from "./check.ts";
import { renderCheck, renderHoldout, renderReplication } from "./report.ts";
import { runReplication } from "./replicate.ts";
import { buildSessions, newYorkMinuteToUtcMs, parseHm, type RawBar } from "./sessions.ts";
import {
  appendTrials,
  cacheDir,
  listMonths,
  loadCalendar,
  loadHoldoutLock,
  loadHoldoutUses,
  loadMonth,
  loadTrials,
  recordHoldoutUse,
  saveCalendar,
  saveHoldoutLock,
  saveMonth,
  saveReport,
  trialKey,
} from "./store.ts";
import { randomWalkSessions } from "./synthetic.ts";
import type { CalendarDay, Session, Sizing, StrategyParams } from "./types.ts";

const HELP = `Usage: npm run backtest -- <command> [options]

Commands
  fetch     Download 1-minute SIP bars and the NYSE calendar from Alpaca into .cache/backtest
  replicate Run the paper's exact settings (SPY only), with the VWAP stop checked both ways the
            paper allows, and compare with its published yearly returns
  check     Walk-forward test with cost sweep, Deflated Sharpe and the go/no-go gate
  holdout   Run the frozen strategy once on the untouched holdout (needs --yes)
  demo      Run "check" on random-walk data; the correct outcome is FAIL

Options
  --symbol SPY            Symbol to test (default SPY)
  --from 2016-01-01       First date to download (default 2016-01-01)
  --holdout-months 12     Months kept aside for the holdout (default 12). Set by the first
                          replicate/check/holdout run, then locked to that start date
  --min-train-years 2     Years of history before the first walk-forward test year (default 2)
  --long-only             Never sell short
  --exit band_vwap        Exit rule: band_vwap (paper's improved stop) or opposite_band
  --every 30              Minutes between decisions (default 30)
  --stop-check decision   When the VWAP stop is checked: decision (only at decision times,
                          default) or minute (every minute; exits only, fills next minute)
  --flatten 0             Exit this many minutes before the close (default 0, at the close)
  --stop 1                Protective stop at the broker, in percent (default none)
  --leverage 1            Fixed leverage (default 1)
  --vol-target 2          Size to this daily volatility in percent instead (max 4x)
  --equity 100000         Starting equity for the simulation
  --yes                   Confirm the one-time holdout run

Needs ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY (paper or live keys) in .env for "fetch".
Every rule or sizing change you try is logged and counted against the Deflated Sharpe.`;

function parse() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      symbol: { type: "string", default: "SPY" },
      from: { type: "string", default: "2016-01-01" },
      "holdout-months": { type: "string" },
      "min-train-years": { type: "string", default: "2" },
      "long-only": { type: "boolean", default: false },
      exit: { type: "string", default: "band_vwap" },
      every: { type: "string", default: "30" },
      "stop-check": { type: "string", default: "decision" },
      flatten: { type: "string", default: "0" },
      stop: { type: "string" },
      leverage: { type: "string", default: "1" },
      "vol-target": { type: "string" },
      equity: { type: "string", default: "100000" },
      yes: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  return { command: positionals[0] ?? "help", values };
}

type Values = ReturnType<typeof parse>["values"];

function positiveNumber(raw: string | undefined, name: string, fallback?: number): number {
  if (raw === undefined) {
    if (fallback === undefined) throw new Error(`--${name} is required`);
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a non-negative number`);
  return n;
}

function optionsFrom(values: Values): CheckOptions {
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
  const every = positiveNumber(values.every, "every");
  if (!Number.isInteger(every) || every < 1 || every > 120)
    throw new Error("--every must be 1 to 120");
  const strategy: StrategyParams = {
    ...PAPER_STRATEGY,
    exitRule: exit,
    allowShorts: !values["long-only"],
    decisionEveryMinutes: every,
    stopCheck,
    flattenMinutesBeforeClose: Math.round(positiveNumber(values.flatten, "flatten")),
    protectiveStopPct: values.stop === undefined ? null : positiveNumber(values.stop, "stop") / 100,
  };
  const sizing: Sizing =
    values["vol-target"] !== undefined
      ? {
          kind: "volTarget",
          dailyTarget: positiveNumber(values["vol-target"], "vol-target") / 100,
          maxLeverage: 4,
          lookbackDays: 14,
        }
      : { kind: "fixed", leverage: positiveNumber(values.leverage, "leverage") };
  return {
    symbol,
    strategy,
    sizing,
    costs: ALPACA_SPY_COSTS,
    startingEquity: positiveNumber(values.equity, "equity"),
    holdoutMonths: Math.round(positiveNumber(values["holdout-months"], "holdout-months", 12)),
    minTrainYears: Math.round(positiveNumber(values["min-train-years"], "min-train-years")),
  };
}

function newYorkToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Keep only bars inside a regular session, to keep the cache small. */
function regularHoursOnly(days: readonly CalendarDay[], bars: readonly RawBar[]): RawBar[] {
  const windows = days.map((d) => {
    const start = newYorkMinuteToUtcMs(d.date, parseHm(d.open));
    return [start, start + (parseHm(d.close) - parseHm(d.open)) * 60_000] as const;
  });
  return bars.filter((bar) => windows.some(([start, end]) => bar.t >= start && bar.t < end));
}

async function commandFetch(values: Values) {
  const symbol = String(values.symbol).toUpperCase();
  const from = String(values.from);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("--from must be YYYY-MM-DD");
  const creds = credentialsFromEnv(process.env);
  if (!creds) {
    throw new Error(
      "Set ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY in .env (free paper-trading keys work).",
    );
  }
  const dir = cacheDir();
  const today = newYorkToday();
  console.log(`Fetching the NYSE calendar ${from} to ${today}...`);
  const calendar = await fetchCalendar(creds, from, today);
  await saveCalendar(dir, {
    fetchedAt: new Date().toISOString(),
    start: from,
    end: today,
    days: calendar,
  });

  const now = Date.now();
  let downloaded = 0;
  for (const month of monthsBetween(from.slice(0, 7), today.slice(0, 7))) {
    const cached = await loadMonth(dir, symbol, month);
    if (cached?.complete) continue;
    const [y, m] = month.split("-").map(Number);
    const startMs = Date.UTC(y, m - 1, 1);
    const monthEndMs = Date.UTC(y, m, 1);
    // The free plan serves consolidated (SIP) bars once they are 15+ minutes old.
    const endMs = Math.min(monthEndMs, now - 20 * 60_000);
    if (startMs >= endMs) continue;
    const raw = await fetchMinuteBars(
      creds,
      symbol,
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString(),
    );
    const days = calendar.filter((d) => d.date.startsWith(month));
    const bars = regularHoursOnly(days, raw);
    const complete = monthEndMs <= now - 24 * 60 * 60_000;
    await saveMonth(dir, symbol, month, bars, complete);
    downloaded += 1;
    console.log(
      `  ${symbol} ${month}: ${bars.length.toLocaleString()} regular-hours bars${complete ? "" : " (month still in progress)"}`,
    );
  }
  console.log(downloaded ? `Done. Data is in ${dir}` : "Everything was already downloaded.");
}

async function loadSessions(symbol: string): Promise<{ sessions: Session[]; note: string }> {
  const dir = cacheDir();
  const calendar = await loadCalendar(dir);
  const months = await listMonths(dir, symbol);
  if (!calendar || !months.length) {
    throw new Error(`No cached data for ${symbol}. Run "npm run backtest -- fetch" first.`);
  }
  const bars: RawBar[] = [];
  for (const month of months) bars.push(...((await loadMonth(dir, symbol, month))?.bars ?? []));
  const today = newYorkToday();
  const firstMonth = months[0];
  const days = calendar.days.filter((d) => d.date < today && d.date >= `${firstMonth}-01`);
  const { sessions, skipped } = buildSessions(days, bars);
  const filled = sessions.reduce((sum, s) => sum + s.filledMinutes, 0);
  const total = sessions.reduce((sum, s) => sum + s.bars.length, 0);
  const note =
    `Data: ${symbol} 1-minute consolidated (SIP) bars from Alpaca, split-adjusted, regular hours; ` +
    `${sessions.length} sessions from ${sessions[0]?.date ?? "?"} to ${sessions[sessions.length - 1]?.date ?? "?"}; ` +
    `${skipped.length} day(s) skipped for missing data; ${total ? ((filled / total) * 100).toFixed(2) : "0"}% of minutes forward-filled.`;
  if (skipped.length) {
    console.warn(
      `Skipped ${skipped.length} day(s): ${skipped
        .slice(0, 5)
        .map((s) => `${s.date} (${s.reason})`)
        .join("; ")}${skipped.length > 5 ? "; ..." : ""}`,
    );
  }
  return { sessions, note };
}

/**
 * Fix the holdout's start date the first time real data is split, and use
 * the saved date on every later run.
 */
async function applyHoldoutLock(
  dir: string,
  options: CheckOptions,
  values: Values,
  sessions: readonly Session[],
): Promise<{ options: CheckOptions; note: string }> {
  const requested = values["holdout-months"] === undefined ? undefined : options.holdoutMonths;
  let lock = await loadHoldoutLock(dir, options.symbol);
  const chosen = holdoutStartFor(sessions, lock, requested);
  if (!lock) {
    lock = await saveHoldoutLock(dir, {
      symbol: options.symbol,
      start: chosen.start,
      months: chosen.months,
      lockedAt: new Date().toISOString(),
    });
    console.log(
      `Holdout locked: ${lock.start} onward stays set aside on every later run, whatever --holdout-months says.`,
    );
  }
  return {
    options: { ...options, holdoutMonths: lock.months, holdoutStart: lock.start },
    note: `Holdout start locked to ${lock.start} on ${lock.lockedAt.slice(0, 10)}.`,
  };
}

async function commandReplicate(values: Values) {
  const options = optionsFrom(values);
  if (options.symbol !== "SPY") throw new Error("The paper's published results are for SPY only.");
  const dir = cacheDir();
  const loaded = await loadSessions(options.symbol);
  const { sessions } = loaded;
  const locked = await applyHoldoutLock(dir, options, values, sessions);
  const note = `${loaded.note} ${locked.note}`;
  const { inSample, holdout } = splitAt(sessions, locked.options.holdoutStart!);
  if (!inSample.length) throw new Error("No in-sample sessions left after the holdout.");
  console.log(`Running the paper's settings two ways on ${inSample.length} sessions...`);
  const outcome = runReplication(inSample);
  await appendTrials(
    dir,
    outcome.variants.map((v) => ({
      at: new Date().toISOString(),
      symbol: options.symbol,
      key: trialKey(options.symbol, v.strategy, v.sizing),
      label: `${v.label}, paper sizing`,
      dailySharpe: v.dailySharpe,
      days: v.summary.days,
    })),
  );
  const markdown = renderReplication(outcome, {
    dataNote: note,
    holdoutNote: holdout.length
      ? `${holdout[0].date} to ${holdout[holdout.length - 1].date}`
      : "none",
  });
  console.log("\n" + markdown);
  console.log(`Saved to ${await saveReport(dir, "replicate", markdown)}`);
}

async function commandCheck(values: Values) {
  const dir = cacheDir();
  const requested = optionsFrom(values);
  const loaded = await loadSessions(requested.symbol);
  const { sessions } = loaded;
  const locked = await applyHoldoutLock(dir, requested, values, sessions);
  const options = locked.options;
  const note = `${loaded.note} ${locked.note}`;
  const prior = await loadTrials(dir, options.symbol);
  const keyOf = (strategy: StrategyParams, sizing: Sizing) =>
    trialKey(options.symbol, strategy, sizing);
  console.log(
    `Running walk-forward on ${sessions.length} sessions (12 variants x 4 cost levels)...`,
  );
  const outcome = runCheck(sessions, options, prior, keyOf);
  await appendTrials(
    dir,
    outcome.trials.map((t) => ({
      at: new Date().toISOString(),
      symbol: options.symbol,
      key: keyOf(t.strategy, t.sizing),
      label: t.label,
      dailySharpe: t.dailySharpe,
      days: t.days,
    })),
  );
  const markdown = renderCheck(outcome, {
    title: `Backtest check: ${options.symbol} noise-area intraday momentum`,
    dataNote: note,
    holdoutUses: await loadHoldoutUses(dir, options.symbol),
  });
  console.log("\n" + markdown);
  console.log(`Saved to ${await saveReport(dir, "check", markdown)}`);
}

async function commandHoldout(values: Values) {
  const options = optionsFrom(values);
  const dir = cacheDir();
  const uses = await loadHoldoutUses(dir, options.symbol);
  if (!values.yes) {
    console.log(
      uses.length
        ? `The holdout was already used ${uses.length} time(s). Another look is not a clean test. Re-run with --yes only if you accept that.`
        : 'This spends your one clean look at the holdout. Run "check" first and only continue if it passed. Re-run with --yes to continue.',
    );
    return;
  }
  const { sessions } = await loadSessions(options.symbol);
  const locked = await applyHoldoutLock(dir, options, values, sessions);
  const outcome = runHoldout(sessions, locked.options);
  await recordHoldoutUse(dir, {
    at: new Date().toISOString(),
    symbol: options.symbol,
    from: outcome.from,
    to: outcome.to,
    label: outcome.label,
    netReturn: outcome.oneX.totalReturn,
    percentile: outcome.percentile,
    verdict: outcome.verdict,
    p5: outcome.expected.p5,
    p95: outcome.expected.p95,
    passed: outcome.passed,
  });
  const markdown = renderHoldout(outcome, uses);
  console.log("\n" + markdown);
  console.log(`Saved to ${await saveReport(dir, "holdout", markdown)}`);
}

function commandDemo(values: Values) {
  const options = optionsFrom(values);
  const sessions = randomWalkSessions({ days: 1600, seed: 42 });
  const keyOf = (strategy: StrategyParams, sizing: Sizing) => trialKey("DEMO", strategy, sizing);
  console.log("Running the check on 1,600 days of random-walk prices...");
  const outcome = runCheck(sessions, options, [], keyOf);
  console.log(
    "\n" +
      renderCheck(outcome, {
        title: "Backtest check on random data (demo)",
        dataNote: "Data: synthetic random walk, 390 one-minute bars a day, no real prices.",
        holdoutUses: [],
        demo: true,
      }),
  );
}

async function main() {
  const { command, values } = parse();
  if (values.help || command === "help") {
    console.log(HELP);
    return;
  }
  if (command === "fetch") return commandFetch(values);
  if (command === "replicate") return commandReplicate(values);
  if (command === "check") return commandCheck(values);
  if (command === "holdout") return commandHoldout(values);
  if (command === "demo") return commandDemo(values);
  console.error(`Unknown command "${command}".\n\n${HELP}`);
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
