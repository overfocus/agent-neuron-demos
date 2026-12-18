// The show's plan, made before it flies, as real drone shows are: which drone
// takes which slot of each formation, and how long the flight there takes.
//
// It follows CAPT (concurrent assignment and planning of trajectories, Turpin,
// Michael and Kumar, 2014): give the slots so that the sum of the squared
// distances flown is as small as no swap of two drones' slots can improve,
// then fly every drone in a straight line to its slot, all leaving together
// and arriving together. With starts and slots far enough apart, two such
// paths never come closer than they started or ended: if they did, swapping
// those two drones' slots would cost less, which the assignment rules out.
// The drones (drone.mjs) fly those lines; their own pushing apart is a
// safety net, not the plan.
import { LIMITS } from './neurons/flight.mjs';

const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Slots to drones: `start` is each drone's position, `slots` the formation's.
 * Returns, for each drone, its slot's index (or -1: more drones than slots).
 * Greedy first (the drones farthest from the formation choose first, each
 * the nearest free slot), then swaps of two drones' slots while any lowers
 * the sum of squared distances.
 */
export function assign(start, slots) {
  const n = start.length;
  const m = slots.length;
  const c = [0, 1, 2].map((a) => slots.reduce((s, sl) => s + sl.p[a], 0) / Math.max(1, m));
  const order = start.map((_, i) => i).sort((a, b) => d2(start[b], c) - d2(start[a], c));
  const free = new Uint8Array(m).fill(1);
  const slotOf = new Int32Array(n).fill(-1);
  for (const i of order) {
    let best = -1;
    let bestD = Infinity;
    for (let s = 0; s < m; s++) {
      if (!free[s]) continue;
      const d = d2(start[i], slots[s].p);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (best < 0) continue;
    free[best] = 0;
    slotOf[i] = best;
  }
  // Swaps: a drone without a slot counts as staying where it is.
  const goal = (i, s) => (s < 0 ? start[i] : slots[s].p);
  for (let pass = 0; pass < 200; pass++) {
    let better = false;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const si = slotOf[i];
        const sj = slotOf[j];
        if (si === sj) continue;
        const now = d2(start[i], goal(i, si)) + d2(start[j], goal(j, sj));
        const swapped = d2(start[i], goal(i, sj)) + d2(start[j], goal(j, si));
        if (swapped < now - 1e-9) {
          slotOf[i] = sj;
          slotOf[j] = si;
          better = true;
        }
      }
    if (!better) break;
  }
  return slotOf;
}

/**
 * Seconds for every drone to fly its line, leaving and arriving together on
 * the eased profile the drones fly (3s^2 - 2s^3: top speed 1.5x the mean, top
 * acceleration 6 D / T^2), within the drones' limits (flight.mjs LIMITS: top speed across, up or down, acceleration).
 */
export function transit(start, goals, lim = LIMITS) {
  let T = 2;
  start.forEach((a, i) => {
    const b = goals[i];
    const across = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const up = Math.abs(b[2] - a[2]);
    const D = Math.hypot(across, up);
    T = Math.max(T, (1.5 * across) / lim.vmax, (1.5 * up) / lim.vz, Math.sqrt((6 * D) / lim.acc));
  });
  return Math.ceil(T * 10) / 10;
}

/**
 * The plan of a show: from the pad, each formation in turn. Returns, per
 * formation, its slots in drone order (drone i takes slots[i]; a drone with
 * none waits where it is, dark) and its transit seconds.
 */
export function planShow(pad, show) {
  let at = pad.map((s) => s.p);
  return show.map((f) => {
    const slotOf = assign(at, f.slots);
    const slots = at.map((p, i) => (slotOf[i] < 0 ? { p, yaw: f.slots[0]?.yaw ?? 0, color: [0, 0, 0] } : f.slots[slotOf[i]]));
    const goals = slots.map((s) => s.p);
    const T = transit(at, goals);
    at = goals;
    return { slots, transit: T };
  });
}
