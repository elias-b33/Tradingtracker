# Evidence for Simple Rule-Based Intraday Strategies (US Stocks/ETFs, Crypto), Researched December 2026

Scope note: this covers simple rule-based intraday strategies that one developer could run on 1-minute bars. Source quality is tagged as follows. **[Peer-reviewed]** means a journal article. **[Working paper]** means SSRN, SFI or arXiv, not refereed. **[Practitioner]** means transparent practitioner research. **[Informal]** means a forum or blog replication, which should be weighted lightly. The Zarattini/Aziz/Barbon papers are working papers from Concretum Research (a commercial research firm) and Bear Bull Traders (a day-trading education business), co-written with a University of St. Gallen academic. All of their results are backtests by the authors. None is a live track record.

## 1. Opening Range Breakout (ORB): what do published studies find, and which filters matter?

### Takeaway
The only large, recent, stock-level evidence is from Zarattini, Barbon & Aziz (2024). The plain 5-minute ORB across all liquid US stocks barely made money (Sharpe 0.48, 2016–2023). Restricting it to the top 20 "Stocks in Play" by opening-range relative volume produced a backtested Sharpe of 2.81. However, that backtest charged commission only and no slippage, and its stops are very tight. Independent replications that add realistic costs (index CFDs 2015–2026, MNQ futures 2023–2025) find the gross edge is real but small, about 0.1R per trade, and roughly equal to round-trip costs.

