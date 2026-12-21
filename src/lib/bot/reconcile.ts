import { ALPACA_SPY_COSTS } from "../backtest/check.ts";
import { runBacktest } from "../backtest/engine.ts";
import { newYorkMinuteToUtcMs } from "../backtest/sessions.ts";
import type { CostModel, Session, Sizing, StrategyParams, Trade } from "../backtest/types.ts";
import type { Fill, JournalEvent } from "./types.ts";

/**
 * The daily check: what the bot actually did at the broker, next to what the
 * backtest does on the same day with the same rules. Differences come from
 * fills (slippage), from the bot seeing IEX prices where the backtest sees the
 * consolidated tape, and from the bot leaving a minute before the close.
 */

export interface BotTrade {
  side: 1 | -1;
  shares: number;
  entryIndex: number;
  /** Null if the position was still open at the end of the fills. */
  exitIndex: number | null;
  entryPrice: number;
  exitPrice: number | null;
}

/** Round trips rebuilt from fills by following the position through the day. */
export function tradesFromFills(fills: readonly Fill[], openMs: number): BotTrade[] {
  const sorted = [...fills].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const trades: BotTrade[] = [];
  const indexOf = (time: string) => Math.floor((Date.parse(time) - openMs) / 60_000);
  let position = 0;
  let current: {
    side: 1 | -1;
    shares: number;
    entryIndex: number;
    cost: number;
    exitQty: number;
    exitValue: number;
    exitIndex: number;
  } | null = null;

  for (const fill of sorted) {
    let qty = fill.side === "buy" ? fill.qty : -fill.qty;
    while (qty !== 0) {
      if (position === 0 || Math.sign(qty) === Math.sign(position)) {
        // Opening or adding.
        if (!current) {
          current = {
            side: qty > 0 ? 1 : -1,
            shares: 0,
            entryIndex: indexOf(fill.time),
            cost: 0,
            exitQty: 0,
            exitValue: 0,
            exitIndex: 0,
          };
        }
        current.shares += Math.abs(qty);
        current.cost += Math.abs(qty) * fill.price;
        position += qty;
        qty = 0;
      } else {
        // Reducing: never past zero within this step.
        const step = Math.sign(qty) * Math.min(Math.abs(qty), Math.abs(position));
        position += step;
        qty -= step;
        if (current) {
          current.exitQty += Math.abs(step);
          current.exitValue += Math.abs(step) * fill.price;
          current.exitIndex = indexOf(fill.time);
        }
        if (position === 0 && current) {
          trades.push({
            side: current.side,
            shares: current.shares,
            entryIndex: current.entryIndex,
            exitIndex: current.exitIndex,
            entryPrice: current.cost / current.shares,
            exitPrice: current.exitValue / current.exitQty,
          });
          current = null;
        }
      }
    }
  }
  if (current) {
    trades.push({
      side: current.side,
      shares: current.shares,
      entryIndex: current.entryIndex,
      exitIndex: null,
      entryPrice: current.cost / current.shares,
      exitPrice: null,
    });
  }
  return trades;
}

export interface TradePair {
  bot: BotTrade;
  backtest: Trade;
  /** $/share the bot paid more (or received less) than the backtest on entry. */
  entrySlip: number;
  entrySlipBp: number;
  exitSlip: number | null;
  exitSlipBp: number | null;
  botReturn: number | null;
  backtestReturn: number;
}

export interface FillCheck {
  brokerFills: number;
  bought: number;
  sold: number;
  /** Broker fills on orders the bot's journal does not list (placed by hand, or by another run). */
  unknown: Fill[];
  /** Fills the journal records that the broker does not show. */
  missing: JournalEvent[];
  /** Protective stops that filled at the broker. */
  stopFills: number;
}

export interface Reconciliation {
  date: string;
  symbol: string;
  pairs: TradePair[];
  botOnly: BotTrade[];
  backtestOnly: Trade[];
  fillCheck: FillCheck;
  outcome: string | null;
  reason: string | null;
  pnl: number | null;
  lastEquity: number | null;
  orders: number | null;
  notable: JournalEvent[];
  closeExitMinutes: number;
}

