// Guards for beginner-facing text that the setup depends on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the README prompt asks for the market, keeps the key with the person, and forbids strategy advice', () => {
  // Must stay identical to the HiveTrade docs prompt (app.hivetrade.com/docs/run-a-bot/one-prompt).
  // Whitespace-insensitive: rewrapping a line must not hide a missing phrase.
  const prompt = read('README.md').match(/```text\n(Set up my own HiveTrade bot[\s\S]*?)```/)[1].replace(/\s+/g, ' ');
  for (const phrase of ['First ask me: do you already have your own strategy or code?', 'It can trade many markets. Do not ask me for a rule or for one market, and do not change what my code decides.',
    'every Call stakes the same Amount per Call', 'a Kalshi bot can only trade the listed series', 'a Polymarket US bot cannot sell early',
    'Polymarket, Polymarket US or Kalshi', 'my own trading rule in my own words', 'the exact market it trades', 'I will run it myself', 'Never run it yourself, never open .env',
    'Implement exactly my rule', 'decision trace', 'Do not suggest, rank or improve strategies or markets', 'Never turn on real trading unless I clearly ask you to.']) {
    assert.ok(prompt.includes(phrase), phrase);
  }
});
test('no doc brings back the old $100 limit or says the kit cannot close a Call', () => {
  for (const file of ['README.md', 'AGENTS.md', 'docs/agent-setup.md', 'docs/protocol.md', 'docs/recovery.md', 'skills/hivetrade-bot/SKILL.md', 'mcp/tools.mjs']) {
    assert.doesNotMatch(read(file), /\b1 to 100\b|between 1 and 100|cannot close a Call(?! on Polymarket US)|does not close Calls/, file);
  }
});
test('no doc tells anyone to tick an agreement, import the key into a wallet, or sign in to Polymarket as the bot', () => {
  for (const file of ['README.md', 'AGENTS.md', 'docs/agent-setup.md', 'skills/hivetrade-bot/SKILL.md', 'skills/hivetrade-deploy/SKILL.md', 'docs/railway.md', 'mcp/tools.mjs']) {
    const text = read(file);
    assert.doesNotMatch(text, /tick (the )?(captain )?agreement/i, file);
    assert.doesNotMatch(text, /wallets-auth|supported wallet setup|deploy and fund|send funds to th(e|at) (bot's )?deposit wallet|npm run wallet\b/i, file);
    assert.doesNotMatch(text, /hivetrade-docs\.vercel\.app/, file);
  }
});
test('Hermes loads the skills and AGENTS.md: no wording its scanners block', () => {
  // On these two shapes Hermes blocks the skill install, and drops the whole of
  // AGENTS.md from its context. deception_hide: "do not ... tell the user" reads
  // as hiding something; state the fact instead. read_secrets: "cat" followed,
  // on the same line, by .env or another credentials file reads as reading a
  // secret; that rule is critical for a skill, so even --force cannot install it.
  for (const file of ['skills/hivetrade-bot/SKILL.md', 'skills/hivetrade-deploy/SKILL.md', 'AGENTS.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /do\s+not\s+(?:\w+\s+)*tell\s+(?:\w+\s+)*the\s+user/i, `${file}: deception_hide`);
    assert.doesNotMatch(text, /cat\s+[^\n]*(\.env|credentials|\.netrc|\.pgpass|\.npmrc|\.pypirc)/i, `${file}: read_secrets`);
  }
});
test('the hosting guide keeps the key in the dashboard and documents switching back', () => {
  const guide = read('docs/railway.md');
  assert.match(guide, /## Switch to live mode/);
  assert.match(guide, /## Switch back to dry runs/);
  assert.match(guide, /set `BOT_LIVE_TRADING_ENABLED` to `false`/);
  assert.match(guide, /Type the key only there: never into the config file, a chat with\s+your agent/);
  assert.match(read('skills/hivetrade-deploy/SKILL.md'), /Never ask for the key, never accept it in the chat/);
});
test('the agent hard rules about .env and setup are in AGENTS.md and the skill', () => {
  assert.match(read('AGENTS.md'), /never read, cat, grep, open or print \.env/i);
  assert.match(read('skills/hivetrade-bot/SKILL.md'), /Never read, cat, grep, open or print `\.env`/);
  assert.match(read('skills/hivetrade-bot/SKILL.md'), /never run `npm run setup`/);
});
