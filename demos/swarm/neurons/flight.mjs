// One drone's flight program (`step`), with nothing of Node in it, so a page can run it too
// (demos/fly). drone.mjs serves it over http or as a shared serve program; plan.mjs reads its limits.
// What a drone decides, and how, is in drone.mjs's opening comment.

export const VMAX = 10; // m/s across
export const VZ = 5; // m/s up or down
export const ACC = 6; // m/s^2
/** The limits a drone flies to, and the plan plans to (plan.mjs transit): a page may fly faster (demos/fly). */
export const LIMITS = { vmax: VMAX, vz: VZ, acc: ACC };
export const SEP = 2; // m: closer than this, a drone pushes away (a safety net: the plan keeps them farther)
const PUSH = 1.4; // times the top speed, at contact (14 m/s at 10): stronger than it, so keeping clear wins over arriving
const YAW_RATE = Math.PI / 2; // rad/s
const TILT = (25 * Math.PI) / 180;
const G = 9.81;
const DRAG = 0.04; // tilt per m/s of speed, against the air
const KP = 1.5; // per second: how hard a drone steers back onto its planned line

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
export function step(i, view, pos, tgt, me, from, lim = LIMITS) {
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
    const k = PUSH * lim.vmax * (1 - r / SEP);
    want = want.map((c, a) => c + u[a] * k);
  }
  want = clampLen(want, lim.vmax);
  want[2] = Math.max(-lim.vz, Math.min(lim.vz, want[2]));

  const v0 = [me.vx ?? 0, me.vy ?? 0, me.vz ?? 0];
  const dv = clampLen(
    want.map((c, a) => c - v0[a]),
    lim.acc * dt,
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

