// The camera drone: a neuron of the swarm whose job is to film it.
//
// It is an `http` neuron like the others (`/camera` on the same radio host),
// told the same view every tick. It decides alone where to fly and where to
// point, from the drones' positions and the formation's `shot`, and reports
// `{camera: true, t, eye, look, fov}`: where it is, the point it looks at, and
// its field of view in degrees. The world keeps that in each frame, and the
// player's "camera" view shows what it chose.
//
// Shots (`shot.mode`), each framing the drones in the air (their middle, and
// the largest of their extents, `S`):
//   audience  from the audience's side, level, back far enough to see it all
//   side      the same from the right
//   top       from high above, a little toward the audience
//   orbit     circling it, one turn in `shot.period` seconds (40)
//   follow    behind drone `shot.drone` (0) as it flies, a little above
//   flyby     a low pass in front, from left to right, over the shot
// It flies like a drone, not a cut: at most VCAM a second, easing in, and it
// turns its look as smoothly. `shot.fov` sets the field of view (50).
export const VCAM = 40; // m/s: a camera drone is faster than a show drone
const EASE = 1.2; // per second

const sub = (a, b) => a.map((c, k) => c - b[k]);
const add = (a, b) => a.map((c, k) => c + b[k]);
const mul = (a, f) => a.map((c) => c * f);
const len = (a) => Math.hypot(...a);

/** The drones in the air: their middle and largest extent (all of them if none is up). */
function framing(pos) {
  const n = pos.length / 3;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const air of [true, false]) {
    for (let i = 0; i < n; i++) {
      if (air && pos[3 * i + 2] < 50) continue;
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a], pos[3 * i + a] / 10);
        hi[a] = Math.max(hi[a], pos[3 * i + a] / 10);
      }
    }
    if (Number.isFinite(lo[0])) break;
  }
  return { mid: [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2), size: Math.max(30, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

/** Where the shot wants the camera, and what it wants to look at. */
function wanted(shot, view, pos, me) {
  const { mid, size: S } = framing(pos);
  const dt = view.dt;
  // Back far enough that the whole formation fits the field of view, with a margin.
  const back = ((S / 2) / Math.tan((((shot.fov ?? 50) / 2) * Math.PI) / 180)) * 1.35;
  switch (shot.mode) {
    case 'side':
      return { eye: add(mid, [back, 0, S * 0.12]), look: mid };
    case 'top':
      return { eye: add(mid, [0, -S * 0.25, S * 1.2]), look: mid };
    case 'orbit': {
      me.angle = (me.angle ?? -Math.PI / 2) + ((2 * Math.PI) / (shot.period ?? 40)) * dt;
      return { eye: add(mid, [Math.cos(me.angle) * back * 1.1, Math.sin(me.angle) * back * 1.1, S * 0.35]), look: mid };
    }
    case 'follow': {
      const d = Math.max(0, Math.min(pos.length / 3 - 1, shot.drone ?? 0));
      const p = [pos[3 * d] / 10, pos[3 * d + 1] / 10, pos[3 * d + 2] / 10];
      const v = me.last ? mul(sub(p, me.last), 1 / dt) : [0, 0, 0];
      me.last = p;
      // Behind its motion; when it hovers, from the audience's side.
      const way = len(v) > 0.5 ? mul(v, 1 / len(v)) : [0, 1, 0];
      return { eye: add(p, add(mul(way, -25), [0, 0, 8])), look: add(p, mul(way, 10)) };
    }
    case 'flyby': {
      me.flown = (me.flown ?? 0) + dt;
      const f = Math.min(1, me.flown / (shot.seconds ?? 20));
      return { eye: add(mid, [(-1 + 2 * f) * S * 0.9, -S * 0.55, -mid[2] + Math.max(6, mid[2] * 0.4)]), look: mid };
    }
    default:
      return { eye: add(mid, [0, -back, S * 0.12]), look: mid };
  }
}

/** One tick of the camera drone. `me` is what it remembers, changed in place. */
export function cameraStep(view, pos, me) {
  const shot = view.shot ?? { mode: 'audience' };
  const key = JSON.stringify(shot);
  if (me.shot !== key) {
    // A new shot starts its own clock and orbit.
    me.shot = key;
    me.flown = 0;
    me.last = undefined;
  }
  const want = wanted(shot, view, pos, me);
  const first = !me.eye;
  if (first) {
    me.eye = want.eye;
    me.look = want.look;
  }
  const e = 1 - Math.exp(-EASE * view.dt);
  let move = mul(sub(want.eye, me.eye), e);
  if (len(move) > VCAM * view.dt) move = mul(move, (VCAM * view.dt) / len(move));
  me.eye = add(me.eye, move);
  me.eye[2] = Math.max(2, me.eye[2]);
  me.look = add(me.look, mul(sub(want.look, me.look), e));
  const r = (a) => a.map((c) => Math.round(c * 100) / 100);
  return { camera: true, t: view.t, eye: r(me.eye), look: r(me.look), fov: shot.fov ?? 50 };
}
