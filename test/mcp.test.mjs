import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverMessageAddress } from 'viem';
import { TOOLS, callTool } from '../mcp/tools.mjs';
import { createIdentity } from '../lib/setup.mjs';
import { readPublicSettings, botSigner, publicSigningAddress } from '../mcp/env-file.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const deps = { generatePrivateKey, privateKeyToAccount };
const SECRET = /0x[0-9a-fA-F]{64}/;

function kit(t, botSource = 'console.log("fixture")') {
  const dir = mkdtempSync(join(tmpdir(), 'hivetrade-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(join(root, '.env.example'), join(dir, '.env.example'));
  writeFileSync(join(dir, 'bot.mjs'), botSource);
  return dir;
}
// Stands in for the person running npm run setup in their own terminal.
const makeIdentity = dir => createIdentity({ dir, template: readFileSync(join(dir, '.env.example'), 'utf8'), generatePrivateKey, privateKeyToAccount });
const text = result => result.content.map(c => c.text).join('\n');
const json = result => { assert.ok(!result.isError, text(result)); return JSON.parse(text(result)); };
const keyOf = dir => readFileSync(join(dir, '.env'), 'utf8').match(/BOT_PRIVATE_KEY=(.*)/)[1];
const fetchReturning = (status, body, calls = []) => async (url, options) => {
  calls.push({ url, options });
  return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};

test('the tool list has no way to post a Call, enable live trading, fund, create a key or touch credentials', () => {
  const names = TOOLS.map(t => t.name);
  assert.deepEqual(names, ['get_setup_status', 'get_signing_key_command', 'update_settings', 'prepare_registration', 'check_registration', 'set_hive_id', 'get_bot_status', 'find_market', 'list_strategies', 'get_deploy_guide', 'dry_run']);
  for (const name of names) assert.doesNotMatch(name, /signal|live|fund|withdraw|credential|order|trade|create/);
});

// A client may skip its approval prompt for a tool marked readOnlyHint (Hermes
// does on a server set to trust: untrusted), so the mark has to be true.
const READ_ONLY = ['get_setup_status', 'get_signing_key_command', 'get_bot_status', 'find_market', 'list_strategies', 'get_deploy_guide'];
test('the read-only mark is on exactly the tools that change nothing', () => {
  assert.deepEqual(TOOLS.filter(t => t.annotations?.readOnlyHint === true).map(t => t.name), READ_ONLY);
  for (const t of TOOLS) assert.ok(t.annotations === undefined || t.annotations.readOnlyHint === true, t.name);
});

// Every file and folder, with its mode and (for files) its contents.
const snapshot = dir => Object.fromEntries(readdirSync(dir, { recursive: true }).sort().map(f => {
  const stat = statSync(join(dir, f));
  return [f, { mode: stat.mode & 0o777, text: stat.isDirectory() ? '(folder)' : readFileSync(join(dir, f), 'utf8') }];
}));
// Arguments that reach each tool's writing path, if it has one (dev is the non-default environment).
const writingPathArgs = {
  get_setup_status: {}, get_signing_key_command: { environment: 'dev' }, update_settings: { settings: { EXAMPLE_SIDE: 'NO' } },
  prepare_registration: { name: 'Bot', venue: 'kalshi', environment: 'dev' }, check_registration: { environment: 'dev' },
  set_hive_id: { hiveId: 5 }, get_bot_status: { environment: 'dev' }, find_market: { link: 'https://polymarket.com/event/will-x-win' },
  list_strategies: {}, get_deploy_guide: {}, dry_run: {},
};
test('every tool marked read-only leaves the bot folder exactly as it was', async t => {
  const request = async url => (new URL(url).pathname === '/markets'
    ? [{ slug: 'will-x-win', question: 'Will X win?', active: true, closed: false, acceptingOrders: true, endDate: '2099-01-01T00:00:00Z' }] : []);
  const bare = kit(t); // no .env yet
  const fresh = kit(t); makeIdentity(fresh);
  const registered = kit(t); makeIdentity(registered);
  await callTool('set_hive_id', { hiveId: 9 }, { dir: registered, deps });
  for (const tool of TOOLS.filter(t => t.annotations?.readOnlyHint)) {
    assert.ok(tool.name in writingPathArgs, `add arguments for ${tool.name}`);
    let ran = false;
    for (const dir of [bare, fresh, registered]) {
      const before = snapshot(dir);
      const result = await callTool(tool.name, writingPathArgs[tool.name], { dir, deps, fetch: statusFetch(), request, now: () => 1789480000000 });
      ran ||= !result.isError;
      assert.deepEqual(snapshot(dir), before, `${tool.name} changed the bot folder`);
    }
    assert.ok(ran, `${tool.name} failed in every folder, so this proved nothing about it`);
  }
});

test('the server sends the read-only marks to an MCP client', async t => {
  const child = spawn(process.execPath, [join(root, 'mcp/server.mjs')], { env: { ...process.env, HIVETRADE_BOT_DIR: kit(t) } });
  t.after(() => child.kill());
  const waiting = new Map();
  let buffered = '';
  child.stdout.on('data', chunk => {
    const lines = (buffered += chunk).split('\n');
    buffered = lines.pop();
    for (const line of lines.filter(Boolean)) { const message = JSON.parse(line); waiting.get(message.id)?.(message); }
  });
  const ask = (id, method, params) => new Promise((resolve, reject) => {
    waiting.set(id, resolve);
    setTimeout(() => reject(new Error(`no answer to ${method}`)), 10000).unref();
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await ask(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const { tools } = (await ask(2, 'tools/list', {})).result;
  assert.equal(tools.length, TOOLS.length);
  assert.deepEqual(tools.filter(tool => tool.annotations?.readOnlyHint === true).map(tool => tool.name), READ_ONLY);
});

test('get_signing_key_command creates nothing: it tells the person to run npm run setup themselves', async t => {
  // Owner 2026-10-25: the person creates the key, the agent never runs the command.
  const dir = kit(t);
  const out = json(await callTool('get_signing_key_command', {}, { dir, deps }));
  assert.equal(out.done, false); assert.equal(out.command, 'npm run setup');
  assert.ok(out.tellThePerson.some(line => line.includes('npm run setup')));
  assert.match(out.agentRules, /Do not run the command yourself/);
  assert.ok(!existsSync(join(dir, '.env')), 'no key was created');
  assert.equal(json(await callTool('get_signing_key_command', { environment: 'dev' }, { dir, deps })).command, 'npm run setup -- --dev');
  makeIdentity(dir);
  const done = await callTool('get_signing_key_command', {}, { dir, deps });
  assert.doesNotMatch(text(done), SECRET);
  assert.equal(json(done).signingAddress, privateKeyToAccount(keyOf(dir)).address);
});

test('get_signing_key_command refuses a folder that is not the kit', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hivetrade-empty-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = await callTool('get_signing_key_command', {}, { dir, deps });
  assert.ok(result.isError); assert.ok(!existsSync(join(dir, '.env')));
});

test('.env helpers never hand the key to a tool: settings omit it, the signer exposes only the address', t => {
  const dir = kit(t);
  makeIdentity(dir);
  const key = keyOf(dir);
  const settings = readPublicSettings(dir);
  assert.ok(!('BOT_PRIVATE_KEY' in settings)); assert.ok(!JSON.stringify(settings).includes(key)); assert.equal(settings.signingKeyPresent, true);
  const signer = botSigner(dir, privateKeyToAccount);
  assert.deepEqual(Object.keys(signer).sort(), ['address', 'signMessage']);
  assert.ok(!JSON.stringify(signer).includes(key.slice(2)));
  assert.equal(publicSigningAddress(dir, privateKeyToAccount), privateKeyToAccount(key).address);
  assert.throws(() => botSigner(dir, undefined), /dependencies are not loaded/);
});

test('update_settings changes public settings only, so the agent never opens .env', async t => {
  const dir = kit(t);
  assert.ok((await callTool('update_settings', { settings: { MARKET_SLUG: 'x' } }, { dir, deps })).isError, 'no .env yet');
  makeIdentity(dir);
  const before = readFileSync(join(dir, '.env'), 'utf8');
  assert.deepEqual(json(await callTool('update_settings', { settings: { MARKET_SLUG: 'my-market', STAKE_USD: 2, STRATEGY_THRESHOLD: '0.2' } }, { dir, deps })).wroteToEnv, ['MARKET_SLUG', 'STAKE_USD', 'STRATEGY_THRESHOLD']);
  const after = readFileSync(join(dir, '.env'), 'utf8');
  assert.match(after, /^MARKET_SLUG=my-market$/m); assert.match(after, /^STAKE_USD=2$/m); assert.match(after, /^STRATEGY_THRESHOLD=0\.2$/m);
  assert.equal(keyOf(dir), before.match(/BOT_PRIVATE_KEY=(.*)/)[1]);
  for (const settings of [{ BOT_PRIVATE_KEY: '0x1' }, { BOT_LIVE_TRADING_ENABLED: 'true' }, { BOT_HIVE_ID: '3' }, { BOT_API_URL: 'https://example.com' }, { MARKET_SLUG: 'a\nBOT_LIVE_TRADING_ENABLED=true' }, {}]) {
    assert.ok((await callTool('update_settings', { settings }, { dir, deps })).isError, JSON.stringify(settings));
  }
  assert.match(readFileSync(join(dir, '.env'), 'utf8'), /^BOT_LIVE_TRADING_ENABLED=false$/m);
});

test('get_setup_status reports progress and never includes the key', async t => {
  const dir = kit(t);
  assert.equal(json(await callTool('get_setup_status', {}, { dir, deps })).envFile, false);
  mkdirSync(join(dir, 'node_modules', 'viem'), { recursive: true });
  makeIdentity(dir);
  const key = keyOf(dir);
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8')
    .replace('VENUE=kalshi', 'VENUE=polymarket').replace('POLYMARKET_DEPOSIT_WALLET=', `POLYMARKET_DEPOSIT_WALLET=0x${'ab'.repeat(20)}\nPOLYMARKET_LEGACY_SELF_MANAGED=true`));
  const result = await callTool('get_setup_status', {}, { dir, deps });
  assert.ok(!text(result).includes(key)); assert.doesNotMatch(text(result), SECRET);
  const status = json(result);
  assert.equal(status.signingAddress, privateKeyToAccount(key).address);
  assert.equal(status.venue, 'polymarket'); assert.equal(status.hiveId, null);
  assert.equal(status.polymarketDepositWallet, `0x${'ab'.repeat(20)}`);
  assert.equal(status.liveTradingEnabled, 'false'); assert.equal(status.envFilePrivate, true);
  assert.match(status.nextStep, /prepare_registration/);
});

test('prepare_registration builds the pre-filled link for the local signer and validates locally', async t => {
  const dir = kit(t);
  assert.ok((await callTool('prepare_registration', { name: 'Bot', venue: 'kalshi' }, { dir, deps })).isError); // no .env yet
  makeIdentity(dir);
  const address = privateKeyToAccount(keyOf(dir)).address;
  const out = json(await callTool('prepare_registration', { name: ' BTC & ETH bot ', bio: 'Buys 15-minute moves + more', category: 'crypto', venue: 'kalshi', amountPerCallUsd: 5 }, { dir, deps }));
  const url = new URL(out.url);
  assert.equal(url.origin, 'https://app.hivetrade.com'); assert.equal(url.pathname, '/bots/new');
  assert.deepEqual(Object.fromEntries(url.searchParams), { name: 'BTC & ETH bot', bio: 'Buys 15-minute moves + more', category: 'Crypto', venue: 'kalshi', signer: address, maxStake: '5', from: 'agent' });
  assert.ok(!out.url.includes('+'), 'spaces are encoded as %20');
  assert.ok(out.instructions.some(line => line.includes(address)));
  assert.ok(!out.instructions.some(line => /tick/i.test(line)), 'a bot Hive has no agreement checkbox to tick');
  assert.equal(new URL(json(await callTool('prepare_registration', { name: 'Dev bot', venue: 'polymarket', environment: 'dev' }, { dir, deps })).url).origin, 'https://dev.hivetrade.com');
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8').replace('BOT_API_URL=https://api.hivetrade.com', 'BOT_API_URL=https://api-dev.hivetrade.com'));
  assert.equal(new URL(json(await callTool('prepare_registration', { name: 'Dev bot', venue: 'kalshi' }, { dir, deps })).url).origin, 'https://dev.hivetrade.com', 'follows BOT_API_URL');
  assert.equal(new URL(json(await callTool('prepare_registration', { name: 'Big bot', venue: 'kalshi', amountPerCallUsd: 2500 }, { dir, deps })).url).searchParams.get('maxStake'), '2500', 'HiveTrade has no $100 limit');
  assert.deepEqual(new URL(json(await callTool('prepare_registration', { name: 'Sports bot', venue: 'kalshi', categories: ['sports', 'Crypto', 'Sports'] }, { dir, deps })).url).searchParams.getAll('category'), ['Sports', 'Crypto'], 'up to four, the first one primary');
  for (const bad of [{ name: 'ab', venue: 'kalshi' }, { name: 'x'.repeat(41), venue: 'kalshi' }, { name: 'Bot', bio: 'x'.repeat(501), venue: 'kalshi' },
    { name: 'Bot', venue: 'hyperliquid' }, { name: 'Bot', venue: 'kalshi', amountPerCallUsd: 0 }, { name: 'Bot', venue: 'kalshi', amountPerCallUsd: 0.5 },
    { name: 'Bot', venue: 'kalshi', category: 'Stocks' }, { name: 'Bot', venue: 'kalshi', categories: ['Crypto', 'Stocks'] },
    { name: 'Bot', venue: 'kalshi', categories: ['Crypto', 'Sports', 'Tech', 'Weather', 'Economy'] }, { name: 'Bot', venue: 'kalshi', environment: 'staging' }]) {
    assert.ok((await callTool('prepare_registration', bad, { dir, deps })).isError, JSON.stringify(bad));
  }
});

test('a dev link makes the later lookup ask dev too (the choice is saved in .env)', async t => {
  // Found live 2026-10-09: prepare_registration(environment: dev) built a dev
  // link, but check_registration then defaulted to prod and could never find
  // the Hive the person had just created on dev.
  const dir = kit(t);
  makeIdentity(dir);
  json(await callTool('prepare_registration', { name: 'Dev bot', venue: 'kalshi', environment: 'dev' }, { dir, deps }));
  assert.match(readFileSync(join(dir, '.env'), 'utf8'), /^BOT_API_URL=https:\/\/api-dev\.hivetrade\.com$/m);
  const seen = [];
  const fetch = async (url) => { seen.push(String(url)); return new Response(JSON.stringify({ code: 'BOT_NOT_REGISTERED' }), { status: 404, headers: { 'content-type': 'application/json' } }); };
  const out = json(await callTool('check_registration', {}, { dir, deps, fetch }));
  assert.equal(out.environment, 'dev');
  assert.ok(seen[0].startsWith('https://api-dev.hivetrade.com/'), seen[0]);
  // Once registered on dev, asking for a prod link is refused, not silently re-pointed.
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8') + 'BOT_HIVE_ID=4261\n');
  assert.ok((await callTool('prepare_registration', { name: 'Prod bot', venue: 'kalshi', environment: 'prod' }, { dir, deps })).isError);
  assert.match(readFileSync(join(dir, '.env'), 'utf8'), /^BOT_API_URL=https:\/\/api-dev\.hivetrade\.com$/m);
});

test('check_registration signs whoami and writes BOT_HIVE_ID, keeping other lines and 0600', async t => {
  const dir = kit(t);
  makeIdentity(dir);
  const key = keyOf(dir);
  const before = readFileSync(join(dir, '.env'), 'utf8').replace('BOT_API_URL=https://api.hivetrade.com', 'BOT_API_URL=https://api-dev.hivetrade.com');
  writeFileSync(join(dir, '.env'), before);
  const calls = [];
  const fetch = fetchReturning(200, { hiveId: 77, name: 'My bot', handle: 'my_bot', venue: 'polymarket' }, calls);
  const result = await callTool('check_registration', {}, { dir, deps, fetch, now: () => 1789480000000 });
  assert.doesNotMatch(text(result), SECRET);
  const out = json(result);
  assert.equal(out.hiveId, 77); assert.equal(out.environment, 'dev'); assert.deepEqual(out.replaced, ['VENUE was kalshi']);
  assert.equal(calls[0].url, 'https://api-dev.hivetrade.com/api/bot/whoami');
  assert.equal(calls[0].options.method, 'POST');
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(Object.keys(body).sort(), ['issuedAt', 'signature']);
  assert.equal(body.issuedAt, 1789480000000);
  assert.equal(await recoverMessageAddress({ message: 'hivetrade:bot-whoami:1789480000000', signature: body.signature }), privateKeyToAccount(key).address);
  const after = readFileSync(join(dir, '.env'), 'utf8');
  assert.equal(statSync(join(dir, '.env')).mode & 0o777, 0o600);
  const expected = before.replace('BOT_HIVE_ID=', 'BOT_HIVE_ID=77').replace('VENUE=kalshi', 'VENUE=polymarket');
  assert.equal(after, expected);
});

test('Polymarket: no tool sends the person to fund a bot address; it names the owner\'s budget and allow step in HiveTrade', async t => {
  // Owner 2026-10-25: new bots trade from the owner's own HiveTrade account (pm-op-v1).
  const dir = kit(t);
  makeIdentity(dir);
  const reg = await callTool('check_registration', {}, { dir, deps, fetch: fetchReturning(200, { hiveId: 77, venue: 'polymarket', depositWallet: `0x${'cd'.repeat(20)}` }) });
  const out = json(reg);
  assert.ok(!out.wroteToEnv.includes('POLYMARKET_DEPOSIT_WALLET')); assert.match(out.polymarketLiveTrading, /Amount per Call \(what each Call stakes\) and Total budget/);
  const status = await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ budget: [200, { hiveId: 77, maxStakeUsd: 1 }], whoami: [200, { hiveId: 77, venue: 'polymarket' }] }) });
  assert.match(json(status).polymarketLiveTrading, /own HiveTrade account/);
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8').replace('MARKET_SLUG=', 'MARKET_SLUG=my-market'));
  mkdirSync(join(dir, 'node_modules', 'viem'), { recursive: true });
  const setup = json(await callTool('get_setup_status', {}, { dir, deps }));
  for (const line of [JSON.stringify(out), setup.nextStep, text(status)]) assert.doesNotMatch(line, /send funds|fund the bot|deposit wallet address|bind-wallet/i);
  assert.match(setup.nextStep, /allows the bot to trade/);
});
test('check_registration explains not-created, missing route and clock skew without writing', async t => {
  const dir = kit(t);
  makeIdentity(dir);
  const before = readFileSync(join(dir, '.env'), 'utf8');
  const notYet = json(await callTool('check_registration', {}, { dir, deps, fetch: fetchReturning(404, { error: 'No bot Hive', code: 'BOT_NOT_REGISTERED' }) }));
  assert.equal(notYet.registered, false); assert.match(notYet.message, /Not created yet/);
  const missing = json(await callTool('check_registration', {}, { dir, deps, fetch: fetchReturning(404, { error: 'Not found' }) }));
  assert.equal(missing.lookupUnavailable, true); assert.match(missing.message, /set_hive_id/);
  const skew = await callTool('check_registration', {}, { dir, deps, fetch: fetchReturning(401, { error: 'stale' }) });
  assert.ok(skew.isError); assert.match(text(skew), /clock/);
  const broken = await callTool('check_registration', {}, { dir, deps, fetch: fetchReturning(200, { hiveId: 'x' }) });
  assert.ok(broken.isError);
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), before);
});

