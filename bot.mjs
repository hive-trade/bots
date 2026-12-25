import { randomUUID } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { config, positive } from './lib/config.mjs';
import { jsonRequest, readBotConfig } from './lib/protocol.mjs';
import { discoverPolymarket, preparePolymarket } from './lib/polymarket.mjs';
import { discoverPolymarketUs } from './lib/polymarket-us.mjs';
import { strategy } from './strategy.mjs';
import { createBot } from './lib/calls.mjs';
import { execute } from './lib/run.mjs';
import { MarketClosed, SafeError, stopMessage } from './lib/errors.mjs';
import { isSupportedKalshiTicker, isSupportedKalshiSeries, kalshiApiBase, kalshiSeriesOf, pickOpenMarket, readKalshiMarket } from './lib/kalshi-markets.mjs';
// Checks ONE market with strategy.mjs, once, then exits. To run your own code on
// many markets, use lib/calls.mjs instead (examples/many-markets/bot.mjs).
let stage = 'configuration';
const price = p => (Number.isFinite(p) ? `$${p.toFixed(3).replace(/0$/, '')}` : 'no ask');
// The strategy may explain itself: `reasons` is a list of short text lines,
// printed as TRACE lines so the person can see why the rule did or did not trade.
function traceLines(reasons) {
  if (reasons === undefined) return [];
  if (!Array.isArray(reasons) || reasons.some(r => typeof r !== 'string')) throw new SafeError('Your strategy returned reasons that are not a list of text lines.');
  return reasons.slice(0, 20).map(r => r.replace(/[\r\n]+/g, ' ').slice(0, 300));
}
// Kalshi: one fixed ticker, or the market of a series that is open right now.
async function findKalshiMarket(cfg) {
  const series = process.env.KALSHI_SERIES ?? '';
  let ticker = process.env.KALSHI_TICKER ?? '';
  const docs = 'See the list at https://app.hivetrade.com/docs/run-a-bot/kalshi.';
  if (series && ticker) throw new SafeError('Set KALSHI_TICKER (one fixed market) or KALSHI_SERIES (the market of that series open right now), not both.');
  if (series && !isSupportedKalshiSeries(series)) throw new SafeError(`KALSHI_SERIES is not a series HiveTrade's bot API accepts. ${docs}`);
  if (!series && !isSupportedKalshiTicker(ticker)) throw new SafeError(`KALSHI_TICKER must be an exact ticker in a series HiveTrade's bot API accepts (or set KALSHI_SERIES instead). ${docs}`);
  const base = await kalshiApiBase(cfg.api);
  if (series) {
    const { markets } = await jsonRequest(`${base}/markets?series_ticker=${encodeURIComponent(series)}&status=open&limit=200`);
    const picked = pickOpenMarket(markets, series);
    if (!picked.ticker && picked.open.length === 0) throw new SafeError(`No ${series} market is open right now. Try again when the next one opens.`);
    if (!picked.ticker) throw new SafeError(`${picked.open.length} ${series} markets are open at once, so the bot cannot pick one for you. Set KALSHI_TICKER to the one your rule trades (and empty KALSHI_SERIES). Open now: ${picked.open.slice(0, 10).join(', ')}${picked.open.length > 10 ? ', ...' : ''}`);
    ticker = picked.ticker;
    console.log(`TRACE KALSHI_SERIES ${series}: the market open right now is ${ticker}`);
  }
  try { return await readKalshiMarket(ticker, { base, label: 'KALSHI_TICKER' }); }
  catch (error) {
    if (!(error instanceof MarketClosed)) throw error;
    throw new SafeError(`${error.message} A fixed ticker trades one market only; 15-minute markets close every 15 minutes. Set a new open ticker, or set KALSHI_SERIES=${kalshiSeriesOf(ticker)} (and empty KALSHI_TICKER) to use that series' market open right now.`);
  }
}
async function main() {
  const cfg = config();
  if (cfg.hiveId === null) console.log('NOTE: BOT_HIVE_ID is not set yet. A dry run does not need it; real trading does.');
  stage = 'public market lookup';
  const market = cfg.venue === 'polymarket' ? await discoverPolymarket(process.env.MARKET_SLUG)
    : cfg.venue === 'polymarket_us' ? await discoverPolymarketUs(process.env.MARKET_SLUG)
    : await findKalshiMarket(cfg);
  console.log(`TRACE market ${market.id}: ${market.question ?? 'no question text'}`);
  console.log(`TRACE asks: YES ${price(market.yesAsk)}, NO ${price(market.noAsk)}`);
  stage = 'strategy';
  const decision = strategy(market);
  stage = 'strategy configuration';
  for (const line of traceLines(decision?.reasons)) console.log(`TRACE ${line}`);
  if (!decision || decision.skip === true) { console.log('SKIP: your rule did not select a trade.'); return; }
  // A replacement strategy must keep the same bounded output contract.
  if (!['yes', 'no'].includes(decision.side)) throw new SafeError('Your strategy returned an invalid side: use "yes" or "no".');
  positive(decision.maxPrice, 'strategy maxPrice', 0.99);
  if (cfg.legacySelfManaged) return legacyCall(cfg, market, decision);
  // The market, the side and a price cap: a Call carries no amount.
  stage = 'the Call';
  const result = await createBot().sendCall({ market, side: decision.side, maxPrice: decision.maxPrice });
  if (cfg.live) console.log(JSON.stringify(result));
}
// RETIRED: older bots that place their own order from their own wallet
// (POLYMARKET_LEGACY_SELF_MANAGED=true). The API refuses their signals.
async function legacyCall(cfg, market, decision) {
  const signal = { hiveId: cfg.hiveId, venue: cfg.venue, side: decision.side, signalStrength: cfg.strength, intent: true, nonce: randomUUID(), issuedAt: Date.now(),
    conditionId: market.conditionId, stakeUsd: cfg.stake, orderType: 'marketable' };
  if (signal.stakeUsd > cfg.maxStake) throw new SafeError(`This trade's stake ($${signal.stakeUsd}) is above MAX_STAKE_USD ($${cfg.maxStake}). STAKE_USD must fit the cap you chose.`);
  console.log(JSON.stringify({ mode: cfg.live ? 'LIVE' : 'DRY RUN', market: market.id, side: decision.side, priceCap: decision.maxPrice, stakeUsd: signal.stakeUsd }));
  if (!cfg.live) return;
  stage = 'signer and Hive preflight';
  const account = privateKeyToAccount(process.env.BOT_PRIVATE_KEY);
  const issuedAt = Date.now();
  const budget = await jsonRequest(`${cfg.api}/api/bot/budget`, { issuedAt, signature: await account.signMessage({ message: `hivetrade:bot-budget:${issuedAt}` }) });
  if (budget.hiveId !== cfg.hiveId || !Number.isFinite(budget.maxStakeUsd)) throw new SafeError('The signing key\'s Hive does not match BOT_HIVE_ID.');
  if (signal.stakeUsd > budget.maxStakeUsd) throw new SafeError('The stake is above the Amount per Call set on your Hive.');
  // The bot places its own order ONLY while HiveTrade says this Hive is still
  // self-managed. Any other answer means never place an order yourself.
  stage = 'Hive mode check';
  const mode = await readBotConfig({ account, api: cfg.api });
  if (mode.hiveId !== cfg.hiveId) throw new SafeError('The signing key\'s Hive does not match BOT_HIVE_ID.');
  if (mode.pmCaptainExecution !== 'self') throw new SafeError(mode.pmCaptainExecution === 'operator'
    ? 'This Hive now trades from your own HiveTrade account. Remove POLYMARKET_LEGACY_SELF_MANAGED and POLYMARKET_DEPOSIT_WALLET from .env, then run again.'
    : 'HiveTrade does not run this Hive as a self-managed bot, so this bot must not place its own order. Nothing was sent.');
  stage = 'Polymarket order preparation (legacy self-managed bot)';
  const submitOrder = await preparePolymarket(account, cfg, market, decision, signal.stakeUsd);
  signal.issuedAt = Date.now();
  stage = 'live execution: inspect journal';
  console.log(JSON.stringify(await execute({ cfg, account, signal, submitOrder, request: jsonRequest })));
}
main().catch(error => {
  console.error(stopMessage(stage, error, { stateDir: process.env.STATE_DIR || './state', strategyStage: stage === 'strategy' }));
  process.exitCode = 1;
});
