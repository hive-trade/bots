// Sending and closing Calls on many markets: lib/calls.mjs, the journal rules in
// lib/run.mjs, npm run call and the many-markets example. Every request is a
// local stub and every journal is a temporary folder: nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recoverMessageAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createBot } from '../lib/calls.mjs';
import { closeMessage, jsonRequest, signalMessage } from '../lib/protocol.mjs';
import { execute, readCloseReply } from '../lib/run.mjs';
import { MarketClosed, HttpError, Unresolved } from '../lib/errors.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// Public deterministic test key, never funded or used on a network.
const KEY = `0x${'01'.repeat(32)}`;
const account = privateKeyToAccount(KEY);
const folder = t => { const dir = mkdtempSync(join(tmpdir(), 'hivetrade-calls-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const journal = dir => JSON.parse(readFileSync(join(dir, 'journal.json'), 'utf8'));
const A = 'KXNFLGAME-A', B = 'KXNFLGAME-B';
const call = ticker => ({ hiveId: 42, venue: 'kalshi', kalshiTicker: ticker, side: 'yes', signalStrength: 100, kalshiPriceCents: 55, execution: 'hivetrade-v1', nonce: 'n', issuedAt: 1789480000000, intent: true });
const made = id => ({ accepted: true, id, marketId: id, venue: 'kalshi' });
const runner = (t, stateDir = folder(t)) => (ticker, answer, more = {}) => execute({ cfg: { stateDir, api: 'https://api.hivetrade.com', hiveId: 42 }, account, signal: call(ticker),
  request: async () => { const a = typeof answer === 'function' ? answer() : answer; if (a instanceof Error) throw a; return a; }, ...more });
const refused = (status, code, retryAfterMs = null) => new HttpError('refused', { status, code, retryAfterMs });

test('a skipped Kalshi Call blocks neither another market nor a later decision on the same one', async t => {
  const dir = folder(t); const send = runner(t, dir);
  assert.deepEqual(await send(A, { accepted: false, skipped: true, code: 'KALSHI_BOT_PRICE_MOVED' }), { skipped: true, code: 'KALSHI_BOT_PRICE_MOVED' });
  assert.equal(journal(dir)[0].reply.code, 'KALSHI_BOT_PRICE_MOVED');
  assert.deepEqual(await send(B, made(7)), { marketId: 7, accepted: true });
  assert.deepEqual(await send(A, made(8)), { marketId: 8, accepted: true });
  await assert.rejects(send(A, () => assert.fail('never twice')), /already attempted/);
});

test('a journal an older version stopped on with a clean skip works again by itself', async t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'journal.json'), JSON.stringify([{ key: `https://api.hivetrade.com:42:kalshi:${A}`, signal: call(A), status: 'submitting', reply: { accepted: false, skipped: true, code: 'KALSHI_BOT_OPERATOR_REQUIRED' } }]));
  assert.deepEqual(await runner(t, dir)(B, made(7)), { marketId: 7, accepted: true });
});

test('contradictory or malformed answers and timeouts still stop every market', async t => {
  const skip = { accepted: false, skipped: true, code: 'KALSHI_UNAVAILABLE' };
  for (const answer of [{ ...skip, accepted: true }, { ...skip, code: undefined }, { ...skip, code: 7 }, { ...skip, skipped: 'yes' }, { ...skip, captainFill: { filled: true } }, { accepted: false }, { accepted: false, id: 9, venue: 'kalshi' },
    { id: 9 }, { ...made(9), venue: 'polymarket' }, { ...made(0) }, { ...made('9') }, {}, [], null, 'ok', new Error('timeout'), refused(502, null), refused(500, 'INTERNAL')]) {
    const send = runner(t);
    await assert.rejects(send(A, answer), error => error instanceof Unresolved && /may have been made/.test(error.message), JSON.stringify(answer));
    await assert.rejects(send(B, () => assert.fail('nothing is sent until someone has checked')), Unresolved);
  }
});