test('tools called without deps load them, and never call a valid key invalid', async t => {
  // Found 2026-10-25: a script calling callTool without deps was told '.env has
  // no valid signing key' for a valid key, which pushes toward a new identity.
  const dir = kit(t);
  makeIdentity(dir);
  const address = privateKeyToAccount(keyOf(dir)).address;
  const link = json(await callTool('prepare_registration', { name: 'My bot', venue: 'polymarket' }, { dir }));
  assert.equal(new URL(link.url).searchParams.get('signer'), address);
  assert.equal(json(await callTool('get_setup_status', {}, { dir })).signingAddress, address);
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8').replace(/BOT_PRIVATE_KEY=.*/, 'BOT_PRIVATE_KEY=0x1234'));
  const bad = await callTool('prepare_registration', { name: 'My bot', venue: 'polymarket' }, { dir, deps });
  assert.ok(bad.isError); assert.match(text(bad), /Restore \.env from your backup/);
});
test('set_hive_id writes only BOT_HIVE_ID and rejects junk', async t => {
  const dir = kit(t);
  makeIdentity(dir);
  const before = readFileSync(join(dir, '.env'), 'utf8');
  assert.equal(json(await callTool('set_hive_id', { hiveId: '12' }, { dir, deps })).hiveId, 12);
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), before.replace('BOT_HIVE_ID=', 'BOT_HIVE_ID=12'));
  for (const hiveId of ['1.5', '-3', 'abc', '12\nBOT_LIVE_TRADING_ENABLED=true', 0]) assert.ok((await callTool('set_hive_id', { hiveId }, { dir, deps })).isError);
  assert.match(readFileSync(join(dir, '.env'), 'utf8'), /^BOT_LIVE_TRADING_ENABLED=false$/m);
});

