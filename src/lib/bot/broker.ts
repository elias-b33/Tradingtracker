import type { AlpacaCredentials, FetchLike } from "../backtest/alpaca.ts";
import type { Account, Broker, Fill, OrderRequest, OrderState } from "./types.ts";

/**
 * Alpaca's PAPER trading API, and nothing else: the host is fixed, so these
 * calls can never reach a live account. Live keys are rejected here, which
 * is intended.
 */
export const PAPER_HOST = "https://paper-api.alpaca.markets";

export class BrokerError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface RawOrder {
  id?: unknown;
  client_order_id?: unknown;
  status?: unknown;
  side?: unknown;
  qty?: unknown;
  filled_qty?: unknown;
  filled_avg_price?: unknown;
  filled_at?: unknown;
}

function parseOrder(raw: RawOrder): OrderState {
  const avg = raw.filled_avg_price == null ? null : Number(raw.filled_avg_price);
  return {
    id: String(raw.id ?? ""),
    clientOrderId: String(raw.client_order_id ?? ""),
    status: String(raw.status ?? ""),
    side: raw.side === "sell" ? "sell" : "buy",
    qty: Number(raw.qty ?? 0),
    filledQty: Number(raw.filled_qty ?? 0),
    filledAvgPrice: avg !== null && Number.isFinite(avg) ? avg : null,
    filledAt: raw.filled_at ? String(raw.filled_at) : null,
  };
}

function messageOf(body: unknown): string {
  if (body && typeof body === "object" && "message" in body) return String(body.message);
  return typeof body === "string" ? body.slice(0, 200) : "";
}

export class AlpacaPaperBroker implements Broker {
  private readonly creds: AlpacaCredentials;
  private readonly fetchFn: FetchLike;
  private readonly retryDelayMs: number;

  constructor(
    creds: AlpacaCredentials,
    fetchFn: FetchLike = fetch,
    options: { retryDelayMs?: number } = {},
  ) {
    this.creds = creds;
    this.fetchFn = fetchFn;
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }

