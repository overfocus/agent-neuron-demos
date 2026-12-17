// The colony player's pure parts (viewer.js, run headless in a vm: its top-level functions need no page),
// its follow and clock handling against a fake page, the trips derived from a stream, the export's
// pieces, and one export of a real small run against the engine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RUNS } from '../lib/engine.mjs';
import { vizHint } from '../demos/colony/demo.mjs';
import { chance, thetaOf } from '../demos/colony/neurons/host.mjs';
import { factsOf, foldStream, refreshExport, slimEvent, slimStream, tallyFacts } from '../demos/colony/export.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEWER = fs.readFileSync(path.join(ROOT, 'demos/colony/viewer.js'), 'utf8');
const player = vm.createContext({ ReadableStream, Response, Blob, DecompressionStream, URLSearchParams });
vm.runInContext(VIEWER, player);

// Two ants and one food 1000 away: ant 0 delivers (out at 1000, at the pile at 1800, home at 2600), ant 1 finds it empty.
const run = () => ({
  v: 1, ants: 2, tick: 250, t0: 0, end: 5000, evaporate: 0.25, nest: { x: 0, y: 0 },
  foods: [{ id: 'berries', x: 1000, y: 0, stock: 10, appears_ms: 0 }, { id: 'honeydew', x: 0, y: 900, stock: 5, appears_ms: 3000 }],
  trips: [[0, 0, 1000, 1800, 2600, 1], [1, 0, 1000, 1800, 2600, 0]],
  ground: [[1000, 0, 10]],
  stock: [[[1800, 9]], []],
});

test('progress: a percent with a length, KB without, never over 100', () => {
  assert.equal(player.colonyProgress(0, 1000), 'Loading the colony\u2026 0%');
  assert.equal(player.colonyProgress(479, 1000), 'Loading the colony\u2026 47%');
  assert.equal(player.colonyProgress(2000, 1000), 'Loading the colony\u2026 100%');
  assert.equal(player.colonyProgress(204800, 0), 'Loading the colony\u2026 200 KB');
});

test('load: reports bytes as they stream in, then parses; plain JSON, gzip and a file that is not a colony', async () => {
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(run())));
  const seen = [];
  player.fetch = async () => ({ ok: true, headers: { get: () => String(body.length) }, body: new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 10)); c.enqueue(body.subarray(10)); c.close(); } }) });
  const got = await player.colonyLoad('x', (r, t) => seen.push([r, t]));
  assert.equal(got.ants, 2);
  assert.deepEqual(seen, [[10, body.length], [body.length, body.length]]);
  assert.equal((await player.colonyParse(new Uint8Array(Buffer.from(JSON.stringify(run()))))).trips.length, 2);
  await assert.rejects(player.colonyParse(new Uint8Array(Buffer.from('{"v":1,"ants":0}'))), /not a colony run/);
});

test('clock: follows the host\'s anchor at its rate, pauses, and ignores what is not a time', () => {
  const c = player.colonyClock();
  assert.equal(c.set({ type: 'clock', t: 1000, playing: true, rate: 2 }, 50), true);
  assert.equal(c.at(550), 2000);
  assert.equal(c.set({ t: 4000, playing: false, rate: 2 }, 600), true);
  assert.equal(c.at(9999), 4000);
  assert.equal(c.set({ t: 'soon' }, 700), false);
  assert.equal(c.at(9999), 4000, 'a bad message changes nothing');
  c.set({ t: 0, playing: true, rate: -1 }, 1000);
  assert.equal(c.rate(), 2);
});

