# Aether Trading Terminal

Aether is a standalone market terminal with crypto and stock charts, watchlists,
alerts, news, technical indicators, portfolio tracking, and optional account sync.

## Local development

Requirements: Node.js 22 and npm.

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

For local-only use, `DATABASE_URL`, `BETTER_AUTH_URL`, and `BETTER_AUTH_SECRET`
may be left unset. Aether uses a local PGlite database and runs at
`http://localhost:8080`. Never commit `.env`.

## Deploy to Vercel

The Vercel project is connected directly to GitHub. Every push to `main`
creates a versioned Production deployment; application secrets remain in
Vercel's encrypted environment settings and are never committed.

1. Create a PostgreSQL database, such as Neon, and copy its connection URL.
2. Import this directory into Vercel.
3. Add these Production environment variables:
   - `DATABASE_URL`
   - `BETTER_AUTH_URL` set to the final HTTPS origin, with no path
   - `BETTER_AUTH_SECRET` set to a unique random value of at least 32 characters
4. Optionally add `BETTER_AUTH_TRUSTED_ORIGINS` as a comma-separated list.
5. Optionally configure Google sign-in using the instructions below. Google is
   enabled only when both credentials are present; incomplete or malformed
   credentials are rejected. Email/password remains available without Google.
6. Add the two Alpaca keys for batch U.S. IEX snapshots, or `FINNHUB_API_KEY`
   as a per-symbol fallback with cached company profiles/logos. Worldwide symbols continue to use Yahoo exchange
   data, with provider timestamps and any declared exchange delay shown in-app.
   The app still launches without an optional quote-provider key.
7. Deploy. Vercel runs `npm run build`, validates the hosted configuration, and
   applies pending database migrations.

### Enable Google sign-in

1. In Google Cloud Console, configure the OAuth consent screen. While it is in
   testing mode, add every account that should be able to sign in as a test user.
2. Create an OAuth 2.0 Client ID with application type **Web application**.
3. Add this authorized JavaScript origin exactly:
   `https://tradingtracker.vercel.app`
4. Add this authorized redirect URI exactly:
   `https://tradingtracker.vercel.app/api/auth/callback/google`
5. In the Vercel project's Production environment variables, add the client ID
   as `GOOGLE_CLIENT_ID` and the client secret as `GOOGLE_CLIENT_SECRET`.
6. Redeploy after saving the variables. The login page exposes the Google button
   only when both variables pass validation.

The callback is derived by Better Auth from `BETTER_AUTH_URL`; it is documented
above for the Google Cloud allowlist and is not hardcoded in application logic.
Apple sign-in is intentionally inactive, so no Apple Developer configuration is
needed. Email/password sign-in remains enabled independently.

## Strategy backtester (research only)

`npm run backtest` tests one intraday strategy on SPY before any bot is built:
the "noise area" momentum rule with a VWAP trailing stop (Zarattini, Aziz &
Barbon, 2024). It only reads market data and never places orders. Background
and the staged plan are in `reports/Day trading bot approach.md`.

```powershell
npm run backtest -- fetch     # download SPY 1-minute bars since 2016 (needs Alpaca keys in .env)
npm run backtest -- replicate # run the paper's exact settings and compare with its published years
npm run backtest -- check     # walk-forward test, cost sweep and the go/no-go gate
npm run backtest -- holdout --yes   # one-time test on the untouched last 12 months
npm run backtest -- demo      # the same check on random prices; it should FAIL
```

`fetch` uses `ALPACA_API_KEY_ID` and `ALPACA_API_SECRET_KEY`; free paper-trading
keys work, because consolidated (SIP) bars are free once they are 15 minutes
old. Data, the trial log, the holdout ledger and reports stay in the
git-ignored `.cache/backtest/` folder.

Run `replicate` first. It runs the paper's own settings (2% daily volatility
target, the paper's costs) two ways, because the paper leaves one detail open:
whether the VWAP stop is checked every minute or only at the half-hour
decision times (`--stop-check minute|decision`). It then scores each reading
against the paper's 109 monthly returns from January 2016 to January 2025,
taken from the table under FAQ Q24 of the February 2025 version and checked
against the PDF. Months decide the verdict: 9 yearly numbers can line up by
luck, but random prices never reached the 0.5 monthly correlation that a
"rough" match needs (0.23 at most in 80 random samples). The paper's own
backtest ended in April 2024, so its 2024 figure is part in-sample. If
neither reading matches, the `check` results may be testing a different
strategy from the one published.

How it stays honest:

- Decisions use only closed bars and fill at the next minute's open.
- Every fill pays half of SPY's one-cent spread plus slippage; sells add SEC
  and FINRA fees. The check repeats everything at 0.5x, 1x, 2x and 3x costs.
- Each year is traded with settings chosen from earlier years only
  (walk-forward), from a grid of 12 variants.
- Every variant ever tried is logged, and the Deflated Sharpe Ratio corrects
  for them. Changing rules or sizing flags adds variants; changing costs does not.
- The last 12 months are kept aside and the tool records every look at them.
  The first `replicate`, `check` or `holdout` run locks the holdout's start
  date in `.cache/backtest/holdout-lock.json`. After that, `--holdout-months`
  can't move it, so no run can quietly study holdout days. Deleting that file
  resets the lock, so it relies on you not doing that.
- The report shows every year (including the first two, which walk-forward
  only trains on) and splits results by market mood: calm, normal or
  stressed, from SPY's volatility over the previous 20 days.

