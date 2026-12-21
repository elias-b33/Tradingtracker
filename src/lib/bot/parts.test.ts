import { describe, expect, it, vi } from "vitest";
import { PAPER_STRATEGY } from "../backtest/check.ts";
import { flatSession } from "../backtest/fixtures.ts";
import { newYorkMinuteToUtcMs } from "../backtest/sessions.ts";
import { AlpacaPaperBroker, PAPER_HOST } from "./broker.ts";
import {
  exitTimeMs,
  lastLiveMinute,
  partialSession,
  planDay,
  sharesFor,
  stopPriceFor,
  type DayPlan,
} from "./day.ts";
import { shiftDate } from "./market.ts";
import { tradesFromFills } from "./reconcile.ts";

const DAY = { date: "2026-03-02", open: "09:30", close: "16:00" };

function history(days: number) {
  const out = [];
  for (let i = 0; i < days; i++) {
    out.push(flatSession(shiftDate("2026-02-01", i), (k) => 100 + (k % 7) * 0.01 + i * 0.1));
  }
  return out;
}

describe("day plan", () => {
  it("needs the noise area's history and builds today's bands from it", () => {
    expect(planDay(DAY, history(13), PAPER_STRATEGY, { kind: "fixed", leverage: 1 })).toEqual({
      skip: expect.stringMatching(/13 days of history/),
    });
    const plan = planDay(DAY, history(20), PAPER_STRATEGY, {
      kind: "fixed",
      leverage: 2,
    }) as DayPlan;
    expect(plan.minutes).toBe(390);
    expect(plan.lastFillIndex).toBe(390);
    expect(plan.leverage).toBe(2);
    expect(plan.previousClose).toBe(history(20)[19].bars[389].c);
    expect(plan.sigma).toHaveLength(391);
    expect(Number.isFinite(plan.sigma[30])).toBe(true);
    expect(plan.openMs).toBe(newYorkMinuteToUtcMs("2026-03-02", 570));
  });

  it("ignores history from today or later", () => {
    const sessions = [...history(20), flatSession("2026-03-02", () => 500)];
    const plan = planDay(DAY, sessions, PAPER_STRATEGY, { kind: "fixed", leverage: 1 }) as DayPlan;
    expect(plan.previousClose).toBeLessThan(200);
  });

  it("knows when the day's last decision can still be acted on", () => {
    const plan = planDay(DAY, history(20), PAPER_STRATEGY, {
      kind: "fixed",
      leverage: 1,
    }) as DayPlan;
    expect(exitTimeMs(plan, 60_000)).toBe(plan.closeMs - 60_000);
    expect(lastLiveMinute(plan, 60_000, 2_000)).toBe(388);
    const early = planDay(
      DAY,
      history(20),
      { ...PAPER_STRATEGY, flattenMinutesBeforeClose: 30 },
      {
        kind: "fixed",
        leverage: 1,
      },
    ) as DayPlan;
    expect(exitTimeMs(early, 60_000)).toBe(early.openMs + 360 * 60_000);
    expect(lastLiveMinute(early, 60_000, 2_000)).toBe(359);
  });

  it("handles an early close", () => {
    const plan = planDay({ ...DAY, close: "13:00" }, history(20), PAPER_STRATEGY, {
      kind: "fixed",
      leverage: 1,
    }) as DayPlan;
    expect(plan.minutes).toBe(210);
    expect(plan.closeMs - plan.openMs).toBe(210 * 60_000);
  });
});

describe("today's bars so far", () => {
  it("forward-fills missing minutes the way the backtest does", () => {
    const openMs = newYorkMinuteToUtcMs(DAY.date, 570);
    const raw = [
      { t: openMs, o: 10, h: 11, l: 9, c: 10.5, v: 100, vw: 10.2 },
      { t: openMs + 2 * 60_000, o: 10.6, h: 10.8, l: 10.4, c: 10.7, v: 50, vw: 10.6 },
      { t: openMs + 5 * 60_000, o: 99, h: 99, l: 99, c: 99, v: 1, vw: 99 }, // after k: ignored
    ];
    const session = partialSession(DAY, raw, 3)!;
    expect(session.bars).toHaveLength(3);
    expect(session.bars[1]).toEqual({ o: 10.5, h: 10.5, l: 10.5, c: 10.5, v: 0, vw: 10.5 });
    expect(session.bars[2].c).toBe(10.7);
    expect(partialSession(DAY, [], 3)).toBeNull();
  });
});

