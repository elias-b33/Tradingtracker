# Hosting a minute-by-minute trading bot next to a Vercel app, and the risk controls it needs

Research date: 2026-12-20. All Vercel pages cited were fetched on this date; their `last_updated` stamps are in Nov to Dec 2026. Third-party numbers are labelled. Arithmetic marked "(my calculation)" is not from a source.

## Q1. Vercel Cron Jobs (and the new Vercel Schedules): frequency, precision, auth, limits

### Takeaway
On **Hobby**, Vercel Cron Jobs cannot run a per-minute bot. They run once per day, fire at some point within the scheduled hour, and a more frequent expression fails the deployment. **Pro** ($20 per seat per month) allows every-minute crons that fire within the scheduled minute, but delivery is best-effort: no retries, and runs can be missed, duplicated or overlap. Cron Jobs are now marked "legacy" in favour of **Vercel Schedules** (Beta). Schedules allow every 15 minutes on Hobby, and every minute on Pro with a 1-minute jitter window.

### Cited Findings
**Cron Jobs (legacy)**
- Limits by plan: Hobby 100 cron jobs per project, minimum interval once per day, precision "within the scheduled UTC hour". Pro and Enterprise: 100 cron jobs, once per minute, per-minute precision. — [Vercel: Cron Jobs Usage and Pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- Hobby: "Cron expressions that would run more frequently will fail during deployment." The error text is "Hobby accounts are limited to daily cron jobs. This cron expression would run more than once per day." Example: `0 1 * * *` "will trigger anywhere between 1:00 am and 1:59 am." — [Vercel: Cron Jobs Usage and Pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- Pro and Enterprise: "cron jobs will be invoked within the minute specified", e.g. `5 8 * * *` runs between 08:05:00 and 08:05:59. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
- Cron Jobs are free on all plans, but each invocation counts toward Functions usage. Disabled jobs still count toward the 100-job limit. — [Vercel: Cron Jobs Usage and Pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- Cron Jobs are labelled "a legacy feature and will be migrated to Schedules in the future." — [Vercel: Cron Jobs Usage and Pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- **Authentication:** set a `CRON_SECRET` env var (random, at least 16 characters, header-safe characters only). Vercel sends it as `Authorization: Bearer <CRON_SECRET>`. The handler should return 401 if the secret is missing or doesn't match. Each deployment keeps its build-time copy of the secret, so a rotation takes effect only after a redeploy. An Instant Rollback brings back the older secret. Every request also carries an `x-vercel-cron-schedule` header with the triggering expression. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
- **Reliability caveats, quoted:**
  - "Vercel will not retry an invocation if a cron job fails."
  - "Cron job delivery is best effort … occasional transient network errors can prevent a request from reaching your function … no runtime log is created."
  - "Cron delivery can also occasionally invoke the same scheduled run more than once."
  - "If your cron job runs longer than the interval between invocations, Vercel can trigger a second instance while the first is still running." The docs recommend Redis distributed locks plus idempotent, reconciliation-based handlers.
  - — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
- More operational notes from the same page:
  - Crons run **only on production deployments**, use **GET**, run in **UTC only**, and **do not follow redirects**. A Next.js `trailingSlash` redirect silently breaks them.
  - A WAF rule can block them.
  - Next.js route handlers may need `export const dynamic = 'force-dynamic'`.
  - A project-level **"Disable Cron Jobs"** toggle stops all crons without a redeploy and persists across rollbacks.
  - During a promotion or rollback, "a scheduled run can reach the previous deployment or Vercel can skip it."
  - — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)

**Vercel Schedules (Beta, all plans)**
- Schedules can target a path (GET or POST), a private function with no public URL, a Vercel Queues topic (the queue retries delivery if the consumer fails), a Python module, or a container command. They support any IANA timezone per schedule and run in Production, Preview and custom environments. — [Vercel: Schedules Overview](https://vercel.com/docs/schedules)
- Limits by plan, which "may change during the beta":

  | | Hobby | Pro | Enterprise |
  |---|---|---|---|
  | Schedules per team | 1,000 | 10,000 | 100,000 |
  | Jitter window | always 15 min | 1–15 min, default 1 min | 1–15 min, default 1 min |
  | Most frequent cron | every 15 min | every minute | every minute |

  — [Vercel: Schedules Limits](https://vercel.com/docs/schedules/limits)
- Hobby is also capped at 5,000 schedule runs and 500 dynamic schedule creations per billing period. Above that, "Scheduled runs, which Vercel skips" until the next period. — [Vercel: Schedules Limits](https://vercel.com/docs/schedules/limits)

**Plan pricing**
- Hobby is $0 with one developer seat, and "you are limited to the usage caps and cannot purchase additional usage." Pro is $20 per month per developer seat, with a "$20 included credit to use across resources" and a default on-demand budget of $200. — [Vercel Pricing](https://vercel.com/pricing)

### Inferences
- A per-minute bot on Vercel's built-in scheduler needs **Pro**. On Hobby it would need an external trigger (see Q3).
- Even on Pro, the bot must be **idempotent and lock-protected**, because Vercel documents missed, duplicate and overlapping runs. That is exactly the failure that sends duplicate orders.
- Vercel Cron is UTC-only, so US market hours shift by an hour at DST changes. Schedule a UTC superset, such as `* 13-21 * * 1-5`, and gate each run in code on the market clock and holiday calendar. Vercel Schedules (IANA timezone) or QStash (`CRON_TZ=`) can schedule in America/New_York directly.
- With the default 1-minute jitter, a Schedules run on Pro can start anywhere in a 1-minute window. That is fine for minute-bar strategies but not for anything that must act at second :00.

### Gaps
- I did not find a statement of the exact jitter distribution within the minute for legacy Cron on Pro, beyond "within the minute specified".
- Schedules is in Beta, and its limits are explicitly subject to change.

## Q2. Vercel Functions: duration, concurrency, cold starts, long loops and WebSockets (plus Vercel Daemons)

### Takeaway
Vercel Functions are request-scoped. With Fluid compute the maximum duration is 300 s on Hobby and 800 s on Pro, or 1,800 s in Beta, so a function cannot host a market-hours loop or a persistent broker WebSocket. The newer option is **Vercel Daemons** (Public Beta, all plans): always-on container workers that Vercel restarts on crash. On Hobby they are limited by a monthly memory quota, and once that runs out Vercel **stops the daemon until next month**.

### Cited Findings
**Functions**
- Max duration with Fluid compute (Node.js, Bun, Python):

  | Plan | Default | Maximum | Extended maximum |
  |---|---|---|---|
  | Hobby | 300 s | 300 s | – |
  | Pro / Enterprise | 300 s | 800 s | 1,800 s (Beta) |

  A function that overruns returns a 504 `FUNCTION_INVOCATION_TIMEOUT`. For "unlimited execution time", Vercel points to Vercel Workflows. — [Vercel: Functions Limits](https://vercel.com/docs/functions/limitations)
- Memory: Hobby 2 GB / 1 vCPU. Pro and Enterprise up to 4 GB / 2 vCPU. Concurrency "Scales automatically based on demand". Default region is `iad1`, close to US equity venues and broker APIs. — [Vercel: Functions Limits](https://vercel.com/docs/functions/limitations)
- Cron jobs "use the same maximum duration as the Vercel Functions they invoke." — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
- Hobby includes 4 h of Active CPU, 360 GB-hrs of provisioned memory and 1M invocations per month. Pro Active CPU starts at $0.128/h and memory at $0.0106/GB-hr. — [Vercel Pricing](https://vercel.com/pricing)

**WebSockets**
- Functions can **serve** WebSockets on all plans with Fluid compute, but "the connection closes when the function reaches its maximum duration." The docs tell clients to handle reconnects and keep state externally. An idle WebSocket still bills Provisioned Memory. — [Vercel: Serving WebSockets with Vercel Functions](https://vercel.com/docs/functions/websockets)
- Status is disputed. The Vercel docs page fetched on 2026-12-20 shows no Beta label. Older KB and changelog items call it a public beta, and a third-party article says it went GA on Oct 20, 2026. — [Vercel changelog (public beta)](https://vercel.com/changelog/websocket-support-is-now-in-public-beta); [Ably overview](https://ably.com/vercel/websockets-on-vercel)

**Vercel Daemons (Public Beta)**
- Daemons "run background workers continuously from container images" built from a Dockerfile. They don't accept inbound traffic. Vercel "restarts instances that exit or crash" and supports an HTTP `livenessProbe`. Restarts back off exponentially from 1 s up to 5 min. Daemons run in production only; preview deployments are not supported. — [Vercel: Daemons Overview](https://vercel.com/docs/daemons)
- During a deploy, Vercel starts new instances and sends `SIGTERM` to old ones, with a 30 s default grace period that can be raised to 3,600 s. Vercel also replaces running instances "from time to time" when it retires hosts. The docs say jobs should be idempotent and safe to retry. — [Vercel: Daemons Overview](https://vercel.com/docs/daemons)
- Instance sizes are 1, 2, 4 or 8 GiB (default 2 GiB). Hobby allows only 1 or 2 GiB with 1 vCPU.
- Hobby quota: 5 Active CPU-hours and 420 GB-hours of Provisioned Memory per month. Vercel's example: "one 2 GiB instance that runs without stopping reaches 420 GB-hours in about 9 days." At the quota, "Vercel stops the team's daemons until the first of the next month (UTC)."
- Pro: billed per use, capped at 16 vCPUs and 32 GiB running at once.
- — [Vercel: Daemons Limits and Pricing](https://vercel.com/docs/daemons/limits)
- Daemon pricing on Pro starts at $0.128 per Active-CPU hour and $0.0212 per GB-hr of memory. — [Vercel Pricing](https://vercel.com/pricing)

### Inferences
- **A serverless function cannot keep a 6.5-hour broker WebSocket open.** A cron-triggered function is a "tick" model: wake, fetch, decide, order, exit.
- **Hobby Daemon, 1 GiB, 24/7:** about 730 h × 1.07 GB ≈ 785 GB-h per month, so the quota runs out in about 16–17 days and the bot then silently stops (my calculation).
- **Hobby Daemon, market hours only:** about 9 h × 22 days ≈ 200 h ≈ 215 GB-h, which fits (my calculation). This depends on reliably scaling the daemon to zero outside market hours.
- **Pro Daemon, 1 GiB, 24/7:** roughly $16–17 per month of memory plus CPU, on top of the $20 seat (my calculation).
- New instances start before old ones get SIGTERM, so **two bot instances can briefly run at once** during a deploy. The bot needs a leader lock (e.g. a Redis lock with TTL) and must reconcile against the broker on startup.
- Cold starts on a per-minute cron add latency to each tick, but at minute-bar granularity this is minor compared with Vercel's ±1-minute scheduling window.

### Gaps
- I found no current official numbers for Fluid compute cold-start latency.
- I could not confirm that a daemon can be scaled to 0 on a schedule. The docs mention instance-count overrides via the REST API but don't say whether 0 is allowed.
- Daemons are Beta, so quotas may change.

## Q3. Alternatives for a reliable 1-minute trigger or an always-on worker

### Takeaway
For a solo TypeScript developer, the most reliable cheap setup is an **always-on Node worker on a small VM or PaaS**, which can hold WebSocket streams. Examples: Fly.io from about $2–4/month, Railway Hobby at $5/month, Render at $7/month, or a Vercel Daemon. The cheapest serverless option that keeps everything on Vercel Hobby is an **external pinger** that calls a secret-protected Vercel function every minute:
- **Upstash QStash**: signed requests, retries, timezone support; free tier is 1,000 messages per day.
- **cron-job.org**: free, per-minute, 30 s timeout.

**GitHub Actions is unsuitable**: its minimum interval is 5 minutes, and runs are delayed and sometimes dropped.

### Cited Findings
**Upstash QStash**
- Schedules are created with the `Upstash-Cron` header. Expressions are evaluated in UTC by default, and `CRON_TZ=America/New_York …` is supported with all IANA zones. A new schedule can take "up to 60 seconds … to be loaded … and triggered for the first time." — [Upstash: QStash Schedules](https://upstash.com/docs/qstash/features/schedules)
- Pricing:

  | Plan | Messages | Active schedules | Max HTTP response duration |
  |---|---|---|---|
  | Free | 1,000/day | 10 | 15 min |
  | Pay as You Go ($1 per 100K messages) | unlimited | 1,000 | 2 h |
  | Fixed 1M ($180/month) | 1M | 10,000 | 6 h |

  Each retry is billed as a message. — [Upstash: QStash Pricing](https://upstash.com/pricing/qstash)

**GitHub Actions (scheduled workflows)**
- Quoted from the docs:
  - "The shortest interval you can run scheduled workflows is once every 5 minutes."
  - The schedule event "can be delayed during periods of high loads … High load times include the start of every hour."
  - "If the load is sufficiently high enough, some queued jobs may be dropped."
- Scheduled workflows run only on the default branch. In public repos they are auto-disabled after 60 days without activity.
- — [GitHub Docs: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

**cron-job.org**
- Quoted from the FAQ:
  - Jobs can run "up to 60 times an hour, i.e. every minute."
  - Requests time out after 30 seconds.
  - The service is "entirely free of charge" with no fixed job cap (fair use).
- Supports custom headers (usable for a Bearer secret) and email alerts on failure. A job is auto-disabled after more than 25 consecutive failures.
- "Punctuality is not guaranteed", there may be delays at peak hours, and a job may start a few seconds early.
- — [cron-job.org FAQ](https://cron-job.org/en/faq/)

**Cloudflare Workers Cron Triggers**
- Cron Triggers run in UTC; examples go down to every minute. Changes "may take several minutes (up to 15 minutes) to propagate", and "scheduled invocations can be missed until propagation completes." Scheduled Workers "run on underutilized machines." — [Cloudflare: Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- Limits:

  | | Workers Free | Workers Paid |
  |---|---|---|
  | Cron Triggers per account | 5 | 1,000 |
  | CPU time per Cron Trigger | 10 ms | 5 min (default 30 s) for intervals under 1 h |
  | Requests | 100,000/day | – |

  Cron handlers have a 15-minute wall-time limit. — [Cloudflare: Workers Limits](https://developers.cloudflare.com/workers/platform/limits/)

**Fly.io**
- Always-on `shared-cpu-1x` Machines cost $2.19/month (256 MB), $3.69/month (512 MB) or $6.70/month (1 GB), billed per second.
- New accounts get $1 of credit. After adding a card, the Free plan includes "$5 of usage each month" and up to 3 Machines.
- — [Fly.io Pricing](https://docs.fly.io/about/pricing)
- A third-party comparison warns that Fly's autostart relies on inbound HTTP, so a worker with no traffic may never wake. Keep the worker Machine always on. — [Findstack comparison](https://findstack.com/resources/railway-vs-render-vs-fly-io) (third party)

**Railway**
- Plans: Free ($5 of usage per month), Hobby ($5/month including $5 of usage), Pro ($20/month).
- Usage rates: about $10 per GB of RAM per month and about $20 per vCPU per month.
- Free-plan services "sleep after 5 to 10 minutes without outbound traffic". On Hobby and above, services run always-on.
- — [Railway Pricing](https://railway.com/pricing)

**Render**
- Background worker compute: $7/month for less than 1 CPU with 512 MB, $25/month for 1 CPU with 2 GB. Cron jobs are billed per minute, from $0.00016/min.
- Workspace plans: Hobby $0, Pro $25/month.
- The page does not clearly confirm a free background worker.
- — [Render Pricing](https://render.com/pricing)

### Comparison table (synthesised from the findings above)

| Option | Min interval / model | Timing and reliability | Persistent WebSocket? | Rough cost |
|---|---|---|---|---|
| Vercel Cron, Hobby | 1/day | Within the hour; per-minute expressions fail deploy | No | $0 |
| Vercel Cron, Pro | 1 min | Within the minute; best-effort; may miss or duplicate; no retry | No (300–800 s cap) | $20/seat/month (+ usage) |
| Vercel Schedules, Hobby (Beta) | 15 min | 15-min jitter; 5,000 runs/period cap | No | $0 |
| Vercel Schedules, Pro (Beta) | 1 min | 1-min jitter; queue targets retry | No | Included in Pro |
| Vercel Daemon (Beta) | Always-on | Auto-restart, liveness probe; occasional host moves | Yes | Hobby: free but stops at 420 GB-h; Pro: metered |
| Upstash QStash → Vercel fn | 1 min (cron) | Retries; startup lag ≤60 s; IANA TZ | No | Free up to 1,000 msgs/day, then $1/100K |
| cron-job.org → Vercel fn | 1 min | No punctuality guarantee; 30 s timeout; failure emails | No | Free |
| GitHub Actions schedule | 5 min | Delayed at peaks; jobs can be dropped | No | n/a; not suitable |
| Cloudflare Workers cron | 1 min | "Underutilized machines"; Free plan has 10 ms CPU | No (15-min wall cap) | Free / Paid (price not verified) |
| Fly.io Machine | Always-on | You manage restarts/health | Yes | ~$2–7/month |
| Railway service | Always-on (Hobby+) | Always-on on Hobby+ | Yes | $5/month incl. $5 usage |
| Render background worker | Always-on | Managed | Yes | $7/month+ |
| Local machine | Always-on while the PC is | Depends on home power, network and sleep | Yes | $0 |

### Inferences
- **QStash free-tier fit:** 1 minute × 24 h = 1,440 messages/day, which exceeds the free 1,000/day. A market-hours-only schedule such as `CRON_TZ=America/New_York * 9-15 * * 1-5` is about 420/day and fits (my calculation). Running 24/7 on Pay-as-you-go would cost about 43,200 messages, or roughly $0.43 per month (my calculation).
- **cron-job.org's 30 s timeout** means the Vercel handler must finish quickly, or else acknowledge immediately and continue in the background (e.g. Next.js `after()` / `waitUntil`). I did not verify how Vercel treats a function after the caller disconnects; see Gaps.
- **External pingers** call a public URL. The endpoint must check a secret header (Bearer token) or a verified signature, or anyone who finds the URL can trigger trading logic.
- **Cloudflare Workers Free** (10 ms CPU) may be enough for a fetch-and-decide tick, since waiting on I/O generally doesn't count as CPU. But the Workers runtime is not full Node.js and would mean a second deployment target.
- **For a solo developer the pragmatic split** is: UI stays on Vercel; the bot runs as one always-on Node worker that holds the Alpaca `trade_updates` stream (and optionally a market-data stream), stores state in a shared database or Redis, and exposes heartbeat and kill-switch state that the Vercel UI reads. If the user wants to stay serverless, use Vercel Pro cron, or Hobby plus QStash, in a strictly idempotent tick design.

### Gaps
- **VPS prices** (e.g. Hetzner, DigitalOcean, Lightsail) were not verified this session.
- **Other unverified figures:**
  - Cloudflare Workers Paid monthly price (not on the limits page).
  - GitHub Actions free minutes for private repos.
- **QStash request signing** (`Upstash-Signature` header / signing keys) and its retry count were not on the pages fetched. Check the QStash "verify signatures" and "retry" docs.
- **Unverified Vercel behaviour:** whether a Vercel function keeps running after an external pinger disconnects at 30 s. Same for whether Vercel's Hobby fair-use terms restrict a personal trading bot.

## Q4. Polling REST every minute vs holding a WebSocket stream

### Takeaway
Polling minute bars and order status over REST works with serverless ticks and is simpler, but it is limited by REST rate limits and adds up to about a minute of latency in reacting to fills and rejections. A WebSocket stream gives immediate fills, partial fills and rejects, and push-based bars, but needs an always-on process with reconnect and resubscribe logic. A common hybrid: tick-based decisions plus a `trade_updates` stream, or REST reconciliation of orders and positions on every tick.

### Cited Findings
- Alpaca `trade_updates` stream endpoints: paper `wss://paper-api.alpaca.markets/stream`, live `wss://api.alpaca.markets/stream`. The client authenticates with an `auth` action, then sends `listen` for `trade_updates`. Event types include `new`, `fill`, `partial_fill` (with `position_qty`), `canceled`, `expired`, `done_for_day`, `replaced`, `rejected`, `order_cancel_rejected`, and others. The page does not document reconnection or replay of missed messages. — [Alpaca: WebSocket Streaming](https://docs.alpaca.markets/docs/websocket-streaming)
- Alpaca market data plans:

  | | Basic (free) | Algo Trader Plus ($99/month) |
  |---|---|---|
  | Real-time equities feed | IEX only | "All US Stock Exchanges" |
  | Historical data | Latest 15 minutes restricted | No restriction |
  | REST calls | 200/min | 10,000/min |
  | WebSocket subscriptions | 30 symbols | Unlimited |

  — [Alpaca: About Market Data API](https://docs.alpaca.markets/docs/about-market-data-api)
- Vercel: a WebSocket served from a Function closes at max duration, and reconnect logic must "recreate the connection, resubscribe … and reload any state". — [Vercel: WebSockets](https://vercel.com/docs/functions/websockets)

### Inferences
- **Free-plan polling:** a single multi-symbol bars request per minute fits easily within 200 calls/min. Order-status and position reconciliation calls also fit for a small watchlist.
- **IEX-only data:** the free real-time feed comes from a single venue, so free-plan minute bars may differ from consolidated bars (thinner volume, missing prints). Strategies tuned on consolidated data may behave differently.
- **Streams can drop messages** during disconnects (replay is undocumented). Even with a stream, the bot should run a periodic REST reconciliation of open orders and positions, and treat the broker as the source of truth.
- **Polling is safest when paired with broker-side protective orders.** A 60-second blind spot between ticks matters little if bracket stop-losses already rest at the broker.

### Gaps
- Alpaca's WebSocket connection-count limits for Trading API accounts are "Not specified" on the fetched page.
- Reconnect and replay semantics for `trade_updates` are undocumented on the fetched page.

## Q5. Essential risk controls: prioritised checklist

### Takeaway
The controls that matter most for a retail bot are the ones that still protect the account when the bot itself is wrong, down or duplicated:
1. Broker-side bracket stop-losses.
2. Hard pre-trade limits on order size, value and price.
3. Exposure and daily-loss circuit breakers.
4. A kill switch that cancels all orders.
5. Idempotent orders plus a single-runner lock.
6. Broker reconciliation.
7. Paper/live separation.
8. Least-privilege keys.
9. Alerting that actually pages someone.

These map directly onto the "pre-set credit or capital thresholds" and "erroneous order" controls in SEC Rule 15c3-5, onto FINRA 15-09's "quickly disable the algorithm", and onto MiFID II RTS 6 kill functionality and pre-trade controls.

### Cited Findings (supporting facts for the checklist)
**Broker-side stops survive bot downtime.**
- Alpaca bracket orders (`order_class: "bracket"`) need `time_in_force` of `day` or `gtc`, and "Extended hours are not supported."
- When one leg is canceled the rest of the group is canceled. If a take-profit partially fills, "the stop-loss order will be adjusted to the remaining quantity."
- OCO (exit-only) and OTO classes also exist.
- — [Alpaca: Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- The scheduler itself can fail: Vercel cron delivery is "best effort" with missed runs, and Hobby daemons are stopped when the quota is hit. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs); [Vercel: Daemons Limits](https://vercel.com/docs/daemons/limits)

**Idempotent order IDs.**
- Alpaca `client_order_id`: "A unique identifier for the order. Automatically generated if not sent. (<= 128 characters)". — [Alpaca: Create Order API](https://docs.alpaca.markets/reference/postorder)
- Vercel says duplicate and overlapping cron runs happen and recommends "unique IDs to track which events you've already processed" plus Redis locks. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)

**Handling rejects and partial fills.**
- Alpaca statuses include `partially_filled`, `rejected` ("no further updates will occur"), `done_for_day`, `expired`, `pending_cancel` and others. — [Alpaca: Orders at Alpaca](https://docs.alpaca.markets/docs/orders-at-alpaca)
- HTTP 403 means "Buying power or shares is not sufficient" (code 40310000). HTTP 422 means "Input parameters are not recognized." — [Alpaca: Create Order API](https://docs.alpaca.markets/reference/postorder)

**Paper/live separation.**
- Alpaca uses separate hosts: `paper-api.alpaca.markets` and `api.alpaca.markets`. — [Alpaca: WebSocket Streaming](https://docs.alpaca.markets/docs/websocket-streaming)

**Key hygiene.**
- Binance recommends deleting and recreating a key if it may be compromised, "such as being accidentally pushed to a git repository." — [Binance Academy: API keys](https://www.binance.com/en/academy/articles/what-are-api-keys-and-security-types)
- IP whitelisting means access "from an IP address not included in your whitelist is automatically denied". — [Binance Square post](https://www.binance.com/en/feed/post/657259249393) (user-generated, not authoritative)
- Bots need only read and trade permissions; withdrawal should stay off. — [Bitsgap: API key permissions](https://bitsgap.com/academy/tools/api-key-permissions) (third party)
- Binance.US resets inactive, non-IP-whitelisted keys to read-only after 90 days. — [Binance.US support](https://support.binance.us/hc/en-us/articles/9842812)

**Endpoint authentication.**
- `CRON_SECRET` Bearer check, returning 401 otherwise. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)

**Platform-level stop.**
- Vercel's project-wide "Disable Cron Jobs" toggle stops crons without a redeploy and persists across rollbacks. — [Vercel: Managing Cron Jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs)

**Day-trading rule change (US).**
- The SEC approved FINRA's replacement of the pattern-day-trader rules with intraday margin standards on April 14, 2026. This eliminates "the $25,000 pattern day trader minimum equity requirement".
- Effective date is June 4, 2026, but firms may "phase in their implementation over a period of 18 months, until October 20, 2027."
- — [FINRA Regulatory Notice 26-10](https://www.finra.org/rules-guidance/notices/26-10)

### Prioritised checklist (synthesis; each item is motivated by the findings above and in Q6/Q7)

**P0: must exist before any live order**
1. **Paper/live hard separation.**
   - Separate keys and base URLs.
   - An explicit `TRADING_MODE=paper|live` flag that defaults to paper.
   - Live mode only by a deliberate config change, with a startup log/alert that prints which account is in use.
2. **Broker-side protective exits on every entry.**
   - Bracket or OTO stop-loss attached at submission, so protection rests at the broker even if the bot, cron or host dies.
   - Note: brackets are not available in extended hours.
3. **Pre-trade sanity ("fat-finger") checks, order by order.** These mirror 15c3-5(c)(1)(ii) and RTS 6 Art. 15.
   - Max shares per order.
   - Max notional per order.
   - Limit price inside a collar (e.g. ±X% of last trade or NBBO).
   - Reject a quantity of 0 or less, NaN, or a non-integer where integers are required.
   - Symbol on an allowlist.
4. **Exposure limits:**
   - Max position size per symbol (shares and dollars).
   - Max number of open positions.
   - Max gross exposure as a % of equity.
   - Max orders per minute (a message throttle) and max orders per signal.
5. **Per-trade risk sizing.** Size from stop distance, e.g. risk ≤ 0.5–1% of equity per trade. Never let the computed size exceed the hard caps in items 3–4.
6. **Daily loss limit / circuit breaker.**
   - When realized plus unrealized P&L for the day falls below −N% (or −$X), stop new entries, cancel working entries, and optionally flatten.
   - The trip persists until a human resets it.
7. **Kill switch, with layers:**
   - A DB/Redis flag checked at the start of every tick and before every order submission.
   - A "panic" action that cancels all open orders and closes all positions.
   - A platform-level stop (Vercel "Disable Cron Jobs", or stop/scale the worker).
   - Reachable from a phone.
8. **Idempotency and a single-runner lock.**
   - Deterministic `client_order_id`, e.g. `strategy-symbol-side-barTimestamp` (≤128 chars).
   - A Redis/DB lock with TTL so overlapping cron runs or two daemon instances during a deploy cannot both trade.
   - Store processed-signal IDs.
9. **Reconcile with the broker.**
   - At the start of each tick or after each reconnect, fetch open orders and positions from the broker and treat them as the truth.
   - Never infer position from your own order log alone.
10. **Secrets.**
    - Trade-only keys with withdrawals disabled where the venue allows (crypto exchanges).
    - IP allowlist where supported.
    - Keys stored only in the host's secret env vars, never in the repo or client bundle.
    - Separate keys per environment.
    - Rotate keys on any suspicion.
    - A secret-checked trigger endpoint (`CRON_SECRET` or a signed QStash request).

**P1: needed for unattended operation**

11. **Stale-data and clock checks.**
    - Skip trading if the latest bar or quote is older than about 2× the bar interval.
    - Skip if the market is closed, it's a holiday, or it's a half-day.
    - Skip if the run fires far from its scheduled time (Vercel can deliver late, early or twice).
12. **Order lifecycle handling.**
    - Handle `partial_fill` by sizing exits to the filled quantity.
    - Handle `rejected` and 403/422 with no blind retry loops.
    - Use bounded retries with backoff only on network errors, and always with the same `client_order_id`.
    - Cancel stale unfilled entry orders after N minutes.
13. **End-of-day flatten.**
    - Cancel entries and close all intraday positions at, say, 15:45–15:55 ET.
    - Schedule it with redundancy: a primary cron plus a second trigger.
    - Use DAY time-in-force for entries so they expire.
14. **Heartbeat, monitoring and alerts.**
    - The bot writes a heartbeat each tick.
    - An external dead-man check (e.g. cron-job.org failure emails, a liveness probe, or a simple uptime monitor) alerts if the heartbeat is older than about 3 minutes during market hours.
    - Push or SMS alerts on: circuit-breaker trip, rejected orders, reconciliation mismatch, kill-switch use, and unexpected position size.
    - Alerts must reach a human (see Knight's 97 ignored emails).
15. **Audit log.** Append-only record of each tick's inputs, decision, order request and response, broker events, and git SHA / config version. This supports post-mortems and mirrors the 15c3-5(e) review and FINRA 15-09 code-archiving practices.
16. **Change management.**
    - Test in paper on the same code path.
    - Pilot live with tiny size.
    - Change risk parameters via reviewed config, not code edits.
    - Disable trading during deploys, or make deploys safe through the lock and reconciliation.
    - Follows FINRA 15-09's segregated testing and limited-pilot practices.
17. **Broker rule awareness.**
    - Handle broker-specific day-trading and margin restrictions gracefully. FINRA's PDT replacement took effect June 4, 2026, but brokers may phase in until Oct 20, 2027, so the broker may still enforce PDT-style limits.
    - Treat any 403 as "stop and alert", never "retry".

### Inferences
- Items 2, 6, 7 and 8 have the highest value per hour of work. They contain the worst outcomes (runaway losses, duplicate orders, unprotected positions during outages) whatever bugs exist in the strategy logic.
- Two of the scheduling caveats make specific controls mandatory:
  - Vercel's documented "missed or duplicate runs" make item 8 (idempotency plus lock) mandatory, not optional.
  - The "Hobby daemon stops at quota" behaviour makes item 2 (broker-side stops) mandatory.

### Gaps
- Alpaca's behaviour on a duplicate `client_order_id` (rejected, and with which error code) is not documented on the fetched pages. Test it in paper.
- Whether Alpaca trading API keys can be scoped to trade-only, or IP-restricted, was not verified. Alpaca has no "withdrawal" API permission comparable to crypto exchanges' in the docs I read.
- Whether Alpaca brackets apply to crypto was not confirmed. Crypto supports only `gtc` and `ioc` time-in-force.

## Q6. Real-world failures that motivate these controls

### Takeaway
The major incidents come from **missing hard limits and broken deployments** (Knight Capital, 2012), **missing size/value sanity checks** (Citigroup, 2022) and **leaked API keys** (3Commas, 2022). In each case a cheap control would have capped the damage: exposure or loss limits, order-count throttles, price and notional collars, actionable alerts, and least-privilege, rotatable keys.

### Cited Findings
**Knight Capital (Aug 1, 2012)**
- In the first 45 minutes after the open, Knight's router "rapidly sent more than 4 million orders into the market when attempting to fill just 212 customer orders." It traded more than 397 million shares, took on several billion dollars of unwanted positions, and lost more than $460 million.
- Cause: new code was incorrectly deployed to a router that still contained a defective, unused function. "The router could not recognize when orders had been filled."
- An internal system had sent 97 automated emails flagging the error before the open, and Knight did not act on them.
- The SEC found:
  - Controls "not capable of preventing the entry of orders that exceeded pre-set capital thresholds".
  - No check comparing orders leaving the router with those entered.
  - Inadequate deployment and testing procedures.
  - Insufficient incident-response procedures.
- Penalty: $12 million under Rule 15c3-5.
- — [SEC Press Release 2013-222](https://www.sec.gov/newsroom/press-releases/2013-222)
- **Would have helped:** exposure and capital caps (#4), a daily-loss breaker (#6), a max-orders-per-signal or message throttle (#4), fill reconciliation (#9), alerts that page a human (#14), change management (#16), and a kill switch (#7).

**Citigroup "fat finger" (May 2, 2022)**
- A trader's input error created a US$444bn basket instead of about $58m. Controls blocked US$255bn, but US$189bn reached a trading algorithm, and about $1.4bn of European equities were sold before the order was cancelled.
- Fines: the FCA fined CGML £27,766,200 and the PRA £33,880,000 (both after a 30% settlement discount), about $79m combined. Reported blocked amounts vary ($225bn in one outlet vs $255bn per the FCA).
- — [FCA press release](https://www.fca.org.uk/news/press-releases/fca-fines-cgml-27-million); [Finextra](https://www.finextra.com/newsarticle/44188/citi-fined-over-444-billion-fat-finger-error); [Fortune](https://fortune.com/2024/05/22/citi-citigroup-trader-fat-finger-typo-regulators-fine-fca-pra/)
- **Would have helped:** a per-order and aggregate notional cap with a hard block, not a soft warning (#3, #4). The bot equivalent is a quantity bug (e.g. sizing in cents vs dollars, or a divide-by-near-zero stop distance) producing a huge order.

**3Commas API key leak (Oct to Dec 2022)**
- From Oct 20, 2022, FTX API keys connected to 3Commas were used for unauthorized trades on low-liquidity pairs. 3Commas initially blamed phishing and denied any breach.
- In December, after a hacker posted key data, 3Commas' CEO confirmed the leaked data was real. Binance's CZ urged users to disable any API key ever entered into 3Commas.
- One user reportedly lost about $1.5m; this figure is an unverified social-media claim.
- — [The Block (Oct 2022)](https://www.theblock.co/news/regulation/2022-10-23-ftx-api-keys-3commas-exploited-179237); [Cointelegraph (CEO confirms)](https://cointelegraph.com/news/3commas-ceo-confirms-api-key-leak-following-warning-from-cz); [The Block (Binance warning)](https://www.theblock.co/news/ecosystems/2022-12-28-binance-warns-about-3commas-api-leak-says-users-should-disable-keys-198295)
- **Would have helped:** trade-only keys with withdrawals off, IP allowlisting (attackers trading from other IPs are refused), minimal third-party key sharing, rapid rotation, and position and notional caps that limit what a hijacked key can do through pump-and-dump trades on illiquid pairs (#4, #10). A symbol allowlist also helps.

### Inferences
- For a self-hosted single-user bot, the realistic failure modes are scaled-down versions of these three:
  - A bug or deployment error that loops orders (Knight).
  - A sizing bug (Citi).
  - A leaked key, e.g. committed to git or exposed through a `NEXT_PUBLIC_` env var in the Vercel client bundle (3Commas pattern).

### Gaps
- Commonly cited Knight details, such as reused "Power Peg" code, a repurposed flag, and one of eight servers not updated, are not in the SEC press release. They come from the full SEC order, which I did not fetch, so they are unverified here.
- I found no well-documented, reputably sourced post-mortem of a specific **runaway retail bot** (as opposed to institutional incidents or key leaks). Anecdotes exist in forums but were not used.

## Q7. Regulatory reference models for algorithmic risk controls (best-practice inspiration)

### Takeaway
None of these rules binds a retail user directly, but together they give a ready-made control taxonomy:
- **SEC 15c3-5:** pre-set capital thresholds, rejecting orders that break price/size parameters or look duplicative, restricted access, and regular review.
- **FINRA 15-09:** change management, segregated testing, pilots, quick disable, parameter review, message throttles, monitoring and reconciliation.
- **MiFID II RTS 6:** kill functionality to cancel all unexecuted orders, and pre-trade limits on order value, volume, price and message rate.

### Cited Findings
**SEC Rule 15c3-5(c)(1)** requires controls to:
- "Prevent the entry of orders that exceed appropriate pre-set credit or capital thresholds" (in aggregate).
- Prevent erroneous orders "by rejecting orders that exceed appropriate price or size parameters, on an order-by-order basis or over a short period of time, or that indicate duplicative orders."

**15c3-5(c)(2)** restricts system access to authorized persons and requires immediate post-trade execution reports to surveillance.

**15c3-5(e)** requires a documented system for regularly reviewing control effectiveness, an annual review, and annual CEO certification.

— [17 CFR 240.15c3-5 (Cornell LII)](https://www.law.cornell.edu/cfr/text/17/240.15c3-5)

**FINRA Regulatory Notice 15-09** effective practices:
- Track code changes with review and approval, and archive code versions "in a retrievable manner".
- Provide "mechanisms by which the firm may quickly disable the algorithm".
- Deploy in a limited pilot with heightened monitoring.
- Test "in a development environment that is segregated from production", with QA independent of development.
- Document and periodically review risk-control parameters.
- Control "outbound message volume via threshold parameters".
- Run monitors, alerts and reconciliation "to quickly identify whether an algorithm is experiencing unintended results".
- Watch for order looping and wash or self-trades.
- Limit the ability to override controls.

— [FINRA Regulatory Notice 15-09](https://www.finra.org/rules-guidance/notices/15-09)

**MiFID II RTS 6** (Delegated Regulation (EU) 2017/589):
- Article 12 kill functionality lets a firm cancel any or all unexecuted orders on any or all venues as an emergency measure.
- Article 15 requires pre-trade controls, including maximum order values, maximum order volumes and maximum message limits.
- Price collars that block orders outside set price parameters also appear in the text.
- I could not confirm from the fetched snippets which paragraph holds the price collars, and a 2026 Council document suggests price-collar rules are being amended.

— [EU RTS 6 text (EC PDF)](https://ec.europa.eu/finance/securities/docs/isd/mifid/rts/160719-rts-6_en.pdf); [legislation.gov.uk Art. 15](https://www.legislation.gov.uk/eur/2017/589/article/15/data.html); [ESMA Q&A on market structure](https://www.esma.europa.eu/sites/default/files/library/sma70-872942901-38_qas_markets_structures_issues.pdf)

### Inferences
- Mapping to the checklist:
  - 15c3-5 "capital thresholds" → exposure limits and daily-loss breaker (#4, #6).
  - "Price or size parameters" → fat-finger collars (#3).
  - "Duplicative orders" → idempotent IDs and lock (#8).
  - FINRA "quickly disable" / RTS 6 kill functionality → kill switch (#7).
  - Message thresholds → orders-per-minute throttle (#4).
  - Reconciliation and alerts → #9 and #14.
  - Code archiving, segregated testing and pilots → #15 and #16.
- A useful habit borrowed from 15c3-5(e): a short written review, e.g. monthly, of limit settings and incidents in the audit log.

### Gaps
- I did not fetch the full EUR-Lex consolidated RTS 6 text. Article-level detail for price collars, and any 2026 amendments, are unverified.
