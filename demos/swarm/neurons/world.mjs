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
//   {formation, slots: [slot, ...]}    a new formation: each drone is given a slot
//   {t, dt}                            a tick: answered with the view (below)
//   {i, t, x, y, z, yaw, pitch, roll}  a drone's report
//   {camera, t, eye, look, fov}        the camera drone's report: where it is,
//                                      the point it looks at, its field of view
// where a slot is {p: [x, y, z], yaw, color: [r, g, b]} (shapes.mjs).
//
// Its answer to a tick goes to every drone (no `to`): `{t, dt, pos, tgt}`, as
// base64 Int16: `pos` x, y, z in decimetres a drone, `tgt` the drone's slot,
// x, y, z in decimetres and yaw in milliradians, and `shot`, how the
// formation asks to be filmed (the camera drone reads it; the others do not).
// About 19 KB at 1000 drones.
// A report is answered quietly. Each tick it writes one frame line: every
// drone's position and attitude, its light's colour when the formation
// changed, and how close the swarm is to its formation.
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
let shot = { mode: 'audience' };
let cam = null; // the camera drone's last report
let colorsChanged = true;
let since = 0;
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

/** Slots to drones: outermost drones choose first, each the nearest free slot. */
function assign(slots) {
  const m = slots.length;
  const c = [0, 1, 2].map((k) => slots.reduce((a, s) => a + s.p[k], 0) / m);
  const d2 = (i, p) => (p[0] - pos[3 * i]) ** 2 + (p[1] - pos[3 * i + 1]) ** 2 + (p[2] - pos[3 * i + 2]) ** 2;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => d2(b, c) - d2(a, c));
  const free = new Uint8Array(m).fill(1);
  for (const i of order) {
    let best = -1;
    let bestD = Infinity;
    for (let s = 0; s < m; s++) {
      if (!free[s]) continue;
      const d = d2(i, slots[s].p);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best < 0) {
      // More drones than slots: hold where it is, light off.
      place(i, { p: [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], yaw: att[3 * i], color: [0, 0, 0] });
      continue;
    }
    free[best] = 0;
    place(i, slots[best]);
  }
  colorsChanged = true;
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
  const line = { t, ms: Date.now() - born, formation, reports: since, err: err / n, settled: settled / n, minSep: min, close, pos: b64(fp) };
  if (colorsChanged) line.col = b64(col);
  if (cam) line.cam = { eye: cam.eye, look: cam.look, fov: cam.fov };
  colorsChanged = false;
  fs.writeSync(frames, `${JSON.stringify(line)}\n`);
  since = 0;
}

function handle(p) {
  if (p.start) {
    p.start.forEach((s, i) => {
      pos.set(s.p, 3 * i);
      att[3 * i] = s.yaw ?? 0;
      place(i, s);
    });
    colorsChanged = true;
    return null;
  }
  if (p.formation) {
    formation = p.formation;
    shot = p.shot ?? { mode: 'audience' };
    assign(p.slots);
    return null;
  }
  if (p.camera) {
    if (!cam || p.t >= cam.t) cam = { t: p.t, eye: p.eye, look: p.look, fov: p.fov };
    return null;
  }
  if (typeof p.i === 'number') {
    since += 1;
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
    frame(p.t);
    return {
      t: p.t,
      dt: p.dt,
      pos: b64(i16(3 * n, (k) => pos[k] * 10)),
      tgt: b64(i16(4 * n, (k) => (k % 4 === 3 ? tgt[k] * 1000 : tgt[k] * 10))),
      shot,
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
  const out = handle(m.payload);
  send(out === null ? { type: 'quiet', re: m.re } : { type: 'answer', re: m.re, payload: out });
});
