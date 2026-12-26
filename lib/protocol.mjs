// Public wire protocol only. No HiveTrade strategy code.
import { HttpError, SafeError } from './errors.mjs';
// Polymarket pm-op-v1: the bot signs the Call, HiveTrade places the Captain
// order in the Hive owner's own HiveTrade account. No order, no wallet, no fill.
export const PM_OP_EXECUTION = 'hivetrade-operator-v1';
// Polymarket US pmus-v1: the bot signs the Call, HiveTrade places the Captain
// order in the Hive owner's own Polymarket US account with the key they
// connected in HiveTrade Settings. No order, no venue key, no fill.
export const PMUS_SIGNAL_VERSION = 'pmus-v1';
// What this kit can sign, declared (inside the signed bytes) on the config read.
export const KIT_CAPABILITIES = ['pm-op-v1'];
// A Call carries no amount: the bot sends market, side and a price cap, and
// HiveTrade stakes the Amount per Call set on the Hive. A signal with no
// stakeUsd (and, on Kalshi, no kalshiContracts) signs no amount lines. Older
// bots that still send them sign the original bytes, which keep verifying.
export function signalMessage(s) {
  const amountLines = s.stakeUsd === undefined ? [] : [`stake:${s.stakeUsd}`];
  if (s.venue === 'kalshi') return [
    'HiveTrade bot signal kalshi-v2', `hive:${s.hiveId}`, 'venue:kalshi',
    `ticker:${s.kalshiTicker}`, `side:${s.side}`, `signal:${s.signalStrength}`,
    ...(s.stakeUsd === undefined && s.kalshiContracts === undefined ? [] : [`stake:${s.stakeUsd}`, `contracts:${s.kalshiContracts}`]),
    `priceCents:${s.kalshiPriceCents}`,
    'execution:hivetrade-v1', `nonce:${s.nonce}`, `issuedAt:${s.issuedAt}`, 'intent:true',
  ].join('\n');
  // Polymarket US pmus-v1: no amount line; the market is its Polymarket US
  // market slug and limitPrice is a price in the traded side's own space.
  if (s.venue === 'polymarket_us') return [
    `HiveTrade bot signal ${PMUS_SIGNAL_VERSION}`, `hive:${s.hiveId}`, 'venue:polymarket_us',
    `market:${s.polymarketUsSlug}`, `side:${s.side}`, `signal:${s.signalStrength}`,
    `limitPrice:${s.limitPrice}`, 'execution:hivetrade-v1',
    `nonce:${s.nonce}`, `issuedAt:${s.issuedAt}`, 'intent:true',
  ].join('\n');
  if (s.execution === PM_OP_EXECUTION) return [
    'HiveTrade bot signal pm-op-v1', `hive:${s.hiveId}`, 'venue:polymarket',
    `condition:${s.conditionId}`, `side:${s.side}`, `signal:${s.signalStrength}`,
    ...amountLines, `limitPrice:${s.limitPrice}`, `execution:${PM_OP_EXECUTION}`,
    `nonce:${s.nonce}`, `issuedAt:${s.issuedAt}`, 'intent:true',
  ].join('\n');
  // RETIRED: older self-managed Polymarket bots (POLYMARKET_LEGACY_SELF_MANAGED=true).
  // The API refuses this signal.
  return ['HiveTrade bot signal v1', `hive:${s.hiveId}`, `condition:${s.conditionId}`,
    `side:${s.side}`, `signal:${s.signalStrength}`, `stake:${s.stakeUsd}`,
    'order:marketable', `nonce:${s.nonce}`, `issuedAt:${s.issuedAt}`, 'intent:true',
  ].join('\n');
}
// The signed config read. With capabilities, the list is part of the signed bytes.
export function configMessage(issuedAt, capabilities = []) {
  return capabilities.length
    ? `hivetrade:bot-config:${issuedAt}:capabilities:${capabilities.join(',')}`
    : `hivetrade:bot-config:${issuedAt}`;
}
// A Close: the standard Captain Close text, signed with the key the bot signs
// its Calls with. It names no Call ID: it closes the Hive's Calls on that market
// and side, for the Captain and the Members. `market` is the Kalshi ticker, or
// the Polymarket condition ID in lower case. docs/protocol.md, "Closing a Call".
const CLOSE_MARKET_LINE = { kalshi: 'ticker', polymarket: 'condition' };
export function closeMessage(c) {
  return ['HiveTrade Captain Close v1', `hive:${c.hiveId}`, `venue:${c.venue}`,
    `${CLOSE_MARKET_LINE[c.venue]}:${c.market}`, `side:${c.side}`,
    `nonce:${c.nonce}`, `issuedAt:${c.issuedAt}`].join('\n');
}
// A pm-op-v1 limit price: strictly between 0 and 1, at most 4 decimals.
export function isLimitPrice(p) {
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0 || p >= 1) return false;
  return Math.abs(p * 1e4 - Math.round(p * 1e4)) < 1e-6;
}
export function fillMessage(f) {
  const r = f.fillResult;
  const num = n => typeof n === 'number' && Number.isFinite(n) ? String(n) : '';
  return ['HiveTrade bot fill v1', `hive:${f.hiveId}`, `market:${f.marketId}`,
    `filled:${r.filled ? 'true' : 'false'}`, `order:${r.orderID ?? ''}`,
    `filledUsd:${num(r.filledUsd)}`, `shares:${num(r.sizeShares)}`,
    `nonce:${f.nonce}`, `issuedAt:${f.issuedAt}`].join('\n');
}
export function walletMessage({ hiveId, walletAddress, issuedAt }) {
  return `hivetrade:bot-register-wallet:${hiveId}:${walletAddress.toLowerCase()}:${issuedAt}`;
}
// HiveTrade names a refusal in `code`. These two have no `code` and are named in
// `error`, which can otherwise be any text and is never kept.
const NAMED_IN_ERROR = ['bot_signer_lookup_unavailable', 'bot_pause_lookup_unavailable'];
function refusalCode(body) {
  if (body?.code === undefined) return NAMED_IN_ERROR.includes(body?.error) ? body.error : null;
  return /^[A-Z][A-Z0-9_]{2,63}$/.test(body.code) ? body.code : null;
}
export async function jsonRequest(url, payload) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(30000),
    ...(payload === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  });
  // Do not log raw response bodies: gateways and SDKs can include credentials.
  // The host, the status and HiveTrade's own error code are public facts; the
  // path, the query and the rest of the body are not printed.
  if (!response.ok) {
    const code = await response.json().then(refusalCode, () => null);
    const seconds = response.headers.get('retry-after') ?? '';
    throw new HttpError(`${new URL(url).host} answered HTTP ${response.status}${code ? ` (${code})` : ''}.`, { status: response.status, code,
      retryAfterMs: /^[0-9]{1,4}$/.test(seconds) ? Number(seconds) * 1000 : null });
  }
  return response.json();
}

export async function registerWallet({ account, api, hiveId, walletAddress, request = jsonRequest }) {
  const registration = { hiveId, walletAddress, issuedAt: Date.now() };
  const signature = await account.signMessage({ message: walletMessage(registration) });
  return request(`${api}/api/admin/bot/register-wallet`, { ...registration, signature });
}

// Signed GET /api/bot/config: which mode the bot's Hive runs. It declares the
// kit's capabilities; a Hive moves to `operator` only after its bot declared
// pm-op-v1. Answers { hiveId, venue, pmCaptainExecution, signalVersion }.
export async function readBotConfig({ account, api, capabilities = KIT_CAPABILITIES, fetchImpl = fetch }) {
  const issuedAt = Date.now();
  const signature = await account.signMessage({ message: configMessage(issuedAt, capabilities) });
  const response = await fetchImpl(`${api}/api/bot/config`, {
    redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { 'x-bot-signature': signature, 'x-bot-issued-at': String(issuedAt),
      ...(capabilities.length ? { 'x-bot-capabilities': capabilities.join(',') } : {}) },
  });
  if (!response.ok) throw new SafeError(`${new URL(api).host} answered HTTP ${response.status} to the bot's mode check.`);
  return response.json();
}
