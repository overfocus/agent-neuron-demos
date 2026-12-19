// The swarm player's clock and frames-from-a-URL logic (viewer.js, run headless
// in a vm: its top-level functions need no page), the export's pieces, and one
// export of a real small run against the engine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RUNS } from '../lib/engine.mjs';
import { vizHint } from '../demos/swarm/demo.mjs';
import { framesFile, readStream, refreshExport, slimEvent, slimFrame } from '../demos/swarm/export.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const player = vm.createContext({ ReadableStream, Response, Blob, DecompressionStream, atob, URLSearchParams, Int16Array, Uint8Array });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'demos/swarm/viewer.js'), 'utf8'), player);

const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const frameLine = (t, pos, extra = {}) => ({ t, ms: t * 200, formation: 'sphere', settled: 0.5, minSep: 3.14159, reports: 2, late: 0, pos: b64(new Int16Array(pos)), ...extra });

test('progress: a percent with a length, KB without, never over 100', () => {
  assert.equal(player.swarmProgress(0, 1000), 'Loading the show\u2026 0%');
  assert.equal(player.swarmProgress(479, 1000), 'Loading the show\u2026 47%');
  assert.equal(player.swarmProgress(2000, 1000), 'Loading the show\u2026 100%');
  assert.equal(player.swarmProgress(204800, 0), 'Loading the show\u2026 200 KB');
});

test('load: reports bytes as they stream in, then parses', async () => {
  const run = { n: 1, tick: 200, frames: [] };
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(run)));
  const seen = [];
  player.fetch = async () => ({ ok: true, headers: { get: () => String(body.length) }, body: new ReadableStream({ start(c) { c.enqueue(body.subarray(0, 10)); c.enqueue(body.subarray(10)); c.close(); } }) });
  const got = await player.swarmLoad('x', (r, t) => seen.push([r, t]));
  assert.equal(got.n, 1);
  assert.deepEqual(seen, [[10, body.length], [body.length, body.length]]);
});

test('clock: follows the host\'s anchor at its rate, pauses, and ignores what is not a time', () => {
  const c = player.swarmClock();
  assert.equal(c.set({ type: 'clock', t: 1000, playing: true, rate: 2 }, 50), true);
  assert.equal(c.at(50), 1000);
  assert.equal(c.at(550), 2000); // 500 ms of the page's time at 2x
  assert.equal(c.set({ t: 4000, playing: false, rate: 2 }, 600), true);
  assert.equal(c.at(9999), 4000); // paused: stays
  assert.equal(c.set({ t: 'soon', playing: true }, 700), false);
  assert.equal(c.set({ t: NaN }, 700), false);
  assert.equal(c.at(9999), 4000, 'a bad message changes nothing');
  c.set({ t: 0, playing: true, rate: -1 }, 1000); // a rate that is not positive keeps the last
  assert.equal(c.rate(), 2);
  c.set({ t: 0, playing: 'yes' }, 1000); // playing is true only for true
  assert.equal(c.playing(), false);
});

test('frames from a URL: plain JSON, gzip, and gzip a server already decoded are all read; a file that is not a run is refused', async () => {
  const run = { n: 2, tick: 200, t0: 200, delta: true, frames: [{ t: 1, pos: 'AAA=' }] };
  const json = Buffer.from(JSON.stringify(run));
  assert.equal(JSON.stringify((await player.swarmParse(new Uint8Array(json))).frames), JSON.stringify(run.frames));
  assert.equal((await player.swarmParse(new Uint8Array(zlib.gzipSync(json)))).t0, 200);
  await assert.rejects(player.swarmParse(new Uint8Array(Buffer.from('{"n":0}'))), /not a swarm run/);
});