test('positions: idle ants mill near the nest, walk out to the pile, linger, come home carrying a crumb, then idle again', () => {
  const r = run();
  const ix = player.colonyIndex(r);
  const dist = (a, x, y) => Math.hypot(a.x - x, a.y - y);
  const idle = player.colonyAnt(ix, r, 0, 500);
  assert.equal(idle.state, 'idle');
  assert.ok(dist(idle, 0, 0) < 260, 'near the nest');
  const mid = player.colonyAnt(ix, r, 0, 1400); // half way out
  assert.equal(mid.state, 'out');
  assert.ok(mid.x > 250 && mid.x < 800 && mid.carry === false);
  assert.ok(Math.abs(Math.cos(mid.yaw)) > 0.5, 'heading towards the food');
  const at = player.colonyAnt(ix, r, 0, 1800); // at the pile's near edge
  assert.ok(Math.abs(at.x - 962) < 1 && Math.abs(at.y) < 1, `at ${at.x}, ${at.y}`);
  const back = player.colonyAnt(ix, r, 0, 2300);
  assert.equal(back.state, 'home');
  assert.equal(back.carry, true);
  assert.equal(back.food, 0);
  assert.equal(player.colonyAnt(ix, r, 1, 2300).carry, false, 'the ant that found it empty brings nothing');
  const done = player.colonyAnt(ix, r, 0, 2600);
  assert.equal(done.state, 'idle');
  assert.ok(dist(done, ...player.colonyMill(0, 2600, r.nest)) < 1e-9, 'it ends where it idles: no jump');
  assert.ok(dist(player.colonyAnt(ix, r, 0, 999), ...player.colonyMill(0, 999, r.nest)) < 1e-9);
  assert.ok(Math.abs(player.colonyAnt(ix, r, 0, 1001).x - player.colonyMill(0, 1001, r.nest)[0]) < 5, 'it starts where it idled');
});

test('what the run says at a time: the ground evaporates, the stock steps, deliveries and ants out count, the leading food is by the last seconds', () => {
  const r = run();
  const ix = player.colonyIndex(r);
  assert.equal(player.colonyGround(ix, r, 0, 900), 0);
  assert.equal(player.colonyGround(ix, r, 0, 1000), 10);
  assert.ok(Math.abs(player.colonyGround(ix, r, 0, 5000) - 10 * Math.exp(-1)) < 1e-9);
  assert.equal(player.colonyStock(ix, r, 0, 1799), 10);
  assert.equal(player.colonyStock(ix, r, 0, 1800), 9);
  assert.equal(player.colonyStock(ix, r, 1, 5000), 5, 'no arrival: the stock it began with');
  assert.deepEqual([500, 2599, 2600, 9999].map((t) => player.colonyDelivered(ix, t)), [0, 0, 1, 1], 'only the delivery counts, not the empty trip');
  assert.deepEqual([500, 1000, 2599, 2600].map((t) => player.colonyOut(ix, t)), [0, 2, 2, 0]);
  assert.equal(player.colonyLeading(ix, 3000), 0);
  assert.equal(player.colonyLeading(ix, 20000), -1);
  assert.equal(player.colonyLeading(ix, 500), -1);
});

test('chase camera: behind the ant along its heading and above it, looking down the path ahead of it; a longer ant from further off', () => {
  const c = player.colonyChase([10, 20], 0, 10);
  assert.deepEqual([...c.eye], [-110, 20, 60]);
  assert.ok(c.eye[2] > 3 * 10 && c.look[2] === 0, 'above it, looking down the path to the ground ahead');
  assert.ok(c.look[0] > 10, 'looks ahead of it');
  const north = player.colonyChase([10, 20], Math.PI / 2, 10); // heading +y: the eye is at -y
  assert.ok(Math.abs(north.eye[0] - 10) < 1e-9 && Math.abs(north.eye[1] + 100) < 1e-9);
  assert.ok(Math.hypot(...player.colonyChase([0, 0], 0, 30).eye) > Math.hypot(...c.eye.map((v, i) => v - [10, 20, 0][i])));
});

test('chase camera: the heading eases the short way round, never past the target', () => {
  assert.equal(player.colonyEase(1, 2, 0), 1);
  assert.ok(Math.abs(player.colonyEase(0, 1, 0.1) - 0.4) < 1e-12);
  assert.equal(player.colonyEase(0, 1, 10), 1);
  assert.ok(player.colonyEase(3.0, -3.0, 0.1) > 3.0);
});

