# Set up your bot with an AI agent

Your AI agent can do most of the work of setting up a HiveTrade bot. A few steps
stay with you, on purpose: they decide which key can publish Calls for your Hive
and whether real orders are placed.

HiveTrade is signal-sharing software for Polymarket, Polymarket US and Kalshi.
Trades execute in each participant's own venue account.

In Claude Code, install the plugin:

```text
/plugin marketplace add hive-trade/bots
/plugin install hivetrade-bot@hivetrade
```

It bundles two skills (`hivetrade-bot` for setup, `hivetrade-deploy` for Railway
hosting) and a local MCP server, `hivetrade-bot`, with the eleven tools listed
below. Then ask your agent to "set up my HiveTrade bot". Hermes Agent takes the
same server and skill with two commands, see [Hermes Agent](#hermes-agent). Other
agents can use the same server, see [Other MCP clients](#other-mcp-clients).

What a bot can and cannot do on HiveTrade: [Compatibility](../README.md#compatibility).

## Who does what

| Step | Who |
|---|---|
| Clone the kit and install dependencies | Agent |
| Create the bot's signing key: run `npm run setup` in your own terminal (the key stays in `.env`; it prints only the public address, which you give to the agent) | You |
| Write your strategy in `strategy.mjs`, or [connect the code you already have](../README.md#already-have-a-strategy-send-calls-from-your-own-code), with tests | Agent |
| Run the tests and a dry run | Agent |
| Prepare the pre-filled "Create a bot Hive" link | Agent |
| Connect and fund your exchange account in HiveTrade, before creating the Hive | You |
| Check the address, [sign the registration message](../README.md#prove-the-key-is-yours), set the Amount per Call (what each Call stakes) and Total budget, allow the bot to trade from your account, and press **Create bot Hive** | You |
| Read the Hive ID back and save it to `.env` | Agent |
| Change the Amount per Call or the Total budget later, in Hive HQ | You |
| Turn on live trading (`BOT_LIVE_TRADING_ENABLED=true`) | You |
| On a server: put the signing key in the host's secret settings | You |

## Step by step

1. **Status.** The agent calls `get_setup_status` to see what is already done.
2. **Kit.** Your project folder must be a clone of
   `https://github.com/hive-trade/bots` with `npm ci` run (Node.js 24+).
3. **Signing key (you).** The agent calls `get_signing_key_command` and tells you
   what to do: open a terminal in the bot folder and run `npm run setup`
   (`npm run setup -- --dev` for the dev site). It writes
   `.env` with permissions `0600` and prints only the public signing address. Give
   that address to the agent. The agent never runs this command and never opens
   `.env`. Keep a private backup of `.env`.
4. **Strategy.** If you already have code, the agent connects it to the functions in
   `lib/calls.mjs`, which send and close Calls on many markets, and leaves what your
   code decides unchanged. Otherwise it calls `list_strategies`, writes your rule in
   `strategy.mjs`, adds tests, and sets the market in `.env`.
5. **Dry run.** The agent calls `dry_run` (or runs `npm run dry-run`, with
   `-- <file>` for your own program). Live
   trading is forced off and the run gets no key. It needs no Hive ID, so it
   works before registration.
6. **Registration link.** The agent calls `prepare_registration` with the name,
   venue and, optionally, description, up to four categories, Amount per Call and environment.
   It gives you a link such as
   `https://app.hivetrade.com/bots/new?name=…&venue=kalshi&signer=0x…&maxStake=…&from=agent`.
   Nothing is submitted.
7. **You create the Hive.** Connect and fund your exchange account in HiveTrade
   first ([steps](../README.md#3-complete-venue-setup)): Create is refused when
   HiveTrade cannot read your balance or the Total budget is above it. Open the
   link in your signed-in browser and check the address against your own setup
   output. Press **Get signing message**, sign it in your own terminal and paste
   the signature into the form ([how](../README.md#prove-the-key-is-yours)). No
   tool signs this for you. Check the **Amount per Call** (what each Call stakes),
   type the **Total budget** (what the bot starts with; it grows with wins and
   shrinks with losses), allow the bot to trade from your account, and press
   **Create bot Hive**. You can change both amounts later in Hive HQ. The bot
   sends no amount with its Calls.
8. **Hive ID.** Tell the agent you are done. It calls `check_registration`, which
   asks HiveTrade with a request signed by the bot's key and saves `BOT_HIVE_ID`.
   If the lookup is not available, it asks you for the Hive ID the page showed and
   calls `set_hive_id`.
9. **Confirm.** The agent calls `get_bot_status`. It confirms the Hive with
   requests signed by the bot's key, so it also works for a Private Hive (the
   form's default), and shows the name, venue and Amount per Call.
10. **Venue check (you).** In HiveTrade, check that your exchange account is
    connected, that the bot is allowed to trade and that both amounts are right.
    There is nothing to fund for the bot itself, no Polymarket sign-in, no wallet
    app and no key import. The agent runs `dry_run` again.
11. **Hosting (optional).** The agent calls `get_deploy_guide` and follows the
    `hivetrade-deploy` skill. It starts as a scheduled dry run that never places
    real orders. To trade from the server, you add the bot's key and the live
    switch to the service's variables in Railway's dashboard yourself; the agent
    then switches the service to live mode and checks the first live run.
12. **Live trading (you).** Only you turn it on, and only when you decide to.

## MCP tool reference

Every tool works on the bot folder: `HIVETRADE_BOT_DIR` if set, else the Claude
Code project folder, else the current directory.

| Tool | What it does | Inputs | What it never does |
|---|---|---|---|
| `get_setup_status` | Reports which steps are done: kit, dependencies, `.env` and whether it is private, public signing address, venue, environment, Hive ID, the deposit wallet of an older Polymarket bot (a retired flow), market, live trading flag, and the next step. | none | Return a key or any other secret. |
| `get_signing_key_command` | Returns the command the person runs in their own terminal (`npm run setup`, or `npm run setup -- --dev`) and what to tell them. If the key exists, returns only its public address. | `environment` (optional) | Create a key, run a command, or show the key. |
| `update_settings` | Changes public settings in `.env`: venue, market, example and `STRATEGY_*` values. The amount each Call stakes is not in `.env`: it is the Hive's Amount per Call. | `settings` (object, required) | Write the key, the live-trading switch, the Hive ID or the API. |
| `prepare_registration` | Builds the pre-filled "Create a bot Hive" link for this bot's signing address. Saves `BOT_API_URL` for the chosen environment. | `name` (3 to 40 characters, required), `venue` (`polymarket`, `polymarket_us` or `kalshi`, required), `bio` (up to 500 characters), `categories` (up to four of the form's categories), `amountPerCallUsd` (1 or more, what each Call stakes), `environment` (`prod` or `dev`) | Sign the registration proof. Submit the form. Switch environment for a bot that already has a Hive ID. |
| `check_registration` | Asks HiveTrade, with a request signed by the bot's key, whether the Hive exists. On success writes `BOT_HIVE_ID`, `BOT_API_URL` and `VENUE` to `.env`. | `environment` (optional) | Retry on its own, or change `.env` when the lookup fails. |
| `set_hive_id` | Writes `BOT_HIVE_ID` to `.env`. For when the automatic lookup is unavailable. | `hiveId` (whole number, 1 or more, required) | Write any other setting. |
| `get_bot_status` | Confirms the Hive with requests signed by the bot's key (`/api/bot/budget`, `/api/bot/whoami`), so it works for a Private Hive: name, handle, venue, Amount per Call, open Calls, paused. Adds member count and last Call when the Hive is public. | `environment` (optional) | Return the key, or change `.env`. |
| `find_market` | Turns a polymarket.com or polymarket.us link, or a slug, into the exact `MARKET_SLUG`, with status and end date. An event link returns its markets for the person to pick. A bare slug is looked up on the exchange in `VENUE` unless `venue` says otherwise. Public read-only lookup (Polymarket's Gamma API, or the Polymarket US gateway one request at a time). | `link` (required), `venue` (`polymarket` or `polymarket_us`) | Suggest, rank or choose a market. |
| `list_strategies` | Explains where the strategy goes and the generic example ideas in this kit. | none | Share HiveTrade's own production strategies (they are not in this kit). |
| `get_deploy_guide` | Explains hosting on Railway and who handles the key on a server. | none | Deploy anything or upload a key. |
| `dry_run` | Runs the bot once with live trading forced off and no key, and returns the last lines of its output. Lines that look like a key are hidden. | none | Submit an intent, order or fill report. |

No tool creates or writes `BOT_PRIVATE_KEY`, and output that looks like a private
key is refused rather than returned. On your computer the server uses the key only
to work out the public address and to sign the Hive lookup and status checks. You
sign the registration message yourself.

The six tools that change nothing in the bot folder carry MCP's read-only mark
(`readOnlyHint`): `get_setup_status`, `get_signing_key_command`, `get_bot_status`,
`find_market`, `list_strategies` and `get_deploy_guide`. A client that asks before
tools that can change things, such as Hermes with `trust: untrusted`, then asks
only before the other five. `prepare_registration` is not marked because it saves
the chosen environment to `.env`.

## Registration protocol

Creating the Hive happens in your signed-in browser with a
[one-time signed proof](protocol.md#registration-proof). The signed lookup below
only checks whether the Hive exists.

Request:

```http
POST /api/bot/whoami
Content-Type: application/json

{ "issuedAt": 1760000000000, "signature": "0x…" }
```

- `issuedAt` is Unix time in milliseconds. It must be within 5 minutes of
  HiveTrade's clock.
- `signature` is an EIP-191 `personal_sign` by the bot's signing key over the
  exact message `hivetrade:bot-whoami:<issuedAt>`, for example
  `hivetrade:bot-whoami:1760000000000`.

Responses:

| Status | Body | Meaning |
|---|---|---|
| 200 | `{ "hiveId", "name", "handle", "venue" }` | A bot Hive uses this signing address. |
| 404 | `{ "code": "BOT_NOT_REGISTERED" }` | No bot Hive uses this address yet. Wait until the person presses Create. |
| 404 without that code | | This API does not have the lookup yet. Ask the person for the Hive ID. |
| 401 | | The signature or time was rejected. Check the computer clock. |

The lookup is live on production and dev. If an API ever answers without it,
`check_registration` reports it as unavailable and the agent uses `set_hive_id`.

The other signed endpoints are in the [wire contract](protocol.md).

## Security model

- You create the private key yourself with `npm run setup`; it stays in `.env`
  (mode `0600`). It never appears in tool output or chat. The agent never runs that
  command, never opens `.env`, and never asks you to paste a key.
- The MCP server has no tool to post a Call, turn on live trading, move or add
  funds, or read an account credential.
- There is no agent account token. Registration needs no HiveTrade login from the
  agent: you create the Hive yourself, in your own signed-in browser.

**Why no token.** A bot Hive's Captain orders are placed in your own exchange
account. Whoever controls a bot Hive's signing address can therefore cause orders
in your account, within the Hive's budgets. A token that let an agent create Hives would
let it attach any address to your account. Instead, you check and approve the
exact signing address, prove you hold its key and press Create yourself.

## Environments

| | Web | API |
|---|---|---|
| Production (default) | `https://app.hivetrade.com` | `https://api.hivetrade.com` |
| Dev | `https://dev.hivetrade.com` | `https://api-dev.hivetrade.com` |

- **Dev is not play money.** It places real orders with real funds on
  Polymarket, Polymarket US and Kalshi, like production.
- `prepare_registration` saves the chosen environment as `BOT_API_URL` in `.env`,
  so the later lookup asks the same API.
- One signing address belongs to one Hive. To run a bot on the other environment,
  use a new bot folder with its own key. `prepare_registration` refuses to switch
  environment once `BOT_HIVE_ID` is set.

## Troubleshooting

- **The Hive page shows a `.env` snippet.** Never paste it over `.env`: that
  deletes the signing key. Run `npm run set-hive -- <ID>` instead, and
  `npm run whoami` to check the key, the Hive and `BOT_HIVE_ID` agree.
- **The server shows as failed in `/mcp` on the first session.** The plugin
  installs its dependencies when the session starts, which can take about a
  minute. Reconnect `hivetrade-bot` in `/mcp` once it is done.
- **"Lookup unavailable".** The API answered without the signed lookup (check
  `BOT_API_URL` points at HiveTrade). Give the agent the Hive ID the page showed after
  Create; it calls `set_hive_id`. Without MCP, run `npm run set-hive -- <ID>`.
- **`SIGNER_PROOF_REQUIRED`.** The Hive was submitted without the signed message.
  Complete [the proof](../README.md#prove-the-key-is-yours) in your browser. For an
  expired or already used message, press **New signing message** and sign again.
- **"We couldn't read your balance" when you press Create.** Connect your exchange
  account in HiveTrade, then try again.
- **"Your Total budget can't be more than your … balance".** Lower the Total
  budget, or add funds to your account at the exchange.
- **`BOT_NOT_REGISTERED` after you pressed Create.** The signing address on the
  form was changed, or the Hive was created on the other environment. Compare the
  address with `get_setup_status` and check which site you used.
- **HTTP 401 from the lookup.** Usually a wrong computer clock. Sync the system
  time and try again.
- **"is not a copy of the bot kit".** Clone `https://github.com/hive-trade/bots`
  into the folder (or set `HIVETRADE_BOT_DIR`) and run `npm ci`.

## Hermes Agent

Clone the kit and install it first, because the server runs from that folder:

```bash
git clone https://github.com/hive-trade/bots.git my-bot
cd my-bot
npm ci
```

From inside the folder, add the server. When Hermes asks to enable its eleven
tools, press Enter:

```bash
hermes mcp add hivetrade-bot --command node --env HIVETRADE_BOT_DIR="$PWD" --args "$PWD/mcp/server.mjs"
```

Then add the setup skill. Hermes asks you to confirm a third-party skill; type `y`
(pressing Enter cancels):

```bash
hermes skills install hive-trade/bots/skills/hivetrade-bot
```

Start Hermes in the bot folder and ask it to "set up my HiveTrade bot".

- `hermes mcp test hivetrade-bot` checks the connection. It lists the eleven tools.
- To have Hermes ask before each tool that writes to the bot folder or runs the
  bot, add `trust: untrusted` to the `hivetrade-bot` entry under `mcp_servers` in
  `~/.hermes/config.yaml`. The six read-only tools still run without asking.
- For guided Railway hosting, install the second skill the same way:
  `hermes skills install hive-trade/bots/skills/hivetrade-deploy`.

Tested with Hermes v0.23.1.

## Other MCP clients

The server is a local stdio server. From your clone, after `npm ci`:

```bash
node mcp/server.mjs
```

It uses the current directory as the bot folder, or `HIVETRADE_BOT_DIR` if set.
In Claude Code without the plugin:

```bash
claude mcp add hivetrade-bot -- node mcp/server.mjs
```

Without any MCP server, an agent can follow
[`skills/hivetrade-bot/SKILL.md`](../skills/hivetrade-bot/SKILL.md) with the npm
scripts and build the same link by hand.
