// The guided live mode: the person alone sets BOT_PRIVATE_KEY and
// BOT_LIVE_TRADING_ENABLED=true in the host's dashboard; the helper never sees,
// sets or prints either value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validate, inspectTarget, run, readMarkers, summarize } from '../scripts/railway.mjs';
import { job, LIVE_MODE_JOURNAL_KEY } from '../scripts/railway-job.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const deploymentId = '00000000-0000-4000-8000-000000000002';
const input = { project: id, environment: id, service: id, intervalMinutes: 15, variables: { VENUE: 'kalshi', BOT_HIVE_ID: '7', KALSHI_SERIES: 'KXBTC15M' } };
const status = (service = {}, volumes = []) => ({ id, environments: { edges: [{ node: { id, canAccess: true, serviceInstances: { edges: [{ node: { serviceId: id, ...service } }] }, volumeInstances: { edges: volumes.map(node => ({ node })) } } }] } });
// A throwaway test value, never a real key.
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const noKey = output => !output.includes(KEY) && !output.includes(KEY.slice(2, 10)) && !output.includes(KEY.slice(-8));

// Captures what the wrapper prints, so a test can prove a value never leaves it.
async function captured(fn) {
  const out = []; const log = console.log; const error = console.error;
  console.log = (...a) => out.push(a.join(' ')); console.error = (...a) => out.push(a.join(' '));
  try { return { result: await fn(), output: out.join('\n') }; } finally { console.log = log; console.error = error; }
}