test('follow: {type: "follow", id} from the parent picks that ant and chases it, null goes back; others are ignored; a chase ended here is told to the parent; a clock message sets the time', () => {
  const noop = () => {};
  const els = {};
  // The canvas refuses a non-finite number as a real one does: a NaN in the camera stops the page's loop.
  const el = (id) =>
    (els[id] ??= { id, style: {}, dataset: {}, textContent: '', value: '', clientWidth: 900, classList: { toggle: noop, add: noop }, setAttribute: noop, getAttribute: noop, appendChild: noop, replaceChildren: noop, click: noop, getContext: () => new Proxy({}, { get: (_, k) => (...a) => { if (a.some((v) => typeof v === 'number' && !Number.isFinite(v))) throw new Error(`a non-finite number drawn: ${String(k)}(${a})`); return { addColorStop: noop }; } }), getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 }), setPointerCapture: noop, children: [] });
  const sent = [];
  const parent = { postMessage: (m) => sent.push(m) };
  const listeners = {};
  const raf = [];
  const win = {
    parent,
    document: { getElementById: el, createElement: (t) => el(`new-${t}`), body: el('body') },
    location: { search: '', hash: '' },
    performance: { now: () => 0 },
    devicePixelRatio: 1,
    console,
    requestAnimationFrame: (f) => raf.push(f),
    addEventListener: (t, f) => (listeners[t] = f),
  };
  win.window = win;
  const ctx = vm.createContext({ ...win, URLSearchParams, Math, Number, Infinity, Array, String, RUN: run() });
  vm.runInContext(VIEWER, ctx);
  const send = (data, source = parent) => listeners.message({ source, data });
  const frame = (ms = 100) => raf.shift()(ms);
  const body = els.body;
  assert.equal(JSON.stringify(sent.splice(0)), JSON.stringify([{ type: 'ready' }]), 'held, it says it is listening once its run is in');
  frame();
  send({ type: 'follow', id: 'a-1' });
  frame();
  assert.equal(body.dataset.picked, 'a-1');
  assert.match(els.chase.textContent, /a-1/);
  assert.deepEqual(sent, [], 'the parent made the pick: it is not told it back');
  send({ type: 'follow', id: null });
  frame();
  assert.equal(els.chase.textContent, '');
  assert.equal(body.dataset.picked, 'a-1', 'ending the follow leaves the pick');
  assert.deepEqual(sent, [], 'a chase the parent ended is not echoed');
  send({ type: 'follow', id: 'a-0' }, {});
  send({ type: 'follow', id: 'a-99' });
  send({ type: 'follow', id: 'd-1' });
  frame();
  assert.equal(els.chase.textContent, '', 'not from the parent, or not an ant: ignored');
  assert.equal(body.dataset.picked, 'a-1');
  send({ type: 'follow', id: 'a-0' });
  frame();
  assert.match(els.chase.textContent, /a-0/);
  els.follow.onclick(); // the player's own button ends the chase here: the parent is told
  assert.equal(JSON.stringify(sent.splice(0)), JSON.stringify([{ type: 'follow', id: null }]));
  send({ type: 'neuron-select', id: 'a-1' });
  send({ type: 'follow', id: 'a-1' });
  send({ type: 'neuron-select', id: null });
  frame();
  assert.equal(els.chase.textContent, '', 'clearing the pick ends the chase');
  // The host's clock sets the time (ms of the run's clock) and the info line follows it.
  send({ type: 'clock', t: 2300, playing: false, rate: 1 });
  frame();
  assert.equal(els.seek.value, '2300');
  send({ type: 'clock', t: 4000, playing: false, rate: 1 }, {});
  frame();
  assert.equal(els.seek.value, '2300', 'a clock not from the parent is ignored');
});

// ---- the stream's fold ----