The gate passes only if the strategy is profitable at 2x costs, most
walk-forward years are positive, the Deflated Sharpe is at least 0.95 and
fewer than about 45 variants were tried. If it fails, the plan is to stop,
not to tune until it passes. `npm run backtest -- help` lists the options.

The holdout is not judged on whether it made money. Before it is run, `check`
works out the range of results the walk-forward years make plausible for a
period that long (by resampling them in 20-day blocks). The holdout passes if
that range is centred on a profit and the result is not below its 5th
percentile: a real edge can lose money in one year, and a dead one can get
lucky.

### First result on real prices (December 2026): not good enough

Run without Alpaca keys, on free S&P 500 index minute prices from
histdata.com (November 2010 to 19 December 2025), scaled to SPY's price. The
last 12 months were left out and are still unseen.

- **The code matches the paper.** Monthly returns have a 0.97 correlation
  with the published ones over 102 months.
- **The gate says FAIL, narrowly.** Deflated Sharpe 0.93; it needs 0.95. The
  other tests passed. From 2016 on, the years `fetch` covers, it scores 0.87.
- **The profit is small.** Walk-forward, after costs and without leverage, it
  made 3.6% a year against 13.8% for holding SPY (before dividends), with a
  worst drop of 6.9% against 34.1%.
- **It has been weaker since publication.** The paper's fixed rules made
  about 4.9% a year up to April 2024 and about 0.9% a year after it. That
  second stretch is only 412 days, too short to prove the edge is gone.

This is a preliminary answer, not the final one. The source has no volume, so
VWAP used SPY's typical volume pattern, and it is missing 247 days, 110 of
them in 2023, a good year in the paper. Removing 26 days that looked like bad
data turned the result into a PASS, but most were real days, including the
March 2020 crash, so that version doesn't count. `fetch` and `check` with
complete SPY data settle it.

## Paper-trading bot (fake money only)

`npm run bot` trades the same strategy on Alpaca's **paper** account, so you
can watch it work with fake money and compare what it does with the
backtest. There is no live mode: orders only ever go to
`paper-api.alpaca.markets`, which rejects live keys. Every decision goes
through the same rule code the backtester uses.

```powershell
npm run bot -- run        # trade every market day until stopped (add --once for one day)
npm run bot -- status     # paper account, position, kill switch
npm run bot -- stop       # kill switch: the bot closes its position and exits
npm run bot -- resume     # turn the kill switch off again
npm run bot -- flatten    # close the position now
npm run bot -- report     # compare the latest day with the backtest (15+ minutes after the close)
```

It runs on your own computer: start it any time and it sleeps until ten
minutes before the next open. Keep the computer awake from 9:20 to 16:00 New
York time. It needs paper keys in `.env` (the same two variables as the
backtester). It takes the same strategy flags as `check`, for example
`--long-only` or `--every 30`, so trade what you tested. `npm run bot -- help`
lists them all.

Safety limits:

- Losing 3% of the day's starting equity (`--max-daily-loss`) closes
  everything and stops trading for the day. So does reaching 30 orders
  (`--max-orders`), an order that doesn't fill within 30 seconds, or any
  unexpected error.
- A 3% protective stop order rests at Alpaca while a position is open
  (`--stop`, 0 to turn off), so a crash or a lost connection can't leave a
  position unprotected during the day. That order expires at the close, so a
  bot that dies mid-day can still leave a position open overnight; the bot
  closes it at the next open. To test exactly what the bot trades, add
  `--stop 3` to `check`.
- The broker's position is treated as the truth and re-read before every
  decision. Any position found when a day starts is closed first, and
  everything is closed a minute before the close.
- `stop`, Ctrl-C, closing the bot's window or shutting the computer down
  closes the position and exits. When the window closes, Windows allows
  about 10 seconds, enough for one market order. A second Ctrl-C exits at
  once without closing anything. The kill switch stays on until `resume`.
  Only one bot can run at a time.
- If the computer sleeps or the bot stalls, it skips the checks it missed
  instead of trading on their old prices, and carries on from the current
  minute. If it wakes after the close still holding a position, it says so
  and closes it at the next open.
- Leverage is capped at 4x. `--capital 10000` sizes as if the account held at
  most that much.

Every decision, order and fill is written to `.cache/bot/journal/`, one file
per day. `report` checks the day's fills against Alpaca's own records,
reruns the backtest on the same day with the full consolidated tape, and
shows the slippage on each trade and any trade only one of them made.
Reports are saved in `.cache/bot/reports/`.

Expect small differences from the backtest. The free real-time feed is IEX,
about 2% of the volume, so a price that only just crosses a band can look
different from the full tape. Market orders go in a few seconds after each
decision minute starts. And the bot leaves a minute before the close (15:59
on a normal day), while the backtest exits on the closing price.
`--feed sip` uses the full tape in real time, which needs Alpaca's paid
plan. Tests run the bot through simulated months and check that it makes
exactly the backtest's trades; it has not yet been run against the real
Alpaca API.

`tools/bot-simulator.html` is a standalone page for trying the idea without an
account: it runs the same rules on simulated prices in the browser (three
kinds of invented market) and draws each day's bands, VWAP and trades. Open
the file in a browser; it loads nothing from the network.

## Quality checks

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

The generated `.vercel` directory is intentionally ignored. Vercel should build
it from the current source on every deployment.
