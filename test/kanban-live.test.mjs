// The board in a web page (demos/kanban/live/session.mjs), on the engine built as WebAssembly: the same week, the same
// ends as on this computer, and a run that stays the same however often it is replayed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openSession } from '../demos/kanban/live/session.mjs';
import { WEEK } from '../demos/kanban/week.mjs';

const at = (f) => new URL(`../demos/kanban/${f}`, import.meta.url), json = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
// Every board here is opened from the same files, as a page does when it starts over.
const FILES = { wasm: fs.readFileSync(at('engine/neuron.wasm')), network: json('kanban.network.json'), checks: json('checks.network.json'), grants: json('team.grants.json') };
const open = (cards) => openSession({ ...FILES, cards });
const card = (o = {}) => ({ title: 'A card', size: 'S', priority: 1, items: ['One thing'], script: { flaws: 0 }, ...o });
const until = async (s, ok, ms = 120_000) => { for (const end = s.t + ms; s.t < end;) { if (ok()) return true; await s.advance(100); } return false; };
const is = (s, id, col) => until(s, () => s.cards()[id]?.column === col);

test('the week ends as it does on this computer, and every feature did its part', async () => {
  const s = await open(WEEK);
  await s.importIssues();
  assert.ok(await until(s, () => s.cards().c8));
  for (const id of Object.keys(s.cards())) await s.move(id, 'ready');
  await s.advance(500);
  assert.equal(s.cards().c2.column, 'Doing');
  await s.edit('c2', { title: 'Order a cake online, or by phone' });
  await is(s, 'c1', 'Approve');
  assert.match((await s.choose('ada', 'c1', 'ship')).why, /not granted/);
  const over = () => Object.values(s.cards()).every((c) => ['Done', 'Cancelled'].includes(c.column));
  let most = 0;
  for (let i = 0; !over() && i < 2000; i++) {
    for (const c of Object.values(s.cards())) {
      if (c.column === 'Approve') await s.choose('sam', c.id, 'ship');
      if (c.column === 'Blocked') await s.choose('ada', c.id, s.live.includes(c.id) ? 'shipped' : 'cancel');
    }
    const before = JSON.stringify(s.events);
    await s.advance(100);
    if (i % 25 === 0) assert.ok(JSON.stringify(s.events).startsWith(before.slice(0, -1)), 'what has happened stays as it was');
    most = Math.max(most, Object.values(s.cards()).filter((c) => c.column === 'Doing').length);
  }
  const cards = Object.values(s.cards());
  assert.deepEqual(cards.filter((c) => c.column !== 'Done').map((c) => [c.id, c.column]), [['c4', 'Cancelled']]);
  assert.deepEqual([...s.live].sort(), ['c1', 'c2', 'c3', 'c5', 'c6', 'c7', 'c8']);
  assert.equal(most, 3);
  const closed = s.purses.filter((p) => p.left !== undefined);
  assert.ok(closed.length > 10);
  for (const p of closed) assert.equal(p.of - p.spent, p.left, 'the effort shown on a card is the engine\'s own count');
  assert.deepEqual([...new Set(s.log.map((l) => l.feature))].sort(), ['budget', 'each', 'effect', 'gather', 'ground', 'replaces', 'retry', 'roles', 'threshold']);
});

test('Ready goes by priority, and by what was changed while a card waited', async () => {
  const s = await open([1, 1, 1, 2, 9, 5].map((priority) => card({ priority, size: 'M' })));
  for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) await s.move(id, 'ready');
  await s.move('c4', 'priority', 9.4);
  await s.move('c5', 'priority', 0);
  for (const id of ['c4', 'c5', 'c6']) assert.ok(await is(s, id, 'Approve'), id);
  const given = s.events.filter((e) => e.type === 'signal' && e.from === 'board' && e.to.includes('assign')).map((e) => e.payload.data.card.id);
  assert.deepEqual(given, ['c1', 'c2', 'c3', 'c4', 'c6', 'c5']);
});

test('a card dropped while somebody works on it is cut, and one going round for ever is stopped', async () => {
  const s = await open([card({ size: 'L' }), card({ size: 'L', script: { flaws: 99 } })]);
  await s.move('c1', 'ready');
  await s.move('c2', 'ready');
  await s.advance(800);
  await s.move('c1', 'cancel');
  await s.advance(10);
  assert.equal(s.cards().c1.column, 'Cancelled');
  assert.ok(s.events.some((e) => e.type === 'drop' && e.neuron.startsWith('dev-') && e.phase === 'running'));
  assert.ok(await is(s, 'c2', 'Blocked'));
  assert.match(s.cards().c2.why, /too many times/);
});

test('an edit while the lead is asked takes the question away', async () => {
  const s = await open([card()]);
  await s.move('c1', 'ready');
  assert.ok(await is(s, 'c1', 'Approve'));
  await s.edit('c1', { title: 'A better card' });
  assert.equal((await s.choose('sam', 'c1', 'ship')).ok, false);
  assert.deepEqual(s.view().cards[0].effort, { left: 15, of: 23 }, 'the edit cost a stop, and Ann has started again');
  assert.ok(await is(s, 'c1', 'Approve'));
  assert.ok((await s.choose('sam', 'c1', 'ship')).ok);
  assert.ok(await is(s, 'c1', 'Done'));
});
