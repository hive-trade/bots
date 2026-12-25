// Your own strategy on many markets. Put your code in `decide`, then run it from
// the repository root:
//
//   npm run dry-run -- examples/many-markets/bot.mjs      never sends anything
//   node --env-file=.env examples/many-markets/bot.mjs    real Calls once live trading is on
//
// This example decides nothing by itself: until you change it, every market is skipped.
import { createBot } from '../../lib/calls.mjs';
import { MarketClosed, Unresolved, stopMessage } from '../../lib/errors.mjs';

// Kalshi tickers, or market slugs on Polymarket and Polymarket US. Your code can
// build this list itself.
const MARKETS = (process.env.STRATEGY_MARKETS ?? '').split(',').map(name => name.trim()).filter(Boolean);
const MINUTES_BETWEEN_ROUNDS = 1;

// `market` has question, yesAsk and noAsk. `open` is this bot's Call on it, or
// undefined. Return { buy: 'yes' | 'no', maxPrice }, { close: true }, or null to wait.
async function decide(market, open) {
  return null;
}

const bot = createBot();
if (MARKETS.length === 0) console.log('No markets yet: npm run settings -- STRATEGY_MARKETS=<market>,<market>');
let stopped = false;
// Let a Call that is on its way finish: a run killed halfway needs a manual check.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopped = true; console.log('Stopping.'); });

// One "closed" answer can be a passing gap, so a market is dropped after five in a row.
const closedInARow = new Map();
const over = { has: name => closedInARow.get(name) >= 5 };
do {
  for (const name of MARKETS) {
    if (stopped || over.has(name)) continue;
    let deciding = false;
    try {
      const open = bot.openCalls().find(call => call.market === name);
      const market = await bot.readMarket(name);
      closedInARow.delete(name);
      deciding = true;
      const decision = await decide(market, open);
      deciding = false;
      if (decision?.close) console.log(name, await bot.closeCall({ market: name, side: open?.side }));
      else if (decision?.buy) console.log(name, await bot.sendCall({ market, side: decision.buy, maxPrice: decision.maxPrice }));
      else console.log(name, 'no trade');
    } catch (error) {
      console.error(stopMessage(name, error, { stateDir: bot.cfg.stateDir, strategyStage: deciding }));
      if (error instanceof Unresolved) { stopped = true; process.exitCode = 1; } // A person has to check first.
      if (error instanceof MarketClosed) closedInARow.set(name, (closedInARow.get(name) ?? 0) + 1);
    }
  }
  if (!bot.cfg.live || MARKETS.every(name => over.has(name))) break; // A dry run does one round.
  for (let s = 0; s < MINUTES_BETWEEN_ROUNDS * 60 && !stopped; s++) await new Promise(done => setTimeout(done, 1000));
} while (!stopped);