test('the per-Hive rate limit is remembered across restarts, and nothing is sent again by itself', async t => {
  const dir = folder(t); let clock = 1_000_000; let requests = 0;
  const send = (ticker, answer) => runner(t, dir)(ticker, () => { requests++; return answer; }, { now: () => clock });
  assert.deepEqual(await send(A, refused(429, 'BOT_SIGNAL_RATE_LIMITED', 20_000)), { skipped: true, code: 'BOT_SIGNAL_RATE_LIMITED', retryAt: new Date(1_020_000).toISOString() });
  clock += 19_000;
  await assert.rejects(send(B, made(7)), /Nothing was sent\. Decide again after 1970-01-01T00:17:00\.000Z/);
  assert.equal(requests, 1, 'no request during the wait');
  clock += 1_000;
  assert.deepEqual(await send(A, made(8)), { marketId: 8, accepted: true });
  assert.equal(requests, 2);
  // Without a usable Retry-After, the wait is one minute.
  assert.equal((await send(B, refused(429, 'BOT_SIGNAL_RATE_LIMITED'))).retryAt, new Date(clock + 60_000).toISOString());
});

test('a 429 or another refusal without its documented code and status stays unknown', async t => {
  for (const error of [refused(429, null, 20_000), refused(429, 'TOO_MANY_REQUESTS'), refused(503, 'BOT_SIGNAL_RATE_LIMITED'), refused(400, 'CALL_ALREADY_OPEN'), refused(401, null),
    refused(503, 'CAPTAIN_IDENTITY_REQUIRED'), refused(500, 'bot_pause_lookup_unavailable'), refused(503, null)]) {
    const send = runner(t);
    await assert.rejects(send(A, error), Unresolved);
    await assert.rejects(send(B, () => assert.fail('no request')), Unresolved);
  }
});

test('documented refusals place nothing and block nothing', async t => {
  for (const [status, code] of [[409, 'CALL_ALREADY_OPEN'], [400, 'KALSHI_BOT_TICKER_UNSUPPORTED'], [409, 'VAULT_MARKET_NOT_TRADED'], [423, 'BOT_PAUSED'], [409, 'HIVE_ARCHIVED'],
    [409, 'CAPTAIN_IDENTITY_REQUIRED'], [503, 'bot_signer_lookup_unavailable'], [503, 'bot_pause_lookup_unavailable']]) {
    const send = runner(t);
    assert.deepEqual(await send(A, refused(status, code)), { skipped: true, code });
    assert.deepEqual(await send(B, made(7)), { marketId: 7, accepted: true });
  }
});

test('the two refusals HiveTrade names in `error` place nothing; any other 503 stays unknown', async t => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const send = (dir, ticker, status, body) => {
    globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
    return runner(t, dir)(ticker, null, { request: jsonRequest });
  };
  for (const code of ['bot_signer_lookup_unavailable', 'bot_pause_lookup_unavailable']) {
    const dir = folder(t);
    assert.deepEqual(await send(dir, A, 503, { error: code }), { skipped: true, code });
    assert.deepEqual(journal(dir)[0].refusal, { status: 503, code });
    assert.deepEqual(await send(dir, B, 200, made(7)), { marketId: 7, accepted: true });
    assert.deepEqual(await send(dir, A, 200, made(8)), { marketId: 8, accepted: true }, 'your code may decide again on the same market');
  }
  for (const [status, body] of [[503, { error: 'Service unavailable' }], [503, { error: ['bot_pause_lookup_unavailable'] }], [503, { error: 'bot_pause_lookup_unavailable', code: 'INTERNAL' }],
    [503, { error: 'bot_pause_lookup_unavailable', code: 7 }], [503, null], [502, { error: 'bot_pause_lookup_unavailable' }]]) {
    const dir = folder(t);
    await assert.rejects(send(dir, A, status, body), Unresolved, JSON.stringify([status, body]));
    await assert.rejects(send(dir, B, 200, made(7)), Unresolved);
  }
});

test('old skips are dropped from the journal; Calls never are', async t => {
  const dir = folder(t); const send = runner(t, dir);
  await send(A, made(7));
  const skipped = { key: 'k', signal: call(B), status: 'complete', reply: { accepted: false, skipped: true, code: 'KALSHI_BOT_PRICE_MOVED' } };
  writeFileSync(join(dir, 'journal.json'), JSON.stringify([...journal(dir), ...Array(700).fill(skipped)]));
  await send(B, made(8));
  assert.equal(journal(dir).length, 502);
  await assert.rejects(send(A, () => assert.fail('never twice')), /already attempted/);
});

