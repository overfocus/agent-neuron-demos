// The swarm in a page (demos/fly): the swarm's network and drone program on the agent-neuron engine built as
// WebAssembly (the page host), headless. The page (demos/fly/page.html) runs this same engine and sky in a browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { shape, SHAPES } from '../demos/swarm/shapes.mjs';
import { openPage } from '../demos/fly/engine/page.mjs';
import { sky } from '../demos/fly/sky.mjs';

const wasm = fs.readFileSync(new URL('../demos/fly/engine/neuron.wasm', import.meta.url));
const TICK = 200;

/** n drones fly `show` ([name, seconds] each, picked as a visitor would), on the page host. */
async function fly(n, show, deliver = 'each') {
  const s = sky({ drones: n, tick: TICK, deliver, pad: SHAPES.pad(n, 4) });
  const page = await openPage(wasm, s.network, s.programs);
  const errors = [];
  const ticks = [];
  let t = 0;
  for (const [name, seconds] of show) {
    page.inject({ source: 'control', payload: { formation: name, shape: name, slots: name === 'land' ? shape('pad', n, 4) : shape(name, n, 4) } });
    for (let k = 0; k < (seconds * 1000) / TICK; k++) {
      t += 1;
      page.inject({ source: 'control', payload: { t, dt: TICK / 1000 } });
      page.advance(t * TICK);
      for (const e of page.events()) if (e.type === 'error' || e.type === 'harness') errors.push(e);
      ticks.push({ reports: s.state.reports, minSep: s.state.minSep });
    }
  }
  let settled = 0;
  const st = s.state;
  for (let i = 0; i < n; i++) if (Math.hypot(st.tgt[4 * i] - st.pos[3 * i], st.tgt[4 * i + 1] - st.pos[3 * i + 1], st.tgt[4 * i + 2] - st.pos[3 * i + 2]) < 1) settled += 1;
  return { errors, ticks, settled: settled / n, state: st, stats: page.stats() };
}

test('fly: each drone hears only its own item; every drone reports every tick; the formations settle', async () => {
  const r = await fly(60, [['sphere', 16], ['helix', 20], ['land', 30]]);
  assert.deepEqual(r.errors, []);
  // One report a drone a tick (itemsTo: an item to every drone would make n reports a drone).
  assert.ok(r.ticks.slice(1).every((k) => k.reports === 60), `reports ${[...new Set(r.ticks.map((k) => k.reports))]}`);
  assert.equal(r.settled, 1, 'every drone back on its pad slot');
  assert.equal(r.state.formation, 'land');
  // The plan keeps them apart: no two airborne drones nearer than a metre.
  assert.ok(r.ticks.every((k) => k.minSep === null || k.minSep >= 1), `closest ${Math.min(...r.ticks.map((k) => k.minSep ?? 9))}`);
  assert.equal(r.stats.ghostWrites, 0);
});

test('fly: the whole sky to every drone flies the same show (the recorded swarm\'s way)', async () => {
  const each = await fly(30, [['wall', 12]]);
  const all = await fly(30, [['wall', 12]], 'all');
  assert.deepEqual(all.errors, []);
  assert.equal(all.settled, 1);
  // Neighbours within reach are all a drone reads of the others, so both ways fly the same.
  for (let i = 0; i < 3 * 30; i++) assert.ok(Math.abs(each.state.pos[i] - all.state.pos[i]) < 0.15, `drone coordinate ${i}`);
});
