// Send or close one Call from any language: your program runs this command and
// reads the ONE line of JSON it prints. Notes and errors go to stderr.
//
//   npm run --silent call -- send  <market> <yes|no> <maxPrice>
//   npm run --silent call -- close <market> [yes|no]
//   npm run --silent call -- open
//
// Add --dry-run after `--` to keep it a dry run whatever .env says. The answers
// are the ones in lib/calls.mjs. Exit code 1 means there is no answer: read stderr.
import { createBot } from '../lib/calls.mjs';
import { SafeError, stopMessage } from '../lib/errors.mjs';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [action, market, side, maxPrice, ...rest] = args.filter(arg => arg !== '--dry-run');
const USAGE = 'Usage: npm run --silent call -- send <market> <yes|no> <maxPrice> | close <market> [yes|no] | open';
try {
  const env = dryRun ? { ...process.env, BOT_LIVE_TRADING_ENABLED: 'false', BOT_PRIVATE_KEY: '' } : process.env;
  const bot = createBot({ env, log: line => console.error(line) });
  let answer;
  if (action === 'send' && maxPrice !== undefined && rest.length === 0) answer = await bot.sendCall({ market, side, maxPrice: Number(maxPrice) });
  else if (action === 'close' && market && maxPrice === undefined) answer = await bot.closeCall({ market, side });
  else if (action === 'open' && market === undefined) answer = { open: bot.openCalls() };
  else throw new SafeError(USAGE);
  console.log(JSON.stringify(answer));
} catch (error) {
  console.error(stopMessage(`call ${action ?? ''}`.trim(), error, { stateDir: process.env.STATE_DIR || './state' }));
  process.exitCode = 1;
}
