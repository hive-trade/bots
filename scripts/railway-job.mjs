// Railway job wrapper. Two modes, chosen by the helper when it deploys:
// - preview (default): always a dry run; the bot gets no signing key.
// - live (`--live`): trades only when the person has set BOTH BOT_PRIVATE_KEY
//   and BOT_LIVE_TRADING_ENABLED=true in the service's variables in Railway's
//   dashboard. With the switch off it runs the same dry run as a preview; with
//   the switch on and no key it refuses and runs nothing.
// The wrapper never prints a variable's value: only "set" / "not set".
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, renameSync, rmdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_KEYS = ['PATH', 'NODE_ENV', 'VENUE', 'BOT_API_URL', 'BOT_HIVE_ID', 'EXAMPLE_SIDE', 'EXAMPLE_MAX_PRICE', 'KALSHI_TICKER', 'KALSHI_SERIES', 'MARKET_SLUG'];
// The journal record that marks the first live run. Its key cannot match a
// market attempt (those start with the API URL), so the runner ignores it.
export const LIVE_MODE_JOURNAL_KEY = 'hivetrade-live-mode';

// Presence only, never a value or a part of one.
export function liveVariables(env) {
  return {
    BOT_PRIVATE_KEY: (env.BOT_PRIVATE_KEY ?? '') !== '' ? 'set' : 'not set',
    BOT_LIVE_TRADING_ENABLED: env.BOT_LIVE_TRADING_ENABLED === 'true' ? 'true' : 'not true',
  };
}

function checkVolume(env, directory) {
  if (env.RAILWAY_VOLUME_MOUNT_PATH !== '/data' || !env.RAILWAY_DEPLOYMENT_ID) throw new Error('Missing Railway volume or deployment');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const probe = `${directory}/.probe-${randomUUID()}`;
  writeFileSync(probe, 'ok', { mode: 0o600, flag: 'wx', flush: true });
  if (readFileSync(probe, 'utf8') !== 'ok') throw new Error('Volume check failed');
  unlinkSync(probe);
}

function publicEnv(env) {
  return Object.fromEntries(PUBLIC_KEYS.filter(k => env[k] !== undefined).map(k => [k, env[k]]));
}

// Runs the bot and reads its stdout without forwarding any of it: custom
// strategy output, and a library error about a malformed key, could contain
// sensitive values. Only the facts below leave this function.
function runBot(bot, childEnv, timeout) {
  return new Promise(done => {
    const child = spawn(process.execPath, [bot], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    const seen = { dryRun: false, skip: false, live: false, result: null };
    let buffer = '';
    child.stdout.on('data', data => {
      buffer += data.toString();
      const lines = buffer.split('\n'); buffer = lines.pop().slice(-4096);
      for (const line of lines) {
        if (line.startsWith('SKIP: ')) seen.skip = true;
        try {
          const parsed = JSON.parse(line);
          if (parsed?.mode === 'DRY RUN') seen.dryRun = true;
          else if (parsed?.mode === 'LIVE') seen.live = true;
          else if (parsed && typeof parsed === 'object') seen.result = parsed;
        } catch {}
      }
    });
    child.stderr.resume();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout);
    child.on('error', () => { clearTimeout(timer); done({ ...seen, started: false, code: null, timedOut }); });
    child.on('close', code => { clearTimeout(timer); done({ ...seen, started: true, code, timedOut }); });
  });
}

async function dryRun(env, directory, bot, timeout, extra = {}) {
  const childEnv = { ...publicEnv(env), BOT_LIVE_TRADING_ENABLED: 'false', STATE_DIR: directory };
  const run = await runBot(bot, childEnv, timeout);
  if (!run.started) { console.error('Preview process could not start'); return false; }
  if (run.code !== 0 || run.timedOut || !(run.skip || run.dryRun)) { console.error('Preview failed: check the public configuration, market availability and strategy locally.'); return false; }
  console.log(JSON.stringify({ event: 'hivetrade-preview-complete', deploymentId: env.RAILWAY_DEPLOYMENT_ID, volume: true, live: false, ...extra }));
  return true;
}