### Cited Findings
**Zarattini, Barbon & Aziz, "A Profitable Day Trading Strategy For The U.S. Equity Market" (Feb 16, 2024; SSRN 4729284; SFI RP 24-98) [Working paper]**
- **Data:** about 7,000 US stocks (NYSE and Nasdaq), Jan 1, 2016 to Dec 31, 2023. The universe is survivorship-bias-free (CRSP), with IQFeed intraday data left unadjusted for splits and dividends. — [Zarattini, Barbon & Aziz 2024 (PDF)](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Base rules:** a stock qualifies if it opens above $5, its 14-day average volume is at least 1,000,000 shares, and its 14-day ATR is above $0.50.
  - If the first 5-minute candle (9:30–9:35 ET) is bullish, place a buy-stop at the 5-minute high. If it is bearish, place a sell-stop at the 5-minute low. A doji (open equals close) gets no trade.
  - The stop loss is 10% of the 14-day ATR from the fill price, and any open position exits at 16:00.
  - Size each position so that hitting the stop loses 1% of equity. Leverage is capped at 4x, "in accordance with the majority of US FINRA-regulated brokers".
  - Costs: $25,000 starting capital and $0.0035/share commission (IBKR Pro Tiered). — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Base result (all qualifying stocks):** total return 29%, IRR 3.2%, volatility 6.6%, Sharpe 0.48, hit ratio 41.4%, maximum drawdown 13%. Over the same period the S&P 500 returned 198% with a Sharpe of 0.78. — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Relative-volume filter:** Relative Volume = volume in the first 5 minutes ÷ the average first-5-minute volume over the prior 14 days.
  - Average PnL was −0.02R per trade when Relative Volume was below 100% and +0.08R when it was above 100%.
  - It rose to +0.38R when Relative Volume was above 30x. — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **"ORB + Rel Vol" (base rules plus Relative Volume ≥ 100%, trading only the top 20 by Relative Volume):**
  - Total return 1,637%, IRR 41.6%, volatility 14.8%, Sharpe 2.81.
  - Hit ratio 48.4%, maximum drawdown 12%, worst day −1.61%.
  - Alpha 35.8% a year, beta 0.00. — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Opening-range length matters a great deal (with the same Relative Volume filter):**

  | Opening range | Total return | IRR | Sharpe | Max drawdown |
  |---|---|---|---|---|
  | 5 min | 1,637% | 41.6% | 2.81 | 12% |
  | 15 min | 272% | 17.4% | 1.43 | 11% |
  | 30 min | 21% | 2.3% | 0.21 | 35% |
  | 60 min | 39% | 4.1% | 0.40 | 21% |

  The authors say the reason the 5-minute version wins "is unclear". — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Costs are thin.** The paper models only the $0.0035/share commission and does not mention slippage or the bid-ask spread anywhere. There is no year-by-year table and no hold-out period. — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **Literature the paper reviews:**
  - Toby Crabel (1990) is credited with introducing the ORB. His version set the range from prior-day volatility plus the open, not from intraday data.
  - Holmberg et al. found an ORB on crude-oil futures (1983–2011) significantly profitable, but mostly in 2000–2011.
  - Tsai et al. (2018) found the largest profits with opening ranges of 5 minutes or less on the DJIA, S&P 500 and Nasdaq.
  - Lundström (2017) found ORB profitability rises with volatility. — [same PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)

**Zarattini & Aziz, "Can Day Trading Really Be Profitable?" (Apr 2023; SSRN 4416622) [Working paper]: 5-minute ORB on QQQ and TQQQ**
- **Rules:**
  - The direction comes from the first 5-minute bar. Enter at the start of the second 5-minute bar.
  - The stop goes at the other side of the first bar. The target is 10x the entry-to-stop distance, otherwise exit at the close.
  - A TQQQ variant uses a stop at 5% of the 14-day ATR with no target.
- **Data and costs:** Jan 1, 2016 to Feb 17, 2023. $25k capital, 4x leverage, 1% risk per trade.
  - Commission is $0.0005/share, with "no bid-ask spread, no slippage". — [CXO Advisory summary](https://www.cxoadvisory.com/technical-trading/day-trading-with-an-opening-range-breakout-strategy)
- **Headline:** 1,484% on TQQQ over 2016–2023, against 169% for buy-and-hold QQQ. The authors also report a 33% annual alpha net of commissions. — [Concretum page](https://concretumgroup.com/can-day-trading-really-be-profitable/); [Zarattini et al. 2024 (PDF)](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)

**Independent replications and critiques**
- **QuantConnect replication of the Stocks in Play ORB [Practitioner]:**
  - It uses the 1,000 most liquid US stocks (the paper used 7,000), minute bars, relative volume above 1, the top 20, and ATR-based stops.
  - It reports a Sharpe of 2.396 against 0.836 for SPY, but for **2016 only**. The fee and slippage model is not stated.
  - In the comment thread, one user says results "look poor in other years" and asks whether the strategy is overfit; nobody answers. Another cites a win rate of about 17%.
  - Practical issues raised: Alpaca paper trading rejected some stop orders as "wash trades", and minute-bar backtests place the stop one bar later than live trading would. — [QuantConnect research post 18444](https://www.quantconnect.com/research/18444/opening-range-breakout-for-stocks-in-play/p1)
- **Krueger, MQL5 blog (Sept 25, 2026) [Informal, but the method is transparent]:**
  - It replicates the QQQ-paper rule on NQ, SPX, Dow, DAX and FTSE index CFDs, using 1-minute bars from Jan 2015 to Jun 2026.
  - Gross average R per trade was +0.131 (NQ), +0.119 (SPX), +0.048 (Dow), +0.116 (DAX) and +0.050 (FTSE).
  - Net of spread and slippage it was +0.002, −0.081, −0.081, −0.038 and −0.079R. None of these is statistically different from zero.
  - It was negative in every market in 2015–2017. The out-of-sample years 2021–2026 gave at most +0.06R on NQ.
  - Against a random-direction benchmark the first-candle direction adds about 0.1R (t≈2 to 2.5), which the author says "about equals the round-trip cost". — [MQL5 blog](https://www.mql5.com/en/blogs/post/776235)
- **Mesfin, arXiv 2605.04004 (v1 May 2026, v3 Sept 2026) [Working paper]:**
  - It tests 14 OHLCV signal families on Micro Nasdaq (MNQ) futures with 5-minute bars, 2021–2025, using walk-forward out-of-sample folds for 2023, 2024 and 2025.
  - The ORB long signal cleared costs but had T = 0.88 and was "unstable across years". None of the 14 families passed all five criteria. — [arXiv 2605.04004](https://arxiv.org/abs/2605.04004)

### Inferences
- Nearly all of the ORB edge in the stocks paper comes from the Stocks in Play filter combined with a 5-minute range. The result collapses at 30 and 60 minutes. That sharp sensitivity to one parameter, with no hold-out test, is a warning sign for fragility, even though the authors argue the parameters were not optimised.
- **The tight stop makes slippage critical.** R = 10% of ATR, and the ATR floor is $0.50, so R can be as small as $0.05/share. One cent of adverse slippage on the entry stop and one cent on the exit stop would then cost about 0.4R. The paper's reported average edge for stocks with Relative Volume above 100% is only +0.08R per trade, before any slippage. Entries are stop orders on news-driven stocks in the first minutes after the open, exactly when spreads are widest. A zero-slippage backtest therefore probably overstates net returns by a large margin.
- Two independent replications with realistic friction, on index products, found the gross signal is roughly 0.1R and is consumed by costs. No independent study I found confirms the Sharpe of 2.81 for Stocks in Play over 2016–2023 or after 2023.
- If ORB is chosen, it should be the 5-minute Stocks in Play variant with a strict slippage model, for example a stop fill at the trigger price plus half the spread plus at least 1–2 ticks. It should also be paper traded before going live.

### Gaps
- I found no peer-reviewed replication of the Stocks in Play ORB, and no independent year-by-year results for 2020–2026.
- The full text of the QQQ paper (SSRN 4416622) was not retrieved, so its exact Sharpe, drawdown and trade count are not confirmed here. One search snippet claimed a 33.2% vs 14.9% CAGR and 1,795 trades, but I could not verify the source.
- I did not read Crabel's 1990 book or the primary Holmberg, Tsai or Lundström papers. Their findings are cited only through Zarattini et al.'s literature review.

## 2. Intraday momentum: Gao, Han, Li & Zhou (2018), its replications and critiques, and Zarattini's noise-area/VWAP strategy on SPY

### Takeaway
Market intraday momentum is the best-documented intraday effect in academic work. It appears in a peer-reviewed JFE paper on SPY (1993–2013) and in a second JFE paper covering 60+ futures (1974–2020), and it has an economic explanation: gamma hedging by options and leveraged-ETF market makers. But the simple "trade the last 30 minutes" version earns small returns, and one out-of-sample study (Rosa 2022) says its predictability disappeared after 2013. Zarattini, Aziz & Barbon's SPY noise-area version with a VWAP trailing stop reports a Sharpe of 1.33 (2007–2024) net of measured costs. The authors' own updates show it stayed positive in the 7 months after publication. Independent verification is thin.

### Cited Findings
**Gao, Han, Li & Zhou, "Market intraday momentum", JFE 129(2), 2018, pp. 394–414 [Peer-reviewed]**
- **Data:** SPY from TAQ, Feb 1, 1993 to Dec 31, 2013, excluding days with fewer than 500 trades.
- **Signal:** the "first half-hour" return runs from the previous close to 10:00 ET, so it includes the overnight move. It predicts the last half-hour return (15:30–16:00).
- **Fit:** the scaled slope is 6.94 with an in-sample R² of 1.6%. Adding the 12th half-hour (15:00–15:30) raises R² to 2.6%.
- **Out of sample:** R² is 1.2% using the first half-hour alone and 1.8% with both predictors. — [Gao et al. working-paper PDF](https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf); [JFE record](https://econpapers.repec.org/RePEc:eee:jfinec:v:129:y:2018:i:2:p:394-414)
- **Timing strategy:** go long (short) SPY over 15:30–16:00 if the first half-hour return is positive (negative).
  - It returned 6.67% a year with a 6.19% standard deviation, a Sharpe of 1.08.
  - Buy-and-hold returned 6.04% a year with a 20.57% standard deviation. "Always Long" in the last half-hour returned −1.11% a year. — [Gao et al. PDF](https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf)
- **After costs (post-decimalisation, from July 2001):** the test buys at the ask or sells at the bid at 15:30 and exits at the closing price, with no spread at the close.
  - Return fell to 4.46% a year, 2.47 points lower than before costs, with a standard deviation of 6.10%.
  - The predictive power of the 12th half-hour "largely comes from the recent financial crisis period". The first half-hour is significant with or without the crisis. — [Gao et al. PDF](https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf)

**Baltussen, Da, Lammers & Martens, "Hedging demand and market intraday momentum", JFE 142 (2021), pp. 377–403 [Peer-reviewed]**
- **Data:** more than 60 futures across equities, bonds, commodities and currencies, Dec 1974 to May 2020.
- **Finding:** the return from the previous close to 30 minutes before the close predicts the last 30 minutes, and the effect "reverts over the next days". It is linked to gamma hedging by options and leveraged-ETF market makers.
- **Performance:** simple timing strategies earn annualised Sharpe ratios between 0.87 and 1.73 at the asset-class level, and the effect was strong in February–May 2020. — [Baltussen et al. PDF](https://www3.nd.edu/~zda/intramom.pdf)
- **Costs:** "we do not consider transaction costs… the strategy as presented might not be exploitable to many investors". However, the S&P 500 futures strategy still has a positive net Sharpe at a one-tick cost. — [Baltussen et al. PDF](https://www3.nd.edu/~zda/intramom.pdf)

**Rosa, "Understanding intraday momentum strategies", Journal of Futures Markets 42(12), 2022, pp. 2218–2234 [Peer-reviewed]**
- When the overnight return is used to predict the last half-hour, "the predictability disappears in the out-of-sample period".
- A Markov-switching model finds that predictability depends on how strong the signal is, and a thresholded strategy beats one that is always active. — [IDEAS/RePEc abstract](https://ideas.repec.org/a/wly/jfutmk/v42y2022i12p2218-2234.html)
- Zarattini et al. summarise Rosa as analysing post-2013 data and noting "a decline in predictability", which works only in volatile regimes. — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)

**Zarattini, Aziz & Barbon, "Beat the Market: An Effective Intraday Momentum Strategy for S&P500 ETF (SPY)" (first version May 10, 2024; revised Feb 3, 2025; SSRN 4824172; SFI RP 24-97) [Working paper]**
- **Noise Area:**
  - For each time of day HH:MM, σ = the average over the prior 14 days of |Close at HH:MM ÷ Open at 9:30 − 1|.
  - Upper bound = max(today's Open, yesterday's Close) × (1+σ). Lower bound = min(today's Open, yesterday's Close) × (1−σ).
- **Signals and exits:**
  - Signals are checked only at HH:00 and HH:30. Go long above the upper bound and short below the lower bound, and reverse on a cross to the opposite boundary.
  - All positions are flat at the close.
  - The improved trailing stop is max(upper bound, VWAP) for longs and min(lower bound, VWAP) for shorts, using VWAP from market hours only. — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **Costs:** $0.0035/share commission plus $0.001/share slippage. Starting capital is $100,000.
- **Results (2007 to early 2024):**

  | Variant | Total return | Annual return | Volatility | Sharpe | Max drawdown |
  |---|---|---|---|---|---|
  | Opposite-band stop, 1x | 178% | 6.2% | 10.9% | 0.61 | — (worst day −10.33%) |
  | Current band + VWAP stop, 1x | 380% | 9.7% | 7.7% | 1.24 | 12% |
  | Volatility-targeted (2% daily target, 14-day realised volatility, max 4x leverage) | 1,985% | 19.6% | 14.3% | 1.33 | 25% |
  | SPY buy-and-hold | 227% | 7.2% | 20.2% | 0.45 | 56% |

  — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **Yearly returns of the volatility-targeted version (authors' table):**

  | Year | Return | Year | Return |
  |---|---|---|---|
  | 2008 | +63.4% | 2018 | +61.1% |
  | 2010 | +1.3% | 2019 | +6.9% |
  | 2016 | **−12.8%** | 2020 | +26.8% |
  | 2017 | **−6.9%** | 2021 | +34.8% |
  | | | 2022 | +24.4% |
  | | | 2023 | +37.2% |
  | | | 2024 | +32.2% |

  Jan 2025 was −1.2%. The months after publication (Jun–Dec 2024) were +1.6, +8.2, −2.8, +4.1, +6.7, −2.6 and +5.7%. *Correction (checked against the PDF, 2026-12-20):* the paper's own backtest ended in April 2024 (data May 2007 to April 2024), so May 2024 (−4.3%) is also outside it. The 2024 figure of +32.2% is the full year from the updated table under FAQ Q24; only January–April (+12.9%) were in the original backtest. — [Zarattini, Aziz & Barbon PDF (FAQ Q4/Q24)](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **Robustness (authors' FAQ):**
  - The Sharpe stays between 1.23 and 1.50 across lookbacks of 5 to 90 days. The paper's 14-day lookback is not the best setting: 90 days gives 1.50, and a 1.5x band multiplier gives 1.55.
  - Using VWAP alone as the trailing stop gives a Sharpe of 1.17, against 1.35 for band plus VWAP.
  - The same rules on 33 futures markets (2007–Sept 2024) give an average Sharpe of 0.60 and 1.65 for a diversified portfolio, with only 2 markets negative.
  - For a group of ETFs, including the Bitcoin ETF BITO, and liquid stocks (2018–Aug 2024), the authors claim a diversified Sharpe "exceeds 2". — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **Independent checks:**
  - One TradingView user reported results "good, but not as good as they are stated in the paper… Sharpe very low". This is a single informal source. — [TradingView scripts page](https://www.tradingview.com/scripts/scientific)
  - Mesfin (2026) found that none of 14 OHLCV-based intraday momentum or ORB families on MNQ futures (out of sample 2023–2025) passed cost-adjusted significance and year-stability tests. The abstract does not say whether the noise-area rule specifically was tested. — [arXiv 2605.04004](https://arxiv.org/abs/2605.04004)

### Inferences
- **The noise-area SPY strategy has the best combination of the evidence considered here:**
  - a peer-reviewed mechanism (Gao et al.; Baltussen et al.);
  - a single, extremely liquid instrument, so spreads are about 1 cent and slippage is small;
  - costs measured in live trading;
  - few parameters, with stable results across lookbacks;
  - published code (the authors offer MATLAB and Python code);
  - and positive results in the months after publication, although those are the authors' own updates.
- Its weaknesses are just as clear. At 1x leverage the Sharpe is about 1.2. Headline returns depend on volatility targeting up to 4x. There were two losing years in a row (2016–2017). Rosa (2022) and Mesfin (2026) are warnings that intraday momentum can be regime-dependent and weaker after 2013.
- Compounding the monthly figures above gives roughly +22% for Jun–Dec 2024 (my own calculation from the authors' table). That is a continuation of the authors' backtest, not audited live trading.
- Plain Gao-style timing (one trade a day at 15:30, exit at the close) is the simplest version to build. Its documented net return is small (4.46% a year at 1x, 2001–2013), and Rosa says its out-of-sample predictability has disappeared.

### Gaps
- I found no peer-reviewed or independent published replication of the noise-area/VWAP strategy covering 2024–2026.
- The full text of Rosa (2022) was not retrieved, so the exact out-of-sample period and magnitudes are unknown.
- Li, Sakkas & Urquhart's cross-country study of 16 developed markets came up in search but was not read in detail. It reportedly finds the predictability in most countries, both in- and out-of-sample.

## 3. VWAP-based strategies: is there credible published evidence?

### Takeaway
There is no peer-reviewed evidence for a stand-alone VWAP trend or VWAP reversion strategy. The only publication is Zarattini & Aziz's 2023 "VWAP: The Holy Grail" working paper (QQQ, Sharpe 2.1), and community replication attempts on QuantConnect could not reproduce it. VWAP's credible role is as a trailing stop inside the SPY intraday momentum strategy, where it doubled the 1x Sharpe from 0.61 to 1.24.

### Cited Findings
- **Zarattini & Aziz, "Volume Weighted Average Price (VWAP): The Holy Grail for Day Trading Systems" (2023) [Working paper, promotional framing]:**
  - Rule: long when price is above VWAP, short when it is below.
  - QQQ, Jan 2, 2018 to Sept 28, 2023: $25k grew to $192,656, a 671% return "net of commissions", with a 9.4% maximum drawdown and a Sharpe of 2.1. QQQ buy-and-hold returned 126% with a 37% drawdown and a Sharpe of 0.7.
  - TQQQ: 8,242%.
  - The summary page does not state the commission or slippage assumptions. — [Concretum page](https://concretumgroup.com/volume-weighted-average-price-vwap-the-holy-grail-for-day-trading-systems/)
- **QuantConnect forum thread "…'the Holy Grail' not so fast" [Informal]:**
  - Replicators had to add a minimum price-VWAP deviation filter to come close. QuantConnect's CEO said results are "pretty sensitive to the minimum filter" and the strategy "gets eaten alive by covid".
  - Another user called performance "very poor" and suspected "a major failure on the MATLAB code".
  - A third said out-of-sample results with "realistic spreads" are "a lot less exciting than the headline numbers".
  - No author response is shown. — [QuantConnect forum 16706](https://www.quantconnect.com/forum/discussion/16706/bear-bull-traders-039-paper-on-quot-the-holy-grail-quot-not-so-fast/)
- **VWAP as an exit in the SPY noise-area strategy:** going from an opposite-band stop to max(band, VWAP) moved the 1x Sharpe from 0.61 to 1.24, the annual return from 6.2% to 9.7%, and volatility from 10.9% to 7.7%. Skewness turned from −1.24 to +1.29. — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)

### Inferences
- A pure VWAP-cross strategy trades very often on 1-minute bars, so it is highly sensitive to spread and slippage. The failed replications fit that. I would not choose it as the core strategy, but VWAP is a reasonable exit or filter component.

### Gaps
- I did not retrieve the full VWAP paper, so its bar frequency, trade count and cost assumptions are unverified.
- I found no academic evidence on VWAP mean reversion at all.

## 4. Intraday mean reversion, overnight vs intraday anomalies, and short-term intraday reversal

### Takeaway
The robust "night vs day" findings say that equity premia, momentum and many anomalies are earned overnight, while intraday returns are flat or negative on average. Several anomalies reverse during the day. These are mainly cross-sectional effects that need overnight holding, so they don't suit a flat-by-close day-trading bot. The short-horizon intraday reversal that does exist (under an hour) is tied to bid-ask bounce and temporary liquidity imbalances, so it is essentially a market-maker's edge and not available to a retail bot paying the spread.

### Cited Findings
- **Lou, Polk & Skouras, "A tug of war: Overnight versus intraday expected returns", JFE 134(1), 2019, pp. 192–213 [Peer-reviewed]:**
  - "100% of the abnormal returns on momentum strategies occur overnight", and the intraday component is insignificant.
  - Across 14 strategies, profits come either entirely overnight (reversal and the various momentum strategies) or entirely intraday, typically with opposite signs in the two windows.
  - The overnight-intraday spread varies by about 2% a month with conditions. — [LSE working paper](https://personal.lse.ac.uk/polk/research/TugOfWar.pdf)
- **Cliff, Cooper & Gulen, "Return Differences between Trading and Non-trading Hours: Like Night and Day" (2008) [Peer-reviewed per the literature; figures via a secondary summary]:**
  - S&P 500 stocks, 1993–2006: average overnight returns were 0.028% to 0.048% and daytime returns were −0.028% to 0.002%.
  - Daytime returns were negative for 12 of 14 ETFs. — [CXO Advisory summary](https://www.cxoadvisory.com/calendar-effects/buy-at-the-close-and-sell-at-the-open)
- **Berkman, Koch, Tuttle & Zhang, "Paying Attention: Overnight Returns and the Hidden Cost of Buying at the Open", JFQA 47(4), 2012 [Peer-reviewed]:**
  - Overnight returns tend to be positive and "are often reversed during the trading day". This is concentrated in stocks that recently drew retail attention and that are hard to value or costly to arbitrage.
  - The implicit cost of buying such stocks near the open often exceeds the effective half-spread. — [IDEAS/RePEc](https://ideas.repec.org/a/cup/jfinqa/v47y2012i04p715-741_00.html)
- **Heston, Korajczyk & Sadka, "Intraday Patterns in the Cross-Section of Stock Returns", JF 65(4), 2010 [Peer-reviewed]:**
  - NYSE trades 2001–2005, split into 13 half-hour intervals.
  - Short-term reversal is driven by "temporary liquidity imbalances lasting less than an hour and bid-ask bounce".
  - There is significant continuation at lags that are exact multiples of a day (the same half-hour on later days) for about 40 trading days. — [arXiv version](https://arxiv.org/pdf/1005.3535.pdf); [RePEc](https://econpapers.repec.org/RePEc:bla:jfinan:v:65:y:2010:i:4:p:1369-1407)
- **Intraday momentum also reverses over the following days** at the market level (Baltussen et al.). — [Baltussen et al. PDF](https://www3.nd.edu/~zda/intramom.pdf)

### Inferences
- "Fade the open in hyped stocks" (Berkman et al.) is the closest to a day-tradable mean-reversion idea. But it was documented as a cost to retail buyers, not as a tested short strategy with borrow costs and short-sale constraints. The ORB Stocks in Play evidence points the opposite way, toward trend continuation in high-attention stocks. So for a simple bot, intraday mean reversion is weaker-evidenced than intraday momentum.
- Heston et al.'s same-half-hour seasonality is cross-sectional across thousands of stocks with tiny per-trade edges. It doesn't fit a simple single-developer bot.

### Gaps
- I found no credible published backtest of a retail-executable intraday mean-reversion rule, such as RSI(2) intraday or a VWAP-band fade, that is net of realistic costs on US stocks.
- I could not confirm whether the overnight-intraday gap has persisted in 2020–2026 from a primary source.

## 5. Crypto intraday strategies: evidence for momentum or time-series patterns in BTC/ETH, and how costs and funding affect them

### Takeaway
The main peer-reviewed study (Shen, Urquhart & Wang 2022) finds Gao-style intraday momentum in Bitcoin. But breakeven costs are only 3–10 basis points per trade, well below the 25 bp taker fee the authors cite for Bitstamp, so the strategy is unprofitable unlevered at retail exchange fees. Evidence for ETH, and for intraday strategies on perpetual futures with funding, is sparse.

### Cited Findings
- **Shen, Urquhart & Wang, "Bitcoin intraday time-series momentum", Financial Review 57(2), 2022, pp. 319–344 [Peer-reviewed]:**
  - Data: Bitfinex, Bitstamp, CEX.IO, Coinbase and Kraken, with Bitstamp data used from 2013.
  - The "open" for each exchange is set where volume spikes and the "close" at 5 pm ET.
  - The first half-hour return (from the prior close) positively predicts the last half-hour, both in- and out-of-sample. The effect is stronger when early-session volume or volatility is high and is attributed to liquidity provision. — [Shen et al. PDF](https://reading-9.eprints-hosting.org/100181/3/21Sep2021Bitcoin%20Intraday%20Time-Series%20Momentum.R2.pdf); [Reading repository](https://centaur.reading.ac.uk/100181)
- **Gross timing returns:**
  - First half-hour signal: 7.82% a year.
  - Second-to-last half-hour signal: 17.32% a year. This one is anti-persistent, so the strategy goes long after a down second-to-last half-hour.
  - The two combined: 16.69% a year. Always-long returned 6.54%.
  - The strategy beat buy-and-hold in down years (2014, 2015, 2018) but not in boom years (2013, 2016, 2017). — [Shen et al. PDF](https://reading-9.eprints-hosting.org/100181/3/21Sep2021Bitcoin%20Intraday%20Time-Series%20Momentum.R2.pdf)
- **Costs:** breakeven transaction costs for the three strategies are 3, 7 and 10 bp, so "all of these three strategies are not profitable given that the trading fee of Bitstamp is 25bps". The authors also report higher breakevens relative to principal when margin is used. — [Shen et al. PDF](https://reading-9.eprints-hosting.org/100181/3/21Sep2021Bitcoin%20Intraday%20Time-Series%20Momentum.R2.pdf)
- **Daily crypto momentum (Han, Kang & Ryu):** strong time-series momentum before costs, but "accounting for transaction costs and daily price fluctuations, many momentum portfolios are liquidated and many with statistically significant returns earn insignificant profits". — [Han, Kang & Ryu PDF](https://acfr.aut.ac.nz/__data/assets/pdf_file/0009/918729/Time_Series_and_Cross_Sectional_Momentum_in_the_Cryptocurrency_Market_with_IA.pdf)
- **Zarattini et al.'s noise-area rules** reportedly also worked on BITO, the Bitcoin futures ETF, over 2018–Aug 2024. No per-asset figures are given in the FAQ text I read, and these are the authors' own claims. — [Zarattini, Aziz & Barbon PDF (FAQ Q12)](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)

### Inferences
- A 3–10 bp gross edge per trade needs maker-fee or very low taker-fee execution, perhaps 1–5 bp on major perpetual venues, to survive. At typical retail spot taker fees of 10–60 bp it does not. These fee levels are general market knowledge, not taken from the sources above.
- A flat-by-session-end intraday strategy on perpetuals would only pay or receive funding if it holds a position across a funding timestamp (every 8 hours on many venues). For intraday holds the trading fee, not funding, is the binding cost. This is inferred from how funding works, not from a cited study.

### Gaps
- I could not retrieve the abstract or findings of Wen, Bouri, Xu & Zhao (2022, North American Journal of Economics and Finance), "Intraday return predictability in the cryptocurrency markets: Momentum, reversal, or both". — [EconBiz record](https://www.econbiz.de/Record/intraday-return-predictability-in-the-cryptocurrency-markets-momentum-reversal-or-both/10013534113)
- I found no credible peer-reviewed intraday study for ETH, none that models perpetual funding costs, and none covering 2022–2026.

## 6. Sensitivity to transaction costs, slippage, commissions and spread: which strategies survive retail costs?

### Takeaway
Cost sensitivity is the deciding factor. Strategies with tiny per-trade edges measured in R (ORB with tight stops, VWAP crosses) or a few basis points (crypto intraday momentum) lose most or all of their edge under realistic friction. Strategies that trade one ultra-liquid ETF a few times a day with larger per-trade moves (SPY or QQQ intraday momentum) are much less sensitive. "Commission-free" retail brokers still impose a hidden round-trip cost of about 0.07% to 0.46% through execution quality.

### Cited Findings
- **Retail execution cost:** Schwarz, Barber, Huang, Jorion & Odean, "The 'Actual Retail Price' of Equity Trades", JF 80(5), 2025 [Peer-reviewed].
  - The study placed 85,000 simultaneous market orders across six accounts at five brokers.
  - Mean round-trip costs excluding commissions ranged from 0.07% to 0.46%, varying mostly by wholesaler pricing and not explained by payment for order flow. — [SSRN 4189239](https://papers.ssrn.com/abstract=4189239); [RePEc](https://econpapers.repec.org/RePEc:bla:jfinan:v:80:y:2025:i:5:p:2507-2541)
  - Press coverage reported TD Ameritrade with the best prices and the two Interactive Brokers platforms at the bottom. — [WashU Olin blog](https://olinblog.wustl.edu/tag/xing-huang)
- **SPY slippage measured live (Zarattini et al.):**
  - Over 1,000 random-direction $100k market orders on SPY at IBKR in April 2024 ($50M+ notional), slippage against the minute's open averaged about $0.001/share, with a median of $0.0005.
  - Using the I-Star market-impact model (large-cap parameters), the Sharpe dropped from 1.33 to 1.17 and alpha "well above 15%" instead of 20%.
  - Commission tiers: $0.0035/share falls to $0.0020 above 300,000 shares a month. — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **Gao et al. SPY timing:** paying the half-spread at 15:30 (2001–2013) cut returns by 2.47 points a year, to 4.46%. — [Gao et al. PDF](https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf)
- **Baltussen et al.:** gross results only. S&P futures stay positive at a one-tick cost. — [Baltussen et al. PDF](https://www3.nd.edu/~zda/intramom.pdf)
- **ORB on stocks:** commission of $0.0035/share only, with no slippage or spread modelled. — [Zarattini, Barbon & Aziz PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
- **ORB on QQQ:** $0.0005/share and "no bid-ask spread, no slippage". — [CXO Advisory](https://www.cxoadvisory.com/technical-trading/day-trading-with-an-opening-range-breakout-strategy)
- **ORB with costs (Krueger 2026):** a gross +0.05 to +0.13R per trade became −0.08 to +0.002R net across 5 indices. — [MQL5 blog](https://www.mql5.com/en/blogs/post/776235)
- **MNQ futures (Mesfin 2026):** 11 of 14 intraday signal families had gross edges of only 0.07–1.50 points, below a 2.0-point friction floor. — [arXiv 2605.04004](https://arxiv.org/abs/2605.04004)
- **Bitcoin:** breakeven of 3–10 bp against a 25 bp fee. — [Shen et al. PDF](https://reading-9.eprints-hosting.org/100181/3/21Sep2021Bitcoin%20Intraday%20Time-Series%20Momentum.R2.pdf)
- **Base rate for real day traders:** Chague, De-Losso & Giovannetti, "Day Trading for a Living?", Brazil [Working paper/published].
  - Only 1.1% of persistent individual day traders earned more than the Brazilian minimum wage, and 0.5% more than a bank teller's starting salary.
  - They found "no evidence of learning". — [IDEAS/RePEc](https://ideas.repec.org/p/fgv/eesptd/525.html)

### Inferences
**Strategy comparison for choosing one strategy (my synthesis):**

| Strategy | Evidence quality | Recent data (2020–26) | Costs modelled | Independent out-of-sample replication | Decay signs | Cost robustness at retail |
|---|---|---|---|---|---|---|
| SPY/QQQ noise-area intraday momentum + VWAP stop (Zarattini 2024) | Working paper. Mechanism backed by 2 JFE papers | Yes (to Jan 2025, authors) | Commission + measured slippage + I-Star | Weak (informal only); futures and other-ETF results are by the authors | Authors show positive post-publication months; Rosa/Mesfin caution | **Best**: 1 ultra-liquid ETF, few trades a day |
| Gao et al. last-half-hour timing | Peer-reviewed (JFE 2018) | No (1993–2013) | Half-spread only | Yes: Baltussen (futures to 2020); Rosa (out-of-sample fails) | **Yes** (Rosa 2022) | Good, but the net edge is small |
| 5-min ORB, Stocks in Play (Zarattini 2024) | Working paper | Yes (2016–2023) | Commission only, **no slippage** | QuantConnect 2016 only; index-CFD and MNQ tests net ≈ 0 | Unknown for stocks; index versions weak 2021–26 | **Poor**: tiny R, stop entries at the open |
| 5-min ORB on QQQ/TQQQ | Working paper | Yes (2016–Feb 2023) | $0.0005/share, no spread or slippage | Net ≈ 0 on NQ CFD (Krueger) | Weak after 2021 (Krueger) | Poor to moderate |
| VWAP cross trend (QQQ) | Working paper, promotional | 2018–2023 | "Net of commissions" only | Failed (QuantConnect) | n/a | Poor (high turnover) |
| Intraday mean reversion / fading the open | Peer-reviewed as anomalies, not as tested strategies | Unclear | n/a | n/a | n/a | Poor (spread-dominated) |
| BTC intraday momentum | Peer-reviewed (Fin. Review 2022) | No (to about 2020) | Breakeven analysis | None found | Unknown | **Fails** at 25 bp fees |

- A bot built on ORB or any high-turnover 1-minute rule should be backtested with a stop-order fill model of trigger price plus slippage, with spread costs taken from the Schwarz et al. range, before trusting a published Sharpe.

### Gaps
- I found no published study that directly measures stop-order slippage for small-cap, news-driven "in play" stocks in the first minutes of trading. This is the key unknown for the ORB Stocks in Play strategy.
- I found no source on Alpaca's own execution quality.
- I did not retrieve the Barber, Lee, Liu & Odean Taiwan day-trader studies.

## 7. Alpha decay after publication (McLean & Pontiff 2016) as it applies to these strategies

### Takeaway
Across 97 published US stock-return predictors, returns fell about 26% out of sample and about 58% after publication. Intraday strategies probably decay at least as fast, because they are cheap for fast traders to arbitrage. The specific evidence is mixed. The simple Gao-style signal appears to have faded after 2013 (Rosa 2022). ORB-type index signals look weak in 2021–2026 replications. The Zarattini SPY strategy is the one with positive post-publication numbers, but only in the authors' own updates.

### Cited Findings
- **McLean & Pontiff, "Does Academic Research Destroy Stock Return Predictability?", JF 71(1), 2016, pp. 5–32 [Peer-reviewed]:**
  - 97 predictors. Long-short returns are about 26% lower out of sample (an upper bound on data-mining effects) and about 58% lower after publication.
  - The authors attribute the gap of roughly 32 points to investors learning from publications. — [RePEc](https://econpapers.repec.org/RePEc:bla:jfinan:v:71:y:2016:i:1:p:5-32); [CFA Institute digest](https://rpc.cfainstitute.org/research/cfa-digest/2016/06/does-academic-research-destroy-stock-return-predictability-digest-summary)
- **Intraday momentum:**
  - Rosa (2022): predictability "disappears in the out-of-sample period". — [IDEAS](https://ideas.repec.org/a/wly/jfutmk/v42y2022i12p2218-2234.html)
  - Gao et al.: the 12th half-hour predictor's power comes "largely from the recent financial crisis period". — [Gao et al. PDF](https://c.mql5.com/forextsd/forum/173/intraday_momentum_-_the_first_half-hour_return_predicts_the_last_half-hour_return.pdf)
  - Baltussen et al.: the effect is "robust over time" from 1974 to 2020. — [Baltussen et al. PDF](https://www3.nd.edu/~zda/intramom.pdf)
- **Zarattini SPY noise-area:** published May 2024, with June–December 2024 monthly returns of +1.6, +8.2, −2.8, +4.1, +6.7, −2.6 and +5.7%, and January 2025 at −1.2%. These are the authors' updates. — [Zarattini, Aziz & Barbon PDF](https://alexandria.unisg.ch/server/api/core/bitstreams/a99aba00-f967-49b3-aceb-f544dc386e0b/content)
- **ORB:**
  - Crude-oil ORB profits were concentrated in 2000–2011 (Holmberg et al., as cited by Zarattini et al.). — [Zarattini, Barbon & Aziz PDF](https://www.alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)
  - Index-CFD ORB showed at most +0.06R in 2021–2026 out of sample. — [MQL5 blog](https://www.mql5.com/en/blogs/post/776235)
  - MNQ ORB long had T = 0.88 and was unstable over 2023–2025. — [arXiv 2605.04004](https://arxiv.org/abs/2605.04004)

### Inferences
- **Plan for decay.** As a rough planning assumption, cut published intraday Sharpe ratios by about half (in line with McLean & Pontiff's 58% average) before deciding whether the strategy is worth running. That leaves the SPY noise-area strategy at roughly 0.6–0.7 Sharpe and the ORB Stocks in Play at roughly 1.4 before realistic slippage, which probably cuts ORB much further.
- **Why the SPY strategy may hold up better:** its proposed mechanism, gamma hedging by options and leveraged-ETF dealers (Baltussen et al.), is a structural flow and not a behavioural mispricing that arbitrage removes once published. That may slow its decay, but this is a hypothesis, not a demonstrated fact.

### Gaps
- McLean & Pontiff studied cross-sectional monthly anomalies. I found no study that measures post-publication decay specifically for intraday or day-trading rules.
- Apart from the authors' own updates, no independent 2025–2026 performance record exists for any of the Zarattini strategies.
