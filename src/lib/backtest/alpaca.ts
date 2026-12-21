import type { RawBar } from "./sessions.ts";
import type { CalendarDay } from "./types.ts";

/**
 * Minimal Alpaca client for market data. It only READS: the exchange calendar
 * and 1-minute bars. It never touches orders or accounts.
 *
 * Bars come from the consolidated SIP feed, which the free plan serves for
 * anything older than 15 minutes. The free real-time feed is IEX only (about
 * 2% of volume), so backtests use SIP and the paper bot uses IEX for today.
 */
export interface AlpacaCredentials {
  keyId: string;
  secretKey: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type BarFeed = "sip" | "iex";

export function credentialsFromEnv(
  env: Record<string, string | undefined>,
): AlpacaCredentials | null {
  const keyId = env.ALPACA_API_KEY_ID?.trim();
  const secretKey = env.ALPACA_API_SECRET_KEY?.trim();
  return keyId && secretKey ? { keyId, secretKey } : null;
}

const TRADING_HOSTS = ["https://paper-api.alpaca.markets", "https://api.alpaca.markets"];
const DATA_HOST = "https://data.alpaca.markets";

function headers(creds: AlpacaCredentials): Record<string, string> {
  return {
    "APCA-API-KEY-ID": creds.keyId,
    "APCA-API-SECRET-KEY": creds.secretKey,
    Accept: "application/json",
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET with retries on rate limits and transient server errors. */
async function getJson(
  url: string,
  creds: AlpacaCredentials,
  fetchFn: FetchLike,
  options: { retries?: number; baseDelayMs?: number } = {},
): Promise<{ status: number; body: unknown }> {
  const retries = options.retries ?? 5;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(url, { headers: headers(creds) });
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const reset = Number(res.headers.get("x-ratelimit-reset"));
      const wait =
        Number.isFinite(reset) && reset > 0
          ? Math.max(250, reset * 1000 - Date.now())
          : baseDelayMs * 2 ** attempt;
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // keep the raw text for the error message
    }
    return { status: res.status, body };
  }
}

function errorText(body: unknown): string {
  if (body && typeof body === "object" && "message" in body) return String(body.message);
  return typeof body === "string" ? body.slice(0, 200) : "";
}

/**
 * The NYSE calendar (trading days with their open and close, early closes
 * included). Works with either paper or live keys: it tries the paper host
 * first and falls back to the live host when the keys are rejected there.
 */
export async function fetchCalendar(
  creds: AlpacaCredentials,
  start: string,
  end: string,
  fetchFn: FetchLike = fetch,
): Promise<CalendarDay[]> {
  let lastError = "";
  for (const host of TRADING_HOSTS) {
    const url = `${host}/v2/calendar?start=${start}&end=${end}`;
    const { status, body } = await getJson(url, creds, fetchFn);
    if (status === 401 || status === 403) {
      lastError = `${status} ${errorText(body)}`;
      continue;
    }
    if (status !== 200 || !Array.isArray(body)) {
      throw new Error(`Alpaca calendar request failed: ${status} ${errorText(body)}`);
    }
    return body
      .map((row: { date?: unknown; open?: unknown; close?: unknown }) => ({
        date: String(row.date ?? ""),
        open: String(row.open ?? ""),
        close: String(row.close ?? ""),
      }))
      .filter(
        (d) =>
          /^\d{4}-\d{2}-\d{2}$/.test(d.date) &&
          /^\d{1,2}:\d{2}$/.test(d.open) &&
          /^\d{1,2}:\d{2}$/.test(d.close),
      );
  }
  throw new Error(`Alpaca rejected these keys for the calendar on both hosts (${lastError}).`);
}

interface AlpacaBar {
  t?: string;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
  vw?: number;
}

/** All 1-minute bars for one symbol between two instants (SIP unless asked), following page tokens. */
export async function fetchMinuteBars(
  creds: AlpacaCredentials,
  symbol: string,
  startIso: string,
  endIso: string,
  fetchFn: FetchLike = fetch,
  options: { minIntervalMs?: number; feed?: BarFeed } = {},
): Promise<RawBar[]> {
  const minIntervalMs = options.minIntervalMs ?? 320; // stays under 200 requests/minute
  const out: RawBar[] = [];
  let pageToken: string | null = null;
  let lastRequest = 0;
  do {
    const params = new URLSearchParams({
      timeframe: "1Min",
      start: startIso,
      end: endIso,
      limit: "10000",
      adjustment: "split",
      feed: options.feed ?? "sip",
      sort: "asc",
    });
    if (pageToken) params.set("page_token", pageToken);
    const wait = lastRequest + minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    const url = `${DATA_HOST}/v2/stocks/${encodeURIComponent(symbol)}/bars?${params}`;
    const { status, body } = await getJson(url, creds, fetchFn);
    if (status !== 200 || !body || typeof body !== "object") {
      throw new Error(`Alpaca bars request failed for ${symbol}: ${status} ${errorText(body)}`);
    }
    const page = body as { bars?: AlpacaBar[] | null; next_page_token?: string | null };
    for (const bar of page.bars ?? []) {
      const t = Date.parse(String(bar.t ?? ""));
      if (!Number.isFinite(t)) continue;
      out.push({
        t,
        o: Number(bar.o),
        h: Number(bar.h),
        l: Number(bar.l),
        c: Number(bar.c),
        v: Number(bar.v ?? 0),
        vw: bar.vw == null ? undefined : Number(bar.vw),
      });
    }
    pageToken = page.next_page_token ?? null;
  } while (pageToken);
  return out;
}
