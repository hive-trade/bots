// Send and close Calls from your own code, on as many markets as you like:
//
//   import { createBot } from './lib/calls.mjs';
//   const bot = createBot();
//   await bot.sendCall({ market: 'KXNFLGAME-...', side: 'yes', maxPrice: 0.55 });
//   await bot.closeCall({ market: 'KXNFLGAME-...', side: 'yes' });
//
// `market` is the Kalshi ticker, or the market slug on Polymarket and Polymarket US.
// Run your program with `node --env-file=.env my-bot.mjs`. While
// BOT_LIVE_TRADING_ENABLED is not true, everything here is a dry run: it reads
// public prices, prints what it would send, and signs and sends nothing.
//
// A Call carries no amount: each one stakes the Amount per Call set on your Hive.
// Calls go out one after the other, so your code can ask for many at once.
import { randomUUID } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { config, positive } from './config.mjs';
import { jsonRequest, readBotConfig, PM_OP_EXECUTION } from './protocol.mjs';
import { discoverPolymarket, operatorLimitPrice } from './polymarket.mjs';
import { discoverPolymarketUs, isPolymarketUsSlug, pmusLimitPrice } from './polymarket-us.mjs';
import { isSupportedKalshiTicker, kalshiApiBase, readKalshiMarket } from './kalshi-markets.mjs';
import { execute, executeClose, journalKey, openAttempt, readJournal } from './run.mjs';
import { AlreadyCalled, RateLimited, SafeError } from './errors.mjs';

const OPERATOR_NOT_READY = 'This Hive does not trade from your HiveTrade account yet. In HiveTrade, open the bot in Hive HQ, set its Amount per Call and Total budget and allow the bot to trade (the same step is part of creating the Hive), then run again. A bot created before this change: see "Older Polymarket bots" in the README.';
const checkSide = side => { if (side !== 'yes' && side !== 'no') throw new SafeError('The side must be "yes" or "no".'); return side; };

// Is this what readMarket gives, whole? Anything else is looked up by name, or
// refused: a half-made market would send a Call that nobody can account for.
const isMarket = (venue, m) => m !== null && typeof m === 'object' && (venue === 'kalshi' ? m.id === m.ticker && isSupportedKalshiTicker(m.ticker)
  : venue === 'polymarket' ? m.id === m.conditionId && typeof m.slug === 'string' && /^0x[0-9a-fA-F]{64}$/.test(m.conditionId)
  : m.id === m.slug && isPolymarketUsSlug(m.slug) && Number.isFinite(m.tickSize));

// The Call for one market, before it is signed. The market, the side and the
// highest price: never an amount.
async function buildSignal(cfg, market, { side, maxPrice }, request) {
  const signal = { hiveId: cfg.hiveId, venue: cfg.venue, side, signalStrength: cfg.strength, intent: true, nonce: randomUUID(), issuedAt: Date.now() };
  if (cfg.venue === 'kalshi') {
    const cents = Math.floor((maxPrice + 1e-12) * 100);
    if (cents < 1) throw new SafeError('maxPrice is under one cent, the lowest Kalshi price.');
    return { ...signal, execution: 'hivetrade-v1', kalshiTicker: market.ticker, kalshiPriceCents: cents };
  }
  // Polymarket US: HiveTrade places the order in your own Polymarket US account,
  // with the key you connected in Settings.
  if (cfg.venue === 'polymarket_us') return { ...signal, execution: 'hivetrade-v1', polymarketUsSlug: market.slug, limitPrice: pmusLimitPrice(market, { side, maxPrice }) };
  // Polymarket: HiveTrade places the order in your own HiveTrade account. The
  // price step is one more read, so a dry run leaves it out.
  return { ...signal, conditionId: market.conditionId, execution: PM_OP_EXECUTION, ...(cfg.live ? { limitPrice: await operatorLimitPrice(market, { side, maxPrice }, request) } : {}) };
}