test('frames: thinned to the fps, positions as changes that the player adds back, a dropped frame\'s colours go to the next kept', () => {
  const lines = [
    frameLine(1, [10, 20, 30, 0, 0, 0, 40, 50, 60, 0, 0, 0], { col: 'AQID' }),
    frameLine(2, [11, 21, 31, 1, 0, 0, 41, 51, 61, 0, 1, 0], { col: 'BAUG' }),
    frameLine(3, [12, 22, 32, 2, 0, 0, 42, 52, 62, 0, 2, 0]),
    frameLine(4, [32767, 22, 32, 2, 0, 0, 42, 52, 62, 0, 2, 0]),
  ];
  const kept = framesFile(lines, { drones: 2, tick: 200, fps: 2.5 }); // 5 a second source: every 2nd
  assert.equal(kept.tick, 400);
  assert.equal(kept.t0, 200);
  assert.deepEqual(kept.frames.map((f) => f.t), [1, 3]);
  assert.equal(kept.frames[1].col, 'BAUG', 'the colours of the dropped frame 2');
  assert.equal(framesFile(lines, { drones: 2, tick: 200, fps: 10 }).frames.length, 4, 'never more than the source has');
  // The player's unpacking gives back each kept frame's positions (wrap-around included) and attitude to 8 mrad.
  const dec = (x) => {
    const raw = Buffer.from(x, 'base64');
    return new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  };
  const all = framesFile(lines, { drones: 2, tick: 200, fps: 10 });
  let prev = null;
  all.frames.forEach((f, k) => {
    prev = player.swarmUnpack(f, prev, all.q, dec);
    const want = [...dec(lines[k].pos)].map((v, i) => (i % 6 < 3 ? v : Math.round(v / 8) * 8));
    assert.deepEqual([...prev.six], want);
  });
  assert.equal(slimFrame(lines[0], null).frame.minSep, 3.14);
  assert.equal(all.q, 8);
});

test('events: all but the sampled drones\' drone traffic is dropped, a drone\'s to-list is cut, only the hint key of a payload stays, errors stay', () => {
  const o = { sample: 3, key: 'shape' };
  const to = ['camera', 'd-0', 'd-1', 'd-2', 'd-3'];
  const tick = slimEvent({ type: 'signal', t: 9, id: '7', from: 'world', to, trace: '4', hops: 2, payload: { type: 'json', data: { t: 1, pos: 'xxxx', shape: 'sphere' } } }, o);
  assert.deepEqual(tick, { type: 'signal', t: 9, id: '7', from: 'world', to: ['camera', 'd-0', 'd-3'], payload: { type: 'json', data: { shape: 'sphere' } } });
  assert.equal(slimEvent({ type: 'answer', t: 9, id: '8', from: 'd-1', to: ['world'], replyTo: '7' }, o), null);
  assert.equal(slimEvent({ type: 'answer', t: 9, id: '8', from: 'd-3', to: ['world'], replyTo: '7' }, o).replyTo, '7');
  assert.equal(slimEvent({ type: 'quiet', t: 9, id: '9', from: 'world', to: ['d-1'], replyTo: '8' }, o), null);
  assert.equal(slimEvent({ type: 'drop', t: 9, from: 'd-1', to: ['world'], reason: 'late' }, o).reason, 'late');
  assert.equal(slimEvent({ type: 'signal', t: 1, id: '1', from: 'control', to: ['world'], payload: { type: 'json', data: { t: 1, dt: 0.2 } } }, o).payload, undefined);
});

