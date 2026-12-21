import {
  fetchCalendar,
  fetchMinuteBars,
  type AlpacaCredentials,
  type BarFeed,
  type FetchLike,
} from "../backtest/alpaca.ts";
import { buildSessions, newYorkMinuteToUtcMs, parseHm, type RawBar } from "../backtest/sessions.ts";
import type { CalendarDay, Session } from "../backtest/types.ts";
import type { MarketData } from "./types.ts";

/** Calendar date `days` before (negative) or after `date`, as YYYY-MM-DD. */
export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Alpaca market data for the bot. History is consolidated SIP data, the same
 * as the backtest, which the free plan serves once it is 15 minutes old.
 * Today's bars come from `feed`: "iex" (free, real time, about 2% of volume)
 * or "sip" (real time only on a paid plan).
 */
export class AlpacaMarket implements MarketData {
  private readonly creds: AlpacaCredentials;
  private readonly feed: BarFeed;
  private readonly fetchFn: FetchLike;

  constructor(creds: AlpacaCredentials, feed: BarFeed = "iex", fetchFn: FetchLike = fetch) {
    this.creds = creds;
    this.feed = feed;
    this.fetchFn = fetchFn;
  }

  calendar(start: string, end: string): Promise<CalendarDay[]> {
    return fetchCalendar(this.creds, start, end, this.fetchFn);
  }

  async history(symbol: string, date: string, count: number): Promise<Session[]> {
    const lookbackDays = Math.ceil(count * 1.6) + 10;
    const days = (await this.calendar(shiftDate(date, -lookbackDays), shiftDate(date, -1)))
      .filter((d) => d.date < date)
      .slice(-count);
    if (!days.length) return [];
    const first = days[0];
    const last = days[days.length - 1];
    const bars = await fetchMinuteBars(
      this.creds,
      symbol,
      new Date(newYorkMinuteToUtcMs(first.date, parseHm(first.open))).toISOString(),
      new Date(newYorkMinuteToUtcMs(last.date, parseHm(last.close))).toISOString(),
      this.fetchFn,
      { feed: "sip" },
    );
    return buildSessions(days, bars).sessions;
  }

  async todayBars(symbol: string, day: CalendarDay, untilMs: number): Promise<RawBar[]> {
    const openMs = newYorkMinuteToUtcMs(day.date, parseHm(day.open));
    if (untilMs <= openMs) return [];
    const bars = await fetchMinuteBars(
      this.creds,
      symbol,
      new Date(openMs).toISOString(),
      new Date(untilMs).toISOString(),
      this.fetchFn,
      { feed: this.feed, minIntervalMs: 0 },
    );
    return bars.filter((bar) => bar.t >= openMs && bar.t < untilMs);
  }
}
