// The drone swarm in a page: the swarm's network (demos/swarm) on the page host (agent-neuron decision 0033), its
// programs functions of the page. The same module runs in Node (bench.mjs, the tests) and in the browser (player.js).
//
// The network: `control` (the ground station: the page's clock and the formations a visitor picks), a `world` that
// keeps where every drone is, and n drones, one counted entry `d` (d-0 ... d-<n-1>), as in the recorded swarm. Each tick
// the world answers every drone, and the engine gathers their reports into one call of the world (`gather`, `within`
// one tick).
//
// How a tick reaches the drones, two ways (`deliver`):
// - 'each' (agent-neuron v0.18.1, decision 0034, `itemsTo`): the world's answer is one item a drone, sent to that drone only:
//   its own slot and line, and the drones within reach of it (a real drone's radio hears its neighbours, not the
//   whole sky). A tick costs the engine n small signals.
// - 'all': as the recorded swarm, the whole sky to every drone. A tick costs n copies of every drone's position.
// Either way a drone flies the swarm's own program (../swarm/neurons/flight.mjs), unchanged.
//
// No camera drone: the player flies its own camera. Nothing is written to a file.
import { LIMITS, step, SEP } from '../swarm/neurons/flight.mjs';
import { assign, transit as transitOf } from '../swarm/plan.mjs';

/** Neighbours within this many metres are in a drone's item (twice the distance a drone pushes away at). */
export const REACH = 2 * SEP;

export function network({ drones, tick, deliver = 'each' }) {
  return {
    version: '0.14',
    name: 'swarm-in-a-page',
    description: `${drones} drones flying formations a visitor picks. The world keeps where every drone is; each drone decides its own move.`,
    neurons: [
      { id: 'control', description: "The ground station: the page's clock, and the formation the visitor picked.", source: true },
      {
        id: 'world',
        description:
          deliver === 'each'
            ? 'Where every drone is, and which slot each flies to. Each tick it tells each drone its own line and the drones near it; each drone reports back where it got to.'
            : 'Where every drone is, and which slot each flies to. Each tick it tells every drone the lot; each drone reports back where it got to.',
        serve: ['world'],
        gather: true,
        within: tick,
        maxHops: 4,
        ...(deliver === 'each' && { each: true }),
      },
      {
        id: 'd',
        description: 'A drone: flies its planned line to its slot and turns to its heading, keeps clear of drones nearer than 2 m, and reports where it got to and how it is turned.',
        serve: ['drone'],
        count: drones,
        maxHops: 4,
      },
    ],
    links: [
      { from: 'control', to: 'world' },
      { from: 'world', to: 'd', group: true },
      { from: 'd', to: 'world', group: true },
    ],
  };
}

/**
 * The sky: the programs the engine asks (`programs`), and what the page reads to draw (`state`). `pad` is the swarm's
 * pad (shapes.mjs SHAPES.pad), the drones' start.
 */
