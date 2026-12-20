import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RawBar } from "./sessions.ts";
import type { CalendarDay, Sizing, StrategyParams } from "./types.ts";

/**
 * Local, git-ignored storage for the backtester under `.cache/backtest/`:
 * downloaded bars and calendar, the trial log, the holdout ledger, and reports.
 * Node-only; nothing here is bundled into the web app.
 */
export function cacheDir(root: string = process.cwd()): string {
  return join(root, ".cache", "backtest");
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, JSON.stringify(data));
}

// ---------------------------------------------------------------- calendar

interface CalendarFile {
  fetchedAt: string;
  start: string;
  end: string;
  days: CalendarDay[];
}

export async function loadCalendar(dir: string): Promise<CalendarFile | null> {
  return readJson<CalendarFile>(join(dir, "calendar.json"));
}

export async function saveCalendar(dir: string, file: CalendarFile): Promise<void> {
  await writeJson(join(dir, "calendar.json"), file);
}

// ------------------------------------------------------------------- bars

type CompactBar = [number, number, number, number, number, number, number | null];

interface MonthFile {
  symbol: string;
  month: string;
  /** False for the current month, which is fetched again next time. */
  complete: boolean;
  bars: CompactBar[];
}

function monthPath(dir: string, symbol: string, month: string): string {
  return join(dir, "bars", symbol.toUpperCase(), `${month}.json`);
}

export async function loadMonth(
  dir: string,
  symbol: string,
  month: string,
): Promise<{ complete: boolean; bars: RawBar[] } | null> {
  const file = await readJson<MonthFile>(monthPath(dir, symbol, month));
  if (!file) return null;
  return {
    complete: file.complete,
    bars: file.bars.map(([t, o, h, l, c, v, vw]) => ({ t, o, h, l, c, v, vw: vw ?? undefined })),
  };
}

export async function saveMonth(
  dir: string,
  symbol: string,
  month: string,
  bars: readonly RawBar[],
  complete: boolean,
): Promise<void> {
  const file: MonthFile = {
    symbol: symbol.toUpperCase(),
    month,
    complete,
    bars: bars.map((b) => [b.t, b.o, b.h, b.l, b.c, b.v, b.vw ?? null]),
  };
  await writeJson(monthPath(dir, symbol, month), file);
}

export async function listMonths(dir: string, symbol: string): Promise<string[]> {
  try {
    const names = await readdir(join(dir, "bars", symbol.toUpperCase()));
    return names
      .filter((n) => /^\d{4}-\d{2}\.json$/.test(n))
      .map((n) => n.slice(0, 7))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

// -------------------------------------------------------------- trial log

/**
 * Every strategy variant ever evaluated on in-sample data. Costs are not part
 * of the key: re-running the same rules under a different cost assumption is
 * not a new trial, but any change to the rules or sizing is.
 */
export interface TrialEntry {
  at: string;
  symbol: string;
  key: string;
  label: string;
  dailySharpe: number;
  days: number;
}

export function trialKey(symbol: string, strategy: StrategyParams, sizing: Sizing): string {
  const canonical = stableStringify({ symbol: symbol.toUpperCase(), strategy, sizing });
  return createHash("sha1").update(canonical).digest("hex").slice(0, 16);
}

/** JSON with object keys sorted, so equal settings always hash the same. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function appendTrials(dir: string, entries: readonly TrialEntry[]): Promise<void> {
  if (!entries.length) return;
  await mkdir(dir, { recursive: true });
  await appendFile(
    join(dir, "trials.jsonl"),
    entries.map((e) => JSON.stringify(e)).join("\n") + "\n",
  );
}

/** Latest entry per distinct variant for a symbol. */
export async function loadTrials(dir: string, symbol: string): Promise<TrialEntry[]> {
  let text = "";
  try {
    text = await readFile(join(dir, "trials.jsonl"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const latest = new Map<string, TrialEntry>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as TrialEntry;
      if (entry.symbol === symbol.toUpperCase()) latest.set(entry.key, entry);
    } catch {
      // ignore a torn line rather than losing the whole log
    }
  }
  return [...latest.values()];
}

// --------------------------------------------------------- holdout ledger

export interface HoldoutUse {
  at: string;
  symbol: string;
  from: string;
  to: string;
  label: string;
  netReturn: number;
  /** Where netReturn fell in the expected range (0-1). Missing in older entries. */
  percentile?: number;
  verdict?: "below" | "within" | "above";
  p5?: number;
  p95?: number;
  /** The run's pass/fail. Older entries lack it and count as passed if netReturn > 0. */
  passed?: boolean;
}

export async function loadHoldoutUses(dir: string, symbol: string): Promise<HoldoutUse[]> {
  const all = (await readJson<HoldoutUse[]>(join(dir, "holdout.json"))) ?? [];
  return all.filter((u) => u.symbol === symbol.toUpperCase());
}

export async function recordHoldoutUse(dir: string, use: HoldoutUse): Promise<void> {
  const all = (await readJson<HoldoutUse[]>(join(dir, "holdout.json"))) ?? [];
  all.push(use);
  await writeJson(join(dir, "holdout.json"), all);
}

// ----------------------------------------------------------- holdout lock

/**
 * The first holdout date, fixed the first time any command splits the data.
 * Written once: later runs read it, so --holdout-months can't quietly move
 * holdout days into the data being studied. Deleting holdout-lock.json resets
 * it, which is the honour system, like the trial log.
 */
export interface HoldoutLock {
  symbol: string;
  start: string;
  months: number;
  lockedAt: string;
}

export async function loadHoldoutLock(dir: string, symbol: string): Promise<HoldoutLock | null> {
  const all = (await readJson<Record<string, HoldoutLock>>(join(dir, "holdout-lock.json"))) ?? {};
  return all[symbol.toUpperCase()] ?? null;
}

/** Save the lock unless one already exists for the symbol; returns the lock in force. */
export async function saveHoldoutLock(dir: string, lock: HoldoutLock): Promise<HoldoutLock> {
  const file = join(dir, "holdout-lock.json");
  const all = (await readJson<Record<string, HoldoutLock>>(file)) ?? {};
  const symbol = lock.symbol.toUpperCase();
  if (all[symbol]) return all[symbol];
  all[symbol] = { ...lock, symbol };
  await writeJson(file, all);
  return all[symbol];
}

// ---------------------------------------------------------------- reports

export async function saveReport(dir: string, name: string, markdown: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = join(dir, "reports", `${stamp}-${name}.md`);
  await mkdir(join(dir, "reports"), { recursive: true });
  await writeFile(file, markdown);
  return file;
}