test('export of a real run: the files, within a small budget, the network the engine describes, and facts that match the run', async () => {
  const { main } = await import('../demos/swarm/demo.mjs');
  const r = await main({ say: () => {}, flags: ['--drones', '20', '--program', 'sphere:8,land', '--export', 'test-export', '--export-sample', '4'] });
  assert.equal(r.code, 0);
  const dir = r.export.dir;
  try {
    assert.deepEqual(Object.keys(r.export.sizes).sort(), ['events.jsonl.gz', 'facts.json', 'frames.json.gz', 'hint.json', 'network.json', 'player.html', 'tally.jsonl.gz', 'viewer.js']);
    assert.ok(r.export.sizes['frames.json.gz'] < 100e3 && r.export.sizes['events.jsonl.gz'] < 200e3, JSON.stringify(r.export.sizes));
    const net = JSON.parse(fs.readFileSync(path.join(dir, 'network.json'), 'utf8'));
    const copies = net.neurons.filter((n) => n.copyOf === 'd').map((n) => n.id);
    assert.deepEqual(copies, Array.from({ length: 20 }, (_, i) => `d-${i}`));
    assert.ok(!JSON.stringify(net).includes(ROOT), 'no path of this machine');
    const facts = JSON.parse(fs.readFileSync(path.join(dir, 'facts.json'), 'utf8'));
    assert.equal(facts.drones, 20);
    assert.deepEqual(facts.formations, ['sphere', 'land']);
    assert.equal(facts.reports_total, r.frames.slice(1).reduce((a, f) => a + f.reports + (f.late ?? 0), 0) + r.frames[0].reports);
    assert.equal(facts.world_calls, r.worldCalls);
    // From the engine's tally (v0.15.0): the `d` lines' calls, and the world's quiet answers, a second.
    assert.ok(facts.drone_calls_per_s > 20 * 3, `drone calls a second ${facts.drone_calls_per_s}`);
    assert.ok(facts.drone_call_ms.max >= facts.drone_call_ms.median && facts.drone_call_ms.median >= 0);
    assert.ok(facts.world_calls_per_s > 3 && facts.world_calls_per_s < 10, `world calls a second ${facts.world_calls_per_s}`);
    const tally = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'tally.jsonl.gz'))).toString().trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(tally.some((t) => t.neuron === 'd' && t.copies === 20 && t.ms));
    assert.ok(facts.closest_pass_m >= 1, `closest ${facts.closest_pass_m}`);
    const hint = JSON.parse(fs.readFileSync(path.join(dir, 'hint.json'), 'utf8'));
    assert.deepEqual([hint.hub, hint.key, hint.sample, hint.program], ['world', 'shape', 4, 'sphere:8,land']);
    // Frames: same run, ticks at the clock's ms.
    const run = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'frames.json.gz'))));
    assert.deepEqual([run.n, run.tick, run.t0, run.delta, run.q, run.frames.length], [20, 200, 200, true, 8, r.frames.length]);
    // Events: drone traffic of d-0, d-4, ... only.
    const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.jsonl.gz'))).toString().trim().split('\n').map((l) => JSON.parse(l));
    const from = new Set(ev.map((e) => e.from).filter((f) => f?.startsWith('d-')));
    assert.deepEqual([...from].sort(), ['d-0', 'd-12', 'd-16', 'd-4', 'd-8']);
    assert.ok(ev.some((e) => e.payload?.data?.shape === 'sphere'));
    const shell = fs.readFileSync(path.join(dir, 'player.html'), 'utf8');
    assert.ok(shell.includes('<script src="viewer.js">') && !shell.includes('const RUN='));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('chase camera: behind and above the drone along its heading, looking ahead of it; bigger drones from further off', () => {
  const near = player.swarmChase([10, 20, 30], 0, 1);
  assert.deepEqual([...near.eye], [3, 20, 32.5]);
  assert.deepEqual([...near.look], [17, 20, 30]);
  const north = player.swarmChase([10, 20, 30], Math.PI / 2, 1); // heading +y: the eye is at -y
  assert.ok(Math.abs(north.eye[0] - 10) < 1e-9 && Math.abs(north.eye[1] - 13) < 1e-9);
  assert.ok(Math.hypot(...player.swarmChase([0, 0, 0], 0, 6).eye) > Math.hypot(...near.eye.map((c, i) => c - [10, 20, 30][i])));
});

test('chase camera: the heading eases the short way round, never past the target, and holds when time stops', () => {
  assert.equal(player.swarmEase(1, 2, 0), 1);
  assert.ok(Math.abs(player.swarmEase(0, 1, 0.1) - 0.4) < 1e-12);
  assert.equal(player.swarmEase(0, 1, 10), 1);
  // 3.0 to -3.0 rad: 0.28 rad the short way, through pi, not 6 back through zero
  assert.ok(player.swarmEase(3.0, -3.0, 0.1) > 3.0);
});

