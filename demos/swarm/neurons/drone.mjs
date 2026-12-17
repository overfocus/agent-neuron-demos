// One drone's flight program, and the radio host that serves every drone.
//
// Every drone is an `http` neuron of its own (`http://127.0.0.1:<port>/d/<i>`):
// a thousand node processes would not fit in a laptop's memory, and a real
// drone is a device the ground station reaches over a radio, not a process it
// starts. The host is that radio: one server, one route per drone, and
// `/camera` for the camera drone (camera.mjs). What a
// drone decides it decides alone, from the world's view and what it remembers
// of itself (its velocity); nothing is shared between drones but what the
// world told them all.
//
// The program (`step`), in 3D (x right, y away from the audience, z up):
// - fly the planned line (plan.mjs) from where I was when the formation began
//   to my slot, on the eased profile every drone flies in the same `transit`
//   seconds, so all of us leave and arrive together; hold my slot after;
//   at most VMAX across and VZ up or down, and change speed at most ACC a second;
// - push away from any drone nearer than SEP metres;
// - turn toward my slot's heading at most YAW_RATE a second;
// - tilt as a quadcopter does: into the way it is speeding up, and into the
//   wind of its own speed, at most TILT. Pitch is nose up, roll right wing
//   down, both in radians.
// It answers where it got to after dt, and how it is turned.
import http from 'node:http';
import { cameraStep } from './camera.mjs';

export const VMAX = 10; // m/s across
export const VZ = 5; // m/s up or down
export const ACC = 6; // m/s^2
export const SEP = 2; // m: closer than this, a drone pushes away (a safety net: the plan keeps them farther)
const PUSH = 14; // m/s at contact: stronger than VMAX, so keeping clear wins over arriving
const YAW_RATE = Math.PI / 2; // rad/s
const TILT = (25 * Math.PI) / 180;
const G = 9.81;
const DRAG = 0.04; // tilt per m/s of speed, against the air
const KP = 1.5; // per second: how hard a drone steers back onto its planned line