test('an HTTP refusal keeps the status, the code and the wait, and nothing else of the answer', async t => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const answer = (body, headers = {}) => { globalThis.fetch = async () => new Response(body, { status: 429, headers }); return jsonRequest('https://api.hivetrade.com/api/bot/signal?token=hunter2', {}).then(() => assert.fail('must throw'), e => e); };
  const limited = await answer(JSON.stringify({ code: 'BOT_SIGNAL_RATE_LIMITED', error: 'hunter2' }), { 'Retry-After': '17' });
  assert.deepEqual([limited.message, limited.status, limited.code, limited.retryAfterMs], ['api.hivetrade.com answered HTTP 429 (BOT_SIGNAL_RATE_LIMITED).', 429, 'BOT_SIGNAL_RATE_LIMITED', 17_000]);
  for (const [body, headers] of [['<html>hunter2</html>', {}], ['{"code":"hunter2 secret"}', { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }], ['null', { 'Retry-After': '-1' }]]) {
    const e = await answer(body, headers);
    assert.deepEqual([e.message, e.code, e.retryAfterMs], ['api.hivetrade.com answered HTTP 429.', null, null]);
  }
});

// ── lib/calls.mjs ─────────────────────────────────────────────────────────────

const CONDITION = `0x${'Ab'.repeat(32)}`;
// Kalshi, Polymarket and HiveTrade, as far as these functions read them.
function world({ signal = () => made(7), exit = () => ({ ok: true, closed: 1, failed: 0 }) } = {}) {
  const posts = []; let inFlight = 0; let most = 0;
  const request = async (url, body) => {
    if (url.endsWith('/builder-config')) return { kalshiApiBase: 'https://api.elections.kalshi.com/trade-api/v2' };
    if (url.includes('gamma-api')) return [{ slug: 'my-market', question: 'Q?', active: true, acceptingOrders: true, conditionId: CONDITION, outcomes: '["Yes","No"]', clobTokenIds: '["1","2"]' }];
    if (url.includes('/book?')) return { asks: [{ price: '0.40', size: '3' }] };
    if (url.includes('/tick-size?')) return { minimum_tick_size: '0.01' };
    if (url.includes('/markets/')) { const ticker = url.split('/markets/')[1]; return { market: { ticker, title: 'Q?', status: ticker.endsWith('-OVER') ? 'closed' : 'active', close_time: ticker.endsWith('-OVER') ? '2026-01-01T00:00:00Z' : '2099-01-01T00:00:00Z', yes_ask_dollars: '0.40', no_ask_dollars: '0.61' } }; }
    posts.push({ path: new URL(url).pathname, body });
    most = Math.max(most, ++inFlight);
    try {
      await new Promise(done => setTimeout(done, 2));
      if (url.endsWith('/bot/budget')) return { hiveId: 42, maxStakeUsd: 10 };
      const a = url.endsWith('/bot/signal') ? signal(body) : exit(body);
      if (a instanceof Error) throw a;
      return a;
    } finally { inFlight--; }
  };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ hiveId: 42, pmCaptainExecution: 'operator' }) });
  return { request, fetchImpl, posts, sent: path => posts.filter(p => p.path === path), most: () => most };
}
function live(t, w, env = {}, stateDir = folder(t), now = Date.now) {
  return createBot({ ...w, now, log: () => {}, env: { VENUE: 'kalshi', BOT_HIVE_ID: '42', BOT_LIVE_TRADING_ENABLED: 'true', BOT_PRIVATE_KEY: KEY, STATE_DIR: stateDir, ...env } });
}

