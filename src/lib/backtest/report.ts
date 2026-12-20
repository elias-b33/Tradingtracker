import type { CheckOutcome, HoldoutOutcome } from "./check.ts";
import type { PerformanceSummary, TradeSummary } from "./metrics.ts";
import type { HoldoutUse } from "./store.ts";
import type { CostModel } from "./types.ts";
import { strategyLabel } from "./walk-forward.ts";

export function pct(x: number, digits = 1): string {
  if (!Number.isFinite(x)) return "n/a";
  return `${x >= 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;
}

/** Basis points (hundredths of a percent). */
export function bps(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return "n/a";
  return `${(x * 10_000).toFixed(digits)} bp`;
}

/** Markdown table with padded columns, readable both raw in a terminal and rendered. */
export function table(head: string[], rows: string[][]): string {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) =>
    `| ${cells.map((c, i) => (c ?? "").padEnd(widths[i])).join(" | ")} |`;
  return [
    line(head),
    `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`,
    ...rows.map(line),
  ].join("\n");
}

function summaryRow(label: string, s: PerformanceSummary): string[] {
  return [
    label,
    pct(s.cagr),
    pct(s.annualVol),
    s.sharpe.toFixed(2),
    pct(-s.maxDrawdown),
    pct(s.worstDay),
    `${(s.exposure * 100).toFixed(0)}%`,
  ];
}

const SUMMARY_HEAD = [
  "",
  "Return/yr",
  "Volatility",
  "Sharpe",
  "Max drawdown",
  "Worst day",
  "Time in market",
];

function tradeLines(t: TradeSummary): string[] {
  const exits = Object.entries(t.byExit)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return [
    `- Trades: ${t.count} (${t.perDay.toFixed(2)} a day), win rate ${(t.winRate * 100).toFixed(0)}%, profit factor ${Number.isFinite(t.profitFactor) ? t.profitFactor.toFixed(2) : "n/a"}`,
    `- Per trade, as a share of the position: gross ${bps(t.avgGrossReturn)}, costs ${bps(t.avgCostReturn)}, net ${bps(t.avgNetReturn)} (t-stat ${t.tStat.toFixed(2)})`,
    `- Exits: ${exits || "none"}`,
  ];
}

export function costLine(costs: CostModel): string {
  return `half-spread $${costs.halfSpreadPerShare}/share + slippage $${costs.slippagePerShare}/share on every fill, other fees $${costs.commissionPerShare}/share; sells add SEC ${(costs.secFeeRate * 1e6).toFixed(2)} per $1M and FINRA TAF $${costs.tafPerShare}/share (max $${costs.tafMaxPerTrade})`;
}

export function renderCheck(
  outcome: CheckOutcome,
  context: { title: string; dataNote: string; holdoutUses: HoldoutUse[]; demo?: boolean },
): string {
  const { main, options } = outcome;
  const holdoutStatus = !outcome.holdout
    ? "No holdout configured"
    : context.holdoutUses.length === 0
      ? `Not run yet (${outcome.holdout.from} to ${outcome.holdout.to})`
      : `Already used ${context.holdoutUses.length} time(s); last result ${pct(context.holdoutUses[context.holdoutUses.length - 1].netReturn)}`;

  const verdict = outcome.readyForHoldout
    ? context.holdoutUses.length === 0
      ? "**PASS: ready for the one-time holdout test** (`npm run backtest -- holdout`). Do not change anything first."
      : "**PASS in-sample**, but the holdout has already been used, so it is no longer a clean test."
    : "**FAIL: stop here.** Per the plan, do not tune parameters until it passes. Try a different idea or stop.";

  const lines: string[] = [
    `# ${context.title}`,
    "",
    `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${context.dataNote}`,
    "",
    `- In-sample: ${outcome.inSample.from} to ${outcome.inSample.to} (${outcome.inSample.sessions} sessions).`,
    `- Holdout: ${outcome.holdout ? `${outcome.holdout.from} to ${outcome.holdout.to} (${outcome.holdout.sessions} sessions), not used by this check.` : "none."}`,
    `- Base rules: ${strategyLabel(options.strategy)}; sizing ${options.sizing.kind === "fixed" ? `${options.sizing.leverage}x` : `vol target ${pct(options.sizing.dailyTarget)} a day, max ${options.sizing.maxLeverage}x`}.`,
    `- Costs (1x): ${costLine(options.costs)}.`,
    "",
    "## Gate",
    "",
    table(
      ["Test", "Result", "Pass"],
      [
        ...outcome.gate.map((g) => [g.name, g.value, g.pass ? "PASS" : "FAIL"]),
        [
          "Untouched holdout, run once",
          holdoutStatus,
          context.holdoutUses.length
            ? context.holdoutUses[context.holdoutUses.length - 1].netReturn > 0
              ? "PASS"
              : "FAIL"
            : "pending",
        ],
      ],
    ),
    "",
    verdict,
    "",
    "## Walk-forward results (out of sample, 1x costs)",
    "",
    "Each year is traded with the settings that scored best on earlier years only.",
    "",
    table(SUMMARY_HEAD, [
      summaryRow("Strategy", main.oos),
      summaryRow("SPY buy-and-hold*", outcome.buyHold),
    ]),
    "",
    `Probability the true Sharpe is above zero, before correcting for the ${outcome.dsr.trials} variants tried: ${main.oos.psr.toFixed(2)}. After correcting (Deflated Sharpe): ${outcome.dsr.dsr.toFixed(2)}.`,
    "",
    ...tradeLines(main.trades),
    "",
    "### Year by year",
    "",
    table(
      ["Year", "Settings chosen from earlier years", "Strategy", "Buy-and-hold*"],
      main.folds.map((f) => [
        String(f.year),
        strategyLabel(f.chosen),
        pct(f.testReturn),
        pct(outcome.buyHoldYears.find((y) => y.year === f.year)?.ret ?? Number.NaN),
      ]),
    ),
    "",
    "## Cost sensitivity",
    "",
    "Walk-forward is re-run at each cost level, so the settings chosen can differ.",
    "",
    table(
      [
        "Costs",
        "Return/yr",
        "Sharpe",
        "Max drawdown",
        "Gross per trade",
        "Cost per trade",
        "Net per trade",
      ],
      outcome.scenarios.map((s) => [
        `${s.multiplier}x`,
        pct(s.oos.cagr),
        s.oos.sharpe.toFixed(2),
        pct(-s.oos.maxDrawdown),
        bps(s.trades.avgGrossReturn),
        bps(s.trades.avgCostReturn),
        bps(s.trades.avgNetReturn),
      ]),
    ),
    "",
    "## The paper's fixed rules on the same years (reference only)",
    "",
    table(
      SUMMARY_HEAD,
      outcome.baselines.map((b) => summaryRow(b.label, b.summary)),
    ),
    "",
    "## Notes",
    "",
    "- *Buy-and-hold is price only; it leaves out dividends (about 1.5% a year for SPY).",
    "- Every rule or sizing change you try is logged as a new variant and lowers the Deflated Sharpe. Cost changes are not variants.",
    "- Fills happen at the next minute's open after a decision, never at the price that triggered it.",
    `- The settings walk-forward would trade next: ${outcome.nextChoice?.label ?? "none"}.`,
  ];
  if (context.demo) {
    lines.splice(
      2,
      0,
      "> **Demo on random data.** These prices are a random walk with no pattern at all, so the correct overall result is FAIL. Single lines can still pass by luck on one random sample; the Deflated Sharpe test exists to catch exactly that.",
      "",
    );
  }
  return lines.join("\n") + "\n";
}