export function sky({ drones: n, tick, deliver = 'each', pad, limits = LIMITS }) {
  const dt = tick / 1000;
  const pos = new Float32Array(3 * n);
  const att = new Float32Array(3 * n);
  const tgt = new Float32Array(4 * n);
  const col = new Uint8Array(3 * n);
  const from = new Float32Array(3 * n);
  const lastT = new Int32Array(n).fill(-1);
  const state = { pos, att, tgt, col, formation: 'pad', shape: 'pad', t: 0, t0: 0, transit: 1, reports: 0, late: 0, colors: 0, minSep: null, close: 0 };
  const place = (i, s) => {
    tgt.set([s.p[0], s.p[1], s.p[2], s.yaw ?? 0], 4 * i);
    col.set(s.color ?? [255, 255, 255], 3 * i);
  };
  pad.forEach((s, i) => {
    pos.set(s.p, 3 * i);
    from.set(s.p, 3 * i);
    att[3 * i] = s.yaw ?? 0;
    place(i, s);
  });
  const ids = Array.from({ length: n }, (_, i) => [`d-${i}`]);
  const memory = Array.from({ length: n }, () => ({}));
  const dm = (v) => Math.round(v * 10); // decimetres, as the swarm's drones read them
  let since = 0;

  /** A formation: planned here from where the drones are now, as the swarm's directed show does. */
  function formation(p) {
    state.formation = p.formation;
    state.shape = p.shape ?? p.formation;
    from.set(pos);
    state.t0 = state.t;
    const at = Array.from({ length: n }, (_, i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
    const slotOf = assign(at, p.slots);
    const slots = at.map((q, i) => (slotOf[i] < 0 ? { p: q, yaw: p.slots[0]?.yaw ?? 0, color: [0, 0, 0] } : p.slots[slotOf[i]]));
    state.transit = transitOf(
      at,
      slots.map((s) => s.p),
      limits,
    );
    slots.forEach((s, i) => place(i, s));
    state.colors += 1;
  }

  /** Each drone's neighbours within REACH, from a grid of REACH-sized cells. */
  function neighbours() {
    const cells = new Map();
    const key = (i) => `${Math.floor(pos[3 * i] / REACH)},${Math.floor(pos[3 * i + 1] / REACH)},${Math.floor(pos[3 * i + 2] / REACH)}`;
    for (let i = 0; i < n; i++) {
      const k = key(i);
      (cells.get(k) ?? cells.set(k, []).get(k)).push(i);
    }
    const near = Array.from({ length: n }, () => []);
    let min = Infinity;
    let close = 0;
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(pos[3 * i] / REACH);
      const cy = Math.floor(pos[3 * i + 1] / REACH);
      const cz = Math.floor(pos[3 * i + 2] / REACH);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (let c = -1; c <= 1; c++)
            for (const j of cells.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
              if (j === i) continue;
              const d = Math.hypot(pos[3 * i] - pos[3 * j], pos[3 * i + 1] - pos[3 * j + 1], pos[3 * i + 2] - pos[3 * j + 2]);
              if (d >= REACH) continue;
              near[i].push(dm(pos[3 * j]), dm(pos[3 * j + 1]), dm(pos[3 * j + 2]));
              // The closest pass, as the swarm's world measures it: drones parked on the pad do not count.
              if (j > i && pos[3 * i + 2] >= 0.5) {
                if (d < min) min = d;
                if (d < 1) close += 1;
              }
            }
    }
    state.minSep = Number.isFinite(min) ? min : null;
    state.close = close;
    return near;
  }

  /** The world's answer to a tick. */
  function view(t) {
    const head = { t, dt, t0: state.t0, transit: state.transit, shape: state.shape };
    if (deliver === 'all') {
      const all = (a, k) => Array.from(a, (v, j) => Math.round(v * (k && j % 4 === 3 ? 1000 : 10)));
      return { answer: { ...head, pos: all(pos), tgt: all(tgt, 4), from: all(from) } };
    }
    const near = neighbours();
    const items = new Array(n);
    for (let i = 0; i < n; i++)
      items[i] = {
        ...head,
        me: [dm(pos[3 * i]), dm(pos[3 * i + 1]), dm(pos[3 * i + 2])],
        to: [dm(tgt[4 * i]), dm(tgt[4 * i + 1]), dm(tgt[4 * i + 2]), Math.round(tgt[4 * i + 3] * 1000)],
        from: [dm(from[3 * i]), dm(from[3 * i + 1]), dm(from[3 * i + 2])],
        near: near[i],
      };
    return { answer: items, itemsTo: ids };
  }

  function report(r) {
    if (typeof r?.i !== 'number') return;
    if (r.t === state.t) since += 1;
    else state.late += 1;
    if (r.t < lastT[r.i]) return;
    lastT[r.i] = r.t;
    pos.set([r.x, r.y, r.z], 3 * r.i);
    att.set([r.yaw, r.pitch, r.roll], 3 * r.i);
  }

  function world(p) {
    if (Array.isArray(p?.inputs)) {
      for (const r of p.inputs) report(r);
      return { quiet: true };
    }
    if (p?.formation) {
      formation(p);
      return { quiet: true };
    }
    if (typeof p?.t === 'number') {
      state.reports = since;
      since = 0;
      state.t = p.t;
      return view(p.t);
    }
    report(p);
    return { quiet: true };
  }

  // The swarm's drone program, given the drone's own slot and the drones near it (index 0 is the drone itself).
  let cached = { t: -1 };
  function drone(i, v) {
    const me = memory[i];
    if (deliver === 'all') {
      if (cached.t !== v.t) cached = { t: v.t, pos: v.pos, tgt: v.tgt, from: v.from };
      return step(i, v, cached.pos, cached.tgt, me, cached.from, limits);
    }
    return step(0, v, [...v.me, ...v.near], v.to, me, v.from, limits);
  }

  const programs = {
    start: () => ({ maxInflight: 100000 }),
    call(prog, input) {
      if (prog === 'world') return { after: 0, reply: world(input) };
      const i = Number(prog.slice(2));
      const out = drone(i, input);
      out.i = i;
      return { after: 0, reply: { answer: out } };
    },
  };
  return { programs, state, network: network({ drones: n, tick, deliver }) };
}