function statusFetch({ budget = [200, { hiveId: 9, maxStakeUsd: 2, dailyBudgetUsd: 10, remainingUsd: 10, openCallCount: 1, paused: false }],
  whoami = [200, { hiveId: 9, name: 'BTC bot', handle: 'btc_bot', venue: 'kalshi' }], hive = [404, { error: 'Hive not found' }] } = {}, calls = []) {
  return async (url, options = {}) => {
    calls.push({ url, options });
    const [status, body] = url.endsWith('/api/bot/budget') ? budget : url.endsWith('/api/bot/whoami') ? whoami : hive;
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
}
test('get_bot_status confirms a Private Hive with the bot\'s signed reads', async t => {
  // Found 2026-10-25: the public lookup cannot see a Private Hive (the form's
  // default), and the tool told the person their correct settings were wrong.
  const dir = kit(t);
  makeIdentity(dir);
  const address = privateKeyToAccount(keyOf(dir)).address;
  await callTool('set_hive_id', { hiveId: 9 }, { dir, deps });
  const calls = [];
  const result = await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({}, calls), now: () => 1789480000000 });
  assert.doesNotMatch(text(result), SECRET);
  const out = json(result);
  assert.equal(out.found, true); assert.equal(out.publicPage, false); assert.match(out.note, /Private Hive/);
  assert.doesNotMatch(text(result), /Check BOT_HIVE_ID/);
  assert.equal(out.name, 'BTC bot'); assert.equal(out.venue, 'kalshi'); assert.equal(out.amountPerCallUsd, 2); assert.equal(out.openCalls, 1);
  assert.ok(!('dailyBudgetUsd' in out) && !('remainingUsd' in out), 'the legacy daily budget is not a limit, so it is not shown');
  assert.equal(calls[0].url, 'https://api.hivetrade.com/api/bot/budget'); assert.equal(calls[0].options.method, 'POST');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(await recoverMessageAddress({ message: 'hivetrade:bot-budget:1789480000000', signature: body.signature }), address);
});
test('get_bot_status adds public page data when the Hive is public', async t => {
  const dir = kit(t);
  makeIdentity(dir);
  await callTool('set_hive_id', { hiveId: 9 }, { dir, deps });
  const hive = { id: 9, username: 'btc_bot', displayName: 'BTC bot', executionVenue: 'kalshi', isBot: true, memberCount: 3, resolvedCalls: 4,
    recentMarkets: [{ question: 'old', status: 'resolved', createdAt: '2026-06-01T00:00:00Z', influencerPosition: 'no' },
      { question: 'new', status: 'open', createdAt: '2026-07-01T00:00:00Z', influencerPosition: 'yes' }, null] };
  const out = json(await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ hive: [200, hive] }) }));
  assert.equal(out.publicPage, true); assert.equal(out.memberCount, 3);
  assert.deepEqual(out.lastCall, { question: 'new', side: 'yes', status: 'open', createdAt: '2026-07-01T00:00:00Z' });
  const sparse = json(await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ whoami: [404, {}], hive: [200, {}] }) }));
  assert.equal(sparse.lastCall, null); assert.equal(sparse.memberCount, null); assert.equal(sparse.found, true);
});
test('get_bot_status names a real mismatch, an unregistered key and clock skew', async t => {
  const dir = kit(t);
  makeIdentity(dir);
  await callTool('set_hive_id', { hiveId: 9 }, { dir, deps });
  const other = json(await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ budget: [200, { hiveId: 12, maxStakeUsd: 1 }] }) }));
  assert.equal(other.hiveIdMismatch, true); assert.match(other.message, /belongs to Hive 12/);
  const none = json(await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ budget: [401, { error: 'signer is not a registered bot' }] }) }));
  assert.equal(none.found, false); assert.match(none.message, /No bot Hive on prod uses this signing address/);
  const skew = await callTool('get_bot_status', {}, { dir, deps, fetch: statusFetch({ budget: [401, { error: 'stale or future-dated request' }] }) });
  assert.ok(skew.isError); assert.match(text(skew), /clock/);
});