export function createBot({ env = process.env, request = jsonRequest, fetchImpl = fetch, log = console.log, now = Date.now } = {}) {
  const cfg = config(env);
  if (cfg.legacySelfManaged) throw new SafeError('Remove POLYMARKET_LEGACY_SELF_MANAGED from .env: HiveTrade no longer accepts bots that place their own orders.');

  // One at a time, in the order your code asked.
  let last = Promise.resolve();
  const inTurn = fn => { const run = last.then(fn); last = run.catch(() => {}); return run; };
  // Read once per program; a failed read is tried again next time.
  const once = fn => { let value; return () => (value ??= fn().catch(error => { value = undefined; throw error; })); };

  const kalshiBase = once(() => kalshiApiBase(cfg.api, request));
  const account = once(async () => {
    try { return privateKeyToAccount(env.BOT_PRIVATE_KEY); }
    catch { throw new SafeError('BOT_PRIVATE_KEY is missing or is not a signing key. Run npm run setup in your own terminal.'); }
  });
  // Is this key the Hive's bot, and may it trade? Read-only and signed.
  const ready = once(async () => {
    const signer = await account();
    const issuedAt = Date.now();
    const budget = await request(`${cfg.api}/api/bot/budget`, { issuedAt, signature: await signer.signMessage({ message: `hivetrade:bot-budget:${issuedAt}` }) });
    if (budget.hiveId !== cfg.hiveId || !Number.isFinite(budget.maxStakeUsd)) throw new SafeError('The signing key\'s Hive does not match BOT_HIVE_ID.');
    log(`TRACE each Call stakes your Hive's Amount per Call: $${budget.maxStakeUsd}`);
    if (cfg.venue === 'polymarket') {
      const mode = await readBotConfig({ account: signer, api: cfg.api, fetchImpl });
      if (mode.hiveId !== cfg.hiveId) throw new SafeError('The signing key\'s Hive does not match BOT_HIVE_ID.');
      if (mode.pmCaptainExecution !== 'operator') throw new SafeError(OPERATOR_NOT_READY);
    }
    return true;
  });

  async function lookUp(name) {
    if (typeof name !== 'string' || name === '') throw new SafeError('Name the market: a Kalshi ticker, or the market slug on Polymarket and Polymarket US.');
    const label = `"${name}"`;
    if (cfg.venue === 'polymarket') return discoverPolymarket(name, { label, request });
    if (cfg.venue === 'polymarket_us') return discoverPolymarketUs(name, { label, request });
    return readKalshiMarket(name, { base: await kalshiBase(), request, label });
  }
  const nameOf = market => market.ticker ?? market.slug;
  const openCalls = () => {
    const records = readJournal(cfg);
    const open = [...new Set(records.map(r => r?.key))].map(key => openAttempt(records, key)).filter(r => r?.signal?.venue === cfg.venue && r.signal.hiveId === cfg.hiveId);
    return open.map(r => ({ market: r.market ?? r.signal.kalshiTicker ?? r.signal.polymarketUsSlug ?? r.signal.conditionId,
      side: r.signal.side, marketId: r.reply?.marketId ?? r.reply?.id ?? null, sentAt: r.startedAt, record: r }));
  };

  return {
    cfg,
    // One open market with its prices: { question, yesAsk, noAsk, ... }.
    readMarket: name => inTurn(() => lookUp(name)),

    // The Calls this bot made and has not closed. HiveTrade settles a Call by
    // itself when its market ends; a settled Call stays in this list.
    openCalls: () => openCalls().map(({ record, ...call }) => call),

    // Sends one Call: `side` is what it buys, `maxPrice` the highest price per
    // share it may pay (0.55 is 55 cents). `market` may also be what readMarket gave.
    // Answers:
    //   { accepted: true, marketId }         the Call was made (not a claim of a fill)
    //   { skipped: true, code, retryAt? }    this request placed nothing; the next market can go on
    //                                        (ALREADY_CALLED: this bot's earlier Call is still open)
    //   { dryRun: true }                     live trading is off; nothing was sent
    // Throws Unresolved when it is not known whether the Call was made: stop and check.
    sendCall: ({ market: wanted, side, maxPrice }) => inTurn(async () => {
      const decision = { side: checkSide(side), maxPrice: positive(maxPrice, 'maxPrice', 0.99) };
      const market = isMarket(cfg.venue, wanted) ? wanted : await lookUp(wanted);
      if (cfg.live) await ready();
      const signal = await buildSignal(cfg, market, decision, request);
      log(JSON.stringify({ mode: cfg.live ? 'LIVE' : 'DRY RUN', market: market.id, side, priceCap: signal.limitPrice ?? decision.maxPrice, amount: 'the Amount per Call set on your Hive' }));
      if (!cfg.live) return { dryRun: true };
      try { return await execute({ cfg, account: await account(), signal, market: nameOf(market), request, now }); }
      catch (error) {
        if (error instanceof AlreadyCalled) return { skipped: true, code: 'ALREADY_CALLED' };
        if (error instanceof RateLimited) return { skipped: true, code: 'BOT_SIGNAL_RATE_LIMITED', retryAt: new Date(error.retryAt).toISOString() };
        throw error;
      }
    }),

    // Closes this Hive's Calls on one market and side: sells for you and for the
    // Members who copied it. Kalshi and Polymarket only. `side` may be left out for
    // a Call this bot made. Answers:
    //   { closed: true, code? }                nothing is left to sell (PM_EXIT_MARKET_NOT_OPEN:
    //                                          the market is over and settles by itself)
    //   { closed: false, code, copiesLeft? }   some of it is or may be held: close again later
    //   { dryRun: true }                       live trading is off; nothing was sent
    // After { code: 'NO_ANSWER' } or { code: 'NOT_KNOWN' }, check the Hive before you close again.
    closeCall: ({ market: name, side }) => inTurn(async () => {
      if (cfg.venue === 'polymarket_us') throw new SafeError('HiveTrade does not take a bot\'s Close on Polymarket US yet, so nothing was sent. Close the Call yourself in HiveTrade.');
      const mine = openCalls().find(c => c.market === name && (side === undefined || c.side === side));
      const closeSide = side ?? mine?.side;
      if (closeSide === undefined) throw new SafeError(`This bot has no open Call on "${name}". To close one made elsewhere, also give its side.`);
      checkSide(closeSide);
      const id = mine ? mine.record.signal.kalshiTicker ?? mine.record.signal.conditionId : cfg.venue === 'kalshi' ? name : (await lookUp(name)).conditionId;
      log(JSON.stringify({ mode: cfg.live ? 'LIVE' : 'DRY RUN', close: name, side: closeSide }));
      if (!cfg.live) return { dryRun: true };
      return executeClose({ cfg, account: await account(), key: journalKey(cfg, cfg.venue, id), market: name, venue: cfg.venue,
        id: cfg.venue === 'polymarket' ? id.toLowerCase() : id, side: closeSide, request, now });
    }),
  };
}
