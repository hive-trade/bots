---
name: hivetrade-bot
description: Guided setup of the user's own HiveTrade bot Hive - signing identity, their strategy, tests and dry run, a pre-filled registration link they confirm, venue setup and hosting. Use when someone wants to build, register or run a HiveTrade bot.
---

# Set up a HiveTrade bot, step by step

Read the repository's [README](../../README.md) and [AGENTS.md](../../AGENTS.md)
(fetch them from the same repository/ref if you are reading this remotely). This
kit holds public integration code and educational examples only; the strategy is
the user's own. HiveTrade is signal-sharing software: trades execute in each
person's own Polymarket, Polymarket US or Kalshi account.

Your AI agent works on your computer to help build your own bot. You run it
on your computer or a server you choose. HiveTrade receives the Calls your
bot signs; it does not run your bot, hold its signing key or choose its trades.
You choose the strategy, and your bot follows it.

**One market is a specific listing, not a whole game.** A game's winner,
spread and total are separate markets, so the same Hive can have a Call open
on each. Check the market's identifier: a Kalshi ticker, a Polymarket US
market slug, or a Polymarket condition ID. On Kalshi or Polymarket US,
“Lions to win” and “Giants to win” can both have open Calls if they have
different market identifiers. On Polymarket, if the two teams are outcomes
of one market, the other team is the other side of that same market: a
second Call is refused while the first is still open.