test('dry_run forces live trading off, gives the run no key and hides key-like lines', async t => {
  const dir = kit(t, `
    console.log(JSON.stringify({ live: process.env.BOT_LIVE_TRADING_ENABLED, key: process.env.BOT_PRIVATE_KEY, options: process.env.NODE_OPTIONS ?? null, hive: process.env.BOT_HIVE_ID }));
    console.log('debug 0x' + 'cd'.repeat(32));
  `);
  makeIdentity(dir);
  writeFileSync(join(dir, '.env'), readFileSync(join(dir, '.env'), 'utf8').replace('BOT_LIVE_TRADING_ENABLED=false', 'BOT_LIVE_TRADING_ENABLED=true'));
  const result = await callTool('dry_run', {}, { dir, deps, env: { PATH: process.env.PATH, BOT_LIVE_TRADING_ENABLED: 'true', NODE_OPTIONS: '--no-warnings' } });
  assert.doesNotMatch(text(result), SECRET);
  const out = json(result);
  assert.equal(out.ok, true); assert.equal(out.liveTrading, false);
  const lines = out.stdout.split('\n');
  assert.deepEqual(JSON.parse(lines[0]), { live: 'false', key: '', options: null, hive: '' }, 'no placeholder Hive ID: a dry run does not need one');
  assert.match(lines[1], /line hidden/); assert.match(out.hiveId, /Not set yet/);
  await callTool('set_hive_id', { hiveId: 42 }, { dir, deps });
  const registered = json(await callTool('dry_run', {}, { dir, deps, env: { PATH: process.env.PATH } }));
  assert.equal(JSON.parse(registered.stdout.split('\n')[0]).hive, '42'); assert.equal(registered.hiveId, undefined);
  assert.doesNotMatch(readFileSync(join(dir, '.env'), 'utf8'), /^BOT_LIVE_TRADING_ENABLED=false$/m, 'the .env flag the person set is left alone');
});

test('plugin manifests point at the MCP server and the marketplace', () => {
  const marketplace = JSON.parse(readFileSync(join(root, '.claude-plugin/marketplace.json'), 'utf8'));
  const plugin = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(marketplace.name, 'hivetrade');
  assert.deepEqual(marketplace.plugins.map(p => [p.name, p.source]), [['hivetrade-bot', './']]);
  assert.equal(plugin.name, 'hivetrade-bot');
  assert.deepEqual(plugin.mcpServers['hivetrade-bot'].args, ['${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs']);
  assert.ok(existsSync(join(root, 'mcp/server.mjs')));
  assert.ok(existsSync(join(root, 'skills/hivetrade-bot/SKILL.md')));
});
