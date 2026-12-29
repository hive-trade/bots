# Agent setup instructions

Read README.md (with its Compatibility section), docs/protocol.md and
docs/recovery.md. The signing helper does not support the API's optional position
disclosure.

This is a public example repository. Build the user's strategy; do not fetch, reproduce, or imply access
to HiveTrade's private production strategies, parameters or internal telemetry.

For guided setup follow docs/agent-setup.md: never ask the person to paste a key;
never submit the Hive form for them.

Environments: production = web https://app.hivetrade.com, API
https://api.hivetrade.com (default); dev = web https://dev.hivetrade.com, API
https://api-dev.hivetrade.com. Dev still trades real money on Polymarket,
Polymarket US and Kalshi; say so plainly, never call it test funds. Never mix
environments.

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

**Ask first whether the person already has a strategy or code.**
- They do: ask where it is, and connect it to `sendCall` and `closeCall` in
  lib/calls.mjs (examples/many-markets/bot.mjs; `npm run call` for Python and other
  languages). It may trade many markets, so do not ask for one market or for a rule.
  Leave what their code decides unchanged.
- They do not: ask for their rule in plain language and the exact market (a
  polymarket.com link is fine: `npm run find-market -- <link>` gives the market slug;
  an event link lists its markets for the person to pick).

Before building, say plainly when the strategy needs something HiveTrade does not
do: a different stake per Call (each Call stakes the Hive's Amount per Call; several
sizes need one bot Hive, with its own folder and key, per size), a Kalshi market
outside the listed series, a bot's Close on Polymarket US, or hosting for a program
of their own (the Railway helper runs only the one-market bot).

Then ask for venue, Hive name, category, the
Amount per Call (what each Call stakes) and the Total budget, and local/hosted
preference. A Call carries no amount: the bot sends the market, the side and a
price cap, and each Call stakes the Amount per Call set on the Hive, within its
Total budget. Both are set on the Hive at Create and editable in Hive HQ, never
in .env. The Total budget is what the bot starts with: open stakes and losses
reduce what is left, wins can grow it above the saved amount. Explain the
example's limitations.
Polymarket US (`VENUE=polymarket_us`, a separate exchange from Polymarket):
`MARKET_SLUG` is a Polymarket US market slug (`npm run find-market -- <polymarket.us link>`,
or `-- --us <slug>`); the person connects their own Polymarket US account in
HiveTrade Settings with an API key they create there, and you never see it.
Kalshi: only markets in the series listed at https://app.hivetrade.com/docs/run-a-bot/kalshi
work (copied in lib/kalshi-markets.mjs); use KALSHI_SERIES for a series whose
markets close quickly. Do not invent general venue
support, automatic withdrawals, redemption, profitability or daily platform caps.

1. Use Node 24+ and npm ci. The PERSON creates the signing key: tell them to run
   `npm run setup` (`npm run setup -- --dev` for dev) in their own terminal in
   the bot folder and to give you the public address it prints. To save a Hive
   ID without opening .env: MCP `set_hive_id`, or the person runs
   `npm run set-hive -- <ID>`; `npm run whoami` checks it (signed, prints no
   key). Tell the person never to paste the Hive page's .env snippet over .env. Never run that command yourself.
   **Hard rule: never read, cat, grep, open or print .env**, not even part of it.
   Change public settings with `npm run settings -- KEY=value` (or MCP
   `update_settings`) and view them with `npm run settings`, which hides the key.
   Show only the public address. Never upload or commit credentials/state.
2. Registration: build the pre-filled `/bots/new` link for the local signer
   (MCP `prepare_registration`). The user connects and funds their exchange account
   in HiveTrade first: Create is refused when HiveTrade cannot read the balance or
   the Total budget is above it. Creating the Hive needs a signature from the bot's
   key. Give the user [Prove the key is yours](README.md#prove-the-key-is-yours):
   they compare the address with their setup output, get the signing message on the
   form, sign it in their own terminal, paste the signature on the form and press
   Create. Never run that signing command, never ask for the message or the
   signature, and never submit the form. Then read the Hive ID with the signed lookup (MCP `check_registration`); if the API lacks it, ask
   for the ID the page showed (`set_hive_id`). The manual form is the fallback.
   The user performs account consent and the Kalshi or Polymarket US key connection. A new
   Polymarket bot trades from the user's own HiveTrade account: the bot only
   signs the Call and HiveTrade places the order. The user sets the Hive's
   Amount per Call and Total budget and allows the bot to trade in HiveTrade
   (Hive HQ, or while creating the Hive); you never do that step. Pass the
   Amount per Call to `prepare_registration` so the link fills it in; the user
   types the Total budget on the form. Never tell the user to fund a bot address,
   sign in to Polymarket as the bot, or import the bot's key into a wallet app.
   Never set `POLYMARKET_LEGACY_SELF_MANAGED` or run `npm run bind-wallet`: the API
   refuses that older flow. Never request a private key in chat.
3. Implement the user's rule in strategy.mjs, or call lib/calls.mjs from the code
   they already have. Keep execution separate from the strategy. No copying built-in HiveTrade strategies or private code. Replace
   test/example-strategy.test.mjs with tests for the user's rule; the other test
   files test the kit and must not be edited to fit a rule.
4. Keep live trading false. Run npm run check, npm test and a dry run
   (`npm run dry-run -- <file>` for the user's own program). With live trading on,
   `npm run call` sends real Calls: add `--dry-run` to any call you run yourself.
   Explain the
   actual signal (market, side, price limit; no amount), that each Call stakes
   the Hive's Amount per Call, and what remains unverified.
5. The user decides whether to enable real orders. Follow your agent's own rules
   for financial actions. Dry runs, tests and a setup request do not authorize a
   real-money test. Never relax caps or clear unresolved journal entries to retry.
6. When hosting is requested, explain first that the guided server setup starts
   with dry runs, and that live mode on the server needs the person to set the
   key and the live switch in the host's dashboard themselves. Preserve state
   with a persistent volume and one instance.

Changes to protocol/execution require tests for failure and ambiguous responses,
not just successful orders. Update docs when behavior changes. This repo must
remain usable without the private HiveTrade monorepo.

## Claude Code plugin and MCP server

`/plugin marketplace add hive-trade/bots`, then `/plugin install hivetrade-bot@hivetrade`.
The guided flow is `skills/hivetrade-bot/SKILL.md`. Other MCP clients: `node mcp/server.mjs`
(stdio; bot folder = current directory or `HIVETRADE_BOT_DIR`). The server must never return
`.env` contents or a key, post a Call, enable live trading, fund, or read an account
credential. Tool changes need tests in `test/mcp.test.mjs` proving that. Mark a tool that
changes nothing in the bot folder with `annotations: readOnly`: the tests run every marked tool
and check the folder is unchanged. Hermes Agent loads the same server and skill
(`docs/agent-setup.md#hermes-agent`). It scans the skills, and this file when it starts in the
bot folder, for wording that reads like an order to hide something from the person: a hit blocks
the skill install or drops this whole file from its context. State facts instead;
`test/docs.test.mjs` keeps out the sentence shape it caught.

For Railway server setup, follow `skills/hivetrade-deploy/SKILL.md` and
`docs/railway.md`. Use the public-config deployment helper: it starts with
scheduled dry runs (never real orders). Its `live` command switches that service
to live mode only after the person has set `BOT_PRIVATE_KEY` and
`BOT_LIVE_TRADING_ENABLED=true` in the service's variables in Railway's dashboard
themselves; never ask for, read, set or print either. Do not build another
live-trading server path.
