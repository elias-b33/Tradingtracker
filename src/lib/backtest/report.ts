import type { ExpectedRange } from "./analysis.ts";
import { REGIME_THRESHOLDS } from "./analysis.ts";
import type { CheckOutcome, HoldoutOutcome } from "./check.ts";
import type { PerformanceSummary, TradeSummary } from "./metrics.ts";
import {
  MATCH_RULES,
  PAPER_MONTHLY,
  PAPER_MONTHS,
  PAPER_SAMPLE_END,
  PAPER_SOURCE,
  PAPER_YEARLY,
  type MatchVerdict,
  type ReplicationOutcome,
  type ReplicationVariant,
} from "./replicate.ts";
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
      : `Already used ${context.holdoutUses.length} time(s); last result ${describeUse(context.holdoutUses[context.holdoutUses.length - 1])}`;
  const lastUse = context.holdoutUses[context.holdoutUses.length - 1];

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
          lastUse ? (holdoutRunPassed(lastUse) ? "PASS" : "FAIL") : "pending",
        ],
      ],
    ),
    "",
    verdict,
    "",
    ...(outcome.expectedHoldout ? expectationLines(outcome.expectedHoldout) : []),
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
    "## Every year, including the ones walk-forward can't test",
    "",
    `Walk-forward needs ${options.minTrainYears} year(s) of history before its first test year, so those years have no walk-forward result. The paper's fixed rules involve no choosing, so they can be run on every year without leaking anything. The first year loses its warm-up days (the noise area needs ${options.strategy.lookbackDays}+ days of history), and the last one ends where the holdout begins.`,
    "",
    table(
      ["Year", "Days", "Paper's fixed rules", "Walk-forward", "Buy-and-hold*", "Stressed days"],
      outcome.allYears.map((y) => [
        String(y.year),
        String(y.days),
        pct(y.paperRules),
        y.walkForward === null ? "training only" : pct(y.walkForward),
        pct(y.buyHold),
        Number.isFinite(y.stressedShare) ? `${(y.stressedShare * 100).toFixed(0)}%` : "n/a",
      ]),
    ),
    "",
    "## By market mood",
    "",
    `Each walk-forward day is labelled by SPY's volatility over the previous 20 days, which is known before the open: calm under ${REGIME_THRESHOLDS.calm * 100}% a year, stressed over ${REGIME_THRESHOLDS.stressed * 100}%. A strategy that only earns when markets are stressed can go years without making money. Returns are average daily return x 252, not compounded.`,
    "",
    table(
      [
        "Mood",
        "Days",
        "Share",
        "Strategy/yr",
        "Strategy Sharpe",
        "Buy-and-hold/yr*",
        "Buy-and-hold Sharpe",
      ],
      outcome.regimes.map((r) => [
        r.regime,
        String(r.days),
        `${(r.share * 100).toFixed(0)}%`,
        r.days ? pct(r.strategyAnnual) : "n/a",
        r.days > 1 ? r.strategySharpe.toFixed(2) : "n/a",
        r.days ? pct(r.buyHoldAnnual) : "n/a",
        r.days > 1 ? r.buyHoldSharpe.toFixed(2) : "n/a",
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

/** Whether a logged holdout run passed (entries from before the range test: if it made money). */
export function holdoutRunPassed(use: HoldoutUse): boolean {
  return use.passed ?? use.netReturn > 0;
}

function describeUse(use: HoldoutUse): string {
  return use.percentile !== undefined && Number.isFinite(use.percentile)
    ? `${pct(use.netReturn)} (percentile ${(use.percentile * 100).toFixed(0)} of the expected range)`
    : pct(use.netReturn);
}

function expectationLines(range: ExpectedRange): string[] {
  return [
    "### What to expect from the holdout",
    "",
    `If the strategy keeps behaving as it did in the walk-forward years, a ${range.horizonDays}-session holdout should return between ${pct(range.p5)} and ${pct(range.p95)} nine times in ten (median ${pct(range.p50)}). Even if nothing is wrong, it loses money ${(range.probLoss * 100).toFixed(0)}% of the time.`,
    "",
    range.p50 > 0
      ? `The holdout passes if it returns at least ${pct(range.p5)}, the 5th percentile. It does not have to be positive: one losing year is normal for a real edge, and one winning year proves little. This range is fixed now, before the holdout is looked at. (From ${range.samples.toLocaleString("en-US")} resamples of the walk-forward days in 20-day blocks.)`
      : "The walk-forward years expect no profit over a period this long, so the holdout cannot pass whatever it returns.",
    "",
  ];
}

export function renderHoldout(outcome: HoldoutOutcome, previousUses: HoldoutUse[]): string {
  const { expected } = outcome;
  const percentile = Number.isFinite(outcome.percentile)
    ? `the ${ordinal(Math.round(outcome.percentile * 100))} percentile`
    : "an unknown percentile";
  const verdict =
    expected.p50 <= 0
      ? `**FAIL:** the walk-forward years themselves expect no profit over a period this long (median ${pct(expected.p50)}), so there is no edge to confirm. The \`check\` gate should have stopped this before the holdout.`
      : outcome.verdict === "below"
        ? `**FAIL:** below the 5th percentile (${pct(expected.p5)}) of what the walk-forward years made plausible. The edge is gone or the backtest was wrong. Per the plan, stop; do not re-tune and re-test the same holdout.`
        : outcome.verdict === "above"
          ? "**PASS:** above the 95th percentile, better than the backtest predicts. Welcome, but do not raise expectations: unusually good periods rarely repeat. Next step per the plan: paper trading (stage 2)."
          : outcome.oneX.totalReturn > 0
            ? "**PASS:** inside the expected range and profitable after costs. Next step per the plan: paper trading (stage 2)."
            : `**PASS, weak:** it lost money, but no more than the backtest says happens in an ordinary year (${(expected.probLoss * 100).toFixed(0)}% chance). That is not evidence the edge is gone, nor evidence it is real. Paper trading (stage 2) is the next test; keep it small.`;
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
    "## Against the expected range",
    "",
    table(
      ["", "Return over the holdout"],
      [
        ["5th percentile (pass line)", pct(expected.p5)],
        ["Median", pct(expected.p50)],
        ["95th percentile", pct(expected.p95)],
        ["Actual, 1x costs", pct(outcome.oneX.totalReturn)],
      ],
    ),
    "",
    `The range is what the walk-forward years make plausible for ${expected.horizonDays} sessions (${expected.samples.toLocaleString("en-US")} resamples in 20-day blocks); ${(expected.probLoss * 100).toFixed(0)}% of them lost money. The actual result landed at ${percentile}.`,
    "",
    ...tradeLines(outcome.trades),
    "",
    verdict,
    "",
    "*Price only, without dividends.",
  ];
  return lines.join("\n") + "\n";
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

// ------------------------------------------------------------ replication

const MATCH_WORDS: Record<MatchVerdict, string> = {
  close: "close",
  rough: "rough",
  mismatch: "no match",
  "too little data": "too few months",
};

function monthName(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function points(x: number): string {
  return Number.isFinite(x) ? `${(x * 100).toFixed(1)} points` : "n/a";
}

function corr(x: number): string {
  return Number.isFinite(x) ? x.toFixed(2) : "n/a";
}

function replicationVerdict(outcome: ReplicationOutcome): string {
  const { best, defaultVariant } = outcome;
  const m = best.months;
  const level = `average month ${pct(m.oursMean)} here against ${pct(m.paperMean)} in the paper`;
  switch (m.verdict) {
    case "too little data":
      return `**Too few months to compare.** At least ${MATCH_RULES.minMonths} full months must overlap the paper's table (January 2016 to January 2025); there are ${m.months}. Fetch from 2016 with \`--from 2016-01-01\`.`;
    case "mismatch":
      return `**Not reproduced.** Neither reading tracks the paper's monthly returns (best correlation ${corr(m.correlation)} over ${m.months} months). Either this code differs from the paper somewhere, or the published results depend on something the paper does not describe. Do not trust the \`check\` results until this is understood.`;
    default: {
      const which =
        best === defaultVariant
          ? "with this tool's default reading"
          : `best with the other reading (${best.description})`;
      const detail =
        m.verdict === "close"
          ? ""
          : m.correlation >= MATCH_RULES.closeCorrelation
            ? " It moves with the paper month by month but earns a different amount; look for a difference in costs or sizing before trusting `check`."
            : " It goes up and down with the paper far more often than chance, but not closely; look at the months that differ most before trusting `check`.";
      const other =
        best === defaultVariant
          ? ""
          : " To test that reading in `check`, add `--stop-check minute` (a new variant).";
      return `**Reproduced ${m.verdict === "close" ? "closely" : "roughly"}** ${which}: monthly correlation ${corr(m.correlation)} over ${m.months} months, ${level}.${detail}${other}`;
    }
  }
}

function variantRow(v: ReplicationVariant): string[] {
  const m = v.months;
  return [
    v.description,
    String(m.months),
    corr(m.correlation),
    m.months ? `${((m.signAgree / m.months) * 100).toFixed(0)}%` : "n/a",
    `${pct(m.oursMean, 2)} / ${pct(m.paperMean, 2)}`,
    v.years.years ? `${v.years.signAgree} of ${v.years.years}` : "n/a",
    pct(v.summary.cagr),
    v.summary.sharpe.toFixed(2),
    MATCH_WORDS[m.verdict],
  ];
}

const PAPER_MONTHS_COUNT = Object.keys(PAPER_MONTHS).length;

/** The months where a reading differs most from the paper, to start any investigation. */
function largestGaps(v: ReplicationVariant, isDefault: boolean): string[] {
  const rows = [...v.monthly]
    .filter(([month]) => PAPER_MONTHS[month] !== undefined)
    .map(([month, ret]) => ({ month, ret, paper: PAPER_MONTHS[month] }))
    .sort((a, b) => Math.abs(b.ret - b.paper) - Math.abs(a.ret - a.paper))
    .slice(0, 8);
  if (!rows.length) return [];
  return [
    `## Months that differ most (${isDefault ? "default" : "closest"} reading)`,
    "",
    table(
      ["Month", "Paper", "Ours", "Gap"],
      rows.map((r) => [
        r.month,
        pct(r.paper),
        pct(r.ret),
        `${r.ret >= r.paper ? "+" : ""}${points(r.ret - r.paper)}`,
      ]),
    ),
    "",
  ];
}

export function renderReplication(
  outcome: ReplicationOutcome,
  context: { dataNote: string; holdoutNote: string },
): string {
  const { best, defaultVariant } = outcome;
  const sameVariant = best === defaultVariant;
  const yearHead = sameVariant
    ? ["Year", "Paper", "Ours", "Gap"]
    : ["Year", "Paper", "Ours, default reading", "Ours, closest reading"];
  const years = Object.keys(PAPER_YEARLY).map(Number);
  const yearRows = years.map((year) => {
    const paper = PAPER_YEARLY[year];
    const ours = (v: ReplicationVariant) => v.yearly.find((y) => y.year === year)?.ret;
    const d = ours(defaultVariant);
    const b = ours(best);
    return sameVariant
      ? [
          String(year),
          pct(paper),
          d === undefined ? "not in data" : pct(d),
          d === undefined ? "" : points(d - paper),
        ]
      : [
          String(year),
          pct(paper),
          d === undefined ? "not in data" : pct(d),
          b === undefined ? "not in data" : pct(b),
        ];
  });
  const months = Object.keys(PAPER_MONTHLY).filter((m) => defaultVariant.monthly.has(m));
  const lines = [
    "# Replication check: this code against the published paper",
    "",
    `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ${context.dataNote}`,
    "",
    `Runs the paper's exact settings on ${outcome.from} to ${outcome.to} (holdout ${context.holdoutNote}, not used): 14-day noise area, x1 band, decisions every 30 minutes, VWAP trailing stop, longs and shorts, sized to 2% daily volatility up to 4x, with the paper's costs ($0.0035/share commission + $0.001/share slippage). Monthly and yearly returns are compared with ${PAPER_SOURCE}.`,
    "",
    'The paper leaves one detail open: whether the VWAP stop is checked only at the half-hour decision times (its stops "can also be triggered only on semi-hourly intervals") or every minute (it closes a position "as soon as" the price crosses). Both readings are run. Fill timing is settled: orders go in just before minute HH:MM and fill at that minute\'s open, as everywhere else in this tool.',
    "",
    `2024 is a full year in the paper's updated table, but its original backtest ended in ${monthName(PAPER_SAMPLE_END)}, so only January-April 2024 were part of it.`,
    "",
    "## Verdict",
    "",
    replicationVerdict(outcome),
    "",
    "## The two readings",
    "",
    table(
      [
        "Reading",
        "Months",
        "Monthly correlation",
        "Same direction",
        "Average month (ours / paper)",
        "Years same sign",
        "Return/yr",
        "Sharpe",
        "Match",
      ],
      outcome.variants.map(variantRow),
    ),
    "",
    ...largestGaps(best, sameVariant),
    "## Year by year",
    "",
    table(yearHead, yearRows),
    "",
  ];
  if (months.length) {
    lines.push(
      "## Months after the paper's original backtest",
      "",
      `The original backtest ended in ${monthName(PAPER_SAMPLE_END)}; the authors reported these later months in updates, so they were not used to design the strategy.`,
      "",
      table(
        sameVariant
          ? ["Month", "Paper", "Ours"]
          : ["Month", "Paper", "Ours, default", "Ours, closest"],
        months.map((m) =>
          sameVariant
            ? [m, pct(PAPER_MONTHLY[m]), pct(defaultVariant.monthly.get(m)!)]
            : [
                m,
                pct(PAPER_MONTHLY[m]),
                pct(defaultVariant.monthly.get(m)!),
                pct(best.monthly.get(m) ?? Number.NaN),
              ],
        ),
      ),
      "",
    );
  }
  lines.push(
    "## How to read this",
    "",
    `- The verdict comes from the ${PAPER_MONTHS_COUNT} published months from January 2016 to January 2025, not the 9 years: 9 numbers can line up by luck, about 100 months rarely do. **close**: monthly correlation at least ${MATCH_RULES.closeCorrelation} and an average month within ${points(MATCH_RULES.closeMeanGap)} of the paper's. **rough**: correlation at least ${MATCH_RULES.roughCorrelation}, which random prices almost never reach over ${MATCH_RULES.minMonths}+ months. Fewer than ${MATCH_RULES.minMonths} months is too few to judge.`,
    "- Only full months are compared: the first month (warm-up), the last month (cut by the holdout) and months with missing days are left out. Years with under 200 trading days are left out of the yearly table.",
    "- Some gap is normal: the data feed (the paper used IQFeed, this uses Alpaca's consolidated feed), how missing minutes are filled, the exact fill prices and the volatility estimate all differ a little, and at up to 4x leverage small differences grow.",
    "- A clear mismatch means the `check` results may be testing a different strategy from the one the paper describes.",
    "- These two runs are logged as variants and count toward the Deflated Sharpe ratio in `check`, because their results have now been seen.",
  );
  return lines.join("\n") + "\n";
}
