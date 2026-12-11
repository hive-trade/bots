// The public record of HiveTrade's sealed vault images (docs/vault-releases.md).
// Each line is one approved image in one fixed shape, with nothing else on it,
// and its tag name is unique: a line's tag message is the line itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const FIELDS = ['tag', 'environment', 'date', 'sourceCommit', 'pcr0', 'pcr1', 'pcr2', 'pageSha256'];
const text = read('vault-releases.jsonl');
// Every line ends with "\n", so what follows the last one is empty.
const lines = text.split('\n');
const afterLastLine = lines.pop();

test('the file is whole lines: the last one ends with a newline, none is blank', () => {
  assert.ok(lines.length > 0, 'the file has no lines');
  assert.equal(afterLastLine, '', 'the last line has no newline: the next appended line would join it');
  lines.forEach((line, i) => assert.notEqual(line.trim(), '', `line ${i + 1} is blank`));
});

test('every line parses and has exactly the documented fields, in order', () => {
  for (const [i, line] of lines.entries()) {
    const at = `line ${i + 1}`;
    let r;
    assert.doesNotThrow(() => { r = JSON.parse(line); }, `${at} is not JSON`);
    const keys = r.pageSha256 === null ? [...FIELDS, 'pageSha256Note'] : FIELDS;
    assert.deepEqual(Object.keys(r), keys, `${at}: fields and their order`);
    assert.equal(JSON.stringify(r), line, `${at}: one compact line, as the tag's message`);
  }
});

test('every value has its format: environment, date, hex lengths and tag name', () => {
  for (const [i, line] of lines.entries()) {
    const at = `line ${i + 1}`;
    const r = JSON.parse(line);
    assert.match(r.environment, /^(dev|production)$/, `${at}: environment`);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, `${at}: date`);
    assert.match(r.sourceCommit, /^[0-9a-f]{40}$/, `${at}: sourceCommit`);
    for (const pcr of ['pcr0', 'pcr1', 'pcr2']) assert.match(r[pcr], /^[0-9a-f]{96}$/, `${at}: ${pcr}`);
    assert.doesNotMatch(r.pcr0, /^0+$/, `${at}: a debug-mode image's pcr0`);
    if (r.pageSha256 === null) assert.ok(typeof r.pageSha256Note === 'string' && r.pageSha256Note.trim() !== '', `${at}: why there is no page hash`);
    else assert.match(r.pageSha256, /^[0-9a-f]{64}$/, `${at}: pageSha256`);
    assert.equal(r.tag, `vault/${r.environment}/${r.pcr0.slice(0, 12)}`, `${at}: tag name`);
  }
});

test('each tag and each image appears once', () => {
  const records = lines.map(line => JSON.parse(line));
  const repeated = key => records.map(r => r[key]).filter((v, i, all) => all.indexOf(v) !== i);
  assert.deepEqual(repeated('tag'), [], 'a tag named twice');
  assert.deepEqual(repeated('pcr0'), [], 'an image listed twice');
});

test('the doc explains every field, and the README links to it', () => {
  const doc = read('docs/vault-releases.md');
  for (const field of [...FIELDS, 'pageSha256Note']) assert.ok(doc.includes(`\`${field}\``), field);
  assert.match(read('README.md'), /\]\(docs\/vault-releases\.md\)/);
});