test('one bot sends Calls on many markets at once, one signed request at a time', async t => {
  let id = 0; const w = world({ signal: () => made(++id) }); const bot = live(t, w);
  const markets = ['KXNFLGAME-1', 'KXNFLGAME-2', 'KXFED-3', 'KXBTC15M-4'];
  const answers = await Promise.all(markets.map((market, i) => bot.sendCall({ market, side: i % 2 ? 'no' : 'yes', maxPrice: 0.559 })));
  assert.deepEqual(answers, [1, 2, 3, 4].map(marketId => ({ marketId, accepted: true })));
  assert.equal(w.most(), 1);
  assert.equal(w.sent('/api/bot/budget').length, 1, 'the Hive is checked once');
  for (const [i, { body }] of w.sent('/api/bot/signal').entries()) {
    assert.deepEqual([body.signal.kalshiTicker, body.signal.kalshiPriceCents, body.signal.stakeUsd], [markets[i], 55, undefined]);
    assert.equal(await recoverMessageAddress({ message: signalMessage(body.signal), signature: body.signature }), account.address);
  }
  assert.deepEqual(bot.openCalls().map(c => [c.market, c.side, c.marketId]), markets.map((m, i) => [m, i % 2 ? 'no' : 'yes', i + 1]));
  assert.deepEqual(await bot.sendCall({ market: 'KXFED-3', side: 'yes', maxPrice: 0.5 }), { skipped: true, code: 'ALREADY_CALLED' });
  assert.equal(w.sent('/api/bot/signal').length, 4);
});

test('a dry run signs and sends nothing, and needs neither a key nor a Hive', async () => {
  const w = world(); const lines = [];
  const bot = createBot({ ...w, log: line => lines.push(line), env: { VENUE: 'kalshi', STATE_DIR: '/nonexistent/never-written' } });
  assert.deepEqual(await bot.sendCall({ market: A, side: 'no', maxPrice: 0.6 }), { dryRun: true });
  assert.deepEqual(await bot.closeCall({ market: A, side: 'no' }), { dryRun: true });
  assert.deepEqual(w.posts, []);
  assert.deepEqual(lines.map(l => JSON.parse(l).mode), ['DRY RUN', 'DRY RUN']);
});

test('bad input, a market off the Kalshi list and a finished market send nothing and leave the bot usable', async t => {
  const w = world(); const bot = live(t, w);
  for (const [wanted, why] of [[{ market: A, side: 'YES', maxPrice: 0.5 }, /side/], [{ market: A, side: 'yes', maxPrice: 1 }, /maxPrice/], [{ market: A, side: 'yes', maxPrice: NaN }, /maxPrice/], [{ market: A, side: 'yes', maxPrice: 0.005 }, /one cent/],
    [{ market: 'KXNOPE-1', side: 'yes', maxPrice: 0.5 }, /"KXNOPE-1".*run-a-bot\/kalshi/], [{ market: 'KXNFLGAME-OVER', side: 'yes', maxPrice: 0.5 }, /has closed/], [{ side: 'yes', maxPrice: 0.5 }, /Name the market/]]) await assert.rejects(bot.sendCall(wanted), why);
  assert.equal(w.sent('/api/bot/signal').length, 0);
  assert.equal((await bot.sendCall({ market: A, side: 'yes', maxPrice: 0.5 })).accepted, true);
});

test('an unknown outcome stops every later Call, but not a Close', async t => {
  let down = false; const w = world({ signal: () => (down ? new Error('timeout') : made(7)) }); const bot = live(t, w);
  await bot.sendCall({ market: A, side: 'yes', maxPrice: 0.5 });
  down = true;
  await assert.rejects(bot.sendCall({ market: B, side: 'yes', maxPrice: 0.5 }), Unresolved);
  down = false;
  await assert.rejects(bot.sendCall({ market: 'KXNFLGAME-C', side: 'yes', maxPrice: 0.5 }), Unresolved);
  assert.equal(w.sent('/api/bot/signal').length, 2);
  assert.deepEqual(await bot.closeCall({ market: A }), { closed: true });
});

test('a Close signs HiveTrade\'s exact text, then the market can be called again', async t => {
  assert.equal(closeMessage({ hiveId: 42, venue: 'kalshi', market: A, side: 'yes', nonce: 'n', issuedAt: 123 }), `HiveTrade Captain Close v1\nhive:42\nvenue:kalshi\nticker:${A}\nside:yes\nnonce:n\nissuedAt:123`);
  const w = world(); const bot = live(t, w);
  await bot.sendCall({ market: A, side: 'no', maxPrice: 0.65 });
  assert.deepEqual(await bot.closeCall({ market: A }), { closed: true }, 'the side comes from the Call');
  const { body } = w.sent('/api/bot/exit')[0];
  assert.deepEqual(Object.keys(body), ['captainCloseProof']);
  assert.match(body.captainCloseProof.message, new RegExp(`^HiveTrade Captain Close v1\nhive:42\nvenue:kalshi\nticker:${A}\nside:no\nnonce:[0-9a-f-]{36}\nissuedAt:[0-9]{13}$`));
  assert.equal(await recoverMessageAddress(body.captainCloseProof), account.address);
  assert.deepEqual(bot.openCalls(), []);
  assert.equal((await bot.sendCall({ market: A, side: 'yes', maxPrice: 0.5 })).accepted, true);
});