const decode = (s) => {
  const b = Buffer.from(s, 'base64');
  return new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clampLen = (v, max) => {
  const l = Math.hypot(...v);
  return l > max ? v.map((c) => (c / l) * max) : v;
};

/**
 * One drone's move. `pos` is every drone's x, y, z in decimetres; `tgt` every
 * slot's x, y, z in decimetres and yaw in milliradians; `me` what this drone
 * remembers ({vx, vy, vz, yaw}), changed in place.
 */
export function step(i, view, pos, tgt, me, from) {
  const dt = view.dt;
  const n = pos.length / 3;
  const x = pos[3 * i] / 10;
  const y = pos[3 * i + 1] / 10;
  const z = pos[3 * i + 2] / 10;
  const tx = tgt[4 * i] / 10;
  const ty = tgt[4 * i + 1] / 10;
  const tz = tgt[4 * i + 2] / 10;
  const tyaw = tgt[4 * i + 3] / 1000;
  if (me.yaw === undefined) me.yaw = tyaw;

  // Where the plan has me now, and how fast it moves: the eased line from
  // `from` to the slot, h(s) = 3s^2 - 2s^3 over `transit` seconds.
  const T = Math.max(0.1, view.transit ?? 1);
  const s = Math.max(0, Math.min(1, ((view.t - (view.t0 ?? 0)) * dt) / T));
  const h = s * s * (3 - 2 * s);
  const hd = (6 * s * (1 - s)) / T;
  const f = from ? [from[3 * i] / 10, from[3 * i + 1] / 10, from[3 * i + 2] / 10] : [tx, ty, tz];
  const ref = [0, 1, 2].map((a) => f[a] + ([tx, ty, tz][a] - f[a]) * h);
  const vref = [0, 1, 2].map((a) => ([tx, ty, tz][a] - f[a]) * hd);
  // Fly the plan's velocity, and steer back onto it where I have drifted.
  let want = [0, 1, 2].map((a) => vref[a] + KP * (ref[a] - [x, y, z][a]));
  let d;
  for (let j = 0; j < n; j++) {
    if (j === i) continue;
    d = [x - pos[3 * j] / 10, y - pos[3 * j + 1] / 10, z - pos[3 * j + 2] / 10];
    if (Math.abs(d[0]) > SEP || Math.abs(d[1]) > SEP || Math.abs(d[2]) > SEP) continue;
    const r = Math.hypot(...d);
    if (r >= SEP) continue;
    // Two drones at the same point part along their index, so they do not stay stuck.
    const u = r > 1e-6 ? d.map((c) => c / r) : [Math.cos(i - j), Math.sin(i - j), 0];
    const k = PUSH * (1 - r / SEP);
    want = want.map((c, a) => c + u[a] * k);
  }
  want = clampLen(want, VMAX);
  want[2] = Math.max(-VZ, Math.min(VZ, want[2]));

  const v0 = [me.vx ?? 0, me.vy ?? 0, me.vz ?? 0];
  const dv = clampLen(
    want.map((c, a) => c - v0[a]),
    ACC * dt,
  );
  const v = v0.map((c, a) => c + dv[a]);
  [me.vx, me.vy, me.vz] = v;
  const nz = Math.max(0, z + v[2] * dt);
  if (nz === 0) me.vz = 0;

  // Heading, then attitude: the horizontal push it needs, in its own frame.
  me.yaw = wrap(me.yaw + Math.max(-YAW_RATE * dt, Math.min(YAW_RATE * dt, wrap(tyaw - me.yaw))));
  const ax = dv[0] / dt + v[0] * DRAG * G;
  const ay = dv[1] / dt + v[1] * DRAG * G;
  const fwd = ax * Math.cos(me.yaw) + ay * Math.sin(me.yaw);
  const left = -ax * Math.sin(me.yaw) + ay * Math.cos(me.yaw);
  const pitch = nz === 0 ? 0 : -Math.max(-TILT, Math.min(TILT, Math.atan2(fwd, G)));
  const roll = nz === 0 ? 0 : -Math.max(-TILT, Math.min(TILT, Math.atan2(left, G)));
  // `shape`: what it is flying, echoed from the view, so a viewer of the run's
  // events (agent-neuron-viz) can colour each drone by its formation.
  return { i, t: view.t, shape: view.shape, x: x + v[0] * dt, y: y + v[1] * dt, z: nz, yaw: me.yaw, pitch, roll };
}

/**
 * What answers a drone's (or the camera's) view: `answer(who, view)` is a
 * drone's number or 'camera', and keeps what each one remembers of itself.
 * Every drone is sent the same view on a tick; it is decoded once per tick.
 * The radio below and the shared serve program (drone-serve.mjs) both use it,
 * so a drone flies the same either way.
 */
export function stepper() {
  let cached = { t: -1 };
  const memory = new Map();
  return (who, view) => {
    if (cached.t !== view.t) cached = { t: view.t, pos: decode(view.pos), tgt: decode(view.tgt), from: view.from ? decode(view.from) : null };
    const me = memory.get(who) ?? memory.set(who, {}).get(who);
    return who === 'camera' ? cameraStep(view, cached.pos, me) : step(who, view, cached.pos, cached.tgt, me, cached.from);
  };
}

/** The radio: one server for every drone. Resolves to { port, close, stats }. */
export function startHost() {
  const answer = stepper();
  const stats = { calls: 0, connections: 0 };
  const server = http.createServer((req, res) => {
    const m = /^\/(?:d\/(\d+)|(camera))$/.exec(req.url ?? '');
    if (req.method !== 'POST' || !m) {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      stats.calls += 1;
      const view = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const out = JSON.stringify(answer(m[2] ? 'camera' : Number(m[1]), view));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out) }).end(out);
    });
  });
  server.on('connection', () => (stats.connections += 1));
  server.keepAliveTimeout = 30000;
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        stats,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections();
            server.close(r);
          }),
      }),
    );
  });
}
