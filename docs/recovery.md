# Verify and recover

## Before a live attempt

Read the [compatibility notice](../README.md#compatibility-reviewed-20-december-2026).
The old `requestExit` helper is not a working exit path on the current API.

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

The starter shows the HTTP status but omits the API code and `Retry-After`.
If signal submission began, the journal can remain unresolved even after
the wait. Pause scheduled runs. Keep the journal, check the Hive and venue,
and get help reconciling any unresolved entry. Never clear it or resend based
only on the HTTP status. See [the API limit](protocol.md#signal-rate-limit).

### Intent submission timed out

The server may have accepted the signal and started orders. Check the Hive and
venue before any retry. Do not send a new nonce or a compensating order.

### Polymarket Call accepted or timed out (new bots)

HiveTrade places the order in your own HiveTrade account. An accepted Call is
not a fill: check the Hive and your HiveTrade account. After a timeout,
HiveTrade may already have placed it; do not resend, and never place an order
yourself.

### Polymarket order uncertain (legacy self-managed bots)

Inspect the actual account's orders and fills using the venue's supported tools.
A delayed/live order, rejected request or network failure is not enough evidence
to report a fill or no-fill. Do not fire another Captain order. Preserve the
journal, exact market ID and any returned order ID for support.

### An old fill report timed out

The retired route no longer accepts fill reports. Keep the journal and
compare the original order and fills with the Hive position. Ask support
about any discrepancy. Do not retry the report or repeat the trade.

### Kalshi skipped with no market ID

The starter can save a response with `accepted: false`, `skipped: true` and
a reason code, then stop with “Unrecognized signal response” because it
expected a market ID. Pause the schedule. Keep the journal and compare the
saved reply with the Hive and venue. Ask for help reconciling any outstanding
entry. Do not clear the journal or resend the signal.

### Kalshi accepted but fill not confirmed

HiveTrade owns the order and reconciliation. Its one-minute buying window can
continue eligible Captain and Member orders inside the Call's original band.
That is not permission to resend an uncertain signal. Check the returned Captain
outcome, Hive Call and connected Kalshi account, including later fills. Do not submit a local order or use Polymarket's
fill endpoint to resolve it.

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
