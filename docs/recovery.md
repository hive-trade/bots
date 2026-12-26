# Verify and recover

## Before a live attempt

Run `npm run check` and `npm test`. Preview the exact market using dry-run mode.
Confirm the selected venue, signer registration, Hive ID, account/wallet, price
limit, and the Hive's Amount per Call and Total budget (in Hive HQ). Dry runs do not authenticate or place trades.

## After a live attempt

`state/journal.json` records each attempt before its first signal submission.
It contains no private key. Keep it private because it records trading activity.
Compare the returned market ID with the Hive Call and actual venue order/fill.
Do not equate `accepted` or an order ID with a completed fill.

The kit never sends a second Call on a market while the first is open, and refuses
ALL new Calls while it is not known whether an earlier one was made. Do not delete
the state directory to get around this. A Call HiveTrade skipped (`skipped: true`) or
refused with `BOT_SIGNAL_RATE_LIMITED`, `CALL_ALREADY_OPEN`,
`KALSHI_BOT_TICKER_UNSUPPORTED`, `VAULT_MARKET_NOT_TRADED`, `BOT_PAUSED`,
`HIVE_ARCHIVED`, `CAPTAIN_IDENTITY_REQUIRED`, `bot_signer_lookup_unavailable` or
`bot_pause_lookup_unavailable` placed nothing: it is saved with its code and blocks
nothing. Any other refusal stops new Calls until you have looked. A Close is never
held back. The kit also takes an atomic `runner.lock` directory to reject a
second concurrent process. A process crash can leave the lock behind.

### The Hive's Captain has to verify their identity

`CAPTAIN_IDENTITY_REQUIRED` means HiveTrade takes no new Call on this Hive until its
Captain has verified their identity in HiveTrade. Nothing was placed, and every
market gets the same answer until then.

### HTTP 503

`bot_signer_lookup_unavailable` and `bot_pause_lookup_unavailable` mean HiveTrade
could not check the bot's signing address, or whether the bot is paused. It refused
the Call before placing anything, and your code can decide again later. Any other
503 is treated like a timeout, below.

### HTTP 429

`BOT_SIGNAL_RATE_LIMITED` means nothing was placed. The kit saves when the wait ends
(`retryAt`), sends nothing before then, even after a restart, and never sends the
Call again by itself: your code decides again. A 429 without that code is not
HiveTrade's own limit, so it is treated like a timeout, below.
See [the API limit](protocol.md#signal-rate-limit).

### Intent submission timed out

The server may have accepted the signal and started orders. Check the Hive and
venue before any retry. Do not send a new nonce or a compensating order.

### Polymarket Call accepted or timed out (new bots)

HiveTrade places the order in your own HiveTrade account. An accepted Call is
not a fill: check the Hive and your HiveTrade account. After a timeout,
HiveTrade may already have placed it; do not resend, and never place an order
yourself.

### An old journal entry from a self-managed Polymarket bot

HiveTrade no longer accepts that flow or its fill reports. Compare the order and
fills in the bot's own wallet with the Hive's position. Do not place another
order. Keep the journal, the market ID and any order ID.

### Stopped by a Kalshi skip or a missing fill in an older copy

Copies from before 25 December 2026 stopped on a Kalshi Call that HiveTrade skipped,
and on one it accepted without reporting a fill. Update the kit and keep the
journal: the saved answer is read again, and entries that are clear stop blocking.

### Kalshi accepted without a reported fill

The Call was made. HiveTrade owns the order and keeps buying for up to a minute
inside the Call's price band, and it never reports a fill here when your Kalshi
account is in a vault. Other markets go on. Check the Hive and your Kalshi account
for the outcome, and never place an order yourself to make up for it.

### A Close did not sell everything

`closeCall` answers `{ closed: false, code }` while some of the Call is still held:
no buyer, the exchange paused, or Members' copies left to sell (`copiesLeft`). Close
again after a pause; each Close is a new signed message. `NOT_RECORDED_YET` means
HiveTrade shows no purchase for a Call less than an hour old. That does not prove your
account bought nothing, so keep closing. `NOT_KNOWN` means HiveTrade shows nothing to
sell for a Call this bot did not make: check the Hive. After `NO_ANSWER`, check the Hive before you
close again. The market takes no new Call from this kit until a Close
answers `{ closed: true }`.

### Start again after an unknown outcome

The kit cannot tell whether that Call was made, so a person has to look.

1. Stop your program.
2. Open your Hive in HiveTrade and your account on the exchange. Was the Call made,
   and did it buy anything?
3. Copy `state/journal.json` somewhere safe. Never delete the original.
4. In `state/journal.json`, find the entry for that market whose `status` is not
   `"complete"`. Change it to `"complete"` and add a line such as
   `"note": "checked on 25 December: the Call was made"`. Change nothing else.
5. Start your program again.

The market still counts as called. If the Call was never made, `closeCall` on that
market frees it (Polymarket and Kalshi). For the first hour after the Call it answers
`NOT_RECORDED_YET`, so close again later. On Polymarket US a market stays called.

If `state/runner.lock` is left over from a crash, remove it only after making sure no
other run is going. Restore the same journal volume after deployments. Two volumes for
one bot are not safe.

## Scope of verification

Automated tests use local fixtures and never place trades. A successful build or
dry run does not validate a user's funding, eligibility, permissions or live fills.
Live verification is a separate user decision involving real funds.
