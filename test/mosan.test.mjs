// The mosan demo: what each memory hears of a failure on the real engine, and
// what its sweep on a virtual clock says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, main, MODES, simulate } from '../demos/mosan/demo.mjs';

test('mosan: only the gathered memory hears that a try failed', async () => {
  const r = await main({ say: () => {}, flags: ['--trials', '30', '--no-sweep'] });
  assert.equal(r.code, 0);
  for (const m of MODES) {
    assert.equal(r[m].tries, 30);
    assert.ok(r[m].failed > 0, `${m}: some tries fail`);
    assert.equal(r[m].errorsInTrace, r[m].failed, `${m}: each failure is one error in the trace`);
    assert.equal(r[m].heard, 30 - r[m].failed, `${m}: each success came back`);
    assert.deepEqual(r[m].errorCodes, ['exit', 'timeout']);
  }
  assert.equal(r.silent.heardFailures, 0);
  assert.equal(r.guess.heardFailures, 0);
  assert.equal(r.told.heardFailures, r.told.failed, 'the echo that comes back alone says so, each time');
});

test('mosan: the sweep is repeatable, and being told is no large gain over guessing', () => {
  const o = { trials: 60, every: 150, limit: 1000, gpus: 0, fail: 1, rule: 'mosan', seed: 3 };
  assert.deepEqual(simulate('told', o), simulate('told', o));
  const c = compare(o, 200);
  assert.ok(Math.abs(c.toldOverGuess) < 0.1, `told over guess: ${c.toldOverGuess}`);
});