const ZERO_COSTS: CostModel = {
  commissionPerShare: 0,
  halfSpreadPerShare: 0,
  slippagePerShare: 0,
  secFeeRate: 0,
  tafPerShare: 0,
  tafMaxPerTrade: 0,
};

/** The bot's settings as journaled when the day started. */
export function settingsFromJournal(
  events: readonly JournalEvent[],
): { symbol: string; strategy: StrategyParams; sizing: Sizing } | null {
  const start = events.find((e) => e.type === "start");
  const settings = start?.settings as
    { symbol?: string; strategy?: StrategyParams; sizing?: Sizing } | undefined;
  if (!settings?.symbol || !settings.strategy || !settings.sizing) return null;
  return { symbol: settings.symbol, strategy: settings.strategy, sizing: settings.sizing };
}

export function reconcile(input: {
  date: string;
  symbol: string;
  strategy: StrategyParams;
  sizing: Sizing;
  /** Consolidated sessions up to and including `date`. */
  sessions: readonly Session[];
  brokerFills: readonly Fill[];
  journal: readonly JournalEvent[];
}): Reconciliation {
  const { date, sessions } = input;
  const session = sessions.find((s) => s.date === date);
  if (!session) throw new Error(`No consolidated bars for ${date} yet`);
  const openMs = newYorkMinuteToUtcMs(date, session.openMinute);

  const result = runBacktest(sessions, {
    strategy: input.strategy,
    sizing: input.sizing,
    costs: ZERO_COSTS,
    costMultiplier: 0,
    startingEquity: 100_000,
  });
  const backtest = result.trades.filter((t) => t.date === date);
  const bot = tradesFromFills(input.brokerFills, openMs);

  const used = new Set<number>();
  const pairs: TradePair[] = [];
  const botOnly: BotTrade[] = [];
  for (const trade of bot) {
    const j = backtest.findIndex(
      (t, idx) =>
        !used.has(idx) && t.side === trade.side && Math.abs(t.entryIndex - trade.entryIndex) <= 1,
    );
    if (j < 0) {
      botOnly.push(trade);
      continue;
    }
    used.add(j);
    const bt = backtest[j];
    const entrySlip = trade.side * (trade.entryPrice - bt.entryPrice);
    const exitSlip =
      trade.exitPrice === null ? null : trade.side * (bt.exitPrice - trade.exitPrice);
    pairs.push({
      bot: trade,
      backtest: bt,
      entrySlip,
      entrySlipBp: (entrySlip / bt.entryPrice) * 1e4,
      exitSlip,
      exitSlipBp: exitSlip === null ? null : (exitSlip / bt.exitPrice) * 1e4,
      botReturn:
        trade.exitPrice === null ? null : trade.side * (trade.exitPrice / trade.entryPrice - 1),
      backtestReturn: bt.side * (bt.exitPrice / bt.entryPrice - 1),
    });
  }
  const backtestOnly = backtest.filter((_, idx) => !used.has(idx));

  const ordersById = new Map<string, JournalEvent>();
  for (const e of input.journal) if (e.type === "order" && e.id) ordersById.set(String(e.id), e);
  const brokerOrderIds = new Set(input.brokerFills.map((f) => f.orderId));
  const fillCheck: FillCheck = {
    brokerFills: input.brokerFills.length,
    bought: input.brokerFills.filter((f) => f.side === "buy").reduce((s, f) => s + f.qty, 0),
    sold: input.brokerFills.filter((f) => f.side === "sell").reduce((s, f) => s + f.qty, 0),
    unknown: input.brokerFills.filter((f) => !ordersById.has(f.orderId)),
    missing: input.journal.filter(
      (e) => e.type === "fill" && e.orderId && !brokerOrderIds.has(String(e.orderId)),
    ),
    stopFills: new Set(
      input.brokerFills
        .filter((f) => ordersById.get(f.orderId)?.purpose === "stop")
        .map((f) => f.orderId),
    ).size,
  };
  const end = [...input.journal].reverse().find((e) => e.type === "end");

  return {
    date,
    symbol: input.symbol,
    pairs,
    botOnly,
    backtestOnly,
    fillCheck,
    outcome: end ? String(end.outcome) : null,
    reason: end?.reason ? String(end.reason) : null,
    pnl: typeof end?.pnl === "number" ? end.pnl : null,
    lastEquity: typeof end?.lastEquity === "number" ? end.lastEquity : null,
    orders: typeof end?.orders === "number" ? end.orders : null,
    notable: input.journal.filter((e) =>
      [
        "position_changed",
        "loss_limit",
        "halt",
        "stopped",
        "error",
        "flatten_failed",
        "leftover",
        "bar_missing",
        "no_bars",
        "skip",
      ].includes(e.type),
    ),
    closeExitMinutes: session.bars.length - 1,
  };
}

