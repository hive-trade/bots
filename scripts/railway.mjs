import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as botConfig } from '../lib/config.mjs';
import { isSupportedKalshiTicker, isSupportedKalshiSeries } from '../lib/kalshi-markets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const allowed = new Set(['VENUE', 'BOT_API_URL', 'BOT_HIVE_ID', 'EXAMPLE_SIDE', 'EXAMPLE_MAX_PRICE', 'KALSHI_TICKER', 'KALSHI_SERIES', 'MARKET_SLUG']);
// plan may run before the Railway project exists (requireTargets: false): it
// checks everything else and reports the missing UUIDs. deploy and verify
// always require all three.
// Live mode never sets BOT_LIVE_TRADING_ENABLED or BOT_PRIVATE_KEY: the person
// sets both in the service's variables in Railway's dashboard.
export function validate(input, { requireTargets = true, live = false } = {}) {
  if (!input || Object.keys(input).some(k => !['project', 'environment', 'service', 'intervalMinutes', 'variables'].includes(k))) throw new Error('Unknown deployment configuration field');
  if (requireTargets) for (const key of ['project', 'environment', 'service']) if (!uuid.test(input[key] ?? '')) throw new Error(`Set an explicit Railway ${key} UUID`);
  if (![5, 10, 15, 20, 30, 60].includes(input.intervalMinutes)) throw new Error('intervalMinutes must be 5, 10, 15, 20, 30 or 60');
  const variables = input.variables;
  if (!variables || Array.isArray(variables) || typeof variables !== 'object') throw new Error('Set public bot variables');
  for (const [key, value] of Object.entries(variables)) if (!allowed.has(key) || typeof value !== 'string' || value.length > 250 || /[\r\n\0]/.test(value)) throw new Error('Unsupported variable or value; never put credentials in this file');
  botConfig(variables);
  if (variables.VENUE === 'kalshi' && !(isSupportedKalshiTicker(variables.KALSHI_TICKER) || isSupportedKalshiSeries(variables.KALSHI_SERIES))) throw new Error('Set an exact supported KALSHI_TICKER or a supported KALSHI_SERIES');
  if (variables.VENUE === 'polymarket' && !/^[a-z0-9-]+$/.test(variables.MARKET_SLUG ?? '')) throw new Error('Set an exact Polymarket market slug');
  if (variables.EXAMPLE_SIDE && !['yes', 'no'].includes(variables.EXAMPLE_SIDE)) throw new Error('EXAMPLE_SIDE must be yes or no');
  if (variables.EXAMPLE_MAX_PRICE && !(Number(variables.EXAMPLE_MAX_PRICE) > 0 && Number(variables.EXAMPLE_MAX_PRICE) <= 0.99)) throw new Error('Invalid EXAMPLE_MAX_PRICE');
  return { ...input, variables: { ...variables, ...(live ? {} : { BOT_LIVE_TRADING_ENABLED: 'false' }), STATE_DIR: '/data/hivetrade' } };
}
function cli(args) {
  const result = spawnSync('railway', args, { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Railway ${args[0]} failed. Check the selected service in Railway; no automatic retry was attempted. Raw CLI output is suppressed.`);
  return result.stdout;
}
export function targetArgs(c) { return ['--project', c.project, '--environment', c.environment, '--service', c.service]; }
// deploy needs a new, empty service. live needs the service this helper set up:
// a deployment already there (the verified dry run), no linked repo or image,
// and its /data volume, so the journal carries over.
export function inspectTarget(status, c, { live = false } = {}) {
  if (status.id !== c.project) throw new Error('Project mismatch');
  const env = status.environments?.edges?.map(e => e.node).find(e => e.id === c.environment);
  if (!env || env.deletedAt || env.canAccess === false) throw new Error('Environment unavailable');
  const service = env.serviceInstances?.edges?.map(e => e.node).find(s => s.serviceId === c.service);
  if (!service) throw new Error('Service not found in this environment');
  if (service.source?.repo || service.source?.image) throw new Error('This service deploys from a repository or image. Use the service this helper set up.');
  if (!live && service.latestDeployment) throw new Error('Use a new, empty dedicated service. This helper will not overwrite an existing deployment.');
  if (live && !service.latestDeployment) throw new Error('Deploy and verify a dry run on this service first (deploy, then verify), then switch it to live mode.');
  const volumes = env.volumeInstances?.edges?.map(e => e.node).filter(v => v.serviceId === c.service) ?? [];
  if (volumes.length > 1 || volumes.some(v => v.mountPath !== '/data' || v.isPendingDeletion || v.deletedAt)) throw new Error('Existing volume conflicts with the required /data mount');
  if (live && volumes.length !== 1) throw new Error('Live mode needs the service\'s /data volume, where the journal lives. Deploy and verify a dry run first.');
  return volumes.length === 1;
}
export function stage(source, destination, c, { live = false } = {}) {
  const files = ['bot.mjs', 'strategy.mjs', 'package.json', 'package-lock.json', 'scripts/railway-job.mjs', ...readdirSync(join(source, 'lib')).filter(f => f.endsWith('.mjs')).map(f => `lib/${f}`)];
  for (const file of files) {
    // Reject linked parents as well as linked files: never follow an external lib directory.
    for (const part of [file.split('/')[0], file]) if (lstatSync(join(source, part)).isSymbolicLink()) throw new Error('Runtime symlinks are not supported');
    if (!lstatSync(join(source, file)).isFile()) throw new Error('Runtime input is not a file');
    mkdirSync(dirname(join(destination, file)), { recursive: true });
    cpSync(join(source, file), join(destination, file));
  }
  const command = live ? ['node', 'scripts/railway-job.mjs', '--live'] : ['node', 'scripts/railway-job.mjs'];
  writeFileSync(join(destination, 'Dockerfile'), `FROM node:24-bookworm-slim\nWORKDIR /app\nCOPY package.json package-lock.json ./\nRUN npm ci --omit=dev --ignore-scripts\nCOPY . .\nCMD ${JSON.stringify(command)}\n`);
  writeFileSync(join(destination, 'railway.json'), JSON.stringify({ '$schema': 'https://railway.com/railway.schema.json', build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' }, deploy: { startCommand: command.join(' '), cronSchedule: c.intervalMinutes === 60 ? '0 * * * *' : `*/${c.intervalMinutes} * * * *`, numReplicas: 1, restartPolicyType: 'NEVER' } }, null, 2));
  return files;
}
const MARKERS = new Set(['hivetrade-preview-complete', 'hivetrade-live-run', 'hivetrade-live-refused']);
const PRESENCE = { BOT_PRIVATE_KEY: ['set', 'not set'], BOT_LIVE_TRADING_ENABLED: ['true', 'not true'] };
// Only these fields of a marker are ever reported, and only in these shapes.
function safeMarker(m) {
  const variables = m.variables && typeof m.variables === 'object'
    ? Object.fromEntries(Object.entries(PRESENCE).filter(([k, ok]) => ok.includes(m.variables[k])).map(([k]) => [k, m.variables[k]]))
    : undefined;
  return {
    event: m.event, live: m.live === true,
    ...(m.liveMode === 'off' ? { liveMode: 'off' } : {}),
    ...(variables ? { variables } : {}),
    ...(typeof m.firstLiveRun === 'boolean' ? { firstLiveRun: m.firstLiveRun } : {}),
    ...(['call-sent', 'call-skipped', 'no-trade', 'stopped'].includes(m.outcome) ? { outcome: m.outcome } : {}),
    ...(Number.isSafeInteger(m.marketId) ? { marketId: m.marketId } : {}),
    ...(typeof m.code === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(m.code) ? { code: m.code } : {}),
  };
}
// Every job marker for this deployment, oldest first.
export function readMarkers(raw, deploymentId) {
  return raw.split('\n').flatMap(line => {
    try {
      const outer = JSON.parse(line);
      const marker = typeof outer.message === 'string' ? JSON.parse(outer.message) : outer;
      if (!MARKERS.has(marker?.event) || marker.deploymentId !== deploymentId || marker.volume !== true) return [];
      if (marker.event === 'hivetrade-preview-complete' && marker.live !== false) return [];
      if (marker.event === 'hivetrade-live-run' && marker.live !== true) return [];
      return [safeMarker(marker)];
    } catch { return []; }
  });
}
export function verifyLogs(raw, deploymentId) {
  return readMarkers(raw, deploymentId).some(m => m.event === 'hivetrade-preview-complete');
}
// What verify tells the person, from the markers of one deployment.
export function summarize(markers) {
  const latest = markers.at(-1);
  const verifiedDryRun = markers.some(m => m.event === 'hivetrade-preview-complete');
  const liveRuns = markers.filter(m => m.event === 'hivetrade-live-run');
  const verifiedLive = liveRuns.length > 0;
  const firstLiveRun = liveRuns.some(m => m.firstLiveRun === true);
  let next;
  if (!latest) next = 'Not verified yet. Inspect build/runtime logs and repeat verify after a scheduled run.';
  else if (latest.event === 'hivetrade-live-refused') next = 'Live mode refused: nothing ran. In Railway\'s dashboard, set both variables on this service yourself (see variables), then repeat verify after the next scheduled run.';
  else if (latest.event === 'hivetrade-live-run') next = latest.outcome === 'stopped'
    ? 'A live run stopped. Check the Hive and the exchange and follow docs/recovery.md; the journal blocks new attempts until it is reconciled.'
    : `Live mode is on${firstLiveRun ? '; the first live run is recorded in the journal' : ''}. Check each Call on the Hive and the exchange. To switch back to dry runs, set BOT_LIVE_TRADING_ENABLED=false in Railway's dashboard.`;
  else if (latest.liveMode === 'off') next = 'Live mode is deployed but switched off, so this run was a dry run. To trade, set BOT_PRIVATE_KEY and BOT_LIVE_TRADING_ENABLED=true in Railway\'s dashboard yourself.';
  else next = 'Preview completed with persistent storage. No live trading was enabled.';
  return { verifiedDryRun, verifiedLive, ...(verifiedLive ? { firstLiveRun } : {}), ...(latest ? { latest } : {}), next };
}
export function run(command, input, deploymentId, exec = cli, source = root) {
  const c = validate(input, { requireTargets: command !== 'plan', live: command === 'live' });
  if (command === 'plan') {
    const missing = ['project', 'environment', 'service'].filter(key => !uuid.test(c[key] ?? ''));
    const target = Object.fromEntries(['project', 'environment', 'service'].map(key => [key, missing.includes(key) ? 'not set yet' : c[key]]));
    return { target, intervalMinutes: c.intervalMinutes, mode: 'dry-run only', volume: '/data', upload: 'bot.mjs, strategy.mjs, package files, lib/*.mjs, preview wrapper; no .env or local state',
      liveMode: 'After a verified dry run: you set BOT_PRIVATE_KEY and BOT_LIVE_TRADING_ENABLED=true in this service\'s variables in Railway\'s dashboard (never in this config or a chat), then run live.',
      ...(missing.length ? { beforeDeploy: `Replace the ${missing.join(', ')} placeholder${missing.length > 1 ? 's' : ''} with the Railway UUIDs. deploy refuses until then.` } : {}) };
  }
  if (!['deploy', 'live', 'verify'].includes(command)) throw new Error('Use plan, deploy, live or verify');
  const live = command === 'live';
  if (command === 'verify') {
    if (!uuid.test(deploymentId ?? '')) throw new Error('Supply the deployment UUID returned by deploy');
    const deployments = JSON.parse(exec(['deployment', 'list', ...targetArgs(c), '--limit', '20', '--json']));
    const deployment = deployments.find(d => d.id === deploymentId);
    if (!deployment) throw new Error('Deployment not found in the selected service’s recent deployments');
    if (['FAILED', 'CRASHED', 'REMOVED'].includes(deployment.status.toUpperCase())) throw new Error('Deployment failed or was removed; inspect Railway');
    const markers = readMarkers(exec(['logs', deploymentId, ...targetArgs(c), '--lines', '200', '--json']), deploymentId);
    return { deploymentId, status: deployment.status, ...summarize(markers) };
  }
  // Stage and validate local files before making any remote changes.
  const directory = mkdtempSync(join(tmpdir(), 'hivetrade-preview-'));
  try {
    stage(source, directory, c, { live });
    exec(['whoami', '--json']); // Do not allow `up` to initiate implicit login/project creation.
    const status = JSON.parse(exec(['status', '--project', c.project, '--environment', c.environment, '--json']));
    const hasVolume = inspectTarget(status, c, { live });
    if (!hasVolume) exec(['volume', ...targetArgs(c), 'add', '--mount-path', '/data', '--json']);
    exec(['variable', 'set', ...Object.entries(c.variables).map(([k, v]) => `${k}=${v}`), ...targetArgs(c), '--skip-deploys', '--json']);
    const output = exec(['up', directory, ...targetArgs(c), '--path-as-root', '--detach', '--json']);
    const records = output.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
    const id = records.find(r => uuid.test(r.deploymentId ?? ''))?.deploymentId;
    if (!id) throw new Error('Upload outcome unknown. Inspect Railway before retrying; a deployment may already exist.');
    return { deploymentId: id, mode: live ? 'live (needs your dashboard variables)' : 'dry-run only', verifiedDryRun: false,
      next: live
        ? 'Live mode trades only once you have set BOT_PRIVATE_KEY and BOT_LIVE_TRADING_ENABLED=true in this service\'s variables in Railway\'s dashboard. Until then each run is a dry run, or is refused. Run verify with this deployment UUID after the next scheduled run.'
        : 'Run verify with this deployment UUID after build and the first scheduled run.' };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, file, id] = process.argv.slice(2);
    if (!command || !file) throw new Error('Usage: npm run railway -- plan|deploy|live|verify path/to/public-config.json [deployment-uuid]');
    const result = run(command, JSON.parse(readFileSync(file, 'utf8')), id);
    console.log(JSON.stringify(result, null, 2));
    if (command === 'verify' && !result.verifiedDryRun && !result.verifiedLive) process.exitCode = 2;
  } catch (error) { console.error(error instanceof SyntaxError ? 'Invalid JSON configuration or CLI response' : error.message); process.exitCode = 1; }
}
