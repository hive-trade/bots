---
name: hivetrade-deploy
description: Deploy the user's HiveTrade example bot to a new Railway service with scheduled dry runs, persistent storage and deployment verification, then switch it to live mode once the user has set the key in Railway's dashboard. Use for server setup or Railway hosting of this public starter.
---

# Railway bot setup

Read [AGENTS.md](../../AGENTS.md), [README.md](../../README.md), and
[the deployment guide](../../docs/railway.md) from this repository/ref.
Use the existing setup skill for the user's strategy and local bot configuration.

This hosts the one-market bot only (`bot.mjs` with the user's `strategy.mjs`). If the
user connected their own program to `lib/calls.mjs`, stop and say so: deploying would
run the example, not their strategy.

1. Identify the user's Railway project, environment and new empty service UUIDs,
   venue, Hive ID, exact open market (for a Kalshi bot that keeps running, its
   `KALSHI_SERIES` instead of a ticker) and desired interval. Reuse choices already
   given. Explain that deployment creates billable hosting/storage. Do not select
   an existing production service. Use their existing CLI authentication; never
   request login tokens or read `.env` into tool output/chat.
2. Create a public JSON config from `deploy/railway.example.json`. It must contain
   no credentials. Run `npm ci`, `npm test`, and the helper's `plan` command
   (it works before the UUIDs exist and lists the missing ones). Check
   the strategy has no private HiveTrade logic and needs only supported runtime files.
3. When deployment is within the user's request, run the helper's `deploy` command.
   It provisions a volume and uploads a scheduled preview; it always keeps live
   trading disabled. Do not replace it with `railway up` from the full repository.
4. Record the returned deployment UUID. Run `verify` against that UUID after build
   and a scheduled execution. Pending/uploaded is not successful verification.
   Report failure honestly. If the upload outcome is unknown, inspect Railway
   before retrying; the service or volume may already exist.
5. Report the destination, schedule, verification evidence and remaining work.
   Say plainly, before the user pays for hosting, that the deployment starts as
   scheduled dry runs that never place real orders, and that the decision trace
   is visible only in local runs.
6. Live mode, only when the user clearly asks to trade from the server and the
   dry run is verified: ask them to add `BOT_PRIVATE_KEY` and
   `BOT_LIVE_TRADING_ENABLED=true` to the service's Variables in Railway's
   dashboard themselves, and to check the Hive's Amount per Call and Total budget
   in Hive HQ. Never ask for the key, never accept it in the chat, and never put
   either variable in the config file or a CLI command. Then run the helper's
   `live` command and `verify` after the next scheduled run. Report what `verify`
   says: a refusal names which variable is `not set`; `firstLiveRun: true` means
   the first live run is recorded in the journal. Explain how to switch back:
   set `BOT_LIVE_TRADING_ENABLED` to `false` in the dashboard.

Do not obtain bot keys, set or read the service's variables, invoke live orders
yourself, expose full remote logs, or modify an existing service as an implicit
hosting test. Use the guide's recovery instructions for partial setup failures
and for a `stopped` live run.
