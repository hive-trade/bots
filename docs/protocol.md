# Public bot protocol

`lib/protocol.mjs` defines the exact UTF-8 messages signed with EIP-191
`personal_sign`. Newlines are LF, there is no trailing newline, numeric values
use JavaScript decimal strings, and field order is fixed. Each signal uses
a fresh UUID nonce and Unix milliseconds. Keep system time synchronized.

Production origin: `https://api.hivetrade.com` (no trailing `/api`).
Dev origin: `https://api-dev.hivetrade.com`. Hive and signer must match that environment.

## Registration proof

The signed-in owner uses the HiveTrade form for both requests. Keep account
credentials out of the runner and agent. The MCP link only pre-fills the form.

1. `POST /api/me/bots/signer-challenge` with `{ signerAddress }` returns
   `signerAddress`, `message` and `expiresAt`. The message is bound to the
   owner and address for ten minutes. The owner [signs the exact message
   offline](../README.md#prove-the-key-is-yours) using EIP-191 `personal_sign`.
2. `POST /api/me/bots` includes `signerAddress`, the unchanged message as
   `signerChallenge` and its `signerSignature` alongside the Hive details.
   A successful registration uses up the message. A signed lookup cannot replace
   this step.

| Code | Meaning |
|---|---|
| `SIGNER_PROOF_REQUIRED` | The message or the signature is missing. |
| `SIGNER_CHALLENGE_EXPIRED`, `SIGNER_CHALLENGE_USED` | Get a new message and sign it. |
| `SIGNER_CHALLENGE_INVALID` | The message was changed, or belongs to another account or address. |
| `SIGNER_SIGNATURE_MISMATCH` | Another key made the signature. |
| `SIGNER_REGISTERED` (409) | A bot Hive already uses this address. |
| `BOT_BALANCE_UNAVAILABLE` (503) | HiveTrade cannot read the owner's balance on this exchange. Connect the account, or try again. |
| `BOT_TOTAL_ABOVE_BALANCE` (409) | The Total budget is above the owner's money outside other budgets. |

## Registration lookup

`POST /api/bot/whoami` with `{ issuedAt, signature }`, signing
`hivetrade:bot-whoami:<issuedAt>`, returns the Hive that uses this signing address.
See [agent setup](agent-setup.md#registration-protocol).

## Signal rate limit

The API accepts 60 signals per Hive per minute, counted after the signature is
checked. Above that, `POST /api/bot/signal` answers `429 BOT_SIGNAL_RATE_LIMITED`
with a `Retry-After` header. Nothing was placed and the nonce was not used. Wait
that long, then sign a fresh signal if the Call still makes sense. A 429 without
that code does not come from this limit. This starter saves the wait in its journal
and sends nothing until it is over: see [recovery](recovery.md#http-429).

## Common preflight

`POST /api/bot/budget` with `{ issuedAt, signature }`, signing
`hivetrade:bot-budget:<issuedAt>`. Validate `hiveId` from its response;
`maxStakeUsd` is the Hive's Amount per Call, what each Call stakes. Its daily-budget fields (`dailyBudgetUsd`, `remainingUsd`) are legacy
figures and limit nothing; do not show them as a limit. This does not reserve
funds or guarantee acceptance. The API applies
its other authentication, venue, balance, consent and execution gates on submit.
Each signature works once: sign a new `issuedAt` for every read.

It is also the status check after registration: it answers for the signer's own
Hive even when that Hive is Private, which the public `GET /api/hives/<id>` cannot
see. HTTP 401 with `signer is not a registered bot` means no Hive uses this
signing address on that environment.

## Pacing and limits

Each Member who backs a Hive sets a **per-call budget** and a **Hive budget**.
When the bot makes a Call, each Member's copy asks for their full per-call
budget, capped by what is left of their Hive budget
([how each copy is sized](https://app.hivetrade.com/docs/members/back-a-hive#how-each-copy-is-sized)).
That amount leaves their Hive budget when the Call is made and stays out while
the copy is open. It comes back when the copy ends: a sale returns its proceeds,
a win its payout, a marketplace-cancelled market its stake. A loss returns
nothing.

So the number of open copies a Member can hold in the Hive is about their Hive
budget divided by their per-call budget. When too little of their Hive budget is
left, the next Calls are not copied for that Member until one of their copies
ends or they raise their budget. Members set different budgets, so a bot that
keeps many Calls open on markets that settle far in the future reaches this
point for some Members before others.

Apart from one open Call per market
([rules](https://app.hivetrade.com/docs/run-a-bot/custom)), HiveTrade does not limit
how many Calls a bot Hive keeps open. How a bot paces its Calls is its owner's
decision.

The `POST /api/bot/budget` answer (see [Common preflight](#common-preflight))
carries two fields a bot can pace itself on:

- `openCallCount`: the Hive's Calls that are still open, meaning made, not yet
  settled by the marketplace, and not closed by the Captain.
- `openExposureUsd`: the amount, in USD, of the bot's own Captain positions that
  are still open. Members' copies are not included.

The API accepts a signed Call for two minutes after its timestamp, and refuses
one dated more than 30 seconds in the future.

## Mode check

`GET /api/bot/config` with headers `x-bot-signature`, `x-bot-issued-at` and
`x-bot-capabilities: pm-op-v1`, signing
`hivetrade:bot-config:<issuedAt>:capabilities:pm-op-v1` (with no capabilities
header, the message is `hivetrade:bot-config:<issuedAt>`). It answers
`{ hiveId, venue, pmCaptainExecution, signalVersion }`. The declaration is part
of the signed bytes; HiveTrade moves a Hive to `operator` only after its bot
declared `pm-op-v1`. The runner signs a Polymarket Call only when the answer is
`operator`. `retired` means the Hive still uses the older flow and cannot make
Calls: see [Older Polymarket bots](../README.md#polymarket).

## Polymarket (`pm-op-v1`, every new bot)

The bot only signs the Call: market, side and a price cap, with **no amount**.
HiveTrade places the Captain order in the Hive owner's own HiveTrade account,
exactly like a Call the owner places, staking the Hive's Amount per Call within
the Total budget the owner set. The runner has no
wallet, no order code and no Polymarket credentials on this path.

`POST /api/bot/signal` with `{ signal, signature }`. The signal contains
`hiveId`, `venue: "polymarket"`, `conditionId`, `side`, `signalStrength`,
`limitPrice`, `execution: "hivetrade-operator-v1"`, `nonce`, `issuedAt`, and
`intent: true`. No `stakeUsd`. `limitPrice` is the highest price per share
(strictly between 0 and 1, on the market's tick, at most 4 decimals). It also caps
Mirror copies. An Inverse copy uses a separate cap based on the opposite
side’s ask. No `orderType`, `signedOrder` or `fillResult`; any of
them is refused (`400 PM_OP_SIGNAL_MALFORMED`). The signed message is:

```text
HiveTrade bot signal pm-op-v1
hive:<hiveId>
venue:polymarket
condition:<conditionId>
side:<yes|no>
signal:100
limitPrice:<limitPrice>
execution:hivetrade-operator-v1
nonce:<nonce>
issuedAt:<issuedAt>
intent:true
```

Answers:

- `201` with the Call's `marketId`: the Call was made. This is not a claim of a
  fill: check the Hive.
- `200 { accepted: false, skipped: true, code }`: HiveTrade skipped the Call and
  placed nothing. Codes include:
  - `PM_CALL_ALREADY_OPEN` (with the open Call's `marketId`): the Hive already has
    an open Call on this market. Wait until it settles or is closed.
  - `BOT_OPERATOR_CONSENT_REQUIRED`: the bot is not allowed to trade from the
    owner's account for its current amounts. `BOT_OPERATOR_REQUIRED`: the Hive has
    no owner account. `PM_OPERATOR_EXECUTION_NOT_ENABLED`: HiveTrade has this kind
    of bot trading switched off.
  - `BOT_TOTAL_BUDGET_REACHED`, `OPERATOR_CAPACITY_SHORT`: the Total budget or the
    owner's cash does not cover the Call. `BOT_AMOUNT_PER_CALL_UNAVAILABLE`,
    `OPERATOR_CAPACITY_UNAVAILABLE`: HiveTrade has no usable Amount per Call, or
    could not read the owner's cash.
  - `PM_MARKET_UNRESOLVED`, `PM_MARKET_NOT_TRADABLE`, `PM_OP_BOOK_UNAVAILABLE`,
    `PM_OP_PRICE_MOVED`: the market could not be found or traded, or its live
    price is above your `limitPrice`.

  Treat any other `code` the same way: nothing was placed for this signal.
- `409 PM_CAPTAIN_EXECUTED_BY_HIVETRADE`: the signal used an older shape. Sign
  `pm-op-v1`. `409 PM_CAPTAIN_MODE_RETIRED`: the Hive still uses the older flow.
- `409 VAULT_MARKET_NOT_TRADED`: the vault holding the owner's account cannot trade
  this market.
- `423 BOT_PAUSED`: the owner paused the bot. `409 HIVE_ARCHIVED`: the Hive is
  archived and takes no new Call.
- `409 CAPTAIN_IDENTITY_REQUIRED`: the Hive takes no new Call until its Captain has
  verified their identity in HiveTrade.
- `503` with `error` set to `bot_signer_lookup_unavailable` or
  `bot_pause_lookup_unavailable`, and no `code`: HiveTrade could not check the bot,
  and placed nothing. Any other 503 is ambiguous, like a timeout.

A timeout is ambiguous: do not resend. HiveTrade may already have placed it.

`signalStrength` is a fixed compatibility field of the signed message: always
send `100`, as the example does. HiveTrade ignores its value. Each Member's copy
is their own per-call budget, reduced only by their tier cap, what is left in
their Hive budget, and the depth available inside the Call's price limit.

## Closing a Call

A bot can close its Calls on Polymarket and Kalshi. In this starter, use
`closeCall` in `lib/calls.mjs` or `npm run call -- close <market>`. An older copy's
`requestExit` signs a retired message, which the API refuses with
`410 PM_OP_EXIT_RETIRED`.

The bot sends `POST /api/bot/exit` with
`{ "captainCloseProof": { "message": "<exact text>", "signature": "0x..." } }`.
The bot's registered key signs the following EIP-191 text, with no trailing
newline:

```text
HiveTrade Captain Close v1
hive:<hiveId>
venue:polymarket
condition:<lowercase-conditionId>
side:<yes|no>
nonce:<fresh-nonce>
issuedAt:<Unix-ms>
```

For Kalshi, the venue is `kalshi` and the market line is `ticker:<exact-ticker>`.
The API accepts the message for two minutes after `issuedAt`. It names no Call
ID: it closes the Hive's Calls on that market and side, oldest first, for the
Captain and the Members. A Member whose own exit rule keeps a copy still holds it.

Read the answer in this order:

- `alreadyClosed`: there was nothing left to close.
- Polymarket: `captain.verdict`. Kalshi: `closed`, `failed` and `exchangePaused`.
- `vaultCopiesNotSold`: Member copies that a later Close can still sell.

`409 BOT_CLOSE_NO_CALL` (Kalshi) and `409 PM_EXIT_NO_LIVE_LEG` (Polymarket) mean
HiveTrade shows nothing to close on that market and side. On Polymarket, a purchase
can be recorded some time after the Call when the owner's account is in a vault, so
soon after a Call this does not prove that nothing is held: send another Close later.
`alreadyClosed` can be about an earlier Call on the same market.
`409 PM_EXIT_MARKET_NOT_OPEN` means the market is over and held shares settle.
`409 BOT_CLOSE_VENUE_NOT_SUPPORTED` means the exchange is Polymarket US, where
bots cannot close Calls yet. After a timeout, check the Hive before another
Close. Every attempt needs a fresh nonce and signature.

## Optional position disclosure

The API accepts `positionDisclosure: "holds" | "intends" | "none"` on a Call.
It adds one signed line, `position:<value>`, right before `nonce:`. Without the
field there is no such line. This starter does not sign it, so adding only the
JSON field makes the signature invalid.

## Retired Polymarket self-managed integration

Bots that placed their own orders from their own wallet no longer work. The API
refuses their signals, their fill reports and the wallet registration
(`npm run bind-wallet`, `npm run register-wallet`). See
[Older Polymarket bots](../README.md#polymarket).

## Kalshi

The signal includes `venue: "kalshi"`, `execution: "hivetrade-v1"`, `intent: true`,
`kalshiTicker`, `kalshiPriceCents` (the highest price per contract), plus common
identity, side, `signalStrength` (always `100`), nonce and timestamp fields. It
carries **no amount**: no `stakeUsd` and no `kalshiContracts`. The signed message is:

```text
HiveTrade bot signal kalshi-v2
hive:<hiveId>
venue:kalshi
ticker:<kalshiTicker>
side:<yes|no>
signal:100
priceCents:<kalshiPriceCents>
execution:hivetrade-v1
nonce:<nonce>
issuedAt:<issuedAt>
intent:true
```

HiveTrade sizes the Captain order from the Hive's Amount per Call: the most
hundredths of a contract whose cost plus Kalshi's fee fit it, at most at
`kalshiPriceCents`, within the Hive's Total budget. An older bot that still
signs `stake:` and `contracts:` lines (after `signal:`) keeps verifying; one
of the two without the other is refused. Only tickers in the series listed at
https://app.hivetrade.com/docs/run-a-bot/kalshi pass the API's gate.

HiveTrade owns execution through the operator's connected credential. The runner
never holds that credential, places a second order, or posts a fill report. An
`accepted: true` response is distinct from `captainFill.filled: true`: the Call was
made, and HiveTrade keeps buying for up to a minute. When the owner's Kalshi account
is in a vault, this answer never carries a fill. Check the Hive for the outcome.

Other answers:

- `200 { accepted: false, skipped: true, code }`, with no market ID: nothing was
  placed. Codes include `KALSHI_BOT_CAPTAIN_CREDENTIAL_UNAVAILABLE` (no usable
  Kalshi key is connected), `BOT_OPERATOR_CONSENT_REQUIRED`,
  `BOT_TOTAL_BUDGET_REACHED`, `KALSHI_MARKET_CLOSED`, `KALSHI_BOT_PRICE_MOVED`,
  `KALSHI_BOT_AMOUNT_BUYS_NOTHING` and `KALSHI_UNAVAILABLE`.
- `409 CALL_ALREADY_OPEN` (with the open Call's `id`): the Hive already has an open
  Call on this market.
- `400 KALSHI_BOT_TICKER_UNSUPPORTED`: the series is not on the list above.
- `423 BOT_PAUSED`, `409 HIVE_ARCHIVED`, `409 CAPTAIN_IDENTITY_REQUIRED` and the two
  named `503` answers: as on Polymarket.

## Polymarket US (`pmus-v1`)

Polymarket US is a separate exchange from Polymarket, with its own accounts and
its own market slugs. A Polymarket US bot works like a Kalshi bot: it only signs
the Call (market, side and a price cap, with **no amount**), and HiveTrade places
the Captain order in the Hive owner's own Polymarket US account, staking the
Hive's Amount per Call within the Total budget the owner set. The runner holds
no Polymarket US key, places no order and posts no fill report.

**Prerequisites**, all done by the Hive owner in HiveTrade, never by the bot:

- The bot Hive is created with **Polymarket US** as its exchange. Polymarket US
  bot Hives always trade from the owner's own account; on an environment where
  that is not switched on, creating one is refused with
  `409 BOT_OPERATOR_MODEL_REQUIRED`.
- The owner's own Polymarket US account is connected in HiveTrade **Settings**,
  with an API key the owner creates at Polymarket US and enters there
  themselves. That key never goes in `.env`, in chat or in the bot.
- The Hive's Amount per Call and Total budget are set, and the bot is allowed to
  trade (while creating the Hive, or later in Hive HQ). The money is in the
  owner's own Polymarket US account.

There is no mode check: the runner does not call `GET /api/bot/config` on this
path. HiveTrade checks every prerequisite when the signal arrives and answers a
skip code when one is missing.

`POST /api/bot/signal` with `{ signal, signature }`. The signal contains
`hiveId`, `venue: "polymarket_us"`, `polymarketUsSlug`, `side`, `signalStrength`
(always `100`), `limitPrice`, `execution: "hivetrade-v1"`, `nonce`, `issuedAt`,
and `intent: true`. No `stakeUsd`, no `conditionId`, no Kalshi field, no
`orderType`, `signedOrder` or `fillResult`: any of them is refused
(`400 PMUS_SIGNAL_MALFORMED`).

- `polymarketUsSlug` is the Polymarket US **market** slug (lower-case letters,
  digits and dashes), not the event slug. A `polymarket.us/event/<event>` page
  can hold many markets: `npm run find-market -- <polymarket.us link>` lists
  them, and `npm run find-market -- --us <slug>` checks one slug.
- `limitPrice` is the most the Captain order, and so every Member's copy, may pay
  per contract, in the traded side's own price space: a NO limit is a NO price,
  never 1 minus a YES price. Strictly between 0 and 1, at most 4 decimals. The
  example rounds your strategy's `maxPrice` down to the market's price step
  (`orderPriceMinTickSize`); HiveTrade also floors it onto that step.

The signed message is:

```text
HiveTrade bot signal pmus-v1
hive:<hiveId>
venue:polymarket_us
market:<polymarketUsSlug>
side:<yes|no>
signal:100
limitPrice:<limitPrice>
execution:hivetrade-v1
nonce:<nonce>
issuedAt:<issuedAt>
intent:true
```

A signal that sets the optional `positionDisclosure` field (`holds`, `intends`
or `none`; the example does not) signs one more line, `position:<value>`, right
before `nonce:`. `test/polymarket-us.test.mjs` pins these bytes, and their
signature, to the ones HiveTrade's own `botSignalMessage` builds.

Answers:

- `201 { accepted: true, id, marketId, venue: "polymarket_us", polymarketUsSlug,
  captainFill, captainFailure, fanout }`: the Call was made. An accepted Call is
  not a claim of a fill: check the Hive for the outcome.
- `200 { accepted: false, skipped: true, code }`: HiveTrade skipped the Call and
  wrote nothing. A skip does not use up the nonce, so the same signal may be sent
  again while it is fresh. Codes include:
  - `POLYMARKET_US_BOT_CAPTAIN_CREDENTIAL_UNAVAILABLE`: no usable Polymarket US
    key is connected for the Hive owner. `POLYMARKET_US_BOT_CAPTAIN_KEY_UNREADABLE`:
    HiveTrade could not read the stored key.
  - `BOT_OPERATOR_CONSENT_REQUIRED`: the bot is not allowed to trade for the
    current Amount per Call and Total budget. `BOT_AMOUNT_PER_CALL_UNAVAILABLE`:
    no usable Amount per Call. `BOT_TOTAL_BUDGET_REACHED`, `OPERATOR_CAPACITY_SHORT`,
    `OPERATOR_CAPACITY_UNAVAILABLE`: the Total budget, or the owner's cash outside
    every other budget, does not cover the Call.
  - `POLYMARKET_US_BOT_OPERATOR_REQUIRED`: the Hive has no owner account to trade
    from. `BOT_OPERATOR_INELIGIBLE`, `TRADING_PAUSED`, `HIVE_PAUSED`, `BOT_PAUSED`,
    `POLYMARKET_US_OPERATOR_GATE_UNAVAILABLE`: the owner's account or the Hive
    cannot trade right now.
  - `POLYMARKET_US_MARKET_NOT_FOUND`, `POLYMARKET_US_MARKET_CLOSED`,
    `POLYMARKET_US_MARKET_UNSUPPORTED`: the market slug is unknown, the market is
    closed, or its price step or contract size is one HiveTrade does not trade.
  - `POLYMARKET_US_BOT_PRICE_MOVED`: the side's live ask is above your
    `limitPrice`, or there is none. `POLYMARKET_US_BOT_AMOUNT_BUYS_NOTHING`: the
    Amount per Call buys less than one contract step at that price.
  - `POLYMARKET_US_EXCHANGE_PAUSED`: the exchange's weekly maintenance window
    (Thursday, 6:00 to 8:00 AM ET, from one minute before). `POLYMARKET_US_DISABLED`,
    `POLYMARKET_US_UNAVAILABLE`, `POLYMARKET_US_BOT_CAPTAIN_UNRESOLVED`: HiveTrade
    cannot trade on Polymarket US right now.

  Treat any other `code` the same way: nothing was placed for this signal.
- `409 CALL_ALREADY_OPEN` (with the open Call's `id`): the Hive already has an
  open Call on this market. `423 BOT_PAUSED`: the owner paused the bot. `401`: a
  stale, future-dated, replayed or badly signed signal. `400`: a malformed signal,
  or a Hive that is not a Polymarket US bot Hive. `409 HIVE_ARCHIVED`,
  `409 CAPTAIN_IDENTITY_REQUIRED` and the two named `503` answers: as on Polymarket.

A timeout is ambiguous: do not resend. HiveTrade may already have placed it. The
example keeps the journal entry unresolved, as on every other path.

**Market data** comes from the public gateway, `https://gateway.polymarket.us`,
with no key: `GET /v1/market/slug/<slug>` (`{ market }`),
`GET /v1/markets/<slug>/book` (`{ marketData: { bids, offers, state } }`) and
`GET /v1/events/slug/<event>` (`{ event: { markets } }`). Every price the
gateway returns is a YES price: the NO ask is 1 minus the best YES bid. Do not
read a market's `outcomes` or `outcomePrices`; their order is not fixed. The
gateway answers HTTP 429 to bursts (about seven reads in a second), so
`lib/polymarket-us.mjs` reads one request at a time, never in parallel, and
retries a 429 twice after a pause.

## Compatibility

Tests cover fixed wire vectors and example behavior. Integration code uses the
pinned official `@polymarket/clob-client-v2` SDK; no private package is imported.
See [Polymarket order status guidance](https://docs.polymarket.com/trading/manage-orders).
Do not silently change signing formats or upgrade trading SDKs without verifying
compatibility and the test suite.
