# PDT Rule Status and Broker APIs (Alpaca, Binance, Binance.US) for a Personal Automated Day-Trading Bot

Research date: 2026-12-20. Perspective: US individual retail trader. Each item gives the source's date where there is one. Unverified items are marked.

## 1. PDT rule (FINRA Rule 4210): status as of Dec 2026, cash accounts, crypto

### Takeaway
The pattern day trader rule (the $25,000 minimum equity, triggered by 4 or more day trades in 5 business days in a margin account) has been abolished. The SEC approved FINRA's replacement on April 14, 2026, and it took effect June 4, 2026. The replacement is an "intraday margin" standard that applies to all margin accounts. Brokers may keep using the old rules until October 20, 2027, so PDT enforcement now depends on the broker. Alpaca switched to the new rule on June 4, 2026, so a sub-$25k account can now day trade stocks there without limit, within its intraday buying power. Cash accounts were never subject to PDT, but they remain bound by Reg T settlement rules (freeriding and good-faith violations, T+1). Crypto is outside Rule 4210.

### Cited Findings
- **SEC approval:** The SEC approved the amendments to FINRA Rule 4210 in Securities Exchange Act Release No. 105226, dated **April 14, 2026** (91 FR 20731, April 17, 2026). File No. **SR-FINRA-2025-017**. — [FINRA Regulatory Notice 26-10](https://www.finra.org/rules-guidance/notices/26-10)
- **Effective date and phase-in:** The rule took effect **June 4, 2026**. Members that need more time may phase it in **until October 20, 2027**. — [FINRA Regulatory Notice 26-10](https://www.finra.org/rules-guidance/notices/26-10); same dates in [WilmerHale client alert, Apr 23 2026](https://www.wilmerhale.com/en/insights/client-alerts/20260423-sec-approves-amendments-to-finra-rule-4210-replacing-day-trading-margin-requirements-with-a-modernized-intraday-margin-standard)
- **Date discrepancy:** One law-firm summary gives the approval date as April 15, 2026, but the FINRA notice and WilmerHale both say April 14. — [King & Spalding](https://www.kslaw.com/insights/articles/finra-adopts-sweeping-changes-to-margin-requirements-for-day-trading) (seen in search results only)
- **What was removed:** The new intraday margin rule "replaces the day trading margin requirements in their entirety." That includes the day-trade count test for designating a "pattern day trader" and the $25,000 minimum equity requirement. — [FINRA RN 26-10](https://www.finra.org/rules-guidance/notices/26-10)
- **Other removals:** "Day trading buying power" calculations and the special maintenance-margin-call procedures tied to them are also eliminated. The paragraph (c) maintenance margin requirements are unchanged. — [WilmerHale](https://www.wilmerhale.com/en/insights/client-alerts/20260423-sec-approves-amendments-to-finra-rule-4210-replacing-day-trading-margin-requirements-with-a-modernized-intraday-margin-standard)
- **How the new standard works:**
  - Firms must compute an "intraday margin deficit" for each margin account on any day with an "IML-reducing transaction," whether or not the customer day trades.
  - Real-time monitoring is optional. A single end-of-day calculation is allowed.
  - A deficit must be met "as promptly as possible." It stays outstanding until it is satisfied or until the close of business on the **15th business day**.
  - If a customer has a practice of not meeting deficits and misses one by the close of the **5th business day**, the firm must restrict new short positions and debit balances for **90 calendar days**.
  - De minimis deficits do not count toward that practice: those that do not exceed the lesser of **5% of account equity or $1,000**.

  — [FINRA RN 26-10](https://www.finra.org/rules-guidance/notices/26-10)
- **Scope:** The rule applies to customer margin accounts, **excluding good-faith (cash) and portfolio margin accounts**. — [FINRA RN 26-10](https://www.finra.org/rules-guidance/notices/26-10)
- **Firm options:** Firms can either monitor in real time and block trades that create or increase a deficit, or calculate at end of day and issue a margin call. — [WilmerHale](https://www.wilmerhale.com/en/insights/client-alerts/20260423-sec-approves-amendments-to-finra-rule-4210-replacing-day-trading-margin-requirements-with-a-modernized-intraday-margin-standard)
- **Old definition, for reference:**
  - Alpaca describes the legacy rule as restricting accounts with "more than three day trades in five days." Its intraday margin page now lists "Unlimited day trades."
  - The old 6%-of-total-trades condition is not covered by the sources I read (see Gaps).

  — [Alpaca: The Intraday Margin Rule (updated 2026-11-24)](https://docs.alpaca.markets/us/docs/the-intraday-margin-rule)
- **Alpaca's implementation:**
  - Alpaca "officially lifted the Pattern Day Trader rule" in production on June 4, 2026, for Trading API and Broker API users.
  - For leverage-enabled accounts, "the minimum equity requirement for 4x intraday buying power has been lowered from $25,000 to $2,000."
  - "Pre-Trade Checks will reject orders that would put your account into a margin deficit."
  - Accounts that had been restricted for PDT violations are being unrestricted.

  — [Alpaca blog, published Apr 27 2026, updated Jun 4 2026](https://alpaca.markets/blog/finra-retires-the-pdt-rule-introducing-alpacas-new-intraday-margin-framework/); [AlpacaHQ on X](https://x.com/AlpacaHQ/status/2062566639325917446)
- **Alpaca margin details:**
  - Reg T still applies. Margin accounts "typically require a minimum of $2,000 in equity to maintain intraday debits or short positions."
  - Buying power is now "Dynamic (updates in real-time)."
  - An IMD margin call "must be satisfied within two business days." If it is unmet by the close of the fifth business day, the account gets a 90-day freeze.
  - Alpaca "may sell any securities in your account, without prior notice, to satisfy a margin call."

  — [Alpaca: The Intraday Margin Rule](https://docs.alpaca.markets/us/docs/the-intraday-margin-rule)
- **Cash accounts (Reg T):**
  - Buying and selling a security before paying for it is "freeriding." It is not permitted under Regulation T and can lead to a **90-day account freeze**. — [Investor.gov glossary: freeze](https://www.investor.gov/introduction-investing/investing-basics/glossary/freeze-brokerage-account) (seen via search excerpt; the page returned 403 when fetched)
  - A good-faith violation is selling a position that was bought with unsettled funds. — [Schwab](https://www.schwab.com/learn/story/avoid-these-violations-when-trading-cash)
  - Broker thresholds vary:
    - Fidelity restricts an account to settled-cash purchases after 3 good-faith violations, or 1 freeriding violation, in 12 months. — [Fidelity Trading FAQs](https://www.fidelity.com/trading/faqs-trading)
    - Public imposes a 90-day sell-only restriction after the 5th good-faith violation in a rolling 12 months. — [Public help](https://help.public.com/en/articles/2426107-cash-account-violations)
- **T+1 settlement:** US equities have settled T+1 since **May 28, 2024**. — [Meta Trading Club, a secondary source citing Investor.gov](https://www.metatradingclub.com/good-faith-violation/) (no primary SEC page was fetched)
- **Crypto:** Alpaca says its account protections (including the Intraday Margin Rule) "do not apply to crypto trading as cryptocurrencies are not marginable." — [Alpaca User Protection (updated 2026-11-24)](https://docs.alpaca.markets/docs/user-protection)

### Inferences
- For a small account, the $25k barrier is gone **at Alpaca**. A bot no longer needs to count day trades there. It still has to respect `buying_power`, and it should expect pre-trade rejections when an order would create an intraday margin deficit.
- Other brokers may legally keep enforcing PDT until **October 20, 2027**. A multi-broker bot should not assume PDT is gone everywhere until it confirms each broker's implementation.
- A margin account still needs about **$2,000** equity at Alpaca to use leverage (Reg T). Below that, or in a cash account, the bot is limited by settled cash. With T+1, cash recycles daily, but re-using unsettled proceeds to buy and then sell risks good-faith or freeriding violations. A cash-account bot needs settled-cash tracking.
- Crypto spot trading is not covered by Rule 4210 or PDT, because crypto is not a marginable security at Alpaca.

### Gaps
- I did not fetch the SEC approval order (Rel. 34-105226) or the Federal Register text directly. The details come from FINRA's notice and law-firm summaries.
- No primary source in this session confirmed the old rule's exact text (the "4 or more day trades in 5 business days" condition, plus the condition that day trades exceed 6% of total trades). That wording is from general knowledge.
- FINRA's notice does not spell out how cash accounts interact with the new rule beyond excluding "good faith accounts." Cash-account rules come from Reg T and broker policies.
- I did not compile which other brokers (Schwab, Fidelity, IBKR, etc.) have adopted the new rule versus kept PDT. The investor.gov PDT glossary page returned 403.

## 2. Alpaca Trading API: endpoints, paper trading, orders, account, rate limits, streaming

### Takeaway
Paper and live trading use the same API spec but separate base URLs and separate keys. Paper accounts are free, start with $100k by default, and can be created and deleted from the dashboard. Paper fills are optimistic: no queue position, no market impact, and quantity is not checked against NBBO size. Alpaca supports market, limit, stop, stop-limit, and trailing-stop orders, plus bracket, OCO, and OTO order classes, with several constraints (day/gtc only, no extended hours for brackets, price-decimal rules). The Trading API is throttled at about 200 requests per minute per account. The PDT-related account fields (`pattern_day_trader`, `daytrade_count`, etc.) were removed in mid-2026.

### Cited Findings
- **Endpoints and keys:**
  - The paper base URL is `https://paper-api.alpaca.markets`.
  - "Your paper trading account will have a different API key from your live account." The API spec is the same for both.

  — [Alpaca Paper Trading docs (updated 2026-07-07)](https://docs.alpaca.markets/docs/paper-trading)
- **Paper account creation and reset:**
  - Anyone globally can create a paper-only account with an email address.
  - The initial balance is $100k by default, and a custom balance can be set when resetting.
  - "We've updated the dashboard to allow you to create and delete paper accounts, rather than resetting them."

  — [Alpaca Paper Trading](https://docs.alpaca.markets/docs/paper-trading)
- **Paper fill model:**
  - Orders fill only when marketable, against the NBBO.
  - "Your order quantity is not checked against the NBBO quantities."
  - Eligible orders receive random-size partial fills **10% of the time**.
  - Not simulated: dividends, market impact, information leakage, latency slippage, queue position, price improvement, and regulatory fees. Borrow fees are listed as "Coming Soon."
  - Paper-only accounts get IEX data only.

  — [Alpaca Paper Trading](https://docs.alpaca.markets/docs/paper-trading)
- **Wash trade protection:** It "also applies to your paper trading account." Opposite-side orders that could interact are rejected with HTTP 403. For example, a market buy plus a market sell is always rejected, and a limit buy plus a limit sell is rejected if buy limit >= sell limit. Bracket, OCO, and trailing-stop orders are exempt. — [Alpaca User Protection](https://docs.alpaca.markets/docs/user-protection)
- **Order types:**
  - Market, limit, stop, stop-limit, and trailing stop. Trailing stop needs `trail_price` or `trail_percent`, allows TIF `day` or `gtc` only, and does not trigger outside regular hours.
  - Opening and closing auction orders (MOO/LOO/MOC/LOC) are also supported.

  — [Alpaca: Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Order classes:**
  - **Bracket:** an entry order plus a take-profit limit and a stop-loss stop or stop-limit.
  - **OCO:** "currently only exit order is supported," with both legs on the same side.
  - **OTO:** an entry order plus one exit leg. Replacement is not supported.

  — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Bracket constraints:**
  - Both `take_profit.limit_price` and `stop_loss.stop_price` are required.
  - For a buy bracket, the take-profit price must be above the stop price.
  - "`time_in_force` must be `day` or `gtc`."
  - "Extended hours are not supported."
  - Every leg carries DNR/DNC.
  - The stop must be at least $0.01 away from the base price.
  - The exit legs are not active until the entry is completely filled.
  - Canceling any leg cancels the rest.
  - A partial take-profit fill resizes the stop-loss.
  - `PATCH /v2/orders` can update `limit_price` and `stop_price` on bracket and OCO orders.
  - `nested=true` returns legs nested under the parent order.

  — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Price increments:** Limit and stop prices at or above $1.00 allow at most 2 decimals. Prices below $1.00 allow at most 4. Violations are rejected with code 42210000 ("sub-penny increment..."). — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Fractional orders:**
  - Fractional trading is supported for market, limit, stop, and stop-limit orders with `time_in_force=day`, starting at $1.
  - Fractional short sales are not supported.
  - The docs are inconsistent on whether fractional orders work in extended hours.

  — [Alpaca Fractional Trading](https://docs.alpaca.markets/docs/fractional-trading). The fractional TIF table allows only DAY for fractional orders. — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Notional orders** "cannot be replaced." — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Time in force:**
  - GTC orders are auto-canceled 90 days after creation.
  - OPG orders submitted after 9:28am ET are rejected, as are CLS orders after 3:50pm ET.
  - Crypto supports only `gtc` and `ioc`.

  — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **Extended hours:**
  - Sessions: overnight 8:00pm–4:00am ET (Sun–Fri), pre-market 4:00–9:30am, after-hours 4:00–8:00pm.
  - Only limit orders with `day` or `gtc` and `extended_hours=true` are eligible.

  — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- **client_order_id:** It is client-provided, or auto-generated if omitted. The docs do not state a maximum length. — [Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca). Alpaca's CLI docs say the API rejects duplicate submissions that reuse a client_order_id. — [Alpaca Trading CLI docs](https://docs.alpaca.markets/us/docs/alpacas-cli) (seen in search summary only)
- **Cancel and close endpoints:**
  - `DELETE /v2/orders` cancels all open orders.
  - `DELETE /v2/positions/{symbol}` liquidates one symbol. Omitting the symbol liquidates everything.
  - Both return HTTP 207 Multi-Status with per-item statuses.

  — [Alpaca blog, Aug 29 2019 (older)](https://alpaca.markets/blog/position-liquidation-cancel-orders/)
- **Account fields:**
  - Trading API users should audit `pattern_day_trader`, `daytrade_count`, `last_daytrade_count`, `last_daytrading_buying_power`, and `daytrading_buying_power`, and replace them with `buying_power`.
  - "The previous fields will be completely removed from the API by July 6, 2026."

  — [Alpaca blog](https://alpaca.markets/blog/finra-retires-the-pdt-rule-introducing-alpacas-new-intraday-margin-framework/). A third-party GitHub issue reports these fields were in fact removed from the account object. — [GitHub issue](https://github.com/tim1016/learn-ai/issues/2624)
- **Crypto buying power:** Crypto orders are evaluated against `non_marginable_buying_power`. — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- **Rate limits:**
  - "The API is throttled, currently 200 requests per minute, per account." — [Alpaca support, dated Dec 2022](https://alpaca.markets/support/usage-limit-api-calls)
  - Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers, and an exceeded limit returns HTTP 429.
  - Alpaca recommends exponential backoff with jitter.

  — [Alpaca Rate Limits (Broker API page)](https://docs.alpaca.markets/docs/rate-limits)
- **Trade-update streaming:**
  - Websockets: paper `wss://paper-api.alpaca.markets/stream`, live `wss://api.alpaca.markets/stream`.
  - Authenticate with `{"action":"auth","key":...,"secret":...}`, then listen for `trade_updates`.
  - Events include new, fill, partial_fill, canceled, expired, done_for_day, replaced, and rejected.
  - Fill messages include `price`, `qty`, and `position_qty`.
  - Paper sends binary frames. JSON and MessagePack are supported.

  — [Alpaca Websocket Streaming (updated 2025-09-24)](https://docs.alpaca.markets/docs/websocket-streaming)

### Inferences
- Brackets cannot be fractional, because fractional orders allow only `day` TIF and simple order types. A bot using brackets should size in whole shares. This is inferred from the fractional and bracket docs. I found no explicit statement.
- Paper results will overstate performance for strategies that rely on limit-order queue position, large size, or thin names. Backtest and paper P&L should be discounted for slippage and fees.
- At 200 requests per minute, a bot should get order and fill state from the `trade_updates` websocket rather than polling, and should batch data requests. The Trading API and Market Data API limits are separate (see section 3).
- A bot should use a deterministic, unique `client_order_id` (for example, strategy + symbol + timestamp) so it can submit orders idempotently and reconcile after a reconnect.
- Code written before mid-2026 that reads `daytrade_count` or `pattern_day_trader` will break. Use `buying_power` and handle pre-trade rejections instead.

### Gaps
- **Clock and calendar endpoints:** I could not fetch the official API reference (404). From general knowledge, `GET /v2/clock` returns `timestamp`, `is_open`, `next_open`, and `next_close`, and `GET /v2/calendar` returns trading days with `date`, `open`, and `close`. Not verified this session.
- **client_order_id limits:** The maximum length (believed to be 128 characters) and the uniqueness window are not confirmed in the official docs.
- **Paper and the intraday margin rule:** The docs do not say whether paper trading simulates intraday margin checks. Historically, paper simulated PDT checks, but this was not confirmed post-June 2026.
- **Closing positions with open legs:** The behavior of open bracket or OCO legs when `DELETE /v2/positions/{symbol}` is called is not documented on the pages read. The `cancel_orders` query parameter was not verified.
- **Rate limit details:** The 200 requests/min support article is dated Dec 2022. No current official Trading API rate-limit page was found. Search summaries of Alpaca forum posts say paid data plans do not raise the Trading API limit, and that bursts can trigger 429s below 200/min. I did not verify either against a specific forum thread.

## 3. Alpaca Market Data: plans, feeds, history, limits, IEX volume implications

### Takeaway
The free Basic plan gives real-time IEX data only, capped at 30 websocket symbols and 200 historical calls per minute. SIP (all exchanges) data is free only if it is at least 15 minutes old. Algo Trader Plus ($99/month) adds real-time SIP, unlimited websocket symbols, and 10,000 calls per minute. Historical data on both plans goes back to 2016. IEX carries only about 2% of consolidated volume, so volume-based signals (VWAP, RVOL, volume spikes) computed from the free IEX feed are unreliable.

### Cited Findings
- **Basic (free; default for paper and live):**
  - Equities real-time: IEX only. Websocket limit: 30 symbols.
  - Options: indicative feed, 200-quote websocket limit.
  - Historical API: 200 calls per minute.

  — [Alpaca: About Market Data API (updated 2026-11-24)](https://docs.alpaca.markets/docs/about-market-data-api)
- **Algo Trader Plus ($99/month):**
  - Equities real-time: all US exchanges (SIP). Websocket symbols: unlimited.
  - Options: OPRA feed, 1,000-quote websocket limit.
  - Historical API: 10,000 calls per minute.

  — [About Market Data API](https://docs.alpaca.markets/docs/about-market-data-api)
- **Historical depth:** Both plans offer historical data since 2016. Basic's equities and options historical data is restricted for the "latest 15 minutes." Algo Trader Plus has no such restriction. — [About Market Data API](https://docs.alpaca.markets/docs/about-market-data-api)
- **15-minute SIP rule:** "the `end` parameter must be at least 15 minutes old to query SIP data without a subscription." — [Alpaca Market Data FAQ (updated 2026-09-21)](https://docs.alpaca.markets/docs/market-data-faq)
- **Stream endpoints:** `wss://stream.data.alpaca.markets/v2/iex` and `.../v2/sip`. — [Market Data FAQ](https://docs.alpaca.markets/docs/market-data-faq)
- **IEX vs SIP volume:** "IEX is a single stock exchange." The FAQ's example is an AAPL daily bar (2023-09-29):
  - IEX: 923,134 shares and 12,630 trades.
  - SIP: 51,861,083 shares and 535,134 trades.
  - That is about 1.8% of volume and 2.4% of trades (my calculation).
  - OHLC also differs between the two feeds.

  — [Market Data FAQ](https://docs.alpaca.markets/docs/market-data-faq)
- **Crypto data:** Crypto market data "reflects trades and quotes from our own Alpaca exchange." Bars with no trades show zero volume and quote-midpoint prices. — [Market Data FAQ](https://docs.alpaca.markets/docs/market-data-faq). Historical crypto data does not require authentication. — [About Market Data API](https://docs.alpaca.markets/docs/about-market-data-api)
- **Rate-limit scope:** Search summaries of Alpaca forum posts say market data rate limits apply per owner ID, shared across all paper and live accounts. I did not verify this against a specific thread. — [Alpaca forum (search result)](https://forum.alpaca.markets/t/does-the-realtime-api-endpoint-behave-differently-with-a-paid-subscription/17925)

### Inferences
- On the free plan, a bot can backtest on SIP minute bars (data at least 15 minutes old, back to 2016). Live signals, however, come from IEX, which is about 2% of volume. Signals that depend on volume, VWAP, or exact highs and lows will differ between backtest and live. Either pay for Algo Trader Plus or design signals that are price-only and robust to a single venue's prints.
- The 30-symbol websocket limit on Basic caps how many tickers a free-tier bot can watch in real time. A scanner over hundreds of symbols needs Algo Trader Plus or REST snapshots, which consume the 200 calls/min budget.
- Paper-only accounts get IEX data only. To paper trade on SIP data, you need a funded live account with a subscription. That is inferred from the paper doc's statement that paper-only holders are entitled only to IEX.

### Gaps
- The docs I read did not explicitly state the minimum bar timeframe or how far back 1-minute bars go. "Since 2016" is stated generically for historical data.
- I could not confirm the `feed=delayed_sip` parameter in an official doc this session. It appeared only in search summaries.
- A "~2-3% of trades on IEX" statement attributed to Alpaca staff appeared in search summaries, but I did not verify the specific forum post. The FAQ example (~1.8% of volume) is the verified figure.
- Websocket connection-count limits (how many simultaneous connections per plan) for the Trading API plans were not stated.

## 4. Alpaca crypto trading

### Takeaway
Alpaca offers 24/7 spot crypto: 20+ assets across 56 pairs quoted in USD, USDT, USDC, and BTC. Order types are market, limit, and stop-limit, with only `gtc` and `ioc`. There is no margin or shorting. Fees run from 15/25 bps maker/taker at the lowest volume tier down to 0/10 bps. PDT and intraday margin do not apply. Availability is limited to certain US states.

### Cited Findings
- "Alpaca supports over 20+ unique crypto assets across 56 trading pairs." Pairs are based on BTC, USD, USDT, and USDC. Pairs can be listed via `GET /v2/assets?asset_class=crypto`. — [Alpaca Crypto Trading (updated 2025-09-24; older)](https://docs.alpaca.markets/docs/crypto-trading)
- **Orders:**
  - Market, limit, and stop-limit orders, with TIF `gtc` and `ioc`.
  - Fractional orders via `notional` or `qty`. For example, BTC/USD `min_order_size` is 0.0001.
  - Maximum $200k notional per order.

  — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- "Crypto trading is offered for 24 hours everyday." — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- **Fees (30-day volume tier, maker/taker in bps):**

  | Tier | 30-day volume | Maker / taker (bps) |
  |---|---|---|
  | 1 | $0–100k | 15 / 25 |
  | 2 | $100k–500k | 12 / 22 |
  | 3 | $500k–1M | 10 / 20 |
  | 4 | $1M–10M | 8 / 18 |
  | 5 | $10M–25M | 5 / 15 |
  | 6 | $25M–50M | 2 / 13 |
  | 7 | $50M–100M | 2 / 12 |
  | 8 | $100M+ | 0 / 10 |

  - Fees are charged on the asset received and post at end of day.

  — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- "Cryptocurrencies cannot be bought on margin" and "can not be sold short." — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- **Protections:** The intraday margin, equity/order-ratio, and limit-price checks do not apply to crypto. "Preventing Wash Trades does apply to crypto trading." — [Alpaca User Protection](https://docs.alpaca.markets/docs/user-protection)
- **Availability:** Crypto trading is open to "select international jurisdictions and some U.S. jurisdictions" (as of Nov 18, 2022). The supported-region list is at alpaca.markets/support/what-regions-support-cryptocurrency-trading. — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)
- **Data endpoints:** `wss://stream.data.alpaca.markets/v1beta3/crypto/us` for streaming, and REST `.../v1beta3/crypto/us/latest/orderbooks`. — [Alpaca Crypto Trading](https://docs.alpaca.markets/docs/crypto-trading)

### Inferences
- At Tier 1, a round trip costs about 40 bps with taker on both legs, or 30 bps if both legs are maker. An intraday crypto bot on Alpaca needs average edge per trade well above 0.3–0.4% just to break even. That rules out most scalping strategies at retail volume.
- Brackets, OCO, and trailing stops are not listed for crypto. Stop-loss and take-profit logic must be managed client-side (or with stop-limit orders) and run 24/7. The bot therefore needs to be a continuously running process with persistence and reconnection.

### Gaps
- The crypto doc's last update is September 2025. Fees and the pair count may have changed since. No newer official fee page was retrieved.
- The list of supported US states could not be retrieved (404). Whether specific states such as New York are excluded is unconfirmed.

## 5. Binance and Binance.US APIs: availability, order types, fees, limits, testnet, key security

### Takeaway
Binance.com (global) lists the United States as a prohibited country, so a US resident should use Binance.US. Binance.US is unavailable in a number of states, including New York and reportedly Texas. Binance.US's API mirrors Binance's v3 spot API:
- Order types: LIMIT, MARKET, STOP_LOSS_LIMIT, TAKE_PROFIT_LIMIT, LIMIT_MAKER, plus OCO and trailing delta.
- Limits: 6,000 request weight per minute, enforced per IP.
- Key types: HMAC, Ed25519, or RSA.

Binance.US fees are currently 0% maker / 0.02% taker on most pairs, but a much higher tiered schedule starts **January 15, 2027** (for example, 0.25%/0.40% on ETH and SOL pairs at the lowest tier). The Binance global spot testnet exists, but I found no Binance.US testnet.

### Cited Findings
- **Binance.com:** The United States is on the list of prohibited countries under Binance's Terms of Use. — [Binance: List of Prohibited Countries (updated 27 Feb 2024)](https://www.binance.com/en/legal/list-of-prohibited-countries/) (seen via search result)
- **Binance.US state availability:** The official support article lists New York among unsupported states. — [Binance.US: Supported and Unsupported States](https://support.binance.us/en/articles/9842798-list-of-supported-and-unsupported-states). A November 2026 third-party review says Binance.US is unavailable in 16 states, including New York and Texas. — [Financer review](https://financer.com/review/binance-us/) (secondary)
- **Binance.US endpoints:** Base `https://api.binance.us`, with mirrors `api1` and `api2`. Stream host `wss://stream.binance.us:9443`. — [Binance.US API docs (latest changelog 12/8/2026)](https://docs.binance.us/)
- **Binance.US rate limits:**
  - REQUEST_WEIGHT is 6,000 per minute.
  - RAW_REQUESTS is 61,000 per 5 minutes (300,000 per 5 minutes for order placement and cancel endpoints).
  - The exchangeInfo example shows ORDERS at 10 per second.
  - Limits are "based on the IPs, not the API keys." The order rate limit is counted per account.
  - Exceeding a limit returns 429. Repeated violations return 418, an IP ban that scales from 2 minutes to 3 days. `Retry-After` and `X-MBX-USED-WEIGHT-*` headers are provided.

  — [Binance.US API docs](https://docs.binance.us/)
- **Binance.US order types:**
  - LIMIT, MARKET, STOP_LOSS_LIMIT, TAKE_PROFIT_LIMIT, LIMIT_MAKER.
  - Trailing stops use `trailingDelta`.
  - OCO is available via "Create New OCO Order (TRADE)." A MAX_NUM_ORDER_LISTS filter limits each symbol to 20.

  — [Binance.US API docs](https://docs.binance.us/)
- **Binance.US user data stream:** User data via listenKey is deprecated, with retirement targeted for **Q4 2026**. The replacement is `userDataStream.subscribe.signature` on the WebSocket API. — [Binance.US API docs](https://docs.binance.us/)
- **Binance.US key types and scoping:**
  - Exchange API keys can be HMAC-SHA256 (system generated) or self-generated Ed25519/RSA keys, where you register the public key and there is no secret.
  - Keys "can be restricted to certain endpoint types." By default they can access all secure routes.

  — [Binance.US API docs](https://docs.binance.us/)
- **Binance.US current fees:**
  - 0% maker / 0.02% taker on all spot pairs except Tier 0.
  - Tier 0 (BNB/USD) is 0% maker / 0.01% taker.
  - Took effect April 2026.

  — [Binance.US fee page](https://www.binance.us/en/fee); [Binance.US blog](https://blog.binance.us/zero-fee-trading/); [The Block, 2026-04-22](https://www.theblock.co/news/markets/2026-04-22-binance-us-slashes-trading-fees-cryptocurrencies-bid-to-attract-users-398477)
- **Binance.US fee change effective Jan 15, 2027, 7:00 AM ET:** The current promotion ends, and fees become tiered by pair category and VIP level:
  - Cat 0 (stablecoin pairs): 0% / 0%.
  - Cat 1 (BTC pairs): 0.015% / 0.025% maker/taker for VIP 1–4 (<$1M in 30-day volume).
  - Cat 2 (ETH, SOL, BNB, XRP pairs): from **0.25% / 0.40%** at VIP 1 (<$10K) down to 0.10% / 0.15% at VIP 4.
  - Cat 3 (all others): from **0.50% / 0.90%** at VIP 1.
  - Paying with BNB gives a 5% discount.
  - The schedule applies to Advanced (Spot) orders via website, app, and API.

  — [Binance.US Support: Updates to Advanced Spot Trading Fees](https://support.binance.us/en/articles/19013181-updates-to-advanced-spot-trading-fees-effective-january-15-2027)
- **Binance global spot API limits:**
  - Limits are published in `/api/v3/exchangeInfo` `rateLimits` and are per IP.
  - Unfilled-order counts are per account and can be checked via `GET api/v3/rateLimit/order`.
  - 429 and 418 behavior matches Binance.US.

  — [Binance Spot API: Limits (modified Dec 19 2026)](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/limits)
- **Binance global testnet:** The Spot Testnet REST base is `testnet.binance.vision/api`. It is governed by separate Testnet Terms of Use. — [Binance Spot Testnet General Info](https://developers.binance.com/en/docs/products/spot/testnet/general-info); [Testnet Terms of Use page (modified Dec 19 2026)](https://developers.binance.com/docs/binance-spot-api-docs/testnet/TESTNET-TERMS-OF-USE)

### Inferences
- **Testing:** For a US user, the Binance global testnet is useful for testing code against the API shape, since Binance.US mirrors the v3 spot API. Live trading must go through Binance.US. No official Binance.US paper environment was found, so paper trading Binance.US likely means simulating fills locally, or using Alpaca crypto paper trading.
- **Fees:** The January 15, 2027 change roughly multiplies the taker cost on ETH and SOL pairs for a small account by 20x (0.02% to 0.40%). A Binance.US bot planned around current fees would see its economics change within weeks of this research date. BTC pairs (0.025% taker) and stablecoin pairs stay cheap.
- **User data stream:** Bots built on the Binance.US listenKey user data stream need to move to the WebSocket API subscription method, which is being retired in Q4 2026.
- **Key security:** Standard practice is a trade-only key (no withdrawals), IP allowlisting to the bot's static IP, and an Ed25519 key so no shared secret is stored. Binance.US documents endpoint-type restriction and Ed25519/RSA keys. IP allowlisting on Binance.US is supported per a third-party review only (see Gaps).

### Gaps
- I did not find official Binance.US documentation confirming IP allowlisting or withdrawal-disable options for API keys. A third-party review says keys can be scoped by IP and permission, but this is unverified.
- I found no Binance.US testnet in the official docs (the content read was truncated at about 100k of 330k characters). Whether Binance.US offers a sandbox is unconfirmed.
- Binance.US ORDERS limits per 10 seconds and per day were not confirmed. Only the "10 per second" example was seen.
- The Binance global testnet terms were not readable in full. Whether they restrict US persons is unconfirmed.
- The exact current list of unsupported Binance.US states could not be retrieved (16–17 per secondary sources).

## 6. Regulatory and tax considerations for a US individual running a bot

### Takeaway
Stock trading is subject to the 30-day wash sale rule, which frequent automated trading triggers often. It disallows and defers losses unless the trader qualifies for trader tax status and has made a timely §475(f) mark-to-market election. As of December 2026, the wash sale rule still does not apply to directly held crypto, although several bills propose extending it. Broker reporting of crypto on Form 1099-DA has started.

### Cited Findings
- **Mark-to-market election:** Traders who make a timely, valid §475(f) election are exempt from the wash sale rules and capital-loss limits. Their gains and losses are ordinary and reported on Form 4797. Only traders, not investors, can elect. — [IRS Topic No. 429, Traders in Securities](https://www.irs.gov/taxtopics/tc429)
- **Election deadline:** To be effective for a tax year, the election must be made by the original due date (not including extensions) of the prior year's return. For example, the election for 2024 was due by the 2023 return's due date. — [Journal of Accountancy (2022)](https://www.journalofaccountancy.com/issues/2022/jun/tax-advice-clients-day-trade-stocks.html)
- **Revocation:** Revoking a §475(f) election requires IRS permission. — [archived IRS topic, 2012 version](https://webarchive.library.unt.edu/web/20130221135829/http://taxmap.ntis.gov/taxmap/taxtp/Tt400_12-023.htm) (older)
- **Crypto and wash sales:**
  - Crypto held directly is treated as property (Notice 2014-21), and as of December 2026 the wash sale rule does not apply to it.
  - Pending bills would extend the rule, including the Digital Asset Tax Certainty Act and the ADAPT Act (introduced September 30, 2026). None had become law per these sources. Bill numbers and dates vary across sources.

  — [CoinLedger](https://coinledger.io/blog/crypto-wash-sale-rule); [ChainWise CPA](https://chainwisecpa.com/crypto-wash-sale-2026/) (secondary sources)
- **Form 1099-DA:** Brokers report gross proceeds for 2025 crypto sales, and cost basis for covered assets acquired from 2026. — [CoinLedger](https://coinledger.io/blog/crypto-wash-sale-rule) (secondary)
- **Broker-side protections:** Alpaca rejects self-crossing orders (wash *trades*, which are distinct from wash *sales*) for stocks and crypto, citing FINRA Rule 5210. — [Alpaca User Protection](https://docs.alpaca.markets/docs/user-protection)

### Inferences
- A stock day-trading bot that repeatedly trades the same tickers will generate many wash sales. Losses get deferred into replacement lots, and that tracking is error-prone. The bot should log lot-level trades, and the user should consult a tax professional about trader tax status and the §475(f) deadline.
- Crypto currently gives more tax flexibility (no wash sale rule), but this could change if one of the pending bills passes. A bot should not rely on harvesting crypto losses as part of its edge.

### Gaps
- I did not verify the crypto wash-sale bills on Congress.gov. Their numbers and status come from tax-advisory blogs dated September–December 2026.
- The IRS criteria for trader tax status (substantial, regular, continuous activity) were not quoted directly. Only Topic 429's statement on mark-to-market was retrieved.
- I did not check whether the 2025 tax law changes affected §475 or wash-sale treatment.