  /** One request; GET and DELETE retry on rate limits, server errors and dropped connections. */
  private async request(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }> {
    const retries = method === "POST" ? 0 : 4;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(`${PAPER_HOST}${path}`, {
          method,
          headers: {
            "APCA-API-KEY-ID": this.creds.keyId,
            "APCA-API-SECRET-KEY": this.creds.secretKey,
            Accept: "application/json",
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (attempt < retries) {
          await sleep(this.retryDelayMs * 2 ** attempt);
          continue;
        }
        throw error;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(this.retryDelayMs * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        // keep the raw text
      }
      if (res.status === 401 || res.status === 403) {
        const detail = messageOf(parsed);
        if (res.status === 401 || /forbidden|unauthorized|access key/i.test(detail)) {
          throw new BrokerError(
            "Alpaca's paper-trading API rejected these keys. The bot needs paper keys; live keys do not work there, on purpose.",
            res.status,
          );
        }
      }
      return { status: res.status, body: parsed };
    }
  }

  private async ok(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
    const res = await this.request(method, path, body);
    if (res.status < 200 || res.status >= 300) {
      throw new BrokerError(
        `Alpaca ${method} ${path.split("?")[0]} failed: ${res.status} ${messageOf(res.body)}`,
        res.status,
      );
    }
    return res.body;
  }

  async clock(): Promise<{ timestamp: number; isOpen: boolean }> {
    const body = (await this.ok("GET", "/v2/clock")) as { timestamp?: string; is_open?: boolean };
    return { timestamp: Date.parse(String(body.timestamp)), isOpen: Boolean(body.is_open) };
  }

  async account(): Promise<Account> {
    const body = (await this.ok("GET", "/v2/account")) as Record<string, unknown>;
    return {
      equity: Number(body.equity),
      lastEquity: Number(body.last_equity),
      shortingEnabled: Boolean(body.shorting_enabled),
      blocked: Boolean(body.trading_blocked) || Boolean(body.account_blocked),
      status: String(body.status ?? ""),
    };
  }

  async position(symbol: string): Promise<number> {
    const res = await this.request("GET", `/v2/positions/${encodeURIComponent(symbol)}`);
    if (res.status === 404) return 0;
    if (res.status !== 200 || !res.body || typeof res.body !== "object") {
      throw new BrokerError(`Alpaca position request failed: ${res.status}`, res.status);
    }
    const raw = res.body as { qty?: unknown; side?: unknown };
    const qty = Math.abs(Number(raw.qty ?? 0));
    if (!Number.isFinite(qty)) throw new BrokerError("Alpaca returned an unreadable position", 200);
    return raw.side === "short" ? -qty : qty;
  }

  private async openOrders(symbol: string): Promise<OrderState[]> {
    const params = new URLSearchParams({ status: "open", symbols: symbol, limit: "500" });
    const body = await this.ok("GET", `/v2/orders?${params}`);
    return Array.isArray(body) ? body.map((o) => parseOrder(o as RawOrder)) : [];
  }

  async cancelOpenOrders(symbol: string): Promise<number> {
    const open = await this.openOrders(symbol);
    for (const order of open) {
      const res = await this.request("DELETE", `/v2/orders/${encodeURIComponent(order.id)}`);
      // 404/422: already filled or cancelled, which is what we want anyway.
      if (res.status >= 300 && res.status !== 404 && res.status !== 422) {
        throw new BrokerError(`Could not cancel order ${order.id}: ${res.status}`, res.status);
      }
    }
    for (let i = 0; i < 20 && open.length; i++) {
      if (!(await this.openOrders(symbol)).length) return open.length;
      await sleep(250);
    }
    if (open.length && (await this.openOrders(symbol)).length) {
      throw new BrokerError(`Orders in ${symbol} are still open after cancelling`, 409);
    }
    return open.length;
  }

  async submitOrder(order: OrderRequest): Promise<OrderState> {
    if (!Number.isInteger(order.qty) || order.qty <= 0) {
      throw new BrokerError(`Refusing an order for ${order.qty} shares`, 400);
    }
    const body: Record<string, unknown> = {
      symbol: order.symbol,
      qty: String(order.qty),
      side: order.side,
      type: order.type,
      time_in_force: "day",
      client_order_id: order.clientOrderId,
    };
    if (order.type === "stop") {
      if (!(order.stopPrice && order.stopPrice > 0)) {
        throw new BrokerError("A stop order needs a stop price", 400);
      }
      body.stop_price = order.stopPrice.toFixed(2);
    }
    for (let attempt = 0; ; attempt++) {
      let res: { status: number; body: unknown } | null = null;
      try {
        res = await this.request("POST", "/v2/orders", body);
      } catch (error) {
        if (error instanceof BrokerError || attempt >= 3) throw error;
      }
      if (res && res.status >= 200 && res.status < 300) return parseOrder(res.body as RawOrder);
      const retryable = !res || res.status === 429 || res.status >= 500;
      const duplicate = res?.status === 422 && /client_order_id/i.test(messageOf(res.body));
      if (retryable || duplicate) {
        // The first attempt may have gone through; look before sending it again.
        const existing = await this.byClientId(order.clientOrderId);
        if (existing) return existing;
        if (duplicate || attempt >= 3) {
          throw new BrokerError(
            `Order ${order.clientOrderId} could not be placed`,
            res?.status ?? 0,
          );
        }
        await sleep(this.retryDelayMs * 2 ** attempt);
        continue;
      }
      throw new BrokerError(
        `Alpaca rejected the ${order.side} ${order.type} order for ${order.qty} ${order.symbol}: ${res?.status} ${messageOf(res?.body)}`,
        res?.status ?? 0,
      );
    }
  }

  private async byClientId(clientOrderId: string): Promise<OrderState | null> {
    const res = await this.request(
      "GET",
      `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`,
    );
    return res.status === 200 && res.body ? parseOrder(res.body as RawOrder) : null;
  }

  async order(id: string): Promise<OrderState> {
    return parseOrder((await this.ok("GET", `/v2/orders/${encodeURIComponent(id)}`)) as RawOrder);
  }

  async fills(date: string, symbol: string): Promise<Fill[]> {
    const out: Fill[] = [];
    let pageToken: string | null = null;
    for (let page = 0; page < 50; page++) {
      const params = new URLSearchParams({ date, direction: "asc", page_size: "100" });
      if (pageToken) params.set("page_token", pageToken);
      const body = await this.ok("GET", `/v2/account/activities/FILL?${params}`);
      const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
      for (const row of rows) {
        if (String(row.symbol ?? "").toUpperCase() !== symbol.toUpperCase()) continue;
        out.push({
          orderId: String(row.order_id ?? ""),
          time: String(row.transaction_time ?? ""),
          side: String(row.side ?? "").startsWith("sell") ? "sell" : "buy",
          qty: Math.abs(Number(row.qty ?? 0)),
          price: Number(row.price ?? Number.NaN),
        });
      }
      if (rows.length < 100) break;
      pageToken = String(rows[rows.length - 1].id ?? "");
      if (!pageToken) break;
    }
    return out.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  }
}
