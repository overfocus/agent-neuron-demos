// The world of the drone swarm: a serve neuron, one process for the whole run.
//
//   node world.mjs <drones> <frames file>
//
// It stands in for what a real swarm gets from GPS and its radios: where every
// drone is. The engine has no shared spatial state (its ground is one number
// per neuron), so the positions live here, and every drone is told all of them
// on each tick. It does no flying: a drone decides its own move and reports
// where it got to.
//
// What it is sent (JSON lines, level 1):
//   {start: [[x, y], ...]}            the drones' positions on the pad
//   {formation, points: [[x, y], ...]} a new formation: each drone is given a slot
//   {t, dt}                            a tick: answered with the view (below)
//   {i, t, x, y}                       a drone's report of where it got to
//
// Its answer to a tick goes to every drone (no `to`): `{t, dt, pos, tgt}`, the
// positions and slots as base64 Float32 pairs, about 11 KB at 1000 drones. A
// report is answered quietly. Each tick it writes one frame line: what the run
// looked like and how many reports came back since the last tick.
import fs from 'node:fs';
import readline from 'node:readline';

const [nArg, framesFile] = process.argv.slice(2);
const n = Number(nArg);
const pos = new Float32Array(2 * n);
const tgt = new Float32Array(2 * n);
const lastT = new Int32Array(n).fill(-1);
let formation = 'pad';
let since = 0;
const born = Date.now();
const frames = fs.openSync(framesFile, 'w');

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

/** Slots to drones: outermost drones choose first, each the nearest free slot. */
function assign(points) {
  const m = points.length;
  const cx = points.reduce((a, p) => a + p[0], 0) / m;
  const cy = points.reduce((a, p) => a + p[1], 0) / m;
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => Math.hypot(pos[2 * b] - cx, pos[2 * b + 1] - cy) - Math.hypot(pos[2 * a] - cx, pos[2 * a + 1] - cy),
  );
  const free = new Uint8Array(m).fill(1);
  for (const i of order) {
    let best = -1;
    let bestD = Infinity;
    for (let s = 0; s < m; s++) {
      if (!free[s]) continue;
      const d = (points[s][0] - pos[2 * i]) ** 2 + (points[s][1] - pos[2 * i + 1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best < 0) {
      // More drones than slots: hold position.
      tgt[2 * i] = pos[2 * i];
      tgt[2 * i + 1] = pos[2 * i + 1];
      continue;
    }
    free[best] = 0;
    tgt[2 * i] = points[best][0];
    tgt[2 * i + 1] = points[best][1];
  }
}

/** The closest two drones, and how many pairs are nearer than 1 m (a grid of 2 m cells). */
function spacing() {
  const cell = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor(pos[2 * i] / 2)},${Math.floor(pos[2 * i + 1] / 2)}`;
    (cell.get(k) ?? cell.set(k, []).get(k)).push(i);
  }
  let min = Infinity;
  let close = 0;
  for (let i = 0; i < n; i++) {
    const gx = Math.floor(pos[2 * i] / 2);
    const gy = Math.floor(pos[2 * i + 1] / 2);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of cell.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (j <= i) continue;
          const d = Math.hypot(pos[2 * i] - pos[2 * j], pos[2 * i + 1] - pos[2 * j + 1]);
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
    const d = Math.hypot(tgt[2 * i] - pos[2 * i], tgt[2 * i + 1] - pos[2 * i + 1]);
    err += d;
    if (d < 1) settled += 1;
  }
  const { min, close } = spacing();
  const line = { t, ms: Date.now() - born, formation, reports: since, err: err / n, settled: settled / n, minSep: min, close, pos: b64(pos) };
  fs.writeSync(frames, `${JSON.stringify(line)}\n`);
  since = 0;
}

function handle(p) {
  if (p.start) {
    p.start.forEach(([x, y], i) => {
      pos[2 * i] = tgt[2 * i] = x;
      pos[2 * i + 1] = tgt[2 * i + 1] = y;
    });
    return null;
  }
  if (p.formation) {
    formation = p.formation;
    assign(p.points);
    return null;
  }
  if (typeof p.i === 'number') {
    since += 1;
    if (p.t >= lastT[p.i]) {
      lastT[p.i] = p.t;
      pos[2 * p.i] = p.x;
      pos[2 * p.i + 1] = p.y;
    }
    return null;
  }
  if (typeof p.t === 'number') {
    frame(p.t);
    return { t: p.t, dt: p.dt, pos: b64(pos), tgt: b64(tgt) };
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