test('Polymarket: a Call and a Close by market slug; the Close names the condition in lower case', async t => {
  const w = world({ signal: () => ({ accepted: true, marketId: 9, captain: { verdict: 'filled' } }), exit: () => ({ ok: true, captain: { verdict: 'filled', legs: [{ positionId: 1, outcome: 'closed' }] } }) });
  const bot = live(t, w, { VENUE: 'polymarket' });
  assert.equal((await bot.sendCall({ market: 'my-market', side: 'yes', maxPrice: 0.456 })).marketId, 9);
  assert.equal(w.sent('/api/bot/signal')[0].body.signal.limitPrice, 0.45);
  assert.deepEqual(bot.openCalls().map(c => c.market), ['my-market']);
  assert.deepEqual(await bot.closeCall({ market: 'my-market' }), { closed: true });
  assert.match(w.sent('/api/bot/exit')[0].body.captainCloseProof.message, new RegExp(`venue:polymarket\ncondition:${CONDITION.toLowerCase()}\nside:yes`));
  assert.deepEqual(bot.openCalls(), []);
});

test('a Close that did not sell everything, or got no answer, keeps the Call open and can be sent again', async t => {
  const answers = [{ ok: true, closed: 1, failed: 2, vaultCopiesNotSold: 2 }, { ok: true, closed: 0, failed: 1, exchangePaused: { code: 'KALSHI_EXCHANGE_PAUSED', reason: 'x' } }, new Error('timeout'), refused(401, null), { ok: true, closed: 0, failed: 0 }, { ok: true, alreadyClosed: true }];
  const w = world({ exit: () => answers.shift() }); const bot = live(t, w);
  await bot.sendCall({ market: A, side: 'yes', maxPrice: 0.5 });
  for (const expected of [{ closed: false, code: 'NOT_ALL_SOLD', copiesLeft: 2 }, { closed: false, code: 'KALSHI_EXCHANGE_PAUSED' }, { closed: false, code: 'NO_ANSWER' }, { closed: false, code: 'HTTP_401' }, { closed: false, code: 'NOT_ALL_SOLD' }]) {
    assert.deepEqual(await bot.closeCall({ market: A }), expected);
    assert.equal(bot.openCalls().length, 1);
  }
  assert.deepEqual(await bot.closeCall({ market: A }), { closed: true });
  assert.deepEqual(bot.openCalls(), []);
  assert.equal(new Set(w.sent('/api/bot/exit').map(p => p.body.captainCloseProof.message)).size, 6, 'a fresh message every time');
});

test('Close answers: only a full sale counts as closed', () => {
  for (const [venue, reply, closed] of [['kalshi', { ok: true, alreadyClosed: true }, true], ['kalshi', { ok: true, closed: 2, failed: 0 }, true], ['kalshi', { ok: true }, false], ['kalshi', { ok: true, closed: 0, failed: 0 }, false], ['kalshi', null, false],
    ['polymarket', { ok: true, captain: { verdict: 'filled', legs: [{ positionId: 1, outcome: 'closed' }] } }, true], ['polymarket', { ok: true, captain: { verdict: 'filled', legs: [] } }, false], ['polymarket', { ok: true, captain: { verdict: 'filled' } }, false], ['polymarket', { ok: true, captain: { verdict: 'partial' } }, false], ['polymarket', { ok: true, captain: { verdict: 'filled', legs: [{ positionId: 1, outcome: 'closed' }] }, vaultCopiesNotSold: 1 }, false],
    ['polymarket', { ok: false, skipped: true, code: 'PM_OPERATOR_UNSIGNABLE' }, false]]) assert.equal(readCloseReply(venue, reply).closed, closed, JSON.stringify(reply));
});