test('live helper never sets the switch or the key, needs the dry-run service and deploys the live wrapper', () => {
  const live = validate(input, { live: true });
  assert.equal(live.variables.BOT_LIVE_TRADING_ENABLED, undefined);
  assert.equal(live.variables.BOT_PRIVATE_KEY, undefined);
  assert.equal(validate(input).variables.BOT_LIVE_TRADING_ENABLED, 'false', 'dry run stays the default');
  for (const key of ['BOT_PRIVATE_KEY', 'BOT_LIVE_TRADING_ENABLED']) {
    assert.throws(() => validate({ ...input, variables: { ...input.variables, [key]: 'true' } }, { live: true }), undefined, key);
  }
  // live needs the service this helper set up: a deployment and its /data volume.
  const volume = [{ serviceId: id, mountPath: '/data' }];
  assert.equal(inspectTarget(status({ latestDeployment: { id } }, volume), input, { live: true }), true);
  assert.throws(() => inspectTarget(status({}, volume), input, { live: true }), /dry run/);
  assert.throws(() => inspectTarget(status({ latestDeployment: { id } }), input, { live: true }), /volume/);
  assert.throws(() => inspectTarget(status({ latestDeployment: { id }, source: { repo: 'x/y' } }, volume), input, { live: true }));
  assert.throws(() => inspectTarget(status({ latestDeployment: { id } }, volume), input), /empty/, 'deploy still refuses an existing deployment');

  const calls = []; let staged; let dockerfile;
  const result = run('live', input, undefined, args => {
    calls.push(args);
    if (args[0] === 'status') return JSON.stringify(status({ latestDeployment: { id } }, volume));
    if (args[0] === 'up') {
      staged = JSON.parse(readFileSync(join(args[1], 'railway.json'), 'utf8'));
      dockerfile = readFileSync(join(args[1], 'Dockerfile'), 'utf8');
      return JSON.stringify({ deploymentId });
    }
    return '{}';
  });
  assert.equal(result.deploymentId, deploymentId);
  assert.match(result.next, /Railway's dashboard/);
  assert.deepEqual(calls.map(c => c[0]), ['whoami', 'status', 'variable', 'up'], 'the existing volume is reused');
  assert(!calls[2].some(a => /^(BOT_LIVE_TRADING_ENABLED|BOT_PRIVATE_KEY)=/.test(a)), 'live never writes either dashboard variable');
  assert(calls[2].includes('KALSHI_SERIES=KXBTC15M'));
  assert(calls.every(c => !c.includes('list')), 'never reads the service variables');
  assert.equal(staged.deploy.startCommand, 'node scripts/railway-job.mjs --live');
  assert.equal(staged.deploy.numReplicas, 1); assert.equal(staged.deploy.restartPolicyType, 'NEVER');
  assert.match(dockerfile, /CMD \["node","scripts\/railway-job.mjs","--live"\]/);
  assert.equal(run('plan', input, undefined, () => assert.fail()).mode, 'dry-run only');
});

test('live wrapper refuses without both dashboard variables, records the first live run in the journal and never prints the key', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'bot-live-'));
  const bot = join(directory, 'fixture.mjs');
  const ran = join(directory, 'ran');
  const env = { RAILWAY_VOLUME_MOUNT_PATH: '/data', RAILWAY_DEPLOYMENT_ID: deploymentId, VENUE: 'kalshi', KALSHI_SERIES: 'KXBTC15M', BOT_HIVE_ID: '7' };
  try {
    // The fixture echoes the key, as a careless strategy or a library error could.
    writeFileSync(bot, `const fs = process.getBuiltinModule('node:fs');
      fs.writeFileSync(${JSON.stringify(ran)}, process.env.BOT_LIVE_TRADING_ENABLED + ':' + (process.env.BOT_PRIVATE_KEY ? 'key' : 'nokey'));
      console.log('TRACE ' + (process.env.BOT_PRIVATE_KEY ?? '')); console.error(process.env.BOT_PRIVATE_KEY ?? '');
      const live = process.env.BOT_LIVE_TRADING_ENABLED === 'true';
      console.log(JSON.stringify({ mode: live ? 'LIVE' : 'DRY RUN' }));
      if (live) console.log(JSON.stringify({ marketId: 42, filled: true }));`);

    // Switched off (the default, and how to switch back): a dry run, the key withheld.
    for (const off of [{}, { BOT_PRIVATE_KEY: KEY }, { BOT_PRIVATE_KEY: KEY, BOT_LIVE_TRADING_ENABLED: 'false' }, { BOT_LIVE_TRADING_ENABLED: 'TRUE' }]) {
      const { result, output } = await captured(() => job({ ...env, ...off }, { live: true, directory, bot }));
      assert.equal(result, true);
      assert.equal(readFileSync(ran, 'utf8'), 'false:nokey');
      const [marker] = readMarkers(output, deploymentId);
      assert.equal(marker.event, 'hivetrade-preview-complete'); assert.equal(marker.liveMode, 'off');
      assert.equal(marker.variables.BOT_PRIVATE_KEY, off.BOT_PRIVATE_KEY ? 'set' : 'not set');
      assert.equal(marker.variables.BOT_LIVE_TRADING_ENABLED, 'not true');
      assert(noKey(output), 'no value or part of the key');
      assert.match(summarize([marker]).next, /switched off/);
      rmSync(ran);
    }

    // The switch on without the key: refused, the bot never starts.
    for (const missing of [{}, { BOT_PRIVATE_KEY: '' }]) {
      const { result, output } = await captured(() => job({ ...env, BOT_LIVE_TRADING_ENABLED: 'true', ...missing }, { live: true, directory, bot }));
      assert.equal(result, false);
      assert(!existsSync(ran), 'nothing ran');
      const [marker] = readMarkers(output, deploymentId);
      assert.equal(marker.event, 'hivetrade-live-refused');
      assert.deepEqual(marker.variables, { BOT_PRIVATE_KEY: 'not set', BOT_LIVE_TRADING_ENABLED: 'true' });
      const summary = summarize([marker]);
      assert.equal(summary.verifiedLive, false); assert.equal(summary.verifiedDryRun, false);
      assert.match(summary.next, /refused/);
    }
    assert(!existsSync(join(directory, 'journal.json')), 'a refusal writes no journal');

    // Both set: live, and the first live run is recorded once in the journal.
    const both = { ...env, BOT_PRIVATE_KEY: KEY, BOT_LIVE_TRADING_ENABLED: 'true' };
    const first = await captured(() => job(both, { live: true, directory, bot }));
    assert.equal(first.result, true);
    assert.equal(readFileSync(ran, 'utf8'), 'true:key');
    assert(noKey(first.output), 'the key never reaches the logs');
    const [liveMarker] = readMarkers(first.output, deploymentId);
    assert.deepEqual(liveMarker, { event: 'hivetrade-live-run', live: true, variables: { BOT_PRIVATE_KEY: 'set', BOT_LIVE_TRADING_ENABLED: 'true' }, firstLiveRun: true, outcome: 'call-sent', marketId: 42 });
    const journal = JSON.parse(readFileSync(join(directory, 'journal.json'), 'utf8'));
    assert.deepEqual(journal.map(r => [r.key, r.event, r.status, r.deploymentId]), [[LIVE_MODE_JOURNAL_KEY, 'first-live-run', 'complete', deploymentId]]);
    assert(noKey(JSON.stringify(journal)));
    const summary = summarize([liveMarker]);
    assert.equal(summary.verifiedLive, true); assert.equal(summary.firstLiveRun, true);
    assert.match(summary.next, /first live run is recorded in the journal/);
    assert.match(summary.next, /BOT_LIVE_TRADING_ENABLED=false/);

    const second = await captured(() => job(both, { live: true, directory, bot }));
    assert.equal(readMarkers(second.output, deploymentId)[0].firstLiveRun, false);
    assert.equal(JSON.parse(readFileSync(join(directory, 'journal.json'), 'utf8')).length, 1, 'recorded once');

    // A lock left by a crashed run: refused, nothing ran.
    rmSync(ran); mkdirSync(join(directory, 'runner.lock'));
    const locked = await captured(() => job(both, { live: true, directory, bot }));
    assert.equal(locked.result, false); assert(!existsSync(ran));
    assert.equal(readMarkers(locked.output, deploymentId)[0].event, 'hivetrade-live-refused');
    rmSync(join(directory, 'runner.lock'), { recursive: true });

    // A failed live run is reported as stopped, still without the key.
    writeFileSync(bot, `console.error(process.env.BOT_PRIVATE_KEY); process.exit(1);`);
    const stopped = await captured(() => job(both, { live: true, directory, bot }));
    assert.equal(stopped.result, false); assert(noKey(stopped.output));
    assert.equal(readMarkers(stopped.output, deploymentId)[0].outcome, 'stopped');

    // The preview wrapper never trades, whatever the dashboard says.
    writeFileSync(bot, `process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(ran)}, process.env.BOT_LIVE_TRADING_ENABLED + ':' + (process.env.BOT_PRIVATE_KEY ? 'key' : 'nokey')); console.log(JSON.stringify({ mode: 'DRY RUN' }));`);
    const preview = await captured(() => job(both, { directory, bot }));
    assert.equal(preview.result, true); assert.equal(readFileSync(ran, 'utf8'), 'false:nokey');
  } finally { rmSync(directory, { recursive: true }); }
});

