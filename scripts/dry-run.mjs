// npm run dry-run                  the same run as npm start, never live
// npm run dry-run -- my-bot.mjs    the same for a program of your own
// Live trading is forced off and there is no signing key, whatever .env says.
// Works before the Hive exists.
// node --env-file never overrides a variable already set, but this script runs
// after .env is loaded, so these assignments win.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.BOT_LIVE_TRADING_ENABLED = 'false';
process.env.BOT_PRIVATE_KEY = '';
const program = process.argv[2];
await import(program ? pathToFileURL(resolve(program)).href : '../bot.mjs');