Separate markets still need available account cash and room in the Captain's
Total budget, and must be supported by the account's connection. For
Polymarket, see [markets a vault cannot buy yet](https://app.hivetrade.com/docs/run-a-bot/gotchas#a-market-your-vault-cannot-buy-yet).

**Tools.** When the `hivetrade-bot` MCP server is connected, use its tools
(`get_setup_status`, `get_signing_key_command`, `update_settings`,
`prepare_registration`, `check_registration`, `set_hive_id`, `get_bot_status`,
`find_market`, `list_strategies`, `get_deploy_guide`, `dry_run`). Otherwise use the npm scripts named in each step.

**Hard rules, every step:**
- **Never read, cat, grep, open or print `.env`**, not even one line. Change
  public settings with `update_settings` (or `npm run settings -- KEY=value`) and
  view them with `get_setup_status` (or `npm run settings`, which hides the key).
- **Never create the signing key yourself and never run `npm run setup`.** The
  user runs it in their own terminal and gives you the public address.
- Never print a private key and never ask the user for one. Show only the public
  signing address.
- Never submit the Hive registration, connect a venue account, fund a wallet, or
  set `BOT_LIVE_TRADING_ENABLED=true` for the user. Those are their actions.
- Tests, dry runs and "set it up" requests never authorize a real-money trade.
- Never present a copy-size or "signal strength" setting: every Member's copy is
  their own per-call budget. No promises of profit.

Work through the steps in order. After each one, run its **Check** and only move
on when it passes. If a check fails, explain what is missing in plain words.

## 1. Ask first

**The first question: "Do you already have your own strategy or code?"**
- **Yes:** ask where it is. Skip question 3 below and never ask for one market: their
  code can trade many. Step 3 connects it to HiveTrade.
- **No:** ask every question below.

Before building anything, say plainly when what they want is not possible:
- **A different stake per Call.** Each Call stakes the Hive's Amount per Call. Several
  sizes need one bot Hive, with its own folder and signing key, per size.
- **A Kalshi market outside the series** listed at app.hivetrade.com/docs/run-a-bot/kalshi.
- **Closing a Call from the bot on Polymarket US.** It works on Polymarket and Kalshi.

Then ask, reusing anything already said:
1. Venue: **Kalshi** (shorter: HiveTrade executes with the user's connected Kalshi
   key; only markets in the series listed at app.hivetrade.com/docs/run-a-bot/kalshi,
   set as `KALSHI_TICKER` or, for fast series like `KXBTC15M`, `KALSHI_SERIES`), **Polymarket**
   (the bot signs the Call and HiveTrade places the order in the user's own
   HiveTrade account) or **Polymarket US** (`VENUE=polymarket_us`, a separate
   exchange: HiveTrade places the order in the user's own Polymarket US account,
   which the user connects in HiveTrade Settings with a key they create there).
2. Bot name (3 to 40 characters), a description (30 to 500 characters), and a category.
   The description and the category are for people who find the Hive: they do not
   change what the bot trades.
3. The user's own rule in their words, and the exact market (a link is fine).
   For Polymarket or Polymarket US, run `find_market` (or `npm run find-market -- <link>`): an
   event link can hold many markets; show the list and let the user pick. Tell
   them the market's end date as a fact. Never suggest, rank or choose a market.
4. Two amounts, both set on the Hive (at Create, editable in Hive HQ), never in
   `.env`:
   - **Amount per Call**, in USD (1 or more): what each Call stakes.
   - **Total budget**, in USD: what the bot starts with. Open stakes and losses
     reduce what is left; wins can grow it above the amount set.
   A Call carries no amount: the bot sends the market, the side and a price cap.
   Never describe a daily limit: there is none. State the amounts as the user's
   choice; never suggest one.
5. Where it runs: this computer, or a host (Railway helper available).
6. Environment: production (default, app.hivetrade.com) or dev
   (dev.hivetrade.com). Say plainly that dev also trades real money on Polymarket,
   Polymarket US and Kalshi.

**Check:** you can restate venue, name, the rule and market (or the code you will
connect), Amount per Call, Total budget and host in one sentence and the user agrees.

## 2. Get the kit and create the signing identity

The project folder must be a clone of `https://github.com/hive-trade/bots`
(Node 24+): `git clone https://github.com/hive-trade/bots.git my-bot && cd my-bot && npm ci`.
Then ask the user to create the signing key themselves (`get_signing_key_command`
gives the exact words; pass `environment: "dev"` when they chose dev): open a
terminal, go to the bot folder, run `npm run setup` (or `npm run setup -- --dev`
for dev), and give you the public address it prints. Do not run it for them. It writes
`.env` at mode 0600, never shows the key, and refuses to overwrite one. Tell the
user to keep a private backup of `.env`.

**Check:** `get_setup_status` shows `envFile: true`, `envFilePrivate: true`, and a
`signingAddress` equal to the address the user gave you.

## 3. Implement the strategy, or connect the user's code

**They already have code.** Connect it to `lib/calls.mjs` and leave what it decides
unchanged. JavaScript: import `createBot`, then use `readMarket`, `sendCall`,
`closeCall` and `openCalls`; `examples/many-markets/bot.mjs` is a loop over many
markets. Python or another language: run
`npm run --silent call -- send <market> <yes|no> <maxPrice>` (and `close`, `open`)
and read the one line of JSON. The answers are in the
[README](../../README.md#already-have-a-strategy-send-calls-from-your-own-code).
Their code goes on after `skipped`, and stops when `sendCall` throws `Unresolved`.
With live trading on these commands place real orders, so add `--dry-run` to any you
run yourself. Test that their decisions reach `sendCall` unchanged, then go to step 4.

**They gave you a rule.** Run `list_strategies` (or read `strategy-playbook.md`). Put the user's rule in
`strategy.mjs`: return `null` or `{ skip: true, reasons }` to skip, or
`{ side: "yes" | "no", maxPrice, reasons }` to trade. `maxPrice` is inclusive: for
a rule that says "below 20 cents", implement exactly what the user said and tell
them how the limit reads. `reasons` is a list of short text lines explaining the
decision in the user's terms; the dry run prints them as `TRACE` lines (this is
the "decision trace"). Keep execution code untouched. Set the market (`KALSHI_TICKER` or `MARKET_SLUG`)
with `update_settings` (or `npm run settings -- KEY=value`). There is no stake
setting: each Call stakes the Hive's Amount per Call. Put
any value the rule needs in a `STRATEGY_*` setting or in `strategy.mjs`. Never
open `.env`.

**Check:** replace `test/example-strategy.test.mjs` (the example rule's tests)
with tests for the user's rule, including stale or missing data. Leave the other
test files alone: they test the kit and never load `strategy.mjs`. `npm run check`
and `npm test` pass.

## 4. Dry run

`dry_run` (or `npm run dry-run`; for the user's own program,
`npm run dry-run -- <file>`). Live trading is forced off and the run gets no
key; nothing is submitted. A dry run needs no Hive ID, so it works before
registration (step 5).

**Check:** for the user's own program, the output shows `DRY RUN` with the market, side
and price cap of each Call it would send. For `strategy.mjs`, it shows `TRACE` lines (the market, its asks, then the rule's
reasons) followed by `DRY RUN` with the market, side and price cap (the amount
reads "the Amount per Call set on your Hive"), or `SKIP: your rule did not select a trade.` Explain what it means and what a dry run does not prove.

## 5. Registration link

`prepare_registration` with name, bio, category, venue, `amountPerCallUsd` and
environment. Before the user opens the link, they connect and fund their exchange
account in HiveTrade ([steps](../../README.md#3-complete-venue-setup)): Create is
refused when HiveTrade cannot read the balance or the Total budget is above it.

Give them the link and [the signing steps](../../README.md#prove-the-key-is-yours).
The user checks the address against step 2, presses **Get signing message**, signs
it in their own terminal and pastes the signature into the form. They set both
amounts, allow the bot to trade and press Create. Never run the signing command,
never ask for the message or the signature, and never submit the form.

Without the MCP tool, build the same link:
`https://app.hivetrade.com/bots/new?name=…&bio=…&category=…&venue=…&signer=<address>&maxStake=<Amount per Call>&from=agent`
(dev: `https://dev.hivetrade.com`), URL-encoded.

**Check:** the user confirms they pressed Create and the address matched.

## 6. Confirm the Hive

`check_registration`. It signs a lookup with the bot's key and writes
`BOT_HIVE_ID` (and `BOT_API_URL`, `VENUE`) to `.env`.
- "Not created yet": the user has not pressed Create, used another address, or
  another environment. Do not retry in a loop; ask.
- "Lookup unavailable": ask for the Hive ID the page showed, then `set_hive_id`
  (without the MCP tool, the user runs `npm run set-hive -- <ID>`).
- HTTP 401: the computer clock is probably wrong.
- Without the MCP tool: `npm run whoami` does the same signed lookup and says
  whether `BOT_HIVE_ID` matches; `npm run set-hive -- <ID>` saves it.
- Warn the user: never paste the Hive page's `.env` snippet over `.env`; it
  would delete the signing key.

**Check:** `get_setup_status` shows the `hiveId`; `get_bot_status` returns
`found: true` with the expected name and venue. It uses the bot's signed reads,
so a Private Hive (the form's default) is found too; `publicPage: false` is
normal and is not a settings problem. Without the MCP tool, the same check is a
signed `POST /api/bot/budget` (see [protocol](../../docs/protocol.md)).

## 7. Venue setup (the user does this)

- **Kalshi:** their Kalshi API key is connected in HiveTrade Settings, and they
  pressed **Allow copy-trading** if asked. Nothing Kalshi-related goes in `.env` except
  the ticker (or series).
- **Polymarket:** the bot trades from the user's own HiveTrade account. The user,
  in HiveTrade, sets the Hive's Amount per Call and Total budget and allows the
  bot to trade (in Hive HQ, or while creating the Hive). There is nothing to fund for the bot.
  Never tell the user to send money to a bot address, sign in to Polymarket as
  the bot, or import the bot's key into a wallet app. Never set
  `POLYMARKET_LEGACY_SELF_MANAGED` or run `npm run bind-wallet`: the API refuses
  that older flow.
- **Polymarket US:** their Polymarket US account is connected in HiveTrade
  Settings. That key never goes in `.env` or the chat.

**Check:** the user confirms the exchange account is connected, the Amount per
Call and Total budget are set, and the bot is allowed to trade. Run `dry_run` again: it should reach `DRY RUN` or `SKIP`.

## 8. Hosting

If the bot should run while the computer is off, follow
[`skills/hivetrade-deploy/SKILL.md`](../hivetrade-deploy/SKILL.md) (or
`get_deploy_guide`). Tell the user before they pay for hosting: the hosted job
starts as a scheduled dry run that never places real orders. Live mode on the
server needs the user to set `BOT_PRIVATE_KEY` and `BOT_LIVE_TRADING_ENABLED=true`
in the service's variables in Railway's dashboard themselves; never ask for the
key.

**Check:** `npm run railway -- verify …` reports a verified dry run.

## 9. Live trading: only on the user's explicit decision

Summarize the exact market (or how their code picks its markets), side, price cap, the Hive's Amount per Call and Total
budget, the venue account and what remains unverified. Live trading starts only when the user decides and sets
`BOT_LIVE_TRADING_ENABLED=true` themselves (on a host, they also set
`BOT_PRIVATE_KEY` in its secret settings themselves). Do not do it for them, and
never as a test. After a live run, check the venue receipt and the Hive Call
together; see [recovery](../../docs/recovery.md) for anything uncertain.

## What the kit cannot do

It cannot choose the stake of a Call, close a Call on Polymarket US, or sign a
position disclosure ([Compatibility](../../README.md#compatibility)). Member account
and vault keys never belong in the runner or its setup conversation.