describe("sizing and stop prices", () => {
  it("rounds shares down", () => {
    expect(sharesFor(100_000, 1, 600.5)).toBe(166);
    expect(sharesFor(100_000, 0, 600)).toBe(0);
    expect(sharesFor(-5, 1, 600)).toBe(0);
  });

  it("puts stops on whole cents, never closer than asked", () => {
    expect(stopPriceFor(1, 600.37, 0.03)).toBe(582.35); // 582.3589 → down
    expect(stopPriceFor(-1, 600.37, 0.03)).toBe(618.39); // 618.3811 → up
    expect(stopPriceFor(1, 100, 0.01)).toBe(99);
    expect(stopPriceFor(-1, 100, 0.01)).toBe(101);
  });
});

describe("trades from fills", () => {
  const openMs = Date.parse("2026-03-02T14:30:00Z");
  const at = (minute: number, second = 5) =>
    new Date(openMs + minute * 60_000 + second * 1000).toISOString();

  it("rebuilds round trips, partial fills and a reversal", () => {
    const trades = tradesFromFills(
      [
        { orderId: "a", time: at(30), side: "buy", qty: 60, price: 100 },
        { orderId: "a", time: at(30, 6), side: "buy", qty: 40, price: 101 },
        { orderId: "b", time: at(90), side: "sell", qty: 100, price: 102 },
        { orderId: "c", time: at(120), side: "sell", qty: 50, price: 99 },
        { orderId: "d", time: at(200), side: "buy", qty: 150, price: 98 }, // covers and goes long 100
        { orderId: "e", time: at(389), side: "sell", qty: 100, price: 97 },
      ],
      openMs,
    );
    expect(trades).toEqual([
      { side: 1, shares: 100, entryIndex: 30, exitIndex: 90, entryPrice: 100.4, exitPrice: 102 },
      { side: -1, shares: 50, entryIndex: 120, exitIndex: 200, entryPrice: 99, exitPrice: 98 },
      { side: 1, shares: 100, entryIndex: 200, exitIndex: 389, entryPrice: 98, exitPrice: 97 },
    ]);
  });

  it("reports a position still open", () => {
    const trades = tradesFromFills(
      [{ orderId: "a", time: at(30), side: "sell", qty: 10, price: 50 }],
      openMs,
    );
    expect(trades).toEqual([
      { side: -1, shares: 10, entryIndex: 30, exitIndex: null, entryPrice: 50, exitPrice: null },
    ]);
  });
});

function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

