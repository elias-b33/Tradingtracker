import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCalendar, fetchMinuteBars, type FetchLike } from "./alpaca.ts";
import { PAPER_STRATEGY } from "./check.ts";
import {
  appendTrials,
  loadHoldoutLock,
  loadHoldoutUses,
  loadMonth,
  loadTrials,
  recordHoldoutUse,
  saveHoldoutLock,
  saveMonth,
  trialKey,
} from "./store.ts";

const creds = { keyId: "id", secretKey: "secret" };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

describe("Alpaca research client", () => {
  it("requests split-adjusted 1-minute SIP bars and follows page tokens", async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn<FetchLike>(async (url, init) => {
      urls.push(url);
      expect((init?.headers as Record<string, string>)["APCA-API-KEY-ID"]).toBe("id");
      return urls.length === 1
        ? json(200, {
            bars: [{ t: "2026-01-15T14:30:00Z", o: 1, h: 2, l: 0.5, c: 1.5, v: 10, vw: 1.2 }],
            next_page_token: "p2",
          })
        : json(200, {
            bars: [{ t: "2026-01-15T14:31:00Z", o: 1.5, h: 1.6, l: 1.4, c: 1.5, v: 5 }],
            next_page_token: null,
          });
    });
    const bars = await fetchMinuteBars(
      creds,
      "SPY",
      "2026-01-01T00:00:00Z",
      "2026-02-01T00:00:00Z",
      fetchFn,
      { minIntervalMs: 0 },
    );
    expect(bars).toHaveLength(2);
    expect(bars[0]).toEqual({
      t: Date.parse("2026-01-15T14:30:00Z"),
      o: 1,
      h: 2,
      l: 0.5,
      c: 1.5,
      v: 10,
      vw: 1.2,
    });
    const first = new URL(urls[0]);
    expect(first.pathname).toBe("/v2/stocks/SPY/bars");
    expect(first.searchParams.get("feed")).toBe("sip");
    expect(first.searchParams.get("adjustment")).toBe("split");
    expect(first.searchParams.get("timeframe")).toBe("1Min");
    expect(new URL(urls[1]).searchParams.get("page_token")).toBe("p2");
  });

  it("retries after a rate limit", async () => {
    let calls = 0;
    const fetchFn: FetchLike = async () => {
      calls += 1;
      return calls === 1
        ? json(429, { message: "slow down" })
        : json(200, { bars: [], next_page_token: null });
    };
    vi.useFakeTimers();
    const pending = fetchMinuteBars(creds, "SPY", "a", "b", fetchFn, { minIntervalMs: 0 });
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual([]);
    vi.useRealTimers();
    expect(calls).toBe(2);
  });

  it("falls back to the live host when paper keys are rejected for the calendar", async () => {
    const fetchFn: FetchLike = async (url) =>
      url.startsWith("https://paper-api")
        ? json(401, { message: "unauthorized" })
        : json(200, [{ date: "2026-11-27", open: "09:30", close: "13:00" }, { date: "bad" }]);
    await expect(fetchCalendar(creds, "2026-11-01", "2026-11-30", fetchFn)).resolves.toEqual([
      { date: "2026-11-27", open: "09:30", close: "13:00" },
    ]);
  });
});

describe("local research store", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("round-trips cached bars", async () => {
    dir = await mkdtemp(join(tmpdir(), "bt-"));
    await saveMonth(dir, "spy", "2026-01", [{ t: 1, o: 2, h: 3, l: 1, c: 2, v: 9 }], true);
    await expect(loadMonth(dir, "SPY", "2026-01")).resolves.toEqual({
      complete: true,
      bars: [{ t: 1, o: 2, h: 3, l: 1, c: 2, v: 9, vw: undefined }],
    });
  });

  it("counts each distinct variant once, whatever order its settings were written in", async () => {
    dir = await mkdtemp(join(tmpdir(), "bt-"));
    const sizing = { kind: "fixed" as const, leverage: 1 };
    const reordered = Object.fromEntries(
      Object.entries(PAPER_STRATEGY).reverse(),
    ) as typeof PAPER_STRATEGY;
    expect(trialKey("SPY", reordered, sizing)).toBe(trialKey("SPY", PAPER_STRATEGY, sizing));
    expect(trialKey("SPY", { ...PAPER_STRATEGY, lookbackDays: 30 }, sizing)).not.toBe(
      trialKey("SPY", PAPER_STRATEGY, sizing),
    );
    const entry = (key: string, dailySharpe: number) => ({
      at: "x",
      symbol: "SPY",
      key,
      label: key,
      dailySharpe,
      days: 10,
    });
    await appendTrials(dir, [entry("a", 0.1), entry("b", 0.2)]);
    await appendTrials(dir, [entry("a", 0.3)]);
    const trials = await loadTrials(dir, "spy");
    expect(trials.map((t) => [t.key, t.dailySharpe]).sort()).toEqual([
      ["a", 0.3],
      ["b", 0.2],
    ]);
  });

  it("writes the holdout lock once per symbol and never moves it", async () => {
    dir = await mkdtemp(join(tmpdir(), "bt-"));
    await expect(loadHoldoutLock(dir, "SPY")).resolves.toBeNull();
    const first = { symbol: "spy", start: "2025-12-19", months: 12, lockedAt: "a" };
    await expect(saveHoldoutLock(dir, first)).resolves.toMatchObject({ symbol: "SPY" });
    const second = await saveHoldoutLock(dir, { ...first, start: "2026-06-01", months: 6 });
    expect(second.start).toBe("2025-12-19");
    await expect(loadHoldoutLock(dir, "spy")).resolves.toMatchObject({ start: "2025-12-19" });
    await saveHoldoutLock(dir, { ...first, symbol: "QQQ", start: "2026-01-02" });
    await expect(loadHoldoutLock(dir, "QQQ")).resolves.toMatchObject({ start: "2026-01-02" });
  });

  it("remembers every look at the holdout", async () => {
    dir = await mkdtemp(join(tmpdir(), "bt-"));
    await recordHoldoutUse(dir, {
      at: "x",
      symbol: "SPY",
      from: "a",
      to: "b",
      label: "l",
      netReturn: 0.1,
    });
    await recordHoldoutUse(dir, {
      at: "y",
      symbol: "QQQ",
      from: "a",
      to: "b",
      label: "l",
      netReturn: -0.1,
    });
    await expect(loadHoldoutUses(dir, "spy")).resolves.toHaveLength(1);
  });
});