test('Polymarket: "nothing to sell" soon after a Call is not a Close, because a purchase can be recorded late', async t => {
  for (const nothing of [() => refused(409, 'PM_EXIT_NO_LIVE_LEG'), () => refused(409, 'BOT_CLOSE_NO_CALL'), () => ({ ok: true, alreadyClosed: true })]) {
    let clock = 1_800_000_000_000; let answer = nothing;
    const w = world({ signal: () => ({ accepted: true, marketId: 9 }), exit: () => answer() });
    const bot = live(t, w, { VENUE: 'polymarket' }, folder(t), () => clock);
    await bot.sendCall({ market: 'my-market', side: 'yes', maxPrice: 0.5 });
    clock += 59 * 60_000;
    assert.deepEqual(await bot.closeCall({ market: 'my-market' }), { closed: false, code: 'NOT_RECORDED_YET' });
    assert.equal(bot.openCalls().length, 1, 'the bot keeps closing');
    answer = () => ({ ok: true, captain: { verdict: 'filled', legs: [{ positionId: 1, outcome: 'closed' }] } });
    assert.deepEqual(await bot.closeCall({ market: 'my-market' }), { closed: true }, 'the purchase was recorded, and this Close sold it');
    await bot.sendCall({ market: 'my-market', side: 'yes', maxPrice: 0.5 });
    answer = nothing; clock += 60 * 60_000;
    assert.equal((await bot.closeCall({ market: 'my-market' })).closed, true, 'an hour later there is nothing');
    assert.deepEqual(bot.openCalls(), []);
  }
  const w = world({ signal: () => ({ accepted: true, marketId: 9 }), exit: () => refused(409, 'PM_EXIT_MARKET_NOT_OPEN') }); const bot = live(t, w, { VENUE: 'polymarket' });
  await bot.sendCall({ market: 'my-market', side: 'yes', maxPrice: 0.5 });
  assert.deepEqual(await bot.closeCall({ market: 'my-market' }), { closed: true, code: 'PM_EXIT_MARKET_NOT_OPEN' });
});

test('Polymarket: "nothing to sell" about a Call this bot did not make is not known to be closed', async t => {
  for (const nothing of [() => refused(409, 'PM_EXIT_NO_LIVE_LEG'), () => ({ ok: true, alreadyClosed: true })]) {
    const w = world({ signal: () => ({ accepted: true, marketId: 9 }), exit: nothing }); let clock = 1_800_000_000_000;
    const bot = live(t, w, { VENUE: 'polymarket' }, folder(t), () => clock);
    assert.deepEqual(await bot.closeCall({ market: 'my-market', side: 'yes' }), { closed: false, code: 'NOT_KNOWN' });
    await bot.sendCall({ market: 'my-market', side: 'no', maxPrice: 0.5 });
    assert.deepEqual(await bot.closeCall({ market: 'my-market', side: 'yes' }), { closed: false, code: 'NOT_KNOWN' }, 'its own Call is on the other side');
    clock += 60 * 60_000;
    assert.equal((await bot.closeCall({ market: 'my-market' })).closed, true);
    assert.equal((await bot.closeCall({ market: 'my-market', side: 'no' })).closed, true, 'closing its own closed Call again');
  }
});

test('a --dry-run that npm keeps for itself is still a dry run', async t => {
  const w = world(); const bot = live(t, w, { npm_config_dry_run: 'true' });
  assert.deepEqual(await bot.sendCall({ market: A, side: 'yes', maxPrice: 0.5 }), { dryRun: true });
  assert.deepEqual(await bot.closeCall({ market: A, side: 'yes' }), { dryRun: true });
  assert.deepEqual(w.posts, []);
});

test('a Call is built only from a whole market, never from a half-made one', async t => {
  const w = world(); const bot = live(t, w); const market = await bot.readMarket(A);
  await assert.rejects(bot.sendCall({ market: { id: A }, side: 'yes', maxPrice: 0.5 }), /Name the market/);
  await assert.rejects(bot.sendCall({ market: { ...market, ticker: B }, side: 'yes', maxPrice: 0.5 }), /Name the market/);
  assert.equal(w.posts.length, 0);
  assert.equal((await bot.sendCall({ market, side: 'yes', maxPrice: 0.5 })).accepted, true);
});