test('verify reports only presence words and fixed fields, never a forged value', () => {
  const forged = JSON.stringify({ message: JSON.stringify({ event: 'hivetrade-live-refused', deploymentId, volume: true, live: false, reason: KEY, code: KEY, variables: { BOT_PRIVATE_KEY: KEY, BOT_LIVE_TRADING_ENABLED: 'true' } }) });
  const [marker] = readMarkers(forged, deploymentId);
  assert.deepEqual(marker, { event: 'hivetrade-live-refused', live: false, variables: { BOT_LIVE_TRADING_ENABLED: 'true' } });
  assert(noKey(JSON.stringify(summarize([marker]))));
  assert.deepEqual(readMarkers(forged, id), [], 'another deployment');
  const exec = log => args => args[0] === 'deployment' ? JSON.stringify([{ id: deploymentId, status: 'SUCCESS' }]) : log;
  const live = JSON.stringify({ event: 'hivetrade-live-run', deploymentId, volume: true, live: true, firstLiveRun: true, outcome: 'no-trade' });
  const verified = run('verify', input, deploymentId, exec(live));
  assert.equal(verified.verifiedLive, true); assert.equal(verified.firstLiveRun, true); assert.equal(verified.verifiedDryRun, false);
  assert.equal(run('verify', input, deploymentId, exec('build succeeded')).verifiedLive, false);
});
