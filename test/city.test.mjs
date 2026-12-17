// The ant city: the colony of demos/city on the agent-neuron engine built as WebAssembly (the page host), headless.
// The page (demos/city/page.html) runs this same engine and colony in a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCity } from '../demos/city/demo.mjs';

test('city, left alone: no errors, the colony grows and finishes a chamber; every trip is the engine\'s draw', async () => {
  const r = await runCity({ seconds: 90, seed: 7 });
  assert.equal(r.counts.errors, 0, JSON.stringify(r.errors));
  assert.ok(r.hatched > 20, `hatched ${r.hatched}`);
  assert.ok(r.chambers >= 1, `chambers ${r.chambers}`);
  assert.ok(r.counts.named > 100);
  assert.equal(r.counts.drawn, r.counts.named, 'each ant that chose a trip got one draw for where');
});

test('city, fed: a daughter queen founds a second city; the queen only lays and sends daughters', async () => {
  const r = await runCity({ seconds: 150, seed: 7, feed: true });
  assert.equal(r.counts.errors, 0, JSON.stringify(r.errors));
  assert.ok(r.cities >= 2, `cities ${r.cities}`);
  assert.equal(r.counts.drawn, r.counts.named);
  assert.deepEqual(r.queenSays, ['daughter', 'found', 'hatch']);
});

test('city, half an hour fed: the engine holds what open traces need, and its memory stays flat', async () => {
  const seen = [];
  const r = await runCity({ seconds: 1800, seed: 7, feed: true, probe: (t, stats, bytes) => seen.push({ t, stats, bytes }) });
  assert.equal(r.counts.errors, 0);
  const at = (min) => seen.find((s) => s.t === min * 60000);
  assert.ok(at(30).stats.works > 2_000_000, `only ${at(30).stats.works} calls`);
  assert.equal(at(30).stats.ghostWrites, 0);
  assert.ok(at(30).stats.held < 20_000, JSON.stringify(at(30).stats));
  // Memory grows in steps and never shrinks: after ten minutes it does not grow again.
  assert.equal(at(30).bytes, at(10).bytes, `${at(10).bytes} bytes at 10 min, ${at(30).bytes} at 30`);
  assert.ok(at(30).bytes <= 64 * 1048576, `${at(30).bytes} bytes`);
});
