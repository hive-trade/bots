# Verify and recover

## Before a live attempt

This kit cannot close a Call: see [Compatibility](../README.md#compatibility).

Run `npm run check` and `npm test`. Preview the exact market using dry-run mode.
Confirm the selected venue, signer registration, Hive ID, account/wallet, price
limit, and the Hive's Amount per Call and Total budget (in Hive HQ). Dry runs do not authenticate or place trades.

## After a live attempt

`state/journal.json` records each attempt before its first signal submission.
It contains no private key. Keep it private because it records trading activity.
Compare the returned market ID with the Hive Call and actual venue order/fill.
Do not equate `accepted` or an order ID with a completed fill.

The runner refuses a market it previously attempted and refuses ALL new live
attempts while any journal entry is unresolved. Do not delete the state directory
to get around this. It also takes an atomic `runner.lock` directory to reject a
second concurrent process. A process crash can leave the lock behind.

### HTTP 429

The starter prints only the HTTP status, and the journal entry can stay
unresolved. Pause scheduled runs and keep the journal. Check the Hive and the
venue, then follow [Clearing a resolved incident](#clearing-a-resolved-incident).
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

### Kalshi skipped with no market ID

HiveTrade can skip a Kalshi Call and answer with a reason code but no market ID.
The starter then stops with "Unrecognized signal response" and refuses new live
runs. HiveTrade placed nothing for that signal. Pause scheduled runs, read the
code in the saved reply ([codes](protocol.md#kalshi)) and check that the Hive
shows no new Call. Then follow
[Clearing a resolved incident](#clearing-a-resolved-incident).

### Kalshi accepted but fill not confirmed

HiveTrade owns the order and reconciliation. Its one-minute buying window can
continue eligible Captain and Member orders inside the Call's original band.
That is not permission to resend an uncertain signal. Check the returned Captain
outcome, Hive Call and connected Kalshi account, including later fills. Do not
submit a local order to resolve it.

### Clearing a resolved incident

Only after checking both HiveTrade and the venue, back up the journal and record
what actually happened. A qualified operator can mark that entry `complete` with
a reconciliation note. Keep its market key to prevent duplicate submissions.
Remove a stale lock only after confirming no other process is running. Restore
the same journal volume after deployments. Multiple independent volumes are not safe.

## Scope of verification

Automated tests use local fixtures and never place trades. A successful build or
dry run does not validate a user's funding, eligibility, permissions or live fills.
Live verification is a separate user decision involving real funds.