// Records the first live run in the journal, under the runner's own lock.
// Returns true when this run is the first live one.
export function recordFirstLiveRun(directory, deploymentId, now = new Date()) {
  const lock = join(directory, 'runner.lock');
  mkdirSync(lock); // Throws when a crashed run left its lock: reconcile first.
  try {
    const file = join(directory, 'journal.json');
    let records = [];
    try { records = JSON.parse(readFileSync(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!Array.isArray(records)) throw new Error('Invalid journal');
    if (records.some(r => r?.key === LIVE_MODE_JOURNAL_KEY)) return false;
    records.push({ key: LIVE_MODE_JOURNAL_KEY, event: 'first-live-run', status: 'complete', deploymentId, startedAt: now.toISOString() });
    writeFileSync(`${file}.tmp`, JSON.stringify(records, null, 2), { mode: 0o600, flush: true });
    renameSync(`${file}.tmp`, file);
    return true;
  } finally { rmdirSync(lock); }
}

function liveOutcome(run) {
  if (!run.started || run.timedOut || run.code !== 0) return { outcome: 'stopped' };
  if (run.skip) return { outcome: 'no-trade' };
  const r = run.result;
  if (r && Number.isSafeInteger(r.marketId) && r.marketId > 0 && r.skipped !== true) return { outcome: 'call-sent', marketId: r.marketId };
  if (r && r.skipped === true) return { outcome: 'call-skipped', ...(typeof r.code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(r.code) ? { code: r.code } : {}) };
  return { outcome: 'stopped' };
}

export async function job(env = process.env, { live = false, directory = '/data/hivetrade', bot = resolve('bot.mjs'), timeout = 120000 } = {}) {
  try { checkVolume(env, directory); }
  catch { console.error('Persistent /data volume and Railway deployment context are required'); return false; }
  if (!live) return dryRun(env, directory, bot, timeout);
  const variables = liveVariables(env);
  // Switched off (the default, and how to switch back): a plain dry run.
  if (variables.BOT_LIVE_TRADING_ENABLED !== 'true') return dryRun(env, directory, bot, timeout, { liveMode: 'off', variables });
  const marker = { deploymentId: env.RAILWAY_DEPLOYMENT_ID, volume: true, variables };
  if (variables.BOT_PRIVATE_KEY !== 'set') {
    console.log(JSON.stringify({ event: 'hivetrade-live-refused', ...marker, live: false, reason: 'BOT_PRIVATE_KEY is not set in this service\'s variables. Nothing ran.' }));
    return false;
  }
  let firstLiveRun;
  try { firstLiveRun = recordFirstLiveRun(directory, env.RAILWAY_DEPLOYMENT_ID); }
  catch {
    console.log(JSON.stringify({ event: 'hivetrade-live-refused', ...marker, live: false, reason: 'The journal is locked or unreadable. Reconcile it before the next run. Nothing ran.' }));
    return false;
  }
  const childEnv = { ...publicEnv(env), BOT_PRIVATE_KEY: env.BOT_PRIVATE_KEY, BOT_LIVE_TRADING_ENABLED: 'true', STATE_DIR: directory };
  const run = await runBot(bot, childEnv, timeout);
  const result = liveOutcome(run);
  console.log(JSON.stringify({ event: 'hivetrade-live-run', ...marker, live: true, firstLiveRun, ...result }));
  if (result.outcome === 'stopped') console.error('Live run stopped. Check the Hive and the exchange, and follow docs/recovery.md before the next run.');
  return result.outcome !== 'stopped';
}

// Kept for callers of the preview-only entry point.
export const preview = (env = process.env, options = {}) => job(env, { ...options, live: false });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!await job(process.env, { live: process.argv.includes('--live') })) process.exitCode = 1;
}
