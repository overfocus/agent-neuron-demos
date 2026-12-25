// The queue demo: the heap against a plain list, then the three queues on the real engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit, main, MODES, simulate } from '../demos/queue/demo.mjs';
import { createQueue } from '../demos/queue/queue.mjs';

function draws(seed) {
  let s = seed;
  return (n) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >> 8) % n;
}

test('queue: the heap takes what scoring every waiting item from scratch would take', () => {
  for (const growth of [0, 0.5, 8, Infinity]) {
    const q = createQueue(growth);
    const draw = draws(11);
    let list = [];
    let taken = 0;
    for (let now = 0; now < 6000; now++) {
      const what = draw(10);
      const some = list.length && list[draw(list.length)];
      if (what < 5) {
        const item = { id: `i${now}`, priority: draw(10), at: now };
        q.add(item.id, item.priority, now);
        list.push(item);
      } else if (what < 6 && some) {
        some.priority = draw(10);
        assert.equal(q.set(some.id, some.priority), true);
      } else if (what < 7 && some) {
        assert.equal(q.remove(some.id).id, some.id);
        list = list.filter((i) => i !== some);
      } else if (some) {
        const score = (i) => (growth === Infinity ? -i.at : i.priority + (growth * (now - i.at)) / 1000);
        const best = Math.max(...list.map(score));
        const { id } = q.take();
        const got = list.find((i) => i.id === id);
        assert.ok(Math.abs(score(got) - best) < 1e-9, `growth ${growth}: took ${score(got)}, best was ${best}`);
        list = list.filter((i) => i !== got);
        taken += 1;
      }
      assert.equal(q.size, list.length);
    }
    assert.ok(taken > 500);
    assert.equal(q.set('never', 1), false);
  }
});

test('queue: priority set on a waiting item moves it, and it keeps its age', () => {
  const q = createQueue(1);
  q.add('old', 1, 0);
  q.add('new', 5, 1000);
  q.set('old', 5); // the same priority now, and a second older
  assert.equal(q.take().id, 'old');
});

test('queue: the check of a run notices a wrong pick', () => {
  const job = (id, given, added, taken) => ({ id, given, arrived: 0, started: 10, added, taken });
  assert.equal(audit([job('a', 9, 0, 2), job('b', 1, 1, 3)], [], 4).wrong, 0);
  assert.equal(audit([job('a', 9, 0, 3), job('b', 1, 1, 2)], [], 4).wrong, 1);
});

test('queue: on the engine every job is done once, in the right order, and growth holds the longest wait down', async () => {
  const r = await main({ say: () => {}, flags: ['--jobs', '3000', '--no-sweep'] });
  assert.equal(r.code, 0);
  for (const m of MODES) {
    assert.equal(r[m].done, 3000, m);
    assert.equal(r[m].twice, 0, m);
    assert.equal(r[m].failures, 0, m);
    assert.equal(r[m].wrong, 0, m);
    assert.ok(r[m].peak > 500, `${m}: a backlog built up (${r[m].peak})`);
    assert.ok(r[m].changes > 0 && r[m].escalated > 0, `${m}: some jobs were escalated`);
  }
  assert.ok(r.strict.waits.urgent.p50 < r.arrival.waits.urgent.p50 / 4, 'strict: urgent jobs go ahead');
  assert.ok(r.aging.waits.urgent.p50 < r.arrival.waits.urgent.p50 / 4, 'aging: they still do');
});

test('queue: the sweep is repeatable, and faster growth trades urgent waits for low ones', () => {
  const o = { jobs: 10000, workers: 16, load: 1.8, seed: 3 };
  assert.deepEqual(simulate(4, o), simulate(4, o));
  const [strict, aging, arrival] = [0, 4, Infinity].map((g) => simulate(g, o));
  assert.ok(aging.low.max < strict.low.max * 0.9, `low: ${aging.low.max} against ${strict.low.max}`);
  assert.ok(aging.urgent.p95 < arrival.urgent.p95 / 4, `urgent: ${aging.urgent.p95} against ${arrival.urgent.p95}`);
});