function money(x: number): string {
  const sign = x < 0 ? "−" : "";
  return `${sign}$${Math.abs(x).toFixed(2)}`;
}

function pct(x: number | null): string {
  return x === null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}%`;
}

function bp(x: number | null): string {
  if (x === null) return "—";
  return `${x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)} bp`;
}

function side(s: 1 | -1): string {
  return s === 1 ? "Long" : "Short";
}

function minuteLabel(index: number | null, openMinute = 570): string {
  if (index === null) return "open";
  const m = openMinute + index;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function renderReconciliation(r: Reconciliation, openMinute = 570): string {
  const lines: string[] = [];
  // A backtest exit at the close fills at the last bar's close: the bell itself.
  const backtestExitLabel = (t: Trade) =>
    t.exitReason === "close" && t.exitIndex === r.closeExitMinutes
      ? minuteLabel(t.exitIndex + 1, openMinute)
      : minuteLabel(t.exitIndex, openMinute);
  lines.push(`# Paper bot vs backtest: ${r.symbol} on ${r.date}`, "");
  const pnlText =
    r.pnl === null
      ? "P&L not recorded"
      : `P&L ${money(r.pnl)}${r.lastEquity ? ` (${pct(r.pnl / r.lastEquity)} of the account)` : ""}`;
  lines.push(
    `Day ended: **${r.outcome ?? "unknown"}**${r.reason ? ` (${r.reason})` : ""}. ` +
      `${r.orders ?? "?"} orders. ${pnlText}.`,
    "",
  );

  lines.push("## Trades the bot and the backtest both made", "");
  if (!r.pairs.length) {
    lines.push("None.", "");
  } else {
    lines.push(
      "| Side | In (bot / backtest) | Out (bot / backtest) | Bot return | Backtest return | Entry slip | Exit slip |",
      "|---|---|---|---|---|---|---|",
    );
    for (const p of r.pairs) {
      lines.push(
        `| ${side(p.bot.side)} | ${minuteLabel(p.bot.entryIndex, openMinute)} ${p.bot.entryPrice.toFixed(2)} / ` +
          `${minuteLabel(p.backtest.entryIndex, openMinute)} ${p.backtest.entryPrice.toFixed(2)} | ` +
          `${minuteLabel(p.bot.exitIndex, openMinute)} ${p.bot.exitPrice?.toFixed(2) ?? "—"} / ` +
          `${backtestExitLabel(p.backtest)} ${p.backtest.exitPrice.toFixed(2)} (${p.backtest.exitReason}) | ` +
          `${pct(p.botReturn)} | ${pct(p.backtestReturn)} | ${bp(p.entrySlipBp)} | ${bp(p.exitSlipBp)} |`,
      );
    }
    const entryAvg = r.pairs.reduce((s, p) => s + p.entrySlipBp, 0) / r.pairs.length;
    const exits = r.pairs.filter((p) => p.exitSlipBp !== null);
    const exitAvg = exits.length
      ? exits.reduce((s, p) => s + (p.exitSlipBp ?? 0), 0) / exits.length
      : null;
    const perShare = ALPACA_SPY_COSTS.halfSpreadPerShare + ALPACA_SPY_COSTS.slippagePerShare;
    const price = r.pairs.reduce((s, p) => s + p.backtest.entryPrice, 0) / r.pairs.length;
    lines.push(
      "",
      `Average slip: ${bp(entryAvg)} on entries, ${bp(exitAvg)} on exits. ` +
        "Positive means the bot did worse than the backtest, which sees prices without costs here. " +
        `The backtester's cost estimate is $${perShare.toFixed(3)} a share on each fill ` +
        `(half a one-cent spread plus slippage), about ${bp((perShare / price) * 1e4)} at these prices.`,
      "",
    );
    if (r.pairs.some((p) => p.backtest.exitReason === "close")) {
      lines.push(
        "Exits at the close: the bot sells a minute early (market orders after 16:00 do not fill), " +
          "the backtest at the 16:00 close, so part of that exit difference is the last minute's move.",
        "",
      );
    }
  }

  if (r.botOnly.length || r.backtestOnly.length) {
    lines.push("## Trades only one of them made", "");
    for (const t of r.botOnly) {
      lines.push(
        `- Bot only: ${side(t.side)} ${t.shares} at ${minuteLabel(t.entryIndex, openMinute)} ${t.entryPrice.toFixed(2)}` +
          (t.exitPrice === null
            ? ", still open"
            : `, out ${minuteLabel(t.exitIndex, openMinute)} ${t.exitPrice.toFixed(2)}`),
      );
    }
    for (const t of r.backtestOnly) {
      lines.push(
        `- Backtest only: ${side(t.side)} at ${minuteLabel(t.entryIndex, openMinute)} ${t.entryPrice.toFixed(2)}, ` +
          `out ${backtestExitLabel(t)} ${t.exitPrice.toFixed(2)} (${t.exitReason})`,
      );
    }
    lines.push(
      "",
      "The usual cause: the bot decides on the free IEX feed (about 2% of the volume) while the backtest " +
        "uses the full consolidated tape, so a price that only just crosses a band can differ between them. " +
        "Occasional mismatches are expected; frequent ones mean the paper results will not track the backtest.",
      "",
    );
  }

  lines.push("## Broker check", "");
  const f = r.fillCheck;
  lines.push(
    `The broker shows ${f.brokerFills} fills: ${f.bought} shares bought, ${f.sold} sold` +
      (f.stopFills
        ? `, including ${f.stopFills} protective stop${f.stopFills === 1 ? "" : "s"}.`
        : "."),
  );
  if (!f.unknown.length && !f.missing.length) {
    lines.push(
      "Every fill matches an order in the bot's journal, and every fill the bot recorded is at the broker.",
    );
  }
  for (const fill of f.unknown) {
    lines.push(
      `- **Not the bot's order:** ${fill.side} ${fill.qty} at ${fill.price.toFixed(2)} (${fill.time}). ` +
        "Placed by hand or by another run.",
    );
  }
  for (const e of f.missing) {
    lines.push(
      `- **Missing at the broker:** the journal records a ${String(e.side)} of ${String(e.qty)} that the broker does not show.`,
    );
  }
  if (f.bought !== f.sold) {
    lines.push("", "**The day did not end flat at the broker.** Check the Alpaca paper dashboard.");
  }
  lines.push("");

  if (r.notable.length) {
    lines.push("## Events worth a look", "");
    for (const e of r.notable) {
      const rest = Object.entries(e)
        .filter(([key]) => key !== "type" && key !== "at")
        .map(
          ([key, value]) =>
            `${key} ${typeof value === "number" ? Number(value.toFixed(2)) : JSON.stringify(value)}`,
        )
        .join(", ");
      lines.push(
        `- ${e.at.slice(11, 19)} UTC ${e.type.replace(/_/g, " ")}${rest ? `: ${rest}` : ""}`,
      );
    }
    lines.push("");
  }
  return lines.join("\n");
}
