import { existsSync } from 'node:fs';
import { join } from 'node:path';
// An error whose message the kit wrote itself and that holds no secret: it
// names a setting or a public fact. Only these are printed. Every other error
// is hidden, because SDK and gateway errors can carry credentials.
export class SafeError extends Error {}
// An HTTP refusal, with the two facts a caller may act on: HiveTrade's own
// error code (a short name it documents, nothing else of the body is kept) and
// how long it asks to wait.
export class HttpError extends SafeError {
  constructor(message, { status, code = null, retryAfterMs = null }) {
    super(message);
    this.status = status; this.code = code; this.retryAfterMs = retryAfterMs;
  }
}
// It is not known whether an earlier Call was made. Nothing more is sent until a
// person has checked (docs/recovery.md).
export class Unresolved extends SafeError {}
// This market is over: take it off your list.
export class MarketClosed extends SafeError {}
// The market already has this bot's Call, and the bot has not closed it.
export class AlreadyCalled extends SafeError {}
// HiveTrade's per-Hive signal limit is reached. Nothing was sent.
export class RateLimited extends SafeError {
  constructor(message, retryAt) { super(message); this.retryAt = retryAt; }
}
const KEY_LIKE = /0x[0-9a-fA-F]{64}/g;
const redact = text => String(text).replace(KEY_LIKE, '[hidden]');
// One line for the terminal. Mentions the journal or lock only when they
// exist, so a first dry run never talks about trades that were never sent.
export function stopMessage(stage, error, { stateDir = './state', strategyStage = false } = {}) {
  const parts = [`Stopped during ${stage}.`];
  if (error instanceof SafeError) parts.push(redact(error.message));
  else if (strategyStage && error instanceof Error) parts.push(`Your strategy threw an error: ${redact(error.message).slice(0, 300)}`);
  else parts.push('Details are hidden because they can contain credentials.');
  if (existsSync(join(stateDir, 'runner.lock'))) parts.push(`${join(stateDir, 'runner.lock')} exists: another run is in progress, or a run stopped without cleaning up. Make sure no run is going and reconcile any trade before removing it (docs/recovery.md).`);
  else if (existsSync(join(stateDir, 'journal.json'))) parts.push(`If a trade may have been sent, reconcile ${join(stateDir, 'journal.json')} with the venue before restarting (docs/recovery.md).`);
  return parts.join(' ');
}
