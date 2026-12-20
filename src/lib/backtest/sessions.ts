import type { CalendarDay, MinuteBar, Session } from "./types.ts";

/** A minute bar as it arrives from the data provider, stamped in UTC. */
export interface RawBar {
  /** Bar start, epoch milliseconds (UTC). */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  vw?: number;
}

export interface SkippedDay {
  date: string;
  reason: string;
}

/** "09:30" → 570 minutes after midnight. */
export function parseHm(hm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!match) throw new Error(`Bad time "${hm}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** "HH:MM" for minutes after midnight. */
export function formatMinute(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const offsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  timeZoneName: "shortOffset",
});
const offsetCache = new Map<string, number>();

/**
 * New York's UTC offset in minutes (−240 in summer, −300 in winter) on a date.
 * DST switches at 2 a.m. on Sundays, so one value covers a whole trading day.
 */
export function newYorkOffsetMinutes(date: string): number {
  const cached = offsetCache.get(date);
  if (cached !== undefined) return cached;
  const [y, m, d] = date.split("-").map(Number);
  const noonUtc = new Date(Date.UTC(y, m - 1, d, 17, 0, 0));
  const label = offsetFormatter
    .formatToParts(noonUtc)
    .find((part) => part.type === "timeZoneName")?.value;
  const match = label ? /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(label) : null;
  if (!match) throw new Error(`Cannot read the New York offset for ${date}`);
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  const offset = match[1] === "-" ? -minutes : minutes;
  offsetCache.set(date, offset);
  return offset;
}

/** Epoch milliseconds of a New York wall-clock minute on a date. */
export function newYorkMinuteToUtcMs(date: string, minute: number): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + (minute - newYorkOffsetMinutes(date)) * 60_000;
}

/**
 * Cut UTC minute bars into regular-hours sessions using the exchange calendar.
 * Pre- and post-market bars are dropped. Missing minutes are forward-filled
 * with flat, zero-volume bars; days missing too much data are skipped.
 */
export function buildSessions(
  calendar: readonly CalendarDay[],
  rawBars: readonly RawBar[],
  options: { minCoverage?: number } = {},
): { sessions: Session[]; skipped: SkippedDay[] } {
  const minCoverage = options.minCoverage ?? 0.8;
  const bars = [...rawBars].sort((a, b) => a.t - b.t);
  const days = [...calendar].sort((a, b) => a.date.localeCompare(b.date));
  const sessions: Session[] = [];
  const skipped: SkippedDay[] = [];
  let cursor = 0;

  for (const day of days) {
    const openMinute = parseHm(day.open);
    const closeMinute = parseHm(day.close);
    const length = closeMinute - openMinute;
    if (length <= 0) {
      skipped.push({ date: day.date, reason: "calendar close is not after open" });
      continue;
    }
    const startMs = newYorkMinuteToUtcMs(day.date, openMinute);
    const endMs = startMs + length * 60_000;
    while (cursor < bars.length && bars[cursor].t < startMs) cursor += 1;

    const slots: Array<MinuteBar | undefined> = new Array(length);
    let present = 0;
    while (cursor < bars.length && bars[cursor].t < endMs) {
      const raw = bars[cursor];
      cursor += 1;
      const index = Math.floor((raw.t - startMs) / 60_000);
      if (index < 0 || index >= length || slots[index]) continue;
      if (![raw.o, raw.h, raw.l, raw.c].every((x) => Number.isFinite(x) && x > 0)) continue;
      slots[index] = {
        o: raw.o,
        h: raw.h,
        l: raw.l,
        c: raw.c,
        v: Number.isFinite(raw.v) && raw.v > 0 ? raw.v : 0,
        vw: raw.vw && Number.isFinite(raw.vw) && raw.vw > 0 ? raw.vw : (raw.h + raw.l + raw.c) / 3,
      };
      present += 1;
    }

    if (present === 0) {
      skipped.push({ date: day.date, reason: "no bars" });
      continue;
    }
    if (present < length * minCoverage) {
      skipped.push({
        date: day.date,
        reason: `only ${present} of ${length} minutes have bars`,
      });
      continue;
    }

    const first = slots.find((bar): bar is MinuteBar => Boolean(bar))!;
    let previous = first.o;
    const filled: MinuteBar[] = new Array(length);
    for (let i = 0; i < length; i++) {
      const bar = slots[i];
      if (bar) {
        filled[i] = bar;
        previous = bar.c;
      } else {
        filled[i] = { o: previous, h: previous, l: previous, c: previous, v: 0, vw: previous };
      }
    }
    sessions.push({
      date: day.date,
      openMinute,
      closeMinute,
      bars: filled,
      filledMinutes: length - present,
    });
  }
  return { sessions, skipped };
}

export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}
