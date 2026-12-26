import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { signalMessage, closeMessage, fillMessage, PM_OP_EXECUTION } from './protocol.mjs';
import { AlreadyCalled, HttpError, RateLimited, SafeError, Unresolved } from './errors.mjs';

// ── The journal: one file, written under a lock, that remembers every attempt ──

export const journalKey = (cfg, venue, market) => `${cfg.api}:${cfg.hiveId}:${venue}:${market}`;
export function readJournal(cfg) {
  let records = [];
  try { records = JSON.parse(readFileSync(join(cfg.stateDir, 'journal.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!Array.isArray(records)) throw new SafeError('Invalid journal');
  return records;
}
// Runs `fn(records, save)` holding the single-process lock. A crash leaves the
// lock behind for manual review.
export async function withJournal(cfg, fn) {
  mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 });
  const lock = join(cfg.stateDir, 'runner.lock');
  try { mkdirSync(lock); } // Atomic.
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw new SafeError('The journal is locked (EEXIST), so nothing was sent. Send one Call at a time.');
  }
  try {
    const file = join(cfg.stateDir, 'journal.json');
    const records = readJournal(cfg);
    const save = () => { writeFileSync(`${file}.tmp`, JSON.stringify(records, null, 2), { mode: 0o600, flush: true }); renameSync(`${file}.tmp`, file); };
    return await fn(records, save);
  } finally { rmdirSync(lock); }
}

// ── What HiveTrade answered ────────────────────────────────────────────────────

// Calls HiveTrade executes: the bot signs, and never places an order or reports
// a fill. Everything except the retired self-managed Polymarket flow.
const hiveTradeExecutes = s => s?.venue === 'kalshi' || s?.venue === 'polymarket_us' || s?.execution === PM_OP_EXECUTION;

// Reads an answer to a Call that HiveTrade executes:
// - { skipped, code }: HiveTrade says it placed nothing for this signal.
// - { marketId, accepted }: the Call was made. This is not a claim of a fill.
//   `filled: true` is added only when the answer confirms one. An account in a
//   vault never confirms it here, so a missing fill is not an error.
// - null: contradictory or unknown. Someone has to look.
export function readReply(signal, reply) {
  if (reply === null || typeof reply !== 'object') return null;
  const id = reply.marketId ?? reply.id;
  const marketId = Number.isSafeInteger(id) && id > 0 ? id : null;
  if (reply.skipped !== undefined && reply.skipped !== false) {
    const clear = reply.skipped === true && reply.accepted === false && typeof reply.code === 'string' && reply.code !== '' && reply.captainFill == null;
    return clear ? { skipped: true, code: reply.code, ...(marketId ? { marketId } : {}) } : null;
  }
  if (marketId === null || reply.accepted === false) return null;
  if (signal.venue === 'kalshi' && (reply.accepted !== true || reply.venue !== 'kalshi')) return null;
  return { marketId, accepted: true, ...(reply.captainFill?.filled === true ? { filled: true } : {}), ...(reply.captain ? { captain: reply.captain } : {}) };
}

// HTTP refusals that HiveTrade sends before it places anything (docs/protocol.md).
// Any other error, a timeout included, is unclear: the Call may have been made.
const RATE_LIMITED = 'BOT_SIGNAL_RATE_LIMITED';
const NOTHING_PLACED = {
  [RATE_LIMITED]: 429, CALL_ALREADY_OPEN: 409, KALSHI_BOT_TICKER_UNSUPPORTED: 400,
  VAULT_MARKET_NOT_TRADED: 409, BOT_PAUSED: 423, HIVE_ARCHIVED: 409, CAPTAIN_IDENTITY_REQUIRED: 409,
  bot_signer_lookup_unavailable: 503, bot_pause_lookup_unavailable: 503,
};
// A bot that watches many markets collects skips. They protect nothing once they
// are answered, so only the newest are kept.
const KEPT_SKIPS = 500;
function dropOldSkips(records) {
  const skips = records.filter(placedNothing);
  const old = new Set(skips.slice(0, Math.max(0, skips.length - KEPT_SKIPS)));
  if (old.size) records.splice(0, records.length, ...records.filter(r => !old.has(r)));
}
const refusedCleanly = e => e instanceof HttpError && e.code !== null && NOTHING_PLACED[e.code] === e.status;

const isClose = r => r?.kind === 'close';
// An attempt is resolved when its outcome is known. The saved answer decides, so
// a journal an older version stopped on becomes usable again by itself.
const isResolved = r => r?.status === 'complete' || isClose(r)
  || (hiveTradeExecutes(r?.signal) && readReply(r.signal, r.reply) !== null);
const placedNothing = r => r?.refusal !== undefined
  || (hiveTradeExecutes(r?.signal) && readReply(r.signal, r.reply)?.skipped === true);
// This bot's Call on a market that it has not closed since, or undefined.
export function openAttempt(records, key) {
  const mine = records.filter(r => r?.key === key && !placedNothing(r));
  const call = mine.findLast(r => !isClose(r));
  const closed = call && mine.slice(mine.indexOf(call) + 1).some(r => isClose(r) && r.outcome === 'closed' && r.side === call.signal?.side);
  return closed ? undefined : call;
}

// ── One Call ───────────────────────────────────────────────────────────────────

// `market` is the name the bot's owner uses for it (a ticker or a slug).
export async function execute({ cfg, account, signal, submitOrder, request, market, now = Date.now }) {
  return withJournal(cfg, async (records, save) => {
    const stuck = records.find(r => !isResolved(r));
    if (stuck) throw new Unresolved(`Unresolved prior attempt on ${stuck.market ?? stuck.key ?? 'a market'}: the Call may have been made. Nothing more is sent until you have checked it and reconciled the journal (docs/recovery.md).`);
    const retryAt = Math.max(0, ...records.map(r => r.refusal?.retryAt ?? 0));
    if (retryAt > now()) throw new RateLimited(`HiveTrade takes 60 signals a minute from one Hive, and that limit is reached. Nothing was sent. Decide again after ${new Date(retryAt).toISOString()}.`, retryAt);
    const key = journalKey(cfg, signal.venue, signal.conditionId ?? signal.kalshiTicker ?? signal.polymarketUsSlug);
    if (openAttempt(records, key)) throw new AlreadyCalled('This market was already attempted; not submitting again');
    const record = { key, ...(market ? { market } : {}), signal, status: 'submitting', startedAt: new Date(now()).toISOString() };
    dropOldSkips(records);
    records.push(record);
    save(); // Durable before the first request: never blindly repeat on timeout.
    const signature = await account.signMessage({ message: signalMessage(signal) });
    let reply;
    try { reply = await request(`${cfg.api}/api/bot/signal`, { signal, signature }); }
    catch (error) {
      if (!hiveTradeExecutes(signal)) throw error;
      if (!refusedCleanly(error)) throw new Unresolved(`${error instanceof SafeError ? error.message : 'HiveTrade did not answer.'} The Call may have been made. Do not send it again: check the Hive first (docs/recovery.md).`);
      record.status = 'complete';
      record.refusal = { status: error.status, code: error.code, ...(error.code === RATE_LIMITED ? { retryAt: now() + Math.max(1000, error.retryAfterMs ?? 60_000) } : {}) };
      save();
      return { skipped: true, code: error.code, ...(record.refusal.retryAt ? { retryAt: new Date(record.refusal.retryAt).toISOString() } : {}) };
    }
    record.reply = reply; save();
    if (hiveTradeExecutes(signal)) {
      const outcome = readReply(signal, reply);
      if (outcome === null) throw new Unresolved('Unrecognized signal response: the Call may have been made. Do not send it again and do not place an order yourself: check the Hive first (docs/recovery.md).');
      record.status = 'complete'; save();
      return outcome;
    }
    // RETIRED: the self-managed Polymarket flow. The API refuses its signals.
    const marketId = reply.id ?? reply.marketId;
    if (!Number.isSafeInteger(marketId) || marketId <= 0) throw new SafeError('Unrecognized signal response; inspect journal');
    if (reply.go === false) { record.status = 'complete'; save(); return { marketId, skipped: true }; }
    if (reply.go !== true) throw new SafeError('Missing explicit go:true; no local order sent');
    record.status = 'placing-order'; save();
    const fillResult = await submitOrder();
    record.fillResult = fillResult; record.status = 'reporting-fill'; save();
    const fill = { hiveId: cfg.hiveId, marketId, fillResult, nonce: randomUUID(), issuedAt: Date.now() };
    const fillSignature = await account.signMessage({ message: fillMessage(fill) });
    record.fill = fill; save();
    await request(`${cfg.api}/api/bot/signal/${marketId}/fill`, { fill, signature: fillSignature });
    record.status = 'complete'; save();
    return { marketId, filled: true };
  });
}

// ── One Close ──────────────────────────────────────────────────────────────────

// On Polymarket, HiveTrade records what an account in a vault bought some time
// after the Call. Until a Call is this old, "nothing to sell" may only mean "not
// recorded yet", so the Call stays open here and your code closes it again.
const RECORDED_AFTER_MS = 60 * 60_000;
const NOTHING_RECORDED = ['BOT_CLOSE_NO_CALL', 'PM_EXIT_NO_LIVE_LEG'];
// Reads the answer to a Close:
// - { closed: true }: it sold, and nothing is left to sell.
// - { closed: true, unsure: true }: HiveTrade shows nothing to sell (see above).
// - { closed: false, code }: some of it is still held, or it is not known.
export function readCloseReply(venue, reply) {
  const copiesLeft = reply?.vaultCopiesNotSold > 0 ? reply.vaultCopiesNotSold : 0;
  if (reply?.ok === true && copiesLeft === 0 && !reply.exchangePaused) {
    // On Polymarket this can be about an earlier Call on the same market.
    if (reply.alreadyClosed === true) return { closed: true, ...(venue === 'polymarket' ? { unsure: true } : {}) };
    // An answer that lists no sale proves none: the next Close settles it.
    if (venue === 'polymarket' ? reply.captain?.verdict === 'filled' && reply.captain.legs?.length > 0 : reply.failed === 0 && reply.closed > 0) return { closed: true };
  }
  const code = [reply?.code, reply?.exchangePaused?.code].find(c => typeof c === 'string');
  return { closed: false, code: code ?? 'NOT_ALL_SOLD', ...(copiesLeft ? { copiesLeft } : {}) };
}

// Sends one signed Close and saves its answer. A Close only sells, so an earlier
// Call with an unknown outcome does not hold it back. `id` is the market as the
// Close names it: a Kalshi ticker, or a Polymarket condition ID in lower case.
export async function executeClose({ cfg, account, key, market, venue, id, side, request, now = Date.now }) {
  return withJournal(cfg, async (records, save) => {
    const call = openAttempt(records, key);
    const tooNew = call?.signal?.side === side && now() - Date.parse(call.startedAt) < RECORDED_AFTER_MS;
    const close = { hiveId: cfg.hiveId, venue, market: id, side, nonce: randomUUID(), issuedAt: now() };
    const record = { key, kind: 'close', market, side, close, status: 'submitting', startedAt: new Date(now()).toISOString() };
    records.push(record); save();
    const message = closeMessage(close);
    const signature = await account.signMessage({ message });
    let result;
    try { result = readCloseReply(venue, await request(`${cfg.api}/api/bot/exit`, { captainCloseProof: { message, signature } })); }
    catch (error) {
      if (!(error instanceof HttpError)) result = { closed: false, code: 'NO_ANSWER' };
      else if (NOTHING_RECORDED.includes(error.code)) result = { closed: true, unsure: true, code: error.code };
      // The market is over: HiveTrade settles what is held, and nothing can be sold.
      else if (error.code === 'PM_EXIT_MARKET_NOT_OPEN') result = { closed: true, code: error.code };
      else result = { closed: false, code: error.code ?? `HTTP_${error.status}` };
    }
    const { unsure, ...answer } = result;
    // For a Call this bot did not make, its age is unknown too: say so.
    const ours = records.some(r => r?.key === key && !isClose(r) && !placedNothing(r) && r.signal?.side === side);
    if (unsure && (tooNew || !ours)) result = { closed: false, code: tooNew ? 'NOT_RECORDED_YET' : 'NOT_KNOWN' };
    else result = answer;
    record.status = 'complete'; record.outcome = result.closed ? 'closed' : 'not-closed';
    if (result.code) record.code = result.code;
    save();
    return result;
  });
}