const food = [{ id: 'berries' }, { id: 'seeds' }];
const sig = (id, t, from, to) => ({ type: 'signal', id, t, from, to: [to] });
test('trips from the stream: set out at the ant\'s message, home at the food\'s answer, the middle between; a quiet food is no trip; an empty patch is a trip that delivered nothing', () => {
  const f = foldStream(food);
  f.push({ type: 'signal', id: '1', t: 0, from: 'clock', to: ['a-0'] });
  f.push(sig('3', 10, 'a-7', 'seeds'));
  f.push(sig('4', 12, 'a-2', 'berries'));
  f.push(sig('5', 14, 'a-3', 'berries'));
  f.push(sig('6', 16, 'nest', 'a-1')); // not an ant's trip
  f.push({ type: 'ground', t: 20, place: 'berries', v: 1.23456, cause: '9' });
  f.push({ type: 'quiet', id: '7', t: 17, from: 'seeds', replyTo: '3', to: ['a-7'] });
  f.push({ type: 'answer', id: '8', t: 812, from: 'berries', replyTo: '4', payload: { type: 'json', data: { food: 'berries', ant: 'a-2', trip: 400, left: 59 } } });
  f.push({ type: 'answer', id: '9', t: 820, from: 'berries', replyTo: '5', payload: { type: 'json', data: { food: 'berries', ant: 'a-3', trip: 400, left: 0, emptied: true } } });
  const r = f.result();
  assert.deepEqual(r.trips, [[2, 0, 12, 412, 812, 1], [3, 0, 14, 417, 820, 0]]);
  assert.deepEqual(r.ground, [[20, 0, 1.235]]);
  assert.deepEqual(r.stock, [[[412, 59]], []], 'the stock a unit taken left, not an empty arrival');
  assert.deepEqual([r.t0, r.end, r.ticks, r.open], [0, 820, 1, 0]);
  // Two units taken a few ms apart, the later-timed one saying it was the first: the stock never goes back up.
  const g = foldStream(food);
  g.push(sig('1', 0, 'a-0', 'seeds'));
  g.push(sig('2', 0, 'a-1', 'seeds'));
  g.push({ type: 'answer', id: '3', t: 1000, from: 'seeds', replyTo: '1', payload: { type: 'json', data: { ant: 'a-0', left: 1 } } });
  g.push({ type: 'answer', id: '4', t: 1002, from: 'seeds', replyTo: '2', payload: { type: 'json', data: { ant: 'a-1', left: 0 } } });
  g.push(sig('5', 0, 'a-2', 'seeds'));
  g.push({ type: 'answer', id: '6', t: 998, from: 'seeds', replyTo: '5', payload: { type: 'json', data: { ant: 'a-2', left: 2 } } });
  assert.deepEqual(g.result().stock[1].map((x) => x[1]), [2, 1, 0]);
});

test('the colony\'s model: a threshold from the ant\'s number, eager to reluctant, and a response that rises with hunger', () => {
  assert.equal(thetaOf(0, 24), 2);
  assert.equal(thetaOf(23, 24), 14);
  assert.equal(thetaOf(0, 1), 6);
  assert.ok(thetaOf(10, 200) < thetaOf(11, 200));
  assert.ok(chance(0, 5) === 0 && chance(5, 5) === 0.5 && chance(20, 2) > 0.98);
});

test('events: all but the sampled ants\' traffic is dropped, an ant\'s to-list is cut, only the hint key of a payload stays', () => {
  const o = { sample: 3, key: 'food' };
  const to = ['a-0', 'a-1', 'a-2', 'a-3'];
  const drum = slimEvent({ type: 'signal', t: 9, id: '7', from: 'nest', to, payload: { type: 'json', data: { food: 'seeds', add: 1.2, left: 9 } } }, o);
  assert.deepEqual(drum, { type: 'signal', t: 9, id: '7', from: 'nest', to: ['a-0', 'a-3'], payload: { type: 'json', data: { food: 'seeds' } } });
  assert.equal(slimEvent({ type: 'quiet', t: 9, id: '8', from: 'a-1', to: ['clock'], replyTo: '7' }, o), null);
  assert.equal(slimEvent({ type: 'quiet', t: 9, id: '8', from: 'a-3', to: ['clock'], replyTo: '7' }, o).from, 'a-3');
  assert.equal(slimEvent({ type: 'drop', t: 9, from: 'nest', to, neuron: 'a-1', reason: 'hops' }, o), null);
  assert.equal(slimEvent({ type: 'drop', t: 9, from: 'nest', to, neuron: 'a-3', reason: 'hops' }, o).reason, 'hops');
  assert.equal(slimEvent({ type: 'ground', t: 9, place: 'seeds', v: 2.5 }, o).place, 'seeds');
  assert.equal(slimEvent({ type: 'error', t: 9, from: 'a-1', code: 'timeout' }, o).type, 'error');
});