test('a finished market is told apart on every exchange, so a loop can drop it', async t => {
  await assert.rejects(live(t, world()).readMarket('KXNFLGAME-OVER'), MarketClosed);
  const request = async url => (url.includes('gamma-api') ? [] : { market: { slug: 'my-market', active: false, closed: true } });
  await assert.rejects(live(t, { ...world(), request }, { VENUE: 'polymarket' }).readMarket('my-market'), MarketClosed);
  await assert.rejects(live(t, { ...world(), request }, { VENUE: 'polymarket_us' }).readMarket('my-market'), MarketClosed);
});

test('Polymarket US takes no Close from a bot, and an unknown Call needs its side', async t => {
  await assert.rejects(live(t, world(), { VENUE: 'polymarket_us' }).closeCall({ market: 'x', side: 'yes' }), /Polymarket US yet, so nothing was sent/);
  const w = world(); await assert.rejects(live(t, w).closeCall({ market: A }), /no open Call on "KXNFLGAME-A"/);
  assert.equal(w.posts.length, 0);
});

test('real Calls need a usable key, and the error never shows it', async t => {
  for (const key of ['', 'hunter2']) await assert.rejects(live(t, world(), { BOT_PRIVATE_KEY: key }).sendCall({ market: A, side: 'yes', maxPrice: 0.5 }), e => /BOT_PRIVATE_KEY/.test(e.message) && !e.message.includes('hunter2'));
});

// ── The command and the example ───────────────────────────────────────────────

function program(t, args, env = {}) {
  const dir = folder(t); mkdirSync(join(dir, 'state'));
  const fixture = join(dir, 'fixture.mjs');
  writeFileSync(fixture, `globalThis.fetch = async (url, options = {}) => {
    if (options.method && options.method !== 'GET') throw new Error('WRITE REQUEST FORBIDDEN');
    const ticker = url.split('/markets/')[1];
    return Response.json(url.includes('builder-config') ? { kalshiApiBase: 'https://api.elections.kalshi.com/trade-api/v2' }
      : { market: { ticker, title: 'Q?', status: ticker.endsWith('-OVER') ? 'closed' : 'active', close_time: '2099-01-01T00:00:00Z', yes_ask_dollars: '0.40', no_ask_dollars: '0.61' } });
  };`);
  return spawnSync(process.execPath, ['--import', fixture, ...args], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, VENUE: 'kalshi', STATE_DIR: join(dir, 'state'), ...env } });
}

test('npm run call prints one line of JSON for a program in any language', t => {
  const cli = join(root, 'scripts/call.mjs');
  const send = program(t, [cli, 'send', A, 'yes', '0.55']);
  assert.equal(send.status, 0, send.stderr); assert.equal(send.stdout, '{"dryRun":true}\n'); assert.match(send.stderr, /"mode":"DRY RUN"/);
  // --dry-run wins over a live .env.
  const forced = program(t, [cli, '--dry-run', 'close', A, 'yes'], { BOT_LIVE_TRADING_ENABLED: 'true', BOT_PRIVATE_KEY: KEY, BOT_HIVE_ID: '42' });
  assert.equal(forced.status, 0, forced.stderr); assert.equal(forced.stdout, '{"dryRun":true}\n');
  assert.equal(program(t, [cli, 'open']).stdout, '{"open":[]}\n');
  for (const args of [[], ['send', A, 'yes'], ['send', A, 'maybe', '0.5'], ['send', A, 'yes', '0.5', 'extra'], ['buy', A]]) {
    const bad = program(t, [cli, ...args]);
    assert.equal(bad.status, 1); assert.equal(bad.stdout, ''); assert.match(bad.stderr, /Usage|side must be/);
  }
});

test('the many-markets example reads every market once in a dry run and trades none by itself', t => {
  const run = program(t, [join(root, 'scripts/dry-run.mjs'), join(root, 'examples/many-markets/bot.mjs')], { STRATEGY_MARKETS: `${A}, KXNFLGAME-OVER,${B}`, BOT_LIVE_TRADING_ENABLED: 'true', BOT_PRIVATE_KEY: KEY, BOT_HIVE_ID: '42' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `${A} no trade\n${B} no trade\n`);
  assert.match(run.stderr, /KXNFLGAME-OVER.*has closed/);
});
