# Deploy an example bot to Railway with an AI agent

Give your agent this repository and ask:

> Follow skills/hivetrade-deploy/SKILL.md to deploy my example bot to a new Railway service. Use my existing Railway CLI login. Help me select the project, environment, market and schedule, then verify a hosted dry run.

**The helper starts with scheduled dry runs that never place a real order.**
Once a dry run is verified, it can switch the same service to
[live mode](#switch-to-live-mode): you put the bot's private key and the live
switch in the service's variables in Railway's dashboard yourself, and the agent
never sees either. The helper does not sign in to HiveTrade, transfer private keys
or turn on live trading for you. It contains no private HiveTrade strategy. A
successful preview proves the example ran and could write to the attached volume;
it does not prove trading profitability or live execution.

## Prerequisites

- Node.js 24+, `npm ci`, and the Railway CLI (tested command interface: 5.47.1).
- An existing Railway CLI login (`railway whoami`). Authenticate directly with
  Railway if needed; never paste login tokens into an agent conversation.
- A **new empty service** in your chosen Railway project and environment. Create
  it in Railway's dashboard, then copy all three UUIDs from its settings/URLs.
  Do not use the HiveTrade API service or any existing bot service.
- **The one-market bot.** The helper uploads `bot.mjs`, `strategy.mjs` and `lib/`, and
  runs `npm start`. It does not run a program of your own that uses `lib/calls.mjs`:
  run that on a computer or server you manage, one copy at a time, and keep its
  `STATE_DIR` folder.
- Your own rule in `strategy.mjs` and an open supported market. A preview
  needs no bot key and no Hive ID. Read the main README for local setup.

## Configure and review

Copy `deploy/railway.example.json` to a local JSON file and replace the placeholders.
This file holds **public configuration only**, never `.env` contents or credentials.
For Kalshi set `VENUE=kalshi` and remove `MARKET_SLUG`. A bot that keeps running
on a schedule sets `KALSHI_SERIES` to a supported series (for example `KXBTC15M`)
and leaves `KALSHI_TICKER` out: each run then uses that series' market open right
now. `KALSHI_TICKER` names one exact market and stops working once it closes.
Values inside `variables` are strings.

```sh
npm run railway -- plan deploy/railway.local.json
npm test
```

`plan` makes no Railway calls and works with the placeholder UUIDs still in the
file, so you can check the config before creating a Railway account or project.
It lists which UUIDs are still missing; `deploy` refuses until all three are set.
There is no stake variable: each Call stakes the Amount per Call set on the
Hive in HiveTrade, within its Total budget.

Choose `intervalMinutes` from 5, 10, 15, 20, 30 or 60. Schedules run in UTC.
Railway cron is approximate and can vary by minutes; it is unsuitable for precise
market timing. With `KALSHI_SERIES` each run picks that series' open market, and
the journal still allows one attempt per market. A Polymarket slug or a Kalshi
ticker is one **fixed market**: once it closes, choose another market or add your
own market selection before operating a continuing bot.
The default strategy skips unless you configure `EXAMPLE_SIDE` and
`EXAMPLE_MAX_PRICE`; a skip is a valid preview result.

## Deploy and verify

```sh
npm run railway -- deploy deploy/railway.local.json
npm run railway -- verify deploy/railway.local.json DEPLOYMENT_UUID
```

Deploy checks your CLI login and exact destination, attaches a `/data` volume if
needed, sets only public variables, and uploads a temporary runtime bundle. It
creates billable Railway resources in the service you selected. It never uploads
`.env`, local state, `.git`, tests or `node_modules`. Runtime files are `bot.mjs`,
`strategy.mjs`, `lib/*.mjs`, package manifests and the preview wrapper; extra custom
assets are not included. Keep credentials out of code and package URLs as well.
Dependency installation uses the lockfile and disables install scripts.

The generated deployment uses Node 24, one replica, no automatic restart, the
selected cron interval and `/data/hivetrade` for persistent state. There is no HTTP
health endpoint. The wrapper forces dry-run mode, supplies no signing credentials,
checks volume writes, and limits each preview to two minutes. It prints a compact
completion marker rather than forwarding potentially sensitive strategy output.

An upload acknowledgment is **not verification**. Wait for the build and a scheduled
run, then run `verify` with the returned deployment UUID. Exit 0 means a completed
preview marker was found for that deployment; exit 2 means it is not verified yet;
exit 1 means an error. Inspect build/runtime logs in Railway if it fails. A failed
market lookup can mean the fixed market has closed. Avoid sharing raw logs with
secrets. Re-run verification after the issue is resolved.

The helper deliberately refuses to overwrite existing deployments. If an upload
fails or its result is unknown, inspect the service first; do not repeatedly deploy
or create replacement services. Volume/variable changes may already have succeeded.
For subsequent changes, manage that service directly in Railway with the same
persistent volume and single-run constraints. Remove the service/volume yourself
when you no longer need the preview to stop ongoing resource usage.

Changing a variable to `true` on the preview service **does not enable
trading**: the preview wrapper always overrides that flag. Live mode is a
separate, deliberate step.

## Switch to live mode

Live mode places real orders and triggers Member copies. Do it only once the dry
run is verified and you intend to trade. Each Call stakes the Hive's Amount per
Call, within its [Total budget](../README.md#call-amounts), which grows with wins
and shrinks with losses. Check both amounts in Hive HQ first.

1. **You** open the service in Railway's dashboard, go to its **Variables**, and
   add `BOT_PRIVATE_KEY` (the bot's private key, from the `.env` on your
   computer) and `BOT_LIVE_TRADING_ENABLED` set to `true`. Apply the change when
   Railway asks. Type the key only there: never into the config file, a chat with
   your agent, Git or a Dockerfile. Your agent never asks for it.
2. Your agent runs, with the same public config:

   ```sh
   npm run railway -- live deploy/railway.local.json
   npm run railway -- verify deploy/railway.local.json DEPLOYMENT_UUID
   ```

`live` redeploys the service this helper set up (it refuses a service with no
earlier deployment or no `/data` volume) with the live wrapper. It never reads,
sets or prints either variable. On the server, each scheduled run checks that both
are there:

- `BOT_LIVE_TRADING_ENABLED` is not `true`: a dry run, with the key withheld.
- It is `true` but `BOT_PRIVATE_KEY` is missing: the run is **refused** and
  nothing runs.
- Both are set: a live run. The first one is recorded in the journal on the
  volume, and `verify` reports `firstLiveRun: true`.

`verify` reports each variable only as `set` / `not set` (`true` / `not true` for
the switch), never a value, plus the run's outcome (`no-trade`, `call-sent`,
`call-skipped` or `stopped`) and the HiveTrade market ID of a Call. A sent Call
is not a fill: check the Hive and the exchange. A `stopped` run blocks new
attempts until you reconcile it with the [recovery rules](recovery.md); never
delete the journal or restart around it. Keep one instance and the same volume.

## Switch back to dry runs

In Railway's dashboard, set `BOT_LIVE_TRADING_ENABLED` to `false` (or delete it)
and apply the change. From the next scheduled run the bot only does dry runs, and
`verify` reports `liveMode: off`. Delete `BOT_PRIVATE_KEY` from the variables too
if the key should no longer sit on the host. The journal stays on the volume. To
trade again, set the switch back to `true`.

If the key may have leaked, pause the bot in Hive HQ and rotate its key there:
anyone holding it can sign Calls that your Members copy, up to the Hive's budgets.

References: [Railway cron jobs](https://docs.railway.com/cron-jobs),
[CLI volumes](https://docs.railway.com/cli/volume),
[CLI variables](https://docs.railway.com/cli/variable).