/** The player (viewer.js) in a stub page held by a parent: its messages, its elements, and a way to step its frames. */
function mountPlayer({ search = '', hash = '', run = {} } = {}) {
  const noop = () => {};
  const els = {};
  const el = (id) =>
    (els[id] ??= { id, style: {}, dataset: {}, textContent: '', value: '', classList: { toggle: noop, add: noop }, setAttribute: noop, getAttribute: noop, appendChild: noop, replaceChildren: noop, getContext: () => new Proxy({}, { get: () => () => ({ addColorStop: noop }) }), getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 }), setPointerCapture: noop, children: [] });
  const sent = [];
  const parent = { postMessage: (m, to) => (sent.push(m), told.push(to)) };
  const told = [];
  const listeners = {};
  const raf = [];
  const win = {
    parent,
    document: { getElementById: el, createElement: (t) => el(`new-${t}`), body: el('body') },
    location: { search, hash, origin: 'https://site.test' },
    performance: { now: () => 0 },
    devicePixelRatio: 1,
    console,
    requestAnimationFrame: (f) => raf.push(f),
    addEventListener: (t, f) => (listeners[t] = f),
  };
  win.window = win;
  const ctx = vm.createContext({ ...win, atob, URL, URLSearchParams, Int16Array, Uint8Array, Math, Number, Infinity, Array, String, RUN: { ...run, n: 2, tick: 200, frames: [0, 1, 2].map((k) => frameLine(k + 1, [10 * k, 0, 100, 0, 0, 0, 20, 0, 100, 0, 0, 0], { cam: { eye: [0, -30, 10], look: [10, 0, 10], fov: 50 } })) } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'demos/swarm/viewer.js'), 'utf8'), ctx);
  const send = (data, source = parent, origin = 'https://site.test') => listeners.message({ source, origin, data });
  const frame = () => raf.shift()(100);
  return { told, sent, els, send, frame, parent, ctx };
}

test('follow: {type: "follow", id} from the parent picks that drone and chases it, null goes back to the camera before; others are ignored', () => {
  const { sent, els, send, frame } = mountPlayer();
  const body = els.body;
  assert.equal(JSON.stringify(sent.splice(0)), JSON.stringify([{ type: 'ready' }]), 'held, it says it is listening once its frames are in');
  frame();
  send({ type: 'follow', id: 'd-1' });
  frame();
  assert.equal(body.dataset.picked, 'd-1');
  assert.match(els.chase.textContent, /d-1/);
  assert.deepEqual(sent, [], 'the parent made the pick: it is not told it back');
  send({ type: 'follow', id: null });
  frame();
  assert.equal(els.chase.textContent, '');
  assert.equal(body.dataset.picked, 'd-1', 'ending the follow leaves the pick');
  send({ type: 'follow', id: 'd-0' }, {});
  send({ type: 'follow', id: 'd-99' });
  frame();
  assert.equal(els.chase.textContent, '', 'not from the parent, or not a drone: ignored');
  assert.equal(body.dataset.picked, 'd-1');
  send({ type: 'follow', id: 'd-0' });
  send({ type: 'neuron-select', id: null });
  frame();
  assert.equal(els.chase.textContent, '', 'clearing the pick ends the chase');
});