export function renderHoldout(outcome: HoldoutOutcome, previousUses: HoldoutUse[]): string {
  const passed = outcome.oneX.totalReturn > 0;
  const lines = [
    "# Holdout test (one time only)",
    "",
    `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Period ${outcome.from} to ${outcome.to}, never used to choose anything.`,
    "",
    previousUses.length
      ? `> **Warning:** the holdout was already used ${previousUses.length} time(s) before this run. Results are no longer a clean test, and repeated looks make false passes likely.`
      : "> This is the first and only clean look at the holdout.",
    "",
    `Settings frozen from in-sample data: ${outcome.label}.`,
    "",
    table(SUMMARY_HEAD, [
      summaryRow("Strategy, 1x costs", outcome.oneX),
      summaryRow("Strategy, 2x costs", outcome.twoX),
      summaryRow("SPY buy-and-hold*", outcome.buyHold),
    ]),
    "",
    `Total return over the holdout: ${pct(outcome.oneX.totalReturn)} at 1x costs, ${pct(outcome.twoX.totalReturn)} at 2x costs, against ${pct(outcome.buyHold.totalReturn)} for buy-and-hold.`,
    "",
    ...tradeLines(outcome.trades),
    "",
    passed
      ? "**PASS:** positive after costs on data it never saw. Next step per the plan: paper trading (stage 2)."
      : "**FAIL:** not profitable on data it never saw. Per the plan, stop; do not re-tune and re-test the same holdout.",
    "",
    "*Price only, without dividends.",
  ];
  return lines.join("\n") + "\n";
}
