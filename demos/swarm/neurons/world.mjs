// The world of the drone swarm: a serve neuron, one process for the whole run.
//
//   node world.mjs <drones> <frames file>
//
// It stands in for what a real swarm gets from GPS and its radios: where every
// drone is. The engine has no shared spatial state (its ground is one number
// per neuron), so the positions live here, and every drone is told all of them
// on each tick. It does no flying: a drone decides its own move and reports
// where it got to and how it is turned.
//
// What it is sent (JSON lines, level 1):
//   {start: [slot, ...]}               the drones on the pad
//   {formation, slots, transit, shot}  a new formation, planned (plan.mjs): drone i
//                                      takes slots[i], every drone flies its line
//                                      there in `transit` seconds
//   {formation, slots, shot}           a new formation, not planned (a live run's
//                                      click): planned here, from where the drones
//                                      are now, mid-flight or not
//   {t, dt}                            a tick: answered with the view (below)
// and a tick's reports, gathered (agent-neuron v0.13, SPEC 5.5): every
// drone's and the camera's answer to one tick as one call, once all are in or
// a tick has passed. Level 1 puts them on the signal line itself, beside its
// `payload` (the last of them): `inputs`, in arrival order, and `from`. Each
// of `inputs` is one of:
//     {i, t, x, y, z, yaw, pitch, roll}  a drone's report
//     {camera, t, eye, look, fov}        the camera drone's report: where it is,
//                                        the point it looks at, its field of view
// where a slot is {p: [x, y, z], yaw, color: [r, g, b]} (shapes.mjs).
//
// Its answer to a tick goes to every drone (no `to`): `{t, dt, pos, tgt}`, as
// base64 Int16: `pos` x, y, z in decimetres a drone, `tgt` the drone's slot,
// x, y, z in decimetres and yaw in milliradians, `from` where each drone was
// when the formation began (decimetres), `t0` the tick it began at and
// `transit` its flight's seconds, and `shot`, how the
// formation asks to be filmed (the camera drone reads it; the others do not).
// About 19 KB at 1000 drones.
// A tick's reports are one call, answered quietly: one `quiet` a tick, not one
// a drone. A report the engine could not gather in time (over a tick behind)
// is dropped by it, reason `late`, and never reaches the world. Each tick it
// writes one frame line: every
// drone's position and attitude, its light's colour when the formation
// changed, and how close the swarm is to its formation.
import { assign, transit as transitOf } from '../plan.mjs';
import fs from 'node:fs';
import readline from 'node:readline';

const [nArg, framesFile] = process.argv.slice(2);
const n = Number(nArg);
const pos = new Float32Array(3 * n); // x, y, z
const att = new Float32Array(3 * n); // yaw, pitch, roll
const tgt = new Float32Array(4 * n); // x, y, z, yaw
const col = new Uint8Array(3 * n);
const lastT = new Int32Array(n).fill(-1);
let formation = 'pad';
let shapeKind = 'pad'; // the kind of shape it is (sphere, text, land...), told to the drones
let shot = { mode: 'audience' };
let cam = null; // the camera drone's last report
const from = new Float32Array(3 * n); // where each drone was when the formation began
let t0 = 0;
let transit = 1;
let lastTick = 0;
let colorsChanged = true;
let since = 0; // reports answering the newest tick, since the last frame
let late = 0; // reports answering an older one (kept only if newer than the drone's last)
// (a gather closes at `within`, one tick, so this counts gathered calls that
// reached the world after the next tick began)
const born = Date.now();
const frames = fs.openSync(framesFile, 'w');

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const i16 = (len, f) => {
  const a = new Int16Array(len);
  for (let k = 0; k < len; k++) a[k] = Math.max(-32768, Math.min(32767, Math.round(f(k))));
  return a;
};

function place(i, s) {
  tgt[4 * i] = s.p[0];
  tgt[4 * i + 1] = s.p[1];
  tgt[4 * i + 2] = s.p[2];
  tgt[4 * i + 3] = s.yaw ?? 0;
  col.set(s.color ?? [255, 255, 255], 3 * i);
}

