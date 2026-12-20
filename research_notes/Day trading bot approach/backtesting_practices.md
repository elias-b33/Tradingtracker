# Backtesting intraday (1-minute bar) strategies honestly: practices and pitfalls for a TypeScript backtester

Scope note: research done 2026-12-20. Primary sources read in full or in part: the Bailey & López de Prado Deflated Sharpe Ratio paper (PDF text extracted, formulas checked by recomputing the paper's worked example), the Harvey & Liu "Backtesting" paper (PDF text extracted), the backtesting.py and vectorbt source code (fill and stop logic read directly), QuantConnect LEAN docs, Alpaca docs, the NYSE calendar, and search summaries for Frazzini/Israel/Moskowitz, the PBO paper, the MinBTL paper and Kaiko crypto liquidity research. Where a number comes only from a search summary rather than the primary document, that is flagged.

## 1. How should commissions, spread, slippage and market impact be modeled for retail-sized orders (US stocks/ETFs, BTC/ETH)?

### Takeaway
For retail-sized orders, cost is mostly half the bid-ask spread plus fees plus a slippage buffer; market impact is negligible at retail size. Institutional "credible study" numbers (Frazzini et al.: about 6-9 bps average impact) are for large orders, so they are an upper bound, not a floor. The big cost for an Alpaca-connected app is crypto fees: Alpaca's lowest crypto tier charges 25 bps taker per side, which on 1-minute strategies will usually swamp any edge. All costs must be charged on both entry and exit.

### Cited Findings
**Institutional benchmark (Frazzini, Israel & Moskowitz, "Trading Costs", AQR 2018)**
- Based on about $1.7 trillion of live execution data from one large institutional manager across 21 developed equity markets over 19 years — [SSRN: Trading Costs](https://papers.ssrn.com/abstract=3229719); summary in [Alpha Architect](https://alphaarchitect.com/2018/08/14/the-best-research-paper-ever-written-on-trading-costs/)
- Market impact averages just under 9 bps for trades completed within a day; the median is just over 6 bps; dollar-weighted it is just over 15 bps because the largest trades cost the most — [Alpha Architect summary](https://alphaarchitect.com/2018/08/14/the-best-research-paper-ever-written-on-trading-costs/) (figures from a search summary of the paper and secondary write-ups, not re-read from the PDF)
- Impact grows with trade size but concavely (it rises at a decreasing rate). About 85% of impact is permanent, with only about 1.26 bps reversing within 24 hours — same sources as above
- The authors say real trading costs are "an order of magnitude smaller than previous studies suggest". These are costs for a sophisticated institution using passive, liquidity-providing algorithms. The sources do not say how well they apply to small investors — [Alpha Architect](https://alphaarchitect.com/2018/08/14/the-best-research-paper-ever-written-on-trading-costs/)

**Library defaults: most tools assume zero cost unless told otherwise**
- QuantConnect LEAN's default brokerage model "uses the NullSlippageModel to model zero slippage for all securities". LEAN also ships a VolumeShareSlippageModel whose slippage depends on order size relative to bar volume, and which is "more accurate at denser resolutions" — [QuantConnect Slippage Key Concepts](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/slippage/key-concepts)
- LEAN defines slippage as "the difference between the fill price you expect to get for an order and the actual fill price". It can be positive or negative, and it grows with engine/brokerage latency and volatility — [QuantConnect Slippage Key Concepts](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/slippage/key-concepts)
- backtesting.py exposes `spread` ("the constant bid-ask spread rate (relative to the price)") and `commission`, which "is applied twice: at trade entry and at trade exit". Before v0.4.0 commission was charged only once. Negative commission is treated as a maker rebate — [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html)
- vectorbt's `from_signals` simulator takes `fees` (proportional), `fixed_fees`, `slippage` (proportional), `min_size`, `size_granularity` and even `reject_prob`, all defaulting to 0 — [vectorbt source, portfolio/nb.py](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/nb.py)

**US equities on Alpaca (commission-free, but regulatory fees on sells)**
- The SEC Section 31 fee rises from $0.00 to $20.60 per million dollars of covered sales, effective trade date April 4, 2026 (0.206 bps on sell notional) — [FINRA Information Notice 3/17/26](https://www.finra.org/rules-guidance/notices/information-notice-20260317)
- FINRA TAF was listed by Alpaca in 2021 as $0.000166/share, capped at $8.30/trade. This may be out of date — [Alpaca blog: REG/TAF fees](https://alpaca.markets/blog/reg-taf-fees)
- Alpaca lists a CAT fee of 0.000046 per executed equivalent share. REG and TAF are taken from sale proceeds. Fees are rounded to USD precision, so a total of 0.00083 rounds up to $0.01 — [Alpaca Regulatory Fees docs](https://docs.alpaca.markets/docs/regulatory-fees)

**Crypto on Alpaca**
- Alpaca's crypto Tier 1 (0-$100k 30-day volume): 15 bps maker / 25 bps taker. The fee is charged in the asset received. Supported order types are market, limit and stop-limit. Trading runs 24/7 — [Alpaca Crypto Trading docs](https://docs.alpaca.markets/docs/crypto-trading)

**Crypto spreads (BTC/ETH)**
- Kaiko quotes spreads in bps (2 bps = 0.02%) — [Kaiko: A cheatsheet for bid-ask spreads](https://research.kaiko.com/insights/a-cheatsheet-for-bid-ask-spreads)
- Around the January 2024 spot-ETF approvals, BTC spreads on Coinbase and Bitstamp peaked at 6.7 and 1.7 bps, then fell below 1 bp. Binance and OKX already had very low spreads — [crypto.news, citing Kaiko](https://crypto.news/?p=14245733) (secondary source, 2024 data)
- During stress (the Bybit hack), stablecoin-quoted pairs saw spread increases of more than 3 bps. Kaiko also attributes offshore venues' tighter BTC spreads mainly to fee structures and market-maker incentives, not deeper liquidity. Both points come from a search summary of Kaiko research; the exact article was not verified — [Kaiko research](https://research.kaiko.com/insights/a-cheatsheet-for-bid-ask-spreads)

### Inferences
- **Recommended cost model for v1:** `fill = reference_price × (1 ± (half_spread_bps + slippage_bps)/10,000)` on every fill, plus explicit fees. Use the adverse direction: buys fill higher, sells lower.
  - Liquid large-cap US stocks/ETFs (e.g. SPY, QQQ, AAPL), retail size: start at roughly 1-2 bps half-spread + 1-3 bps slippage per side, plus SEC/TAF/CAT fees on sells.
  - Mid/small caps: tens of bps.
  - BTC/ETH on Alpaca: 25 bps taker fee per side (≈50 bps round trip) plus about 1-5 bps spread/slippage.

  These starting numbers are my synthesis of the sources above, not published standards. Make every parameter user-configurable.
- **Run a cost-sensitivity sweep** (0×, 1×, 2×, 3× the base cost) and report the break-even cost per trade. If the strategy dies at 2× costs, treat it as not robust. Intraday strategies have small average gains per trade, so they are especially sensitive to costs.
- **Retail-size impact is negligible, but add a participation cap.** For example, reject or partially fill any order larger than a few percent of the 1-minute bar's volume, similar to LEAN's VolumeShare idea. This catches strategies that "trade" illiquid names.
- **Model fees in the units the venue uses:** per share (TAF/CAT), per notional (SEC), crypto fee in the received asset. Apply minimum-fee rounding (Alpaca rounds up to $0.01).

### Gaps
- Binance's current spot maker/taker fee schedule was not verified in this session. The commonly cited standard tier is 0.10%/0.10%, with discounts for paying in BNB. Check binance.com's fee page before using it.
- No primary 2025-2026 source was found with a clean per-venue BTC/ETH bid-ask spread in bps. Kaiko's detailed data is paywalled.
- No credible academic source was found giving a "standard" retail slippage assumption in bps for liquid US equities. Practitioner numbers vary and are unsourced.
- The current Alpaca TAF per-share rate for 2026 was not confirmed; the full schedule is at alpaca.markets/disclosures.

## 2. Bar-based fill modeling pitfalls: intrabar SL/TP ordering, filling at the signal bar's close, gaps, VWAP vs close, partial fills, halts

### Takeaway
The safest default is to decide on bar *t*'s close and fill at bar *t+1*'s open, with costs added. When the stop-loss and take-profit are both inside one bar's high-low range, assume the stop-loss was hit first (pessimistic). When a stop is gapped through, fill at the open, not at the stop price. Reference libraries do exactly this; LEAN additionally refuses to fill on stale data. Partial fills and halts are not modeled by default anywhere and need custom logic.

### Cited Findings
**Signal-bar timing**
- backtesting.py: by default "market orders are filled on next bar's open". With `trade_on_close=True`, they fill "with respect to the current bar's closing price instead of the next bar's open" — [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html)
- In source, even with `trade_on_close`, contingent SL/TP orders always fill "on next open" (`price = prev_close if self._trade_on_close and not order.is_contingent else open`) — [backtesting.py source](https://github.com/kernc/backtesting.py/blob/master/backtesting/backtesting.py)
- Inside `next()`, backtesting.py's data arrays are "only as long as the current iteration, simulating gradual price point revelation" (a structural guard against lookahead). The backtest also starts only on the first bar where all indicators are non-NaN — [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html)

**Intrabar ambiguity (SL vs TP, stop vs limit)**
- backtesting.py source comment: "When stop and limit are hit within the same bar, we pessimistically assume limit was hit before the stop (i.e. 'before it counts')" — [backtesting.py source](https://github.com/kernc/backtesting.py/blob/master/backtesting/backtesting.py)
- When an entry stop/limit order fills and its SL/TP would also trigger in the same bar, backtesting.py warns: "Since we can't assert the precise intra-candle price movement, the affected SL/TP order will instead be executed on the next (matching) price/bar, making the result (of this trade) somewhat dubious" — [backtesting.py source](https://github.com/kernc/backtesting.py/blob/master/backtesting/backtesting.py); see [issue #119](https://github.com/kernc/backtesting.py/issues/119)
- vectorbt checks the stop-loss first and evaluates the take-profit only if the SL was not hit in that bar (`if np.isnan(stop_price) and not np.isnan(tp_curr_stop[col])`). The SL therefore wins ties. A stop signal also takes priority over a user signal ("Stop signal comes first") — [vectorbt source, portfolio/nb.py](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/nb.py)

**Gaps**
- vectorbt's `get_stop_price_nb`: "If hit before open, returns open". A stop gapped through at the open fills at the open, otherwise at the stop price if it lies within [low, high] — [vectorbt source](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/nb.py)
- backtesting.py similarly uses `price = max(price, stop_price)` (long) / `min` (short) against the open. Its code notes that the SL fill "is worse than the stop price" when gapped through — [backtesting.py source](https://github.com/kernc/backtesting.py/blob/master/backtesting/backtesting.py)
- vectorbt fills missing OHLC with fallbacks (missing open → close; missing low → min(open, close); missing high → max(open, close)) — [vectorbt source](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/nb.py)

**Stale data, partial fills and auctions (LEAN)**
- "In backtests, the pre-built fill models assume orders completely fill." Partial fills need a custom fill model. LEAN's example caps each fill at 30% of the prior bar's volume and marks the order `PARTIALLY_FILLED` — [QuantConnect Trade Fills Key Concepts](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/trade-fills/key-concepts)
- Stale fills: "If your order is filled with stale data, the fill price may not be realistic." At second/minute resolution, if the latest data is more than one bar older than the order time, the order waits for new data; otherwise it fills at the stale price with a warning — [QuantConnect Trade Fills](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/trade-fills/key-concepts)
- LEAN's built-in models can fill US equity orders at the official opening and closing auction prices — [QuantConnect Trade Fills](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/trade-fills/key-concepts)

### Inferences
Fill-engine rules for the TypeScript backtester:
1. **Timing.** Signals are computed only from bars ≤ *t* and executed at bar *t+1*'s open, plus adverse cost. Offer "fill at signal close" only as an explicitly labeled optimistic mode. In 1-minute trading, the close of bar *t* is not achievable: by the time the bar is known to be closed, the next bar has started.
2. **Stops.**
   - Long SL triggers if `low ≤ SL`; fill at `min(open, SL)` if the bar gapped below, else at SL, then add slippage.
   - Long TP (limit) triggers only if `high > TP`. Requiring a strict breach, or a tick through, is more conservative than touch.
   - If both SL and TP are within [low, high] in the same bar, assume the SL hit first.
   - Optionally resolve ambiguity with finer data (1-second bars or trades) for just those bars, or report the count of ambiguous bars as a quality metric.
3. **Same-bar entry and exit.** Never allow an entry and its SL/TP to both resolve in the entry bar using that bar's high/low unless the entry was a market order at the open. Follow backtesting.py's warning behavior.
4. **Limit orders.** A touch is not a fill. Require price to trade through the limit, or apply a fill probability. Otherwise limit-order strategies look far better than they are.
5. **Missing bars, halts, session boundaries.**
   - Do not fill on a bar that does not exist (no trades that minute) or during a halt. Queue the order until the next real bar, as LEAN does with stale data.
   - Force-flat or carry positions explicitly at session close. Never let a stop "fill" across the overnight gap at the stop price.
6. **Partial fills.** Cap fill size at X% of the bar's volume (LEAN's example uses 30%; a more conservative 1-10% is sensible for retail market orders in thin names). Carry the remainder or cancel it.
7. **VWAP vs close.** Using a bar's VWAP as the fill price is only legitimate if the order is assumed to be worked across that whole bar after the decision. A VWAP fill on the same bar the signal was computed from is lookahead. Next-bar open (or next-bar VWAP for a participation-style fill) plus spread is the honest choice.

### Gaps
- Halts (LULD pauses, regulatory halts) are not modeled in any of the libraries reviewed. No source was found describing how 1-minute vendor bars represent a halted period, beyond the general point that bars only exist when trades occur (not verified for Alpaca specifically).
- No quantitative study was found on how much optimistic SL/TP ordering inflates backtest results. The effect is strategy-specific.

## 3. Data pitfalls: survivorship, corporate actions, IEX vs SIP, missing minutes, extended hours, timezone/DST, early closes

### Takeaway
For an Alpaca-based app, the biggest data trap is that free (Basic) real-time and recent data is IEX-only, about 2.5% of US volume. Volume-based signals and highs/lows computed on IEX bars differ from the consolidated tape (SIP), so backtests should use SIP history (available on the free plan except for the latest 15 minutes). Also normalize everything to America/New_York session time, handle early closes and holidays from an exchange calendar, use split-adjusted prices for signals, and treat missing minutes as "no trade", not zero.

### Cited Findings
- IEX "accounts for approximately ~2.5% of the market volume". SIP "accounts for 100% of the market volume" (CTA + UTP). IEX is the only Alpaca feed usable without a subscription. The `feed` parameter switches source on all stock endpoints — [Alpaca Historical Stock Data](https://docs.alpaca.markets/docs/historical-stock-data-1)
- Alpaca's Basic plan gives real-time equities only from IEX. Basic historical data "is restricted to the latest 15 minutes" (i.e. SIP history is available except the most recent 15 minutes); Algo Trader Plus ($99/month) has no restriction. Historical equities data goes back to 2016 on both plans — [Alpaca About Market Data API](https://docs.alpaca.markets/docs/about-market-data-api)
- Alpaca also offers an overnight feed (BOATS/Blue Ocean ATS) whose trades are "15 minutes delayed and adjusted to fit the bid-ask spread" — [Alpaca Historical Stock Data](https://docs.alpaca.markets/docs/historical-stock-data-1)
- NYSE core session is 9:30 a.m.-4:00 p.m. ET.
  - Early closes at 1:00 p.m. ET include Fri Nov 27 2026, Thu Dec 24 2026 and Fri Nov 26 2027.
  - 2026 holidays include Good Friday Apr 3, Juneteenth Jun 19, and Independence Day observed Fri Jul 3.
  - Pre-market on NYSE Arca runs 4:00-9:30 a.m. and late trading 4:00-8:00 p.m. ET.

  Source: [NYSE Hours & Calendars](https://www.nyse.com/markets/hours-calendars)
- backtesting.py warns that results depend on warm-up: with a 50/200 SMA, simulation starts on bar 201. Indicator NaN warm-up silently shortens the test — [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html)

### Inferences
Data checklist:
- **Feed.**
  - Backtest on SIP bars, but run live/paper signals on whatever feed you will actually trade on. If live is IEX-only, either backtest on IEX bars too or accept a mismatch.
  - IEX volume is about 1/40th of consolidated volume, so volume filters, VWAP and relative-volume features computed on IEX are not comparable to SIP.
  - Record the feed in every backtest's metadata.
- **Time.**
  - Store UTC timestamps. Convert to America/New_York for session logic using an IANA timezone library, never a fixed −5h/−4h offset.
  - US DST shifts the UTC open between 13:30 and 14:30 UTC.
  - Label bars by start time and check which convention the vendor uses.
- **Calendar.**
  - Use an exchange calendar (holidays + 1:00 p.m. early closes) so "minutes to close" and end-of-day flattening are correct on half-days.
  - Exclude extended hours by default. Pre/post-market bars are thin and have wide spreads, so model higher costs if they are included.
  - Crypto has no session, but needs its own "day" definition (UTC midnight).
- **Missing minutes.**
  - A missing 1-minute bar usually means no trades, not zero price or zero volume.
  - Do not forward-fill prices into tradable bars without marking them as synthetic. Don't allow fills on synthetic bars.
  - Count and report the share of missing bars per symbol. A high share signals an illiquid name where costs are underestimated.
- **Corporate actions.**
  - Use split-adjusted prices for indicator continuity. For intraday P&L, use raw prices of the day traded.
  - Ensure adjustments are "as of" a fixed date, so later re-downloads don't silently change historical results.
- **Survivorship.**
  - Building a universe from today's list of liquid tickers (e.g. "current top-100 by volume") excludes delisted and fallen names and inflates results.
  - Use point-in-time universes, or at least fix the universe to a list defined before the test period.
  - For a single-symbol bot trading SPY/QQQ/BTC, survivorship matters less than for stock-picking universes.
- **Warm-up.** Discard the indicator warm-up period from performance stats, and make sure each day's intraday indicators that reset daily (e.g. session VWAP) are computed from that day's bars only.

### Gaps
- Not verified this session:
  - Alpaca's bar construction details: whether bars are built only from trades, which trade conditions are excluded, and that no bar is emitted when no trades occur.
  - Bar timestamp convention.
  - The `adjustment` parameter options (raw/split/dividend/all).

  The relevant API reference page (docs.alpaca.markets/reference/stockbars) was not fetched.
- Whether Alpaca's historical data includes delisted symbols (which matters for survivorship-free universes) was not found.
- Binance 1-minute kline conventions (open-time labeling, UTC) were not checked in this session.

## 4. Overfitting and data snooping: walk-forward, holdout, CPCV, Deflated Sharpe, PBO, White's Reality Check / Hansen SPA, minimum track record length

### Takeaway
Every parameter combination tried is a "trial", and the best of N random strategies has a positive expected Sharpe even when the true Sharpe is zero. The backtester must count trials and deflate the headline Sharpe accordingly (Deflated Sharpe Ratio). It should also validate out-of-sample with walk-forward or purged CV. A simple holdout is not enough if it is reused many times. Concrete rules of thumb from the literature: with 5 years of daily data, try no more than about 45 variations; with 2 years, about 7. Demand DSR ≥ 0.95.

### Cited Findings
**Expected maximum Sharpe under N independent trials (Bailey & López de Prado, JPM 2014)**
- Formula: `E[max SR] ≈ sqrt(V[SR]) × ((1−γ)·Φ⁻¹(1−1/N) + γ·Φ⁻¹(1−1/(N·e)))`, where γ ≈ 0.5772 (Euler-Mascheroni) and V[SR] is the variance of the trial Sharpe estimates. The paper's Python reference is `getExpMaxSR` — [Bailey & López de Prado, The Deflated Sharpe Ratio (PDF)](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf); [SSRN 2460551](https://papers.ssrn.com/abstract=2460551)
- "DSR is a PSR where the rejection threshold is adjusted to reflect the multiplicity of trials": `DSR = Φ[ (SR̂ − SR₀)·sqrt(T−1) / sqrt(1 − γ₃·SR̂ + ((γ₄−1)/4)·SR̂²) ]`, with SR₀ = E[max SR] above, γ₃ = skewness, γ₄ = kurtosis, and T = number of return observations (non-annualized SR) — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- **Worked example:** annualized SR 2.5 on 5 years of daily data (T = 1250), N = 100 trials, V[SR] = 0.5 (annualized), skew −3, kurtosis 10 gives SR₀ = 0.1132 (non-annualized) and DSR ≈ 0.90. The paper says this is "not a legitimate empirical discovery at a 95% confidence level". With N = 46 trials DSR would be 0.9505. With normal returns the 95% threshold is reached at N = 88. I recomputed these exact values (0.9004, 0.9505, 0.9505) from the formulas above — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- The paper recommends that if trials are correlated, the effective number of independent trials should be estimated from the average correlation (its Appendix 3), "Clearly, using M instead of N will overstate" E[max SR] — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- **On holdout:** "Holdout assesses the generality of a model as if a single trial had taken place… If we apply the holdout method enough times (say 20 times for a 95% confidence level), false positives are no longer unlikely: They are expected." Model validation techniques "do not control for backtest overfitting" — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- **On when to stop testing:** "Multiple testing exercises should be carefully planned in advance… Investment theory, not computational power, should motivate what experiments are worth conducting". The paper points to the optimal stopping (1/e "secretary") rule — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)

**Minimum Backtest Length (Bailey, Borwein, López de Prado & Zhu, Notices of the AMS, 2014)**
- "If only 5 years of daily backtest data are available, then no more than 45 strategy variations should be tried"; otherwise an SR ≥ 1.0 is likely "just by chance". With 2 years of daily data the limit is about 7 variations — [Pseudo-Mathematics and Financial Charlatanism (paper record)](https://scholarworks.wmich.edu/math_pubs/40/); [phys.org coverage](https://phys.org/news/2014-04-pseudo-mathematics-financial-charlatanism.pdf) (figures from search summaries of the paper; the AMS PDF itself was blocked)
- "When a backtest does not report the number of configurations that were computed in order to identify the selected configuration, it is impossible to assess the risk of overfitting the backtest" — same sources

**Probability of Backtest Overfitting (Bailey, Borwein, López de Prado & Zhu, J. Computational Finance 2017)**
- PBO is a framework for estimating the probability that the backtest-optimal configuration underperforms out-of-sample. The estimator is combinatorially symmetric cross-validation (CSCV), described as "generic, model-free, nonparametric". Standard hold-out "tend[s] to be unreliable" for investment backtests — [SSRN 2326253](https://papers.ssrn.com/abstract=2326253); [Risk.net](https://www.risk.net/journal-of-computational-finance/2471206/the-probability-of-backtest-overfitting)

**Multiple-testing haircuts (Harvey & Liu, "Backtesting", JPM 2015)**
- A Sharpe ratio can be treated as a t-statistic. With 20 years of monthly data (T = 240), an annual SR of 0.75 has single-test p = 0.0008. After N = 200 tests the adjusted p ≈ 0.15, implying an adjusted SR of 0.32, a haircut of about 60% — [Harvey & Liu, Backtesting (PDF)](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- The haircut is nonlinear: "The highest Sharpe ratios are only moderately penalized while the marginal Sharpe ratios are heavily penalized". A flat 50% rule of thumb is "a serious mistake". In their worked example an annual SR of 1.0 over 120 months (autocorrelation-corrected to 0.912) becomes 0.438 under BHY, a 52% haircut — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- The paper covers the Bonferroni, Holm and BHY (false discovery rate) adjustments. It cites White's "A Reality Check for Data Snooping" and Sullivan, Timmermann & White's bootstrap approach as related methods. It also notes that "true out-of-sample tests of a particular strategy (not a holdout sample of historical data) is a cleaner way to evaluate a strategy's viability" — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- Harvey, Liu & Zhu document at least 316 factors tested in the cross-section of equity returns (a measure of how much the literature has been mined) — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)

### Inferences
- **Illustration (computed from the E[max SR] formula, null of zero skill).**
  - With one year of daily returns, the sampling SD of an annualized Sharpe estimate is about 1.0. The expected best annualized Sharpe from pure noise is then about 1.6 after 10 trials, 2.3 after 50, 2.5 after 100 and 3.3 after 1,000.
  - With 3 years of data: 0.9, 1.3, 1.5 and 1.9 respectively.

  An optimizer grid of 1,000 parameter combos on one year of data can therefore produce Sharpe ≈ 3 from nothing.
- **Minimum Track Record Length.** Derived by solving the PSR formula for T, assuming normal returns, a 95% one-sided test and a benchmark SR of 0:
  - annual SR 1.0 needs about 684 daily observations (about 2.7 years);
  - SR 1.5 needs about 305 days (about 1.2 years);
  - SR 2.0 needs about 173 days;
  - SR 3.0 needs about 78 days.

  Negative skew and fat tails, typical of stop-loss/take-profit strategies, increase these. (My own computation from the PSR formula in the DSR paper; the original MinTRL paper, Bailey & López de Prado 2012, "The Sharpe Ratio Efficient Frontier", was not fetched.)
- **Features the backtester should implement:**
  1. A **trial counter / experiment log** that records every parameter set run on a dataset, including discarded ones. Show "N trials" next to every result.
  2. **Deflated Sharpe** computed with N, V[SR] across trials, T, skew and kurtosis of the selected strategy's returns. Use per-period returns, e.g. daily P&L, rather than per-minute, to limit autocorrelation and microstructure noise. Flag results with DSR < 0.95.
  3. **Anchored or rolling walk-forward:** optimize on window k, trade the next window with frozen parameters, then stitch together only out-of-sample segments for the reported equity curve.
  4. **A final untouched holdout** (e.g. the most recent 20-30% of data) that is evaluated once. The DSR paper's warning applies: re-using a holdout 20 times makes it worthless.
  5. **PBO via CSCV**, as an advanced option: split the trial-by-time P&L matrix into S blocks (e.g. S = 16), evaluate all C(S, S/2) train/test combinations, and measure how often the in-sample best ranks below the median out-of-sample.
  6. **Parameter-stability heatmaps:** a real edge should show a plateau, not an isolated spike.
- **Purging/embargo.** For intraday strategies that close flat each day, contamination across splits is small if splits are on day boundaries. If positions span splits, purge overlapping trades and add an embargo.

### Gaps
- *Advances in Financial Machine Learning* (López de Prado, 2018) chapters on purged k-fold CV, embargo and Combinatorial Purged CV (CPCV) were not fetched. CPCV mechanics described above come from general background knowledge, not a source verified this session.
- Hansen's SPA test (2005) and White's Reality Check (2000) were not read directly; they are only cited inside Harvey & Liu. Both are stationary-bootstrap tests of whether the best of many strategies beats a benchmark. Implementation details (block length, number of bootstrap reps) were not verified.
- The exact MinBTL formula and the PBO paper's recommended S (number of CSCV partitions) were not confirmed from the primary PDFs (AMS and eScholarship downloads were blocked or failed).
- No source was found giving walk-forward window-length recommendations specific to 1-minute strategies.

## 5. Which metrics to report, and what sample size is needed for statistical confidence

### Takeaway
Report net-of-cost metrics only, led by expectancy per trade (in $ and bps) and its t-statistic. Alongside it report trade count, win rate with average win/loss, profit factor, max drawdown (depth and duration), Sharpe/Sortino on daily P&L, exposure, turnover and cost as a share of gross P&L. The sample size needed depends on the per-trade signal-to-noise ratio, roughly n ≥ (t/(mean/SD))². For typical intraday edges (mean/SD of 0.05-0.1 per trade), that means hundreds to thousands of trades. Sharpe-based confidence also needs the time-based MinTRL from section 4.

### Cited Findings
- Sharpe should be evaluated together with sample length, skewness and kurtosis. "PSR takes into account the sample length and the first four moments of the returns' distribution… [because of] the inflationary effect of short samples and samples drawn from non-Normal returns distributions" — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- A Sharpe ratio maps directly to a t-statistic. For a fixed T, a higher Sharpe means a higher t-stat and lower p-value — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- Harvey & Liu provide "minimum profitability hurdles": the minimum average monthly return a strategy must exceed under single and multiple testing, for sample sizes of 120-1,000 observations and volatilities of 5-15% — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- In the DSR worked example, skew −3 and kurtosis 10 cut the number of trials tolerable at 95% from 88 to 46 (compared with normal returns). This shows non-normality materially reduces confidence — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- backtesting.py's `finalize_trades=True` closes open trades on the last bar so they count in statistics. Otherwise open trades are excluded, which can bias stats — [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html)

### Inferences
- **Recommended report card:**
  - **Every row:** net of all costs. Show gross alongside only for diagnosis.
  - **Core:** trade count; net expectancy per trade ($, bps, R-multiples) with standard error and t-stat; win rate; average win / average loss; profit factor (gross wins / gross losses, net of costs).
  - **Risk:** max drawdown (% and $), longest drawdown duration, worst day, daily P&L SD, skew/kurtosis of daily returns.
  - **Ratios:** Sharpe and Sortino on daily P&L (annualize ×√252 for stocks, ×√365 for crypto), plus PSR/DSR with the N-trials count.
  - **Activity:** exposure (% of time in market), turnover, average holding time, cost/gross P&L ratio, break-even cost per trade.
  - **Robustness:** out-of-sample vs in-sample Sharpe ratio, parameter-neighborhood stability, results by year/month and by time-of-day bucket, and the count of ambiguous SL/TP bars.
- **Trade-count arithmetic** (t = mean/SE = (μ/σ)·√n):
  - μ/σ = 0.05 per trade needs about 1,600 trades for t = 2 and about 3,600 for t = 3.
  - μ/σ = 0.1 needs about 400 / 900.
  - μ/σ = 0.2 needs about 100 / 225.
  - μ/σ = 0.3 needs about 45 / 100.

  Given Harvey & Liu's argument for higher hurdles under multiple testing, target t ≥ 3 (not 2) when many variants were tried. (My computation; the "t ≥ 3" hurdle is the threshold Harvey & Liu discuss as the single-test benchmark that may not survive multiple testing.)
- **Independence caveat.** Trades must be roughly independent for these numbers to hold. Many trades on the same day in the same direction are correlated, so also compute statistics on daily P&L (which needs MinTRL-style day counts). Treat "300 trades over 3 weeks" as far weaker evidence than "300 trades over 2 years".
- **Profit factor, without a single cited threshold:** after realistic costs, a PF barely above 1.0 for an intraday system is usually within noise. Judge it via the expectancy t-stat rather than a PF cutoff.

### Gaps
- No primary source was found giving a canonical "minimum number of trades" (practitioner figures of 30, 100 or 200+ trades are common but unsourced). The derivation above is standard statistics, not a cited standard.
- The original Probabilistic Sharpe / MinTRL paper (Bailey & López de Prado 2012) was not fetched; its standard-error formula was confirmed only indirectly via the DSR paper's equation 2 and the recomputed example.

## 6. Comparing paper trading with backtests (implementation shortfall) before going live, and how long to paper trade

### Takeaway
Run the same strategy code in the backtester over the paper-trading period and compare trade by trade: signals, fill prices, slippage in bps, missed fills and P&L. That difference is the implementation shortfall. Paper fills are themselves optimistic, especially limit-order fills and anything in thin markets, so paper trading validates plumbing and timing more than costs. Then go live small. No authoritative source gives a fixed paper-trading duration; size it by trade count and by the MinTRL/expectancy math.

### Cited Findings
- Paper fills usually assume the quoted price at signal time. Slippage is "consistently worse in live trading than in paper trading". Simulators often ignore your own price impact, delay-induced slippage and queue position for limit orders. A non-marketable limit order can sit unfilled live while paper shows a fill — [TradersPost blog](https://blog.traderspost.io/article/paper-trading-vs-live-trading-key-differences-and-what-to-expect); [DEV Community](https://dev.to/reyazk08/paper-trading-vs-live-trading-why-your-results-will-always-differ-4jei) (practitioner blogs, lower-quality sources)
- Alpaca users have discussed differences between paper and live slippage on Alpaca's forum — [Alpaca forum: Slippage – Paper Trading vs. Real Trading](https://forum.alpaca.markets/t/slippage-paper-trading-vs-real-trading/2801) (thread not read in detail)
- A practitioner analysis of paper vs live slippage frames the live test as mainly for validating the simulation rather than optimizing the strategy — [Paper vs Live Slippage Analysis](https://markrbest.github.io/paper-vs-live) (search summary only)
- Implementation shortfall is defined in the academic literature as the gap between a paper (theoretical) portfolio's return and the real portfolio's return — [arXiv 1603.00984](https://arxiv.org/pdf/1603.00984) (search summary)
- Harvey & Liu: "true out-of-sample tests of a particular strategy (not a holdout sample of historical data)" are cleaner evidence than any historical holdout — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)
- LEAN warns that stale-data fills "may not be realistic", and its backtest fill models assume complete fills. Both differ from live behavior — [QuantConnect Trade Fills](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/trade-fills/key-concepts)

### Inferences
- **Reconciliation feature (high value, cheap to build):** for every paper or live order, store:
  - decision timestamp, the bar used, and intended price (backtester's modeled fill);
  - order submit time, broker fill time, and actual fill price/qty.

  Report per-trade and aggregate slippage vs model (bps), latency, fill rate for limits, and P&L difference. If live/paper slippage exceeds the backtest assumption, raise the cost parameters and re-run the backtest. Do not tweak the strategy.
- **Duration:** require both a minimum calendar span (several weeks, covering different volatility regimes and at least one early close or event day) and a minimum trade count. For example, enough trades that the 95% confidence interval on per-trade slippage is tight (about 30-50+ fills for a slippage estimate). Note that confirming the *edge* (rather than the costs) needs the hundreds-plus trades from section 5, which paper trading alone rarely provides. These figures are my judgment; no source sets a standard.
- **Feed consistency:** a paper account on Alpaca's free plan sees IEX-only real-time data (section 3). A signal that depends on SIP volume or SIP highs/lows can fire differently in paper than in a SIP-based backtest. This is a common source of shortfall.
- **Kill-switch criteria** to define before going live: max daily loss, max drawdown vs the backtest's worst drawdown (e.g. stop if live drawdown exceeds 1.5× the backtest max), and slippage persistently above model.

### Gaps
- No credible academic or regulatory source was found recommending a specific paper-trading length; the sources found are practitioner blogs.
- How closely Alpaca's paper-trading engine simulates fills (queue position, partial fills, slippage) was not documented in the sources reviewed.

## 7. Open-source backtesting libraries and reference implementations worth emulating, and what their docs warn about

### Takeaway
Two Python libraries are worth porting ideas from:
- **backtesting.py** — small, readable event-driven loop: next-open fills, pessimistic same-bar handling, commission on both sides, explicit warnings for ambiguous intrabar cases.
- **vectorbt** — fast vectorized `from_signals` with SL-first stop logic, gap-to-open fills, and fees/slippage/size-granularity parameters.

LEAN/QuantConnect is the reference for "reality models": separate pluggable fill, slippage and fee models; stale-data handling; partial fills via custom models; auction fills. All of them default to zero slippage or zero cost unless configured.

### Cited Findings
- **backtesting.py:**
  - Next-bar-open default.
  - `trade_on_close`, `exclusive_orders` ("each new order auto-closes the previous trade/position"), `hedging`, `margin` (no initial/maintenance distinction), `finalize_trades`.
  - Spread and commission parameters.
  - Data revealed bar by bar in `next()`.
  - Warns that `self.sell(size=.1)` does not close an existing `buy(size=.1)` unless `exclusive_orders=True` or costs are zero.

  Sources: [backtesting.py API docs](https://kernc.github.io/backtesting.py/doc/backtesting/backtesting.html); intrabar comments and the "somewhat dubious" warning in [source](https://github.com/kernc/backtesting.py/blob/master/backtesting/backtesting.py)
- **vectorbt:**
  - SL evaluated before TP.
  - Gapped stops fill at the open.
  - `stop_exit_price` modes (StopMarket / StopLimit / Close).
  - Missing-OHLC fallbacks.
  - Parameters `fees`, `fixed_fees`, `slippage`, `min_size`, `max_size`, `size_granularity`, `reject_prob`, `lock_cash`.
  - "selling comes first to release funds early" in call ordering.

  Source: [vectorbt source, portfolio/nb.py](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/nb.py)
- **LEAN:**
  - Per-asset-class default fill models (EquityFillModel for equities, ImmediateFillModel for "all other asset classes").
  - Complete-fill assumption in backtests.
  - Stale-price policy by resolution.
  - Custom fill-model hooks (`market_fill`, `limit_fill`, `stop_market_fill`).
  - Sources: [QuantConnect Trade Fills](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/trade-fills/key-concepts)
  - Default `NullSlippageModel` (zero slippage); `VolumeShareSlippageModel` available — [QuantConnect Slippage](https://www.quantconnect.com/docs/v2/writing-algorithms/reality-modeling/slippage/key-concepts)
- **The DSR paper's reference Python** (`getExpMaxSR`, about 5 lines) is easy to port to TypeScript. It needs only an inverse-normal function — [DSR paper](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf)
- Harvey & Liu published a `Haircut_SR` program implementing Bonferroni/Holm/BHY haircuts, with downloadable code referenced in the paper — [Harvey & Liu PDF](https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF)

### Inferences
**Architecture to emulate in TypeScript:**
- An **event-driven bar loop** (backtesting.py style) is simpler to make lookahead-safe than vectorized code. Pass the strategy a read-only view of bars ≤ *t*, never the full array, and run the strategy code identically in backtest, paper and live. 1-minute data for one symbol over several years is a few hundred thousand bars per year of regular hours, which is fine for a simple JS loop.
- **Pluggable models** (LEAN style), each unit-tested with hand-built bars covering gaps, same-bar SL/TP and missing bars:
  - `FeeModel` (per-share, per-notional and crypto-percent variants);
  - `SlippageModel` (constant bps, spread-based, volume-share);
  - `FillModel` (next-open market, stop with gap-to-open, limit requires trade-through, SL-before-TP);
  - `Calendar` (NYSE sessions + early closes; 24/7 crypto).
- **Statistics module:** expectancy t-stat, PSR/DSR, MinTRL, a walk-forward runner, an experiment/trial log, and a cost-sensitivity sweep.

**JS/TS libraries:** none were researched or verified this session (see Gaps). Given the small core (a few hundred lines), writing a purpose-built engine with the rules above is likely lower risk than adopting an unmaintained JS library. This is a judgment call, not sourced.

### Gaps
- No TypeScript/JavaScript backtesting libraries were evaluated in this session (tool-call budget). Candidates to check include npm packages for technical indicators (e.g. `technicalindicators`, `trading-signals`) and any maintained JS backtesters. Their maintenance status and fill semantics are unverified.
- Zipline / zipline-reloaded docs on slippage (e.g. VolumeShareSlippage with a default volume limit and price impact) and Backtrader's "cheat-on-open"/"cheat-on-close" options were not fetched. Their specific default numbers are unverified here.
- The LEAN "Supported Models" slippage page, with parameters/defaults for ConstantSlippageModel and MarketImpactSlippageModel, was not fetched.
