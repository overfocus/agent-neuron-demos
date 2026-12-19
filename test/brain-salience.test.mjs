// J3 of agent-neuron decision 0035: the brain carries salience. Three vaults, each its owner's peer on a journal;
// the same question twice, a day apart; the second ranking differs from the first as the carried, aged trail says.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DAY, EVAPORATE, QUESTION } from '../demos/brain/salience.mjs';

test('brain --salience: the second run ranks by the trail the first left, aged a day; the trail is in each vault\'s journal', async () => {
  const r = await (await import('../demos/brain/demo.mjs')).main({ say: () => {}, flags: ['--salience'] });
  assert.equal(r.code, 0);
  const [a, b] = [r.first.questions[0], r.second.questions[0]];
  assert.equal(a.q, QUESTION);
  assert.equal(b.q, QUESTION);
  const order = (x) => x.ranking.map((c) => `${c.vault}/${c.note}`);
  // run 1 is cold: every salience 0, ranked by the text alone
  assert.ok(a.ranking.every((c) => c.salience === 0 && c.score === c.text));
  assert.deepEqual(order(a), ['quayside/notes/tide-tables.md', 'quayside/notes/mooring-rules.md', 'boatyard/notes/mooring-cradles.md', 'lighthouse/notes/lamp-log.md', 'boatyard/notes/slip-log.md']);
  // run 2 differs, and in the way the trail says: the notes run 1's questions found rise, the others keep their place
  assert.notDeepEqual(order(b), order(a));
  const rank = (x, note) => order(x).indexOf(note);
  for (const note of ['quayside/notes/mooring-rules.md', 'boatyard/notes/mooring-cradles.md']) assert.ok(rank(b, note) >= 0 && rank(b, note) < rank(a, note), `${note} rose`);
  assert.equal(order(b)[0], 'quayside/notes/mooring-rules.md');
  assert.deepEqual(order(b).filter((n) => n.startsWith('lighthouse')), order(a).filter((n) => n.startsWith('lighthouse')));
  // each score is the text times one plus the salience; the salience is what the journals held, aged: three deposits a day old
  const day = Math.exp(-EVAPORATE * (DAY / 1000));
  for (const c of b.ranking) assert.ok(Math.abs(c.score - c.text * (1 + c.salience)) < 1e-9);
  const sal = (n) => b.ranking.find((c) => `${c.vault}/${c.note}` === n).salience;
  assert.ok(Math.abs(sal('quayside/notes/mooring-rules.md') - 3 * day) < 2e-3, sal('quayside/notes/mooring-rules.md'));
  assert.ok(Math.abs(sal('quayside/notes/tide-tables.md') - day) < 2e-3);
  assert.ok(Math.abs(sal('boatyard/notes/mooring-cradles.md') - 4 * day) < 2e-3);
  // and the journals say the same, read as 4.5.2 says: the house, then the last line of each place
  for (const [vault, v] of Object.entries(r.files.vaults)) {
    const lines = fs.readFileSync(v.journal, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual([lines[0].k, lines[0].net, lines[0].evaporate], ['house', `${vault}-vault`, EVAPORATE]);
    assert.ok(lines.some((l) => l.k === 'ground' && l.place.startsWith('notes/')), `${vault} deposited a note`);
  }
  const was = r.before.find((x) => x.vault === 'quayside' && x.note === 'notes/mooring-rules.md').salience;
  assert.ok(Math.abs(was - sal('quayside/notes/mooring-rules.md')) < 2e-3, 'what the journal held is what the vault ranked by');
  assert.ok(path.isAbsolute(r.dir));
});
