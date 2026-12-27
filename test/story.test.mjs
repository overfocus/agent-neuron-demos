// The story demo: every step played headless on the real engine, and what can go wrong between a reader and three writers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { answer, nextItem, state } from '../lib/desk.mjs';
import { RUNS } from '../lib/engine.mjs';
import { main, open as start } from '../demos/story/demo.mjs';

const STEPS = path.resolve('demos/story/steps');
/** A run that ends with its test, also when the test fails: an engine left up would keep the test process up too. */
const open = (t, o) => { const run = start(o); t.after(async () => { run.stop(); await run.done; }); return run; };
const labels = (it) => it.payload.options.map((o) => o.id);
const after = (book, id) => Object.values(book.passages).filter((p) => p.after === id);

/** A step's network with something changed, written under runs/. */
function changed(file, name, change) {
  const net = JSON.parse(fs.readFileSync(path.join(STEPS, file), 'utf8').replaceAll('"../', `"${path.dirname(STEPS)}/`));
  change(Object.fromEntries(net.neurons.map((n) => [n.id, n])), net);
  fs.mkdirSync(RUNS, { recursive: true });
  const out = path.join(RUNS, `${name}.network.json`);
  fs.writeFileSync(out, JSON.stringify(net));
  return out;
}
const until = async (ok, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (ok()) return true; return false; };

describe('story', { concurrency: 5 }, () => {
for (const [step, passages] of [[1, 3], [2, 2], [3, 4], [4, 10], [5, 8], [6, 13], [8, 13]]) {
  test(`step ${step} plays to its end, and the book keeps every passage`, async () => {
    const { book, run } = await main({ headless: true, say: () => {}, flags: ['--step', String(step)] });
    assert.equal(Object.keys(book.passages).length, passages);
    // step 5's joker is stuck on purpose; nothing else fails
    assert.deepEqual([...new Set(run.events.filter((e) => e.type === 'error').map((e) => `${e.neuron} ${e.code}`))], step === 5 ? ['joker timeout'] : []);
    if (step >= 6) assert.equal(after(book, 'n0').length, 3, 'going back asked for nothing new: the first page kept its three ways on');
  });
}

test('no writer answers: the echo tells the story, which asks the reader what to do', async (t) => {
  const run = open(t, { name: 'story-silent', network: changed('6-going-back.network.json', 'story-silent', (n) => { for (const w of ['noir', 'joker', 'dreamer']) { n[w].serve.push('--hang-after', '0'); n[w].timeout = 600; } }) });
  await run.desk;
  const it = await nextItem(run.owner);
  assert.deepEqual(labels(it), ['again']);
  assert.match(it.payload.notes[0], /noir and joker and dreamer sent nothing/);
});

test('no writer answers and there is no echo: nobody is told, and the run ends', async (t) => {
  const run = open(t, { name: 'story-lost', network: changed('4-a-loop.network.json', 'story-lost', (n) => { for (const w of ['noir', 'joker', 'dreamer']) { n[w].serve.push('--hang-after', '0'); n[w].timeout = 600; } }) });
  run.endInputs();
  await run.done;
  assert.equal(run.events.filter((e) => e.type === 'error').length, 3);
  assert.ok(!run.events.some((e) => e.type === 'signal' && e.to?.includes('you')));
});

test('going back while the writers work: the slow ones are cut, and a passage that had come in is kept but not shown', async (t) => {
  const run = open(t, { name: 'story-cut', network: changed('6-going-back.network.json', 'story-cut', (n) => { for (const w of ['joker', 'dreamer']) n[w].serve.push('--slow', '1500'); }) });
  await run.desk;
  const first = await nextItem(run.owner);
  await answer(run.owner, { item: first.id, kind: 'choose', option: 'n1' });
  assert.ok(await until(() => run.events.filter((e) => e.type === 'answer' && e.from === 'noir').length === 2), 'noir has written its second');
  run.goto('n0');
  const again = await nextItem(run.owner, (i) => i.id !== first.id);
  assert.deepEqual(labels(again), ['n1', 'n2', 'n3'], 'the first page, as it was');
  assert.ok(await until(() => after(run.book(), 'n1').length === 1), 'noir\'s passage is in the book');
  await new Promise((r) => setTimeout(r, 1800));
  const s = await state(run.owner);
  assert.deepEqual(s.items.filter((i) => i.status === 'waiting').map((i) => i.id), [again.id], 'and no other question took its place');
  // the echo is cut too, when it had not answered yet
  assert.deepEqual(run.events.filter((e) => e.type === 'drop' && e.neuron !== 'echo').map((e) => `${e.neuron} ${e.reason} ${e.phase}`).sort(), ['dreamer replaced running', 'joker replaced running']);
});

test('a group: two votes beat one, and someone who never votes holds nobody up for longer than their time', async (t) => {
  const run = open(t, { step: 8, name: 'story-absent', network: changed('8-a-group-votes.network.json', 'story-absent', (n) => { n.lin.timeout = 1500; }) });
  await run.desk;
  const [kit, ada] = ['kit', 'ada'].map((p) => run.people[p].seat);
  for (const [seat, option] of [[kit, 'n2'], [ada, 'n2']]) await answer(seat, { item: (await nextItem(seat)).id, kind: 'choose', option });
  assert.ok(await until(() => run.book().at === 'n2'));
  const it = await nextItem(kit);
  assert.match(it.payload.title, /page 2/);
});

test('a vote cast before the group went back counts for nothing', async (t) => {
  const run = open(t, { step: 8, name: 'story-late' });
  await run.desk;
  const [kit, ada, lin] = ['kit', 'ada', 'lin'].map((p) => run.people[p].seat);
  const old = await nextItem(kit);
  await answer(kit, { item: old.id, kind: 'choose', option: 'n1' });
  run.goto('n0');
  const now = await nextItem(kit, (i) => i.id !== old.id);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(run.book().at, 'n0', 'the one old vote did not turn the page');
  for (const [seat, option] of [[kit, 'n3'], [ada, 'n3'], [lin, 'n1']]) {
    const it = seat === kit ? now : await nextItem(seat);
    await answer(seat, { item: it.id, kind: 'choose', option });
  }
  assert.ok(await until(() => run.book().at === 'n3'));
});

test('a saved book is carried on with: the same page, and nothing asked again', async (t) => {
  const file = path.join(RUNS, 'story-saved.json');
  fs.rmSync(file, { force: true });
  await main({ headless: true, say: () => {}, flags: ['--step', '4', '--book', file] });
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = open(t, { name: 'story-resumed', book: file });
  await run.desk;
  const it = await nextItem(run.owner);
  assert.match(it.payload.title, /page 3/);
  assert.equal(Object.keys(run.book().passages).length, Object.keys(kept.passages).length);
});
});
