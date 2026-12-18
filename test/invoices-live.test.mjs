// The live accounts payable page's session (demos/invoices/live/session.mjs) on the engine built as WebAssembly:
// the visitor as the controller and the CFO, the grants refusing the wrong person, the replay keeping the run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openSession } from '../demos/invoices/live/session.mjs';

const at = (f) => JSON.parse(fs.readFileSync(new URL(`../demos/invoices/${f}`, import.meta.url), 'utf8'));
const open = () =>
  openSession({
    wasm: fs.readFileSync(new URL('../demos/invoices/engine/neuron.wasm', import.meta.url)),
    network: at('invoices.network.json'),
    data: at('invoices.data.json'),
    grants: at('invoices.grants.json'),
  });
const row = (s, id) => s.view().invoices.find((r) => r.id === id);

test('invoices live: the feed arrives, the small clean one pays alone, the rest wait for people, the crash is unknown', async () => {
  const s = await open();
  s.advance(12_000);
  const v = s.view();
  assert.equal(row(s, 'INV-101').state, 'paid');
  assert.equal(row(s, 'INV-108').state, 'unknown');
  for (const id of ['INV-102', 'INV-105', 'INV-107']) assert.deepEqual(row(s, id).waiting, ['controller'], id);
  for (const id of ['INV-103', 'INV-104']) assert.deepEqual(row(s, id).waiting.sort(), ['cfo', 'dual-controller'], id);
  assert.equal(v.desk.length, 7);
  assert.match(row(s, 'INV-105').flags[0], /over the order by 400/);
  assert.match(row(s, 'INV-107').flags[0], /bank details changed yesterday/);
  assert.deepEqual(v.ledger.map((p) => p.id).sort(), ['INV-101', 'INV-108'], 'the crash came after the money moved');
});

test('invoices live: the grants refuse the CFO on the controller item; answers pay, hold, approve and deny', async () => {
  const s = await open();
  s.advance(12_000);
  const before = s.events().filter((e) => e.t < 12_000).map((e) => JSON.stringify(e));
  const no = await s.answer('lin', 'controller', 'INV-102', 'pay');
  assert.equal(no.status, 403);
  assert.equal(no.error, 'Lin may not answer this item (it is not granted to them)');
  assert.deepEqual(await s.answer('ada', 'controller', 'INV-102', 'pay', 'matches the receipt'), { ok: true });
  // The replay is the same run up to the answer.
  assert.deepEqual(s.events().filter((e) => e.t < 12_000).map((e) => JSON.stringify(e)), before);
  await s.answer('ada', 'controller', 'INV-105', 'hold');
  await s.answer('ada', 'dual-controller', 'INV-103', 'approve');
  s.advance(13_000);
  assert.equal(row(s, 'INV-103').state, 'waiting', 'one approval is not enough');
  await s.answer('lin', 'cfo', 'INV-103', 'approve');
  await s.answer('ada', 'dual-controller', 'INV-104', 'approve');
  await s.answer('lin', 'cfo', 'INV-104', 'deny');
  s.advance(16_000);
  assert.equal(row(s, 'INV-102').state, 'paid');
  assert.equal(row(s, 'INV-105').state, 'held');
  assert.equal(row(s, 'INV-103').state, 'paid');
  assert.equal(row(s, 'INV-104').state, 'denied');
  assert.deepEqual(s.view().ledger.map((p) => p.id).sort(), ['INV-101', 'INV-102', 'INV-103', 'INV-108']);
  assert.equal((await s.answer('ada', 'controller', 'INV-102', 'pay')).status, 410, 'an answered item is closed');
});

test('invoices live: the resent invoice is paid once, the unknown is reconciled, a new one over its order is flagged', async () => {
  const s = await open();
  s.advance(20_000);
  assert.equal(row(s, 'INV-106').state, 'duplicate');
  assert.match(row(s, 'INV-106').result, /already paid as INV-101/);
  s.reconcile('INV-108');
  s.advance(21_000);
  assert.match(s.view().lookups[0].result, /INV-108 WAS paid/);
  const id = s.send({ vendor: 'v-rope', amount: 800, matches: false });
  const again = s.resend('INV-101');
  s.advance(23_000);
  assert.equal(row(s, id).state, 'waiting');
  assert.match(row(s, id).flags[0], /over the order/);
  assert.equal(row(s, again).state, 'duplicate');
});