describe("Alpaca paper broker", () => {
  const creds = { keyId: "PKTEST", secretKey: "secret" };

  it("only ever calls the paper host, with the keys in headers", async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
      json(200, {
        equity: "100500.5",
        last_equity: "100000",
        shorting_enabled: true,
        status: "ACTIVE",
      }),
    );
    const broker = new AlpacaPaperBroker(creds, fetchFn, { retryDelayMs: 0 });
    const account = await broker.account();
    expect(account).toEqual({
      equity: 100500.5,
      lastEquity: 100000,
      shortingEnabled: true,
      blocked: false,
      status: "ACTIVE",
    });
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(`${PAPER_HOST}/v2/account`);
    expect((init?.headers as Record<string, string>)["APCA-API-KEY-ID"]).toBe("PKTEST");
  });

  it("explains rejected keys", async () => {
    const broker = new AlpacaPaperBroker(
      creds,
      async () => json(401, { message: "unauthorized." }),
      {
        retryDelayMs: 0,
      },
    );
    await expect(broker.account()).rejects.toThrow(/paper keys/);
  });

  it("reads a missing position as flat and a short as negative", async () => {
    const flat = new AlpacaPaperBroker(creds, async () =>
      json(404, { message: "position does not exist" }),
    );
    expect(await flat.position("SPY")).toBe(0);
    const short = new AlpacaPaperBroker(creds, async () =>
      json(200, { qty: "-25", side: "short" }),
    );
    expect(await short.position("SPY")).toBe(-25);
  });

  it("sends day orders with a client id, and a cents stop price", async () => {
    const bodies: unknown[] = [];
    const broker = new AlpacaPaperBroker(creds, async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return json(200, {
        id: "o1",
        client_order_id: "c1",
        status: "accepted",
        side: "sell",
        qty: "10",
      });
    });
    await broker.submitOrder({
      symbol: "SPY",
      side: "sell",
      qty: 10,
      type: "stop",
      stopPrice: 582.3500000001,
      clientOrderId: "c1",
    });
    expect(bodies[0]).toEqual({
      symbol: "SPY",
      qty: "10",
      side: "sell",
      type: "stop",
      time_in_force: "day",
      client_order_id: "c1",
      stop_price: "582.35",
    });
  });

  it("refuses fractional or empty orders before calling Alpaca", async () => {
    const fetchFn = vi.fn(async () => json(200, {}));
    const broker = new AlpacaPaperBroker(creds, fetchFn);
    const order = {
      symbol: "SPY",
      side: "buy" as const,
      type: "market" as const,
      clientOrderId: "c",
    };
    await expect(broker.submitOrder({ ...order, qty: 1.5 })).rejects.toThrow(/Refusing/);
    await expect(broker.submitOrder({ ...order, qty: 0 })).rejects.toThrow(/Refusing/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("looks for the first attempt before resending an order", async () => {
    const calls: string[] = [];
    const broker = new AlpacaPaperBroker(
      creds,
      async (url, init) => {
        calls.push(`${init?.method} ${url.replace(PAPER_HOST, "")}`);
        if (init?.method === "POST") return json(503, { message: "busy" });
        return json(200, {
          id: "o9",
          client_order_id: "c9",
          status: "filled",
          side: "buy",
          qty: "5",
          filled_qty: "5",
          filled_avg_price: "600.1",
        });
      },
      { retryDelayMs: 0 },
    );
    const state = await broker.submitOrder({
      symbol: "SPY",
      side: "buy",
      qty: 5,
      type: "market",
      clientOrderId: "c9",
    });
    expect(state).toMatchObject({
      id: "o9",
      status: "filled",
      filledQty: 5,
      filledAvgPrice: 600.1,
    });
    expect(calls).toEqual([
      "POST /v2/orders",
      "GET /v2/orders:by_client_order_id?client_order_id=c9",
    ]);
  });

  it("does not resend an order Alpaca rejected", async () => {
    let posts = 0;
    const broker = new AlpacaPaperBroker(creds, async (_url, init) => {
      if (init?.method === "POST") posts += 1;
      return json(403, { message: "insufficient buying power" });
    });
    await expect(
      broker.submitOrder({
        symbol: "SPY",
        side: "buy",
        qty: 5,
        type: "market",
        clientOrderId: "c",
      }),
    ).rejects.toThrow(/insufficient buying power/);
    expect(posts).toBe(1);
  });

  it("cancels open orders and waits until none are left", async () => {
    let open = [{ id: "s1", status: "new" }];
    const calls: string[] = [];
    const broker = new AlpacaPaperBroker(creds, async (url, init) => {
      calls.push(`${init?.method} ${url.replace(PAPER_HOST, "").split("?")[0]}`);
      if (init?.method === "DELETE") {
        open = [];
        return json(204, undefined);
      }
      return json(200, open);
    });
    expect(await broker.cancelOpenOrders("SPY")).toBe(1);
    expect(calls).toEqual(["GET /v2/orders", "DELETE /v2/orders/s1", "GET /v2/orders"]);
  });

  it("pages through fills, keeps the symbol's, and reads short sales as sells", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: `f${i}`,
      symbol: i % 2 ? "SPY" : "QQQ",
      order_id: `o${i}`,
      transaction_time: new Date(Date.UTC(2026, 2, 2, 15, 0, i)).toISOString(),
      side: "sell_short",
      qty: "1",
      price: "600",
    }));
    const page2 = [
      {
        id: "g",
        symbol: "SPY",
        order_id: "z",
        transaction_time: "2026-03-02T16:00:00Z",
        side: "buy",
        qty: "50",
        price: "601",
      },
    ];
    const urls: string[] = [];
    const broker = new AlpacaPaperBroker(creds, async (url) => {
      urls.push(url);
      return json(200, url.includes("page_token=f99") ? page2 : page1);
    });
    const fills = await broker.fills("2026-03-02", "SPY");
    expect(fills).toHaveLength(51);
    expect(fills[0]).toMatchObject({ side: "sell", qty: 1, price: 600 });
    expect(fills[50]).toMatchObject({ orderId: "z", side: "buy", qty: 50 });
    expect(urls).toHaveLength(2);
  });
});