test('events: an ant\'s answer and signal say the food the trip went to, the one it meant kept as `meant`; an answer with no signal stays', async () => {
  const dir = path.join(RUNS, 'colony-export', 'test-slim');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'stream.jsonl');
  const pay = (food) => ({ type: 'json', data: { ant: 'a-0', food, trip: 400 } });
  const lines = [
    { type: 'answer', t: 7, id: '2', from: 'a-0', to: ['clock'], replyTo: '1', payload: pay('drop-3') },
    { type: 'signal', t: 7, id: '3', from: 'a-0', to: ['honeydew'], cause: '2', payload: pay('drop-3') },
    { type: 'answer', t: 8, id: '4', from: 'a-4', to: ['clock'], replyTo: '1', payload: pay('seeds') },
    { type: 'signal', t: 8, id: '5', from: 'a-4', to: ['seeds'], cause: '4', payload: pay('seeds') },
    { type: 'answer', t: 9, id: '6', from: 'a-8', to: ['clock'], replyTo: '1', payload: pay('berries') },
    { type: 'answer', t: 9, id: '7', from: 'a-1', to: ['clock'], replyTo: '1', payload: pay('berries') },
  ];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const got = [];
  try {
    await slimStream(file, { write: (x) => got.push(JSON.parse(x)) }, { sample: 4, key: 'food' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(got.map((e) => e.id), ['2', '3', '4', '5', '6'], 'a-1 is not in the sample; the answers keep their order before their signals');
  assert.deepEqual([got[0].payload.data, got[1].payload.data], [{ food: 'honeydew', meant: 'drop-3' }, { food: 'honeydew', meant: 'drop-3' }]);
  assert.deepEqual([got[2].payload.data, got[3].payload.data], [{ food: 'seeds' }, { food: 'seeds' }], 'where it went is where it meant: no `meant`');
  assert.deepEqual(got[4].payload.data, { food: 'berries' }, 'no signal after it: as the ant said it');
});

test('facts: deliveries, wasted trips, when a food ran dry and was found, drops, and the tally\'s ant calls with what they measure', () => {
  const r = { ...run(), foods: [{ id: 'berries', stock: 2, appears_ms: 0 }, { id: 'honeydew', stock: 5, appears_ms: 3000 }, { id: 'drop-1', stock: 5, appears_ms: 4000 }], t0: 0, end: 9000, trips: [[0, 0, 100, 600, 1100, 1], [1, 0, 200, 700, 1200, 1], [2, 0, 900, 1400, 1900, 0], [3, 1, 3200, 3700, 4200, 1]], stock: [[[600, 1], [700, 0]], [[3700, 4]], []] };
  const f = factsOf(r, { seed: 11, seconds: 9, tally: { ant_calls_per_s: 5 }, engine: 'x', events: 3 });
  assert.deepEqual([f.ants, f.deliveries, f.trips, f.wasted_trips, f.berries_dry_s, f.honeydew_appears_s, f.honeydew_found_s, f.drops_found, f.drops_drawn], [2, 3, 4, 1, 0.7, 3, 3.7, 0, 1]);
  const dir = path.join(RUNS, 'colony-export', 'test-tally');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'tally.jsonl');
  // As the engine writes it: tally lines, and (v0.17.0) an idle line whenever every trace has finished, first too.
  fs.writeFileSync(file, [{ type: 'idle', t: 0 }, { type: 'tally', t: 1000, every: 1000, neuron: 'a', copies: 4, ended: 40, ms: { least: 1, median: 8, most: 30 } }, { type: 'tally', t: 2000, every: 1000, neuron: 'a', ended: 20, ms: { least: 1, median: 10, most: 90 } }, { type: 'idle', t: 2400 }, { type: 'tally', t: 1000, every: 1000, neuron: 'berries', ended: 1, ms: { least: 800, median: 800, most: 800 } }].map((l) => JSON.stringify(l)).join('\n'));
  try {
    const t = tallyFacts(file);
    assert.deepEqual([t.ant_calls_per_s, t.ant_call_ms.median, t.ant_call_ms.max], [30, 8, 90]);
    assert.match(t.ant_call_ms.what, /tick or a drum reaching an ant/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('viz hint: hub the nest, key the food, ants drift to their food, words for a caption; export-refresh rewrites the hint, player and viewer and keeps the rest', () => {
  const h = vizHint(200);
  assert.deepEqual([h.hub, h.key, h.cluster, h.follow, h.noun, h.doing, h.answers, h.lateness, h.keyLabel], ['nest', 'food', true, 'agent', 'ant', 'carrying', 'trips', false, 'food']);
  assert.ok(h.keys.includes('honeydew') && h.keys.includes('drop-3'));
  const dir = path.join(RUNS, 'colony-export', 'test-refresh');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hint.json'), JSON.stringify({ hub: 'nest', sample: 8, title: 'colony: 200 ants', args: ['--ants', '200'], ants: 200 }));
  fs.writeFileSync(path.join(dir, 'colony.json.gz'), 'kept');
  try {
    refreshExport('test-refresh');
    const hint = JSON.parse(fs.readFileSync(path.join(dir, 'hint.json'), 'utf8'));
    assert.deepEqual([hint.sample, hint.follow, hint.noun, hint.doing, hint.title], [8, 'agent', 'ant', 'carrying', 'colony: 200 ants']);
    assert.equal(fs.readFileSync(path.join(dir, 'colony.json.gz'), 'utf8'), 'kept');
    assert.match(fs.readFileSync(path.join(dir, 'player.html'), 'utf8'), /id="follow"/);
    assert.equal(fs.readFileSync(path.join(dir, 'viewer.js'), 'utf8'), VIEWER);
    assert.throws(() => refreshExport('no-such-export'), /no export/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('export of a real run: the files, within a small budget, the network the engine describes, the trips of the run, facts that match it', async () => {
  const { main } = await import('../demos/colony/demo.mjs');
  const r = await main({ say: () => {}, flags: ['--ants', '20', '--seconds', '15', '--export', 'test-export', '--export-sample', '4'] });
  assert.equal(r.code, 0);
  const dir = r.export.dir;
  try {
    assert.deepEqual(Object.keys(r.export.sizes).sort(), ['colony.json.gz', 'events.jsonl.gz', 'facts.json', 'hint.json', 'network.json', 'player.html', 'tally.jsonl.gz', 'viewer.js']);
    assert.ok(r.export.sizes['colony.json.gz'] < 50e3 && r.export.sizes['events.jsonl.gz'] < 400e3, JSON.stringify(r.export.sizes));
    const net = JSON.parse(fs.readFileSync(path.join(dir, 'network.json'), 'utf8'));
    assert.deepEqual(net.neurons.filter((n) => n.copyOf === 'a').map((n) => n.id), Array.from({ length: 20 }, (_, i) => `a-${i}`));
    assert.ok(!JSON.stringify(net).includes(ROOT), 'no path of this machine');
    const file = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'colony.json.gz'))));
    assert.deepEqual([file.v, file.ants, file.tick, file.t0], [1, 20, 250, 0]);
    assert.equal(file.trips.length, r.trips.length);
    assert.deepEqual(file.trips, r.trips);
    assert.equal(file.ground.length, r.groundWrites, 'every ground event of the stream');
    const facts = JSON.parse(fs.readFileSync(path.join(dir, 'facts.json'), 'utf8'));
    assert.equal(facts.ants, 20);
    assert.equal(facts.deliveries, r.deliveries.filter((d) => !d.emptied).length, 'the same deliveries as the nest logged');
    assert.equal(facts.wasted_trips, r.deliveries.filter((d) => d.emptied).length, 'and the same arrivals at an empty patch');
    assert.equal(facts.trips, file.trips.length);
    assert.ok(facts.ant_calls_per_s > 20 && facts.ant_call_ms.max >= facts.ant_call_ms.median, JSON.stringify(facts));
    const hint = JSON.parse(fs.readFileSync(path.join(dir, 'hint.json'), 'utf8'));
    assert.deepEqual([hint.hub, hint.key, hint.sample, hint.cluster], ['nest', 'food', 4, true]);
    const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.jsonl.gz'))).toString().trim().split('\n').map((l) => JSON.parse(l));
    const from = new Set(ev.map((e) => e.from).filter((x) => /^a-\d+$/.test(x ?? '')));
    assert.deepEqual([...from].sort(), ['a-0', 'a-12', 'a-16', 'a-4', 'a-8']);
    assert.ok(ev.some((e) => e.payload?.data?.food === 'berries'));
    assert.ok(ev.some((e) => e.type === 'ground'));
    const shell = fs.readFileSync(path.join(dir, 'player.html'), 'utf8');
    assert.ok(shell.includes('<script src="viewer.js">') && !shell.includes('const RUN='));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