test('viz hint: says viz should follow an agent and call it a drone; export-refresh rewrites the hint, player and viewer and keeps the rest', () => {
  assert.equal(vizHint(100).follow, 'agent');
  assert.equal(vizHint(100).noun, 'drone');
  const dir = path.join(RUNS, 'swarm-export', 'test-refresh');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hint.json'), JSON.stringify({ hub: 'world', sample: 26, title: 'swarm: 1233 drones', program: 'wall', args: ['--drones', '1233'] }));
  fs.writeFileSync(path.join(dir, 'frames.json.gz'), 'kept');
  try {
    refreshExport('test-refresh');
    const hint = JSON.parse(fs.readFileSync(path.join(dir, 'hint.json'), 'utf8'));
    assert.deepEqual([hint.sample, hint.follow, hint.noun, hint.title, hint.program], [26, 'agent', 'drone', 'swarm: 1233 drones', 'wall']);
    assert.equal(fs.readFileSync(path.join(dir, 'frames.json.gz'), 'utf8'), 'kept');
    assert.match(fs.readFileSync(path.join(dir, 'player.html'), 'utf8'), /id="follow"/);
    assert.equal(fs.readFileSync(path.join(dir, 'viewer.js'), 'utf8'), fs.readFileSync(path.join(ROOT, 'demos/swarm/viewer.js'), 'utf8'));
    assert.throws(() => refreshExport('no-such-export'), /no export/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('#t=<s> lands on the frame a clock message of s*1000 does, whatever the run\'s t0', () => {
  const at = ({ hash, clock }) => {
    const p = mountPlayer({ hash, run: { t0: 200, debug: {} } });
    if (clock !== undefined) p.send({ type: 'clock', t: clock, playing: false, rate: 1 });
    p.frame();
    return Math.floor(p.ctx.RUN.debug.tau);
  };
  assert.equal(at({ clock: 400 }), 1, 'frame 0 is at t0 = 200 ms');
  assert.equal(at({ hash: '#t=0.4' }), 1);
  assert.equal(at({ hash: '#t=0' }), 0, 'before the first frame: the first');
});

test('events stream: every error and drop of an unsampled drone is kept, whatever its reason; its other traffic is not', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-stream-'));
  const file = path.join(dir, 'events.jsonl');
  const line = (type, id, extra = {}) => JSON.stringify({ type, t: 5, id: String(id), from: 'd-1', to: ['world'], ...extra });
  fs.writeFileSync(file, [line('drop', 1, { reason: 'full' }), line('error', 2, { reason: 'bad' }), line('answer', 3, { replyTo: '1' })].join('\n') + '\n');
  const out = [];
  await readStream(file, { write: (l) => out.push(JSON.parse(l)) }, { sample: 3, key: 'shape' });
  fs.rmSync(dir, { recursive: true });
  assert.deepEqual(out.map((e) => e.type), ['drop', 'error']);
});

test('host: messages are taken from the parent at its origin only, and sent to that origin, never \'*\'; ?host= names another', () => {
  const clockAt = (p, t) => (p.send({ type: 'clock', t, playing: false, rate: 1 }), p.frame(), Math.floor(p.ctx.RUN.debug.tau));
  const own = mountPlayer({ run: { debug: {} } });
  assert.deepEqual(own.told, ['https://site.test'], 'ready goes to the player\'s own origin');
  own.send({ type: 'clock', t: 400, playing: false, rate: 1 }, own.parent, 'https://evil.test');
  own.frame();
  assert.equal(Math.floor(own.ctx.RUN.debug.tau), 0, 'a clock from another origin is ignored');
  own.send({ type: 'neuron-select', id: 'd-1' }, own.parent, 'https://evil.test');
  own.frame();
  assert.equal(own.els.body.dataset.picked, undefined, 'so is a pick');
  assert.equal(clockAt(own, 400), 1, 'the same message from the parent\'s origin is followed');
  own.send({ type: 'neuron-select', id: 'd-1' });
  own.send({ type: 'follow', id: null });
  assert.ok(own.told.every((o) => o === 'https://site.test'));
  const other = mountPlayer({ search: '?host=https://show.test/page?x=1', run: { debug: {} } });
  assert.deepEqual(other.told, ['https://show.test']);
  other.send({ type: 'clock', t: 400, playing: false, rate: 1 });
  other.frame();
  assert.equal(Math.floor(other.ctx.RUN.debug.tau), 0, 'with ?host=, the player\'s own origin is no longer the host');
  assert.equal(clockAt({ ...other, send: (d) => other.send(d, other.parent, 'https://show.test') }, 400), 1);
});