/** The closest two drones, and how many pairs are nearer than 1 m (a grid of 2 m cells). */
function spacing() {
  const cell = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  const g = (i) => [0, 1, 2].map((k) => Math.floor(pos[3 * i + k] / 2));
  for (let i = 0; i < n; i++) {
    const k = key(...g(i));
    (cell.get(k) ?? cell.set(k, []).get(k)).push(i);
  }
  let min = Infinity;
  let close = 0;
  for (let i = 0; i < n; i++) {
    // On the pad, on the ground, drones are parked: not a near miss.
    if (pos[3 * i + 2] < 0.5) continue;
    const [gx, gy, gz] = g(i);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of cell.get(key(gx + dx, gy + dy, gz + dz)) ?? []) {
            if (j <= i) continue;
            const d = Math.hypot(pos[3 * i] - pos[3 * j], pos[3 * i + 1] - pos[3 * j + 1], pos[3 * i + 2] - pos[3 * j + 2]);
            if (d < min) min = d;
            if (d < 1) close += 1;
          }
  }
  return { min: Number.isFinite(min) ? min : null, close };
}

function frame(t) {
  let err = 0;
  let settled = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(tgt[4 * i] - pos[3 * i], tgt[4 * i + 1] - pos[3 * i + 1], tgt[4 * i + 2] - pos[3 * i + 2]);
    err += d;
    if (d < 1) settled += 1;
  }
  const { min, close } = spacing();
  // Position in decimetres, attitude in milliradians.
  const fp = i16(6 * n, (k) => (k % 6 < 3 ? pos[3 * Math.floor(k / 6) + (k % 6)] * 10 : att[3 * Math.floor(k / 6) + (k % 6) - 3] * 1000));
  const line = { t, ms: Date.now() - born, formation, reports: since, late, err: err / n, settled: settled / n, minSep: min, close, pos: b64(fp) };
  if (colorsChanged) line.col = b64(col);
  if (cam) line.cam = { eye: cam.eye, look: cam.look, fov: cam.fov };
  colorsChanged = false;
  fs.writeSync(frames, `${JSON.stringify(line)}\n`);
  since = 0;
  late = 0;
}

function handle(p) {
  if (p.start) {
    p.start.forEach((s, i) => {
      pos.set(s.p, 3 * i);
      from.set(s.p, 3 * i);
      att[3 * i] = s.yaw ?? 0;
      place(i, s);
    });
    colorsChanged = true;
    return null;
  }
  if (p.formation) {
    formation = p.formation;
    shapeKind = p.shape ?? p.formation;
    shot = p.shot ?? { mode: 'audience' };
    from.set(pos);
    t0 = lastTick;
    let slots = p.slots;
    if (p.transit === undefined) {
      // Plan it from here: who takes which slot, and one flight time for all.
      const at = Array.from({ length: n }, (_, i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
      const slotOf = assign(at, p.slots);
      slots = at.map((q, i) => (slotOf[i] < 0 ? { p: q, yaw: p.slots[0]?.yaw ?? 0, color: [0, 0, 0] } : p.slots[slotOf[i]]));
      transit = transitOf(at, slots.map((sl) => sl.p));
    } else transit = p.transit;
    slots.forEach((sl, i) => place(i, sl));
    colorsChanged = true;
    return null;
  }
  if (p.camera) {
    if (!cam || p.t >= cam.t) cam = { t: p.t, eye: p.eye, look: p.look, fov: p.fov };
    return null;
  }
  if (typeof p.i === 'number') {
    if (p.t === lastTick) since += 1;
    else late += 1;
    if (p.t >= lastT[p.i]) {
      lastT[p.i] = p.t;
      pos[3 * p.i] = p.x;
      pos[3 * p.i + 1] = p.y;
      pos[3 * p.i + 2] = p.z;
      att[3 * p.i] = p.yaw;
      att[3 * p.i + 1] = p.pitch;
      att[3 * p.i + 2] = p.roll;
    }
    return null;
  }
  if (typeof p.t === 'number') {
    lastTick = p.t;
    frame(p.t);
    return {
      t: p.t,
      dt: p.dt,
      pos: b64(i16(3 * n, (k) => pos[k] * 10)),
      tgt: b64(i16(4 * n, (k) => (k % 4 === 3 ? tgt[k] * 1000 : tgt[k] * 10))),
      from: b64(i16(3 * n, (k) => from[k] * 10)),
      t0,
      transit,
      shot,
      shape: shapeKind,
    };
  }
  return null;
}

let hello = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: 4096 });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  // A gathered tick: each report as if it came alone.
  if (Array.isArray(m.inputs)) {
    for (const r of m.inputs) handle(r);
    return send({ type: 'quiet', re: m.re });
  }
  const out = handle(m.payload);
  send(out === null ? { type: 'quiet', re: m.re } : { type: 'answer', re: m.re, payload: out });
});
