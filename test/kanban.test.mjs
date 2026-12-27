// The kanban demo: the invented week on the real engine, and what a board has to get right when people meddle with it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, test } from 'node:test';
import { answer, nextItem } from '../lib/desk.mjs';
import { RUNS } from '../lib/engine.mjs';
import { payloadData } from '../lib/run.mjs';
import { main, start, until } from '../demos/kanban/demo.mjs';

const card = (o = {}) => ({ title: 'A card', size: 'S', priority: 1, items: ['One thing'], script: { flaws: 0 }, ...o });
async function open(t, name, cards, o = {}) {
  const s = await start({ name: `kanban-${name}`, pace: 0.1, cards, ...o });
  t.after(() => s.close());
  await until(() => Object.keys(s.board.cards()).length >= cards.length);
  const is = (id, col) => until(() => s.board.cards()[id]?.column === col, 15_000);
  const events = (f) => s.board.run.events.filter(f);
  return { ...s, is, events, has: async (id, col) => assert.ok(await is(id, col), `${id} is in ${s.board.cards()[id]?.column}, not ${col}`) };
}

describe('kanban', { concurrency: 4 }, () => {
  test('the week: every card ends where it should, and each feature did its part', async () => {
    const { code, cards, board, live } = await main({ headless: true, say: () => {} });
    assert.equal(code, 0);
    assert.deepEqual(Object.values(cards).filter((c) => c.column !== 'Done').map((c) => [c.id, c.column]), [['c4', 'Cancelled']], 'only the card that is never right is dropped');
    assert.equal(cards.c2.title, 'Order a cake online, or by phone');
    assert.deepEqual([...live].sort(), ['c1', 'c2', 'c3', 'c5', 'c6', 'c7', 'c8'], 'each card went live once');
    assert.equal(cards.c5.why, 'Confirmed live by hand.', 'the lost answer was settled by a person');
    assert.deepEqual([...new Set(board.log.map((l) => l.feature))].sort(), ['budget', 'each', 'effect', 'gather', 'ground', 'replaces', 'retry', 'roles', 'threshold']);
  });

  test('Doing holds three, and Ready goes by priority and not by arrival', async (t) => {
    const { board, has, events } = await open(t, 'order', [1, 1, 1, 2, 9, 5].map((priority) => card({ priority, size: 'M' })));
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) board.move(id, 'ready');
    for (const id of ['c4', 'c5', 'c6']) await has(id, 'Approve');
    const given = events((e) => e.type === 'signal' && e.from === 'board' && e.to.includes('assign')).map((e) => payloadData(e).card.id);
    assert.deepEqual(given, ['c1', 'c2', 'c3', 'c5', 'c6', 'c4']);
    let doing = 0, most = 0;
    for (const e of events((x) => x.type === 'signal')) {
      if (e.from === 'board' && e.to.includes('assign')) most = Math.max(most, ++doing);
      if (e.from.startsWith('dev-')) doing -= 1;
    }
    assert.equal(most, 3);
  });

  test('a card edited while the lead is being asked: the question goes, and the old yes is refused', async (t) => {
    const { board, has, page } = await open(t, 'edit', [card()]);
    board.move('c1', 'ready');
    await has('c1', 'Approve');
    const sam = board.run.people.sam.seat, old = await nextItem(sam);
    const turn = board.cards().c1.turn;
    board.edit('c1', { title: 'A better card', items: ['One thing', 'Another'] });
    const next = await nextItem(sam, (i) => i.id !== old.id, 15_000);
    assert.match(next.payload.title, /A better card/);
    assert.ok(board.cards().c1.turn > turn);
    const late = await answer(sam, { item: old.id, kind: 'choose', option: 'ship' });
    assert.notEqual(late.status, 200);
    assert.deepEqual(page.live, []);
    assert.ok((await board.choose('sam', 'c1', 'ship')).ok);
    await has('c1', 'Done');
  });

  test('a card dropped while somebody works on it: the worker is stopped and nothing more happens', async (t) => {
    const { board, has, events } = await open(t, 'cancel', [card({ size: 'L' })], { pace: 0.3 });
    board.move('c1', 'ready');
    assert.ok(await until(() => events((e) => e.type === 'signal' && e.from === 'assign').length));
    board.move('c1', 'cancel');
    await has('c1', 'Cancelled');
    assert.ok(await until(() => events((e) => e.type === 'drop' && e.neuron?.startsWith('dev-') && e.phase === 'running').length), 'the engine cut the worker');
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(events((e) => e.type === 'signal' && e.from === 'board' && e.to.includes('checks')).length, 0);
    assert.equal(board.cards().c1.column, 'Cancelled');
  });

  test('a big card that is never right is stopped by the loop limit, and a person hears why', async (t) => {
    const { board, has } = await open(t, 'hops', [card({ size: 'L', script: { flaws: 99 } })]);
    board.move('c1', 'ready');
    await has('c1', 'Blocked');
    assert.match(board.cards().c1.why, /too many times/);
    assert.ok(board.log.some((l) => l.feature === 'maxHops'));
    assert.ok((await board.choose('ada', 'c1', 'cancel')).ok);
    await has('c1', 'Cancelled');
  });

  test('a worker that dies tells nobody, and the card still reaches a person', async (t) => {
    const { board, has } = await open(t, 'crash', [card({ script: { crash: 'dev' } })]);
    board.move('c1', 'ready');
    await has('c1', 'Blocked');
    assert.match(board.cards().c1.why, /did not finish \(crash\)/);
  });

  test('a turned-down question is not a yes', async (t) => {
    const { board, has, page } = await open(t, 'no', [card()]);
    board.move('c1', 'ready');
    const sam = board.run.people.sam.seat, item = await nextItem(sam);
    await answer(sam, { item: item.id, kind: 'no' });
    await has('c1', 'Blocked');
    assert.deepEqual(page.live, []);
  });

  test('a lost answer is never shipped again on its own; a person may, and it is live once', async (t) => {
    const { board, has, page, events } = await open(t, 'lost', [card({ script: { flaws: 0, drops: true } })]);
    board.move('c1', 'ready');
    await has('c1', 'Approve');
    await board.choose('sam', 'c1', 'ship');
    await has('c1', 'Blocked');
    assert.equal(events((e) => e.type === 'unknown').length, 1);
    assert.equal(events((e) => e.type === 'signal' && e.from === 'board' && e.to.includes('ship')).length, 1);
    await board.choose('ada', 'c1', 'ship');
    await has('c1', 'Done');
    assert.deepEqual(page.live, ['c1']);
  });

  test('a board closed and opened again keeps its cards, and what was under way is back in Backlog', async (t) => {
    const file = path.join(RUNS, 'kanban-kept.json');
    fs.rmSync(file, { force: true });
    fs.mkdirSync(RUNS, { recursive: true });
    const first = await start({ name: 'kanban-kept-1', board: file, pace: 0.1, cards: [card(), card({ title: 'Another' })] });
    await until(() => first.board.cards().c2);
    first.board.move('c1', 'ready');
    await until(() => first.board.cards().c1.column === 'Approve', 15_000);
    await first.close();
    const { board, has } = await open(t, 'kept-2', [card({ title: 'not added: the file has cards' })], { board: file });
    assert.deepEqual(Object.values(board.cards()).map((c) => c.title), ['A card', 'Another']);
    await has('c1', 'Backlog');
    board.move('c1', 'ready');
    await has('c1', 'Approve');
  });

  test('the page needs its token, and refuses another host', async (t) => {
    const { page } = await open(t, 'page', []);
    const get = (url, headers = {}, method = 'GET') => new Promise((resolve) => http.request(url, { headers, method }, (r) => { r.resume(); resolve(r.statusCode); }).end());
    assert.equal(await get(page.url), 200);
    assert.equal(await get(page.url.replace(/t=.*/, 't=wrong')), 403);
    assert.equal(await get(page.url, { host: 'evil.example' }), 403);
    assert.equal(await get(page.url.replace(/\?.*/, 'do'), {}, 'POST'), 403);
  });
});

test('two votes about different turns are no verdict', () => {
  const vote = (turn) => ({ card: { id: 'c1', turn, work: { worker: 'dev-0' } }, ok: true, why: '' });
  const run = (...turns) => JSON.parse(spawnSync('node', ['demos/kanban/neurons/verdict.mjs', 'pass'], { input: JSON.stringify({ inputs: turns.map(vote) }), encoding: 'utf8' }).stdout);
  assert.equal(run(3, 3).did, 'pass');
  assert.equal(run(3, 6).did, 'unsure');
  assert.equal(run(3, 6).worker, undefined, 'and nobody gets credit for it');
});
