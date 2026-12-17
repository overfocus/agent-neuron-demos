// The colony, drawn in 3D: a run's trips, played back over a tilted ground with an orbit camera.
// Plain canvas, no libraries. The page that holds it (player.html, written by demo.mjs) sets `RUN`
// before this script, or loads `?frames=` (default colony.json.gz) itself. RUN is colony.json.gz's
// content (see export.mjs for the format):
//   { v: 1, ants, tick, t0, end, evaporate, nest: {x, y}, foods: [{id, x, y, stock, appears_ms}],
//     trips: [[ant, food, leave, at, home, delivered]], ground: [[t, food, v]], stock: [[[t, left]]] }
// Every ant's place at a time is worked out from its trips: walking nest -> food (until `at`) and
// food -> nest (until `home`), idle ants milling near the nest. Nothing here simulates the colony.
//
// The ground is x right, y away from the camera at yaw -pi/2, z up; its unit is a millisecond of
// walking, as the demo's map is.
/* global RUN */

/**
 * The shared clock: a host page (agent-neuron-viz) sends {type: 'clock', t, playing, rate}, t in
 * ms of the run's clock (the axis of the stream events' t). The clock runs from that anchor, at
 * that rate, until the next message. `now` is any monotonic ms clock (performance.now()).
 */
function colonyClock() {
  let a = { ms: 0, at: 0, playing: false, rate: 1 };
  return {
    /** Follow a message; false (and nothing changed) when its t is not a number. */
    set(m, now) {
      if (!m || typeof m.t !== 'number' || !Number.isFinite(m.t)) return false;
      a = { ms: m.t, at: now, playing: m.playing === true, rate: typeof m.rate === 'number' && m.rate > 0 && Number.isFinite(m.rate) ? m.rate : a.rate };
      return true;
    },
    at: (now) => a.ms + (a.playing ? (now - a.at) * a.rate : 0),
    playing: () => a.playing,
    rate: () => a.rate,
  };
}

/** What the loading pane says: a percent when the total is known, else the KB received. */
function colonyProgress(received, total) {
  if (total > 0) return `Loading the colony\u2026 ${Math.min(100, Math.floor((received / total) * 100))}%`;
  return `Loading the colony\u2026 ${Math.round(received / 1024)} KB`;
}

/** A run from a URL: JSON, or gzipped JSON whether or not the server already decoded it (gzip's first two bytes tell). `onProgress(received, total)` runs as bytes arrive; total is 0 when the length is unknown. */
async function colonyLoad(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0; // shortcut: a server that decodes gzip itself sends the encoded length, so the percent may pass 100 (capped); upgrade if one does
  const chunks = [];
  let got = 0;
  if (r.body && onProgress) {
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(got, total);
    }
  } else chunks.push(new Uint8Array(await r.arrayBuffer()));
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return colonyParse(bytes);
}
async function colonyParse(bytes) {
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const raw = gz ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(bytes);
  const run = JSON.parse(await raw.text());
  if (run.v !== 1 || !(run.ants > 0) || !(run.tick > 0) || !Array.isArray(run.foods) || !Array.isArray(run.trips)) throw new Error('not a colony run: needs v 1, ants, tick, foods and trips');
  return run;
}

// ---- What the run says, indexed ----------------------------------------------------------

const lastLE = (a, v, key = (x) => x) => {
  // the index of the last item with key <= v, or -1 (a sorted)
  let lo = 0;
  let hi = a.length - 1;
  let r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (key(a[m]) <= v) (r = m), (lo = m + 1);
    else hi = m - 1;
  }
  return r;
};

/** The run's trips by ant, and its deliveries, ground writes and stock by food, each sorted by time. */
function colonyIndex(run) {
  const byAnt = Array.from({ length: run.ants }, () => []);
  const homes = []; // [home, food] of each delivery, sorted
  const perFood = run.foods.map(() => []); // home times of each food's deliveries
  for (const t of run.trips) {
    if (t[0] >= 0 && t[0] < run.ants) byAnt[t[0]].push(t);
    if (t[5]) homes.push([t[4], t[1]]);
  }
  for (const l of byAnt) l.sort((a, b) => a[2] - b[2]);
  homes.sort((a, b) => a[0] - b[0]);
  for (const [t, f] of homes) perFood[f].push(t);
  const ground = run.foods.map(() => []);
  for (const [t, f, v] of run.ground ?? []) if (ground[f]) ground[f].push([t, v]);
  for (const l of ground) l.sort((a, b) => a[0] - b[0]);
  return { byAnt, homes, perFood, ground, stock: run.stock ?? run.foods.map(() => []) };
}

/** The engine's ground at a food at time t: its last write, evaporated since (never below 0). */
function colonyGround(ix, run, f, t) {
  const g = ix.ground[f];
  const k = lastLE(g, t, (w) => w[0]);
  if (k < 0) return 0;
  return Math.max(0, g[k][1] * Math.exp((-run.evaporate * (t - g[k][0])) / 1000));
}

/** What is left at a food at time t: the stock it began with until an arrival says otherwise. */
function colonyStock(ix, run, f, t) {
  const s = ix.stock[f];
  const k = lastLE(s, t, (w) => w[0]);
  return k < 0 ? run.foods[f].stock : s[k][1];
}

/** Deliveries home by time t. */
function colonyDelivered(ix, t) {
  return lastLE(ix.homes, t, (h) => h[0]) + 1;
}

/** The ants out at time t (set out, not yet home). */
function colonyOut(ix, t) {
  let n = 0;
  for (const l of ix.byAnt) {
    const k = lastLE(l, t, (x) => x[2]);
    if (k >= 0 && t < l[k][4]) n += 1;
  }
  return n;
}

/** The food most delivered over the `span` ms up to t, or -1 when none was. */
function colonyLeading(ix, t, span = 10000) {
  let best = -1;
  let most = 0;
  ix.perFood.forEach((l, f) => {
    const n = lastLE(l, t) - lastLE(l, t - span);
    if (n > most) (best = f), (most = n);
  });
  return best;
}

// ---- Where an ant is -----------------------------------------------------------------------

const frac = (x) => x - Math.floor(x);
const NEST_R = 85; // the mound's radius, in map units
const PILE_R = 38; // an ant stops this far from a food's centre, at the pile's edge

/** Where ant i idles at time t: its own spot about the nest, drifting a little. */
function colonyMill(i, t, nest) {
  const a = frac(i * 0.61803398875) * 2 * Math.PI;
  const r = 105 + 85 * frac(i * 0.7548776662);
  const s = t / 1000;
  return [nest.x + r * Math.cos(a) + 16 * Math.sin(s * 0.9 + i * 1.7), nest.y + r * Math.sin(a) + 16 * Math.cos(s * 0.7 + i * 2.3)];
}

const ease = (s) => s * s * (3 - 2 * s);

/**
 * Ant i at time t: {x, y, yaw (heading, radians from +x), state: 'idle'|'out'|'home', food (the food it
 * walks to or carries from), carry (a crumb on the way home), walk (0..1 along its leg)}.
 * An ant's trip is nest -> food over [leave, at] and food -> nest over [at, home]: it walks the
 * first 88% of each leg and lingers at the pile, and at the mound.
 */
function colonyAnt(ix, run, i, t) {
  const trips = ix.byAnt[i];
  const k = lastLE(trips, t, (x) => x[2]);
  const nest = run.nest;
  if (k < 0 || t >= trips[k][4]) {
    const [x, y] = colonyMill(i, t, nest);
    const [x2, y2] = colonyMill(i, t + 80, nest);
    return { x, y, yaw: Math.atan2(y2 - y, x2 - x), state: 'idle', food: -1, carry: false, walk: 0 };
  }
  const [, f, leave, at, home, delivered] = trips[k];
  const fd = run.foods[f];
  const dx = nest.x - fd.x;
  const dy = nest.y - fd.y;
  const dl = Math.hypot(dx, dy) || 1;
  const ux = dx / dl;
  const uy = dy / dl;
  const F = [fd.x + ux * PILE_R, fd.y + uy * PILE_R]; // the pile's near edge
  const sway = Math.sin(i * 12.9898) * 30;
  const sway2 = Math.sin(i * 78.233 + k) * 30;
  const at_ = (u) => {
    // position at time u within the trip, and which leg
    const out = u < at;
    const s = out ? Math.min(1, (u - leave) / Math.max(1, (at - leave) * 0.88)) : Math.max(0, (u - at - (home - at) * 0.12) / Math.max(1, (home - at) * 0.88));
    const A = out ? colonyMill(i, leave, nest) : F;
    const B = out ? F : colonyMill(i, home, nest);
    const e = ease(Math.max(0, Math.min(1, s)));
    const side = (out ? sway : sway2) * Math.sin(Math.PI * e);
    // perpendicular to the leg, in the ground's plane
    const lx = B[0] - A[0];
    const ly = B[1] - A[1];
    const ll = Math.hypot(lx, ly) || 1;
    return { x: A[0] + lx * e - (ly / ll) * side, y: A[1] + ly * e + (lx / ll) * side, out, s, chord: Math.atan2(ly, lx) };
  };
  const p = at_(t);
  const q = at_(t + 60);
  const moved = Math.hypot(q.x - p.x, q.y - p.y);
  const yaw = moved > 0.02 && p.out === q.out ? Math.atan2(q.y - p.y, q.x - p.x) : p.chord;
  return { x: p.x, y: p.y, yaw, state: p.out ? 'out' : 'home', food: f, carry: !p.out && delivered === 1, walk: p.s };
}

/**
 * The chase camera at ground level behind an ant (x, y its place, `yaw` its heading, eased by the
 * caller; `len` its drawn length): the eye 12 lengths behind it and 6 above the ground, looking down
 * the path at a point 5 lengths ahead of it, so the ant sits low and in the middle with its way ahead in view.
 */
function colonyChase([x, y], yaw, len = 30) {
  const back = 12 * len;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { eye: [x - c * back, y - s * back, 6 * len], look: [x + c * 5 * len, y + s * 5 * len, 0], fov: 60 };
}

/** An angle eased toward `to` by the short way round: the share `dt * rate` of the gap (at most all of it). */
function colonyEase(cur, to, dt, rate = 4) {
  return cur + Math.atan2(Math.sin(to - cur), Math.cos(to - cur)) * Math.min(1, dt * rate);
}

// ---- The player ----------------------------------------------------------------------------

const COLONY_COLOURS = { berries: '#ff4d6a', seeds: '#d8b26a', carcass: '#a98bff', honeydew: '#ffd23f', 'drop-1': '#35e0cf', 'drop-2': '#5aa9ff', 'drop-3': '#ff9a4d' };
const colonyColour = (id, k) => COLONY_COLOURS[id] ?? `hsl(${(k * 67 + 30) % 360},80%,62%)`;
const rgbOf = (c) => {
  if (c[0] === '#') return [1, 3, 5].map((j) => parseInt(c.slice(j, j + 2), 16));
  const m = /hsl\((\d+),(\d+)%,(\d+)%\)/.exec(c);
  const h = Number(m[1]) / 60;
  const l = Number(m[3]) / 100;
  const a = (Number(m[2]) / 100) * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(Math.min(((n + h) % 6) - 3, 9 - ((n + h) % 6)), 1))));
  return [f(0), f(8), f(4)];
};

function colonyPlayer(RUN) {
  const canvas = document.getElementById('c');
  const g = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);
  const n = RUN.ants;
  const ix = colonyIndex(RUN);
  const nest = RUN.nest;
  const T0 = RUN.t0 ?? 0;
  const END = Math.max(T0 + 1, RUN.end ?? T0 + 1);
  const cols = RUN.foods.map((f, k) => rgbOf(colonyColour(f.id, k)));
  const rgba = (k, a) => `rgba(${cols[k][0]},${cols[k][1]},${cols[k][2]},${a})`;
  const R = Math.max(1700, ...RUN.foods.map((f) => Math.hypot(f.x - nest.x, f.y - nest.y) + 380)); // the ground's radius
  const idOf = (i) => `a-${i}`;
  const indexOf = (id) => (typeof id === 'string' && /^a-\d+$/.test(id) && Number(id.slice(2)) < n ? Number(id.slice(2)) : -1);

  // The camera: an orbit about `mid` on the ground.
  let mid = [nest.x * 0.5, nest.y * 0.5, 0];
  // What a frame must show: the nest and every food, drop sites too, at their spots. In a tall frame (a phone) the
  // camera is steeper, turned so the content's long way runs up the screen, and as near as shows all of it.
  const spots = [[nest.x, nest.y], ...RUN.foods.map((f) => [f.x, f.y])];
  const centre = [spots.reduce((u, p) => u + p[0], 0) / spots.length, spots.reduce((u, p) => u + p[1], 0) / spots.length];
  const axis = (() => {
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const p of spots) {
      sxx += (p[0] - centre[0]) ** 2;
      syy += (p[1] - centre[1]) ** 2;
      sxy += (p[0] - centre[0]) * (p[1] - centre[1]);
    }
    return 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI; // the eye on the far side: the long way runs up the screen
  })();
  const tall = () => H > W * 1.05;
  // The distance that fits the ground in a 50 degree view (a wide frame).
  const fitDist = () => R * 1.55 * Math.max(1, Math.min(1.9, (H / Math.max(1, W)) * 0.95));
  const cam = { yaw: -1.95, pitch: 0.7, dist: R * 1.55, spin: false, chase: false, chaseYaw: 0, hand: false, k: 1, view: 'low' }; // k: the view's share of the fitting distance; hand: the camera was moved by hand, so a resize leaves it
  let before = null; // the camera a chase left
  const views = {
    low: () => place('low', tall() ? axis : -1.95, tall() ? 1.0 : 0.7, 1, false),
    side: () => place('side', tall() ? axis : -Math.PI / 2, tall() ? 0.4 : 0.2, tall() ? 1 : 0.8, false),
    top: () => place('top', tall() ? axis : -Math.PI / 2, 1.5, tall() ? 1 : 0.95, false),
    orbit: () => place('orbit', cam.yaw, tall() ? 1.0 : 0.7, 1, true),
  };
  function place(view, yaw, pitch, k, spin) {
    Object.assign(cam, { view, yaw, pitch, k, spin, hand: false });
    refit();
  }

  let W = 0;
  let H = 0;
  let focal = 1;
  let eye = [0, 0, 0];
  let basis = null;
  function setCamera(t) {
    let look = mid;
    let fov = 50;
    if (cam.chase && picked >= 0) {
      const a = colonyAnt(ix, RUN, picked, t);
      const c = colonyChase([a.x, a.y], cam.chaseYaw, antLen());
      eye = c.eye;
      look = c.look;
      fov = c.fov;
    } else {
      const cp = Math.cos(cam.pitch);
      eye = [mid[0] + cam.dist * cp * Math.cos(cam.yaw), mid[1] + cam.dist * cp * Math.sin(cam.yaw), mid[2] + cam.dist * Math.sin(cam.pitch)];
    }
    aim(look, fov);
  }
  /** Point the camera at `look` from `eye`: its basis and its focal length. */
  function aim(look, fov) {
    const f = [look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]];
    const fl = Math.hypot(...f);
    const fw = f.map((c) => c / fl);
    let r = [fw[1], -fw[0], 0];
    const rl = Math.hypot(...r) || 1;
    r = r.map((c) => c / rl);
    const u = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
    basis = { fw, r, u };
    focal = H / (2 * Math.tan((fov * Math.PI) / 360));
  }
  /** The nearest distance, in a tall frame, from which every spot (and room for its label) is on the screen. */
  function fitSpots() {
    const cp = Math.cos(cam.pitch);
    for (let d = 400; d < R * 12; d *= 1.03) {
      eye = [centre[0] + d * cp * Math.cos(cam.yaw), centre[1] + d * cp * Math.sin(cam.yaw), d * Math.sin(cam.pitch)];
      aim([centre[0], centre[1], 0], 50);
      const ok = spots.every(([x, y]) => {
        const p = project(x, y, 0);
        const q = project(x, y, 120);
        return p && q && p[0] > 0.06 * W && p[0] < 0.94 * W && q[1] > 0.12 * H && p[1] < 0.8 * H;
      });
      if (ok) return d;
    }
    return R * 6;
  }
  /** Place the camera for the frame's shape: a tall one as near as shows the whole map. */
  function refit() {
    if (!W || !H) return;
    if (tall()) {
      mid = [centre[0], centre[1], 0];
      cam.dist = fitSpots() * cam.k;
    } else {
      mid = [nest.x * 0.5, nest.y * 0.5, 0];
      cam.dist = fitDist() * cam.k;
    }
  }
  /** World point to [sx, sy, depth], or null behind the camera. */
  function project(x, y, z) {
    const d = [x - eye[0], y - eye[1], z - eye[2]];
    const depth = d[0] * basis.fw[0] + d[1] * basis.fw[1] + d[2] * basis.fw[2];
    if (depth < 1) return null;
    const sx = d[0] * basis.r[0] + d[1] * basis.r[1] + d[2] * basis.r[2];
    const sy = d[0] * basis.u[0] + d[1] * basis.u[1] + d[2] * basis.u[2];
    return [W / 2 + (sx / depth) * focal, H * 0.45 - (sy / depth) * focal, depth];
  }

  const q = new URLSearchParams(location.search);
  const embed = q.get('embed') === '1';
  const clock = colonyClock();
  let synced = false; // a host's clock message has come: it sets the time from now on
  let t = T0; // playback position, ms of the run's clock
  let playing = true;
  let speed = 1;
  const reanchor = () => clock.set({ t, playing, rate: speed }, performance.now());
  const held = window.parent !== window;
  // A person moved the time: follow it here, and tell the host (not when embedded: its timeline is the host's).
  function jump(ms) {
    t = Math.max(T0, Math.min(END, ms));
    if (synced) reanchor();
    if (held && !embed) window.parent.postMessage({ type: 'clock-seek', t }, '*');
  }

  // Ant size: drawn larger than life so a big colony's ants are seen; the slider, or #size=, sets it by hand.
  const autoScale = () => Math.max(4.5, Math.min(10, Math.round((4.5 * 900) / Math.max(300, canvas.clientWidth) * 2) / 2)); // a narrow frame draws them larger
  let scale = autoScale();
  let scaleByHand = false;
  const antLen = () => 9 * scale; // map units
  $('size').value = String(scale);

  // The ground's pebbles and tufts: a fixed scatter, so orbiting has something to move against.
  const rnd = (k) => frac(Math.sin(k * 127.1 + 311.7) * 43758.5453);
  const specks = Array.from({ length: 520 }, (_, k) => {
    const a = rnd(k) * 2 * Math.PI;
    const r = Math.sqrt(rnd(k + 999)) * R;
    return [Math.cos(a) * r, Math.sin(a) * r, 0.5 + rnd(k + 5000) * 1.4, rnd(k + 7000)];
  });

  const ring = (cx, cy, r, steps = 72) => Array.from({ length: steps + 1 }, (_, k) => project(cx + r * Math.cos((k / steps) * 2 * Math.PI), cy + r * Math.sin((k / steps) * 2 * Math.PI), 0));
  function path(pts) {
    let open = false;
    for (const p of pts) {
      if (!p) {
        open = false;
        continue;
      }
      if (!open) g.moveTo(p[0], p[1]);
      else g.lineTo(p[0], p[1]);
      open = true;
    }
  }
  const dpr = () => Math.max(1, devicePixelRatio || 1);

  function drawGround() {
    // The earth: layered discs, lighter toward the nest.
    const layers = 7;
    for (let k = 0; k < layers; k++) {
      const r = R * (1 - k / layers);
      const l = k / (layers - 1);
      g.beginPath();
      path(ring(nest.x, nest.y, r, 96));
      g.fillStyle = `rgb(${Math.round(20 + 18 * l)},${Math.round(25 + 20 * l)},${Math.round(17 + 12 * l)})`;
      g.fill();
    }
    g.beginPath();
    path(ring(nest.x, nest.y, R, 96));
    g.strokeStyle = 'rgba(160,200,120,0.22)';
    g.lineWidth = dpr();
    g.stroke();
    // A grid every 250 map units, clipped to the disc, and rings at each half second of walking.
    g.strokeStyle = 'rgba(150,190,120,0.07)';
    g.beginPath();
    for (let v = -Math.floor(R / 250) * 250; v <= R; v += 250) {
      const h = Math.sqrt(Math.max(0, R * R - v * v));
      const a = project(nest.x + v, nest.y - h, 0);
      const b = project(nest.x + v, nest.y + h, 0);
      const c = project(nest.x - h, nest.y + v, 0);
      const d = project(nest.x + h, nest.y + v, 0);
      if (a && b) (g.moveTo(a[0], a[1]), g.lineTo(b[0], b[1]));
      if (c && d) (g.moveTo(c[0], c[1]), g.lineTo(d[0], d[1]));
    }
    g.stroke();
    g.setLineDash([4 * dpr(), 7 * dpr()]);
    g.strokeStyle = 'rgba(190,225,150,0.16)';
    for (const r of [500, 1000, 1500]) {
      if (r > R) break;
      g.beginPath();
      path(ring(nest.x, nest.y, r));
      g.stroke();
    }
    g.setLineDash([]);
    g.fillStyle = 'rgba(190,225,150,0.4)';
    g.font = `${10 * dpr()}px system-ui, sans-serif`;
    for (const [r, label] of [[500, '0.5 s walk'], [1000, '1 s'], [1500, '1.5 s']]) {
      const p = r <= R && project(nest.x + r * Math.cos(-0.9), nest.y + r * Math.sin(-0.9), 0);
      if (p) g.fillText(label, p[0] + 4 * dpr(), p[1]);
    }
    for (const [x, y, s, c] of specks) {
      const p = project(x, y, 0);
      if (!p) continue;
      const px = Math.max(0.8, Math.min(5 * dpr(), (focal / p[2]) * s * 3.2));
      g.fillStyle = c < 0.5 ? 'rgba(120,150,90,0.35)' : 'rgba(150,130,100,0.30)';
      g.fillRect(p[0], p[1], px, Math.max(0.6, px * 0.6));
    }
  }

  /** The trail from the nest to a food, as a ribbon on the ground: width and glow follow the engine's ground. */
  function drawTrail(f, k) {
    const gv = colonyGround(ix, RUN, k, t);
    if (gv < 0.05) return;
    const fd = RUN.foods[f];
    if (t < T0 + fd.appears_ms) return;
    const s = 1 - Math.exp(-gv / 30);
    const dx = fd.x - nest.x;
    const dy = fd.y - nest.y;
    const dl = Math.hypot(dx, dy) || 1;
    const bow = 0.1 * dl * (k % 2 ? 1 : -1);
    const pts = Array.from({ length: 22 }, (_, j) => {
      const u = j / 21;
      const off = bow * 4 * u * (1 - u);
      return project(nest.x + dx * u - (dy / dl) * off, nest.y + dy * u + (dx / dl) * off, 0);
    });
    const wpx = (focal / (pts.find(Boolean)?.[2] ?? 3000)) * (14 + 70 * s);
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [w, a] of [[1, 0.1], [0.5, 0.18], [0.2, 0.3 + 0.4 * s]]) {
      g.beginPath();
      path(pts);
      g.strokeStyle = rgba(k, a * (0.3 + 0.7 * s));
      g.lineWidth = Math.max(1, wpx * w);
      g.stroke();
    }
    // marching dashes, toward the food
    g.setLineDash([5 * dpr(), 14 * dpr()]);
    g.lineDashOffset = -(t / 18) * dpr();
    g.beginPath();
    path(pts);
    g.strokeStyle = rgba(k, 0.35 + 0.5 * s);
    g.lineWidth = Math.max(1, dpr());
    g.stroke();
    g.setLineDash([]);
    g.lineCap = 'butt';
    g.globalCompositeOperation = 'source-over';
  }

  /** The nest: a mound with its mouth, and the pulse of each delivery that reaches it. */
  function drawNest() {
    const c = project(nest.x, nest.y, 0);
    if (!c) return;
    const px = focal / c[2];
    // the mound: stacked ellipses seen from this camera, lit from above
    const ground = (r) => ring(nest.x, nest.y, r, 40);
    for (const [r, col] of [[NEST_R * 1.25, 'rgba(0,0,0,0.35)'], [NEST_R, '#4a3a2a'], [NEST_R * 0.8, '#5b4733']]) {
      g.beginPath();
      path(ground(r));
      g.fillStyle = col;
      g.fill();
    }
    const top = project(nest.x, nest.y, NEST_R * 0.55);
    if (top) {
      const rr = NEST_R * 0.62 * px;
      const grad = g.createRadialGradient(top[0], top[1] - rr * 0.2, 0, top[0], top[1], rr);
      grad.addColorStop(0, '#8a6c4a');
      grad.addColorStop(1, '#4d3b29');
      g.fillStyle = grad;
      g.beginPath();
      g.ellipse(top[0], top[1], rr, rr * 0.7, 0, 0, 2 * Math.PI);
      g.fill();
      g.fillStyle = '#120d08';
      g.beginPath();
      g.ellipse(top[0], top[1] + rr * 0.12, rr * 0.28, rr * 0.2, 0, 0, 2 * Math.PI);
      g.fill();
    }
    // a pulse for each delivery of the last 700 ms, in its food's colour
    g.globalCompositeOperation = 'lighter';
    for (let j = colonyDelivered(ix, t) - 1; j >= 0; j--) {
      const [h, f] = ix.homes[j];
      if (t - h > 700) break;
      const u = (t - h) / 700;
      g.strokeStyle = rgba(f, 0.7 * (1 - u));
      g.lineWidth = 2 * dpr();
      g.beginPath();
      path(ring(nest.x, nest.y, NEST_R * (1 + 1.4 * u), 40));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    label('nest', nest.x, nest.y, NEST_R * 0.8, '#e8dcc8');
  }

  // Labels are drawn after the ants, so a name is never hidden under them.
  let labels = [];
  const label = (...a) => labels.push(a);
  function drawLabel(text, x, y, z, colour, sub) {
    const p = project(x, y, z);
    if (!p) return;
    const fs = 11.5 * dpr();
    g.font = `600 ${fs}px system-ui, sans-serif`;
    g.textAlign = 'center';
    // a name at the edge of a narrow frame is kept on the screen
    const half = (Number(g.measureText(text).width) || 0) / 2 + 3 * dpr();
    p[0] = Math.max(half, Math.min(W - half, p[0]));
    g.lineWidth = 3 * dpr();
    g.strokeStyle = 'rgba(8,10,6,0.85)';
    g.strokeText(text, p[0], p[1]);
    g.fillStyle = colour;
    g.fillText(text, p[0], p[1]);
    if (sub) {
      g.font = `${10 * dpr()}px system-ui, sans-serif`;
      g.strokeText(sub, p[0], p[1] + fs);
      g.fillStyle = 'rgba(225,230,215,0.75)';
      g.fillText(sub, p[0], p[1] + fs);
    }
    g.textAlign = 'left';
  }

  /** A food: a pile that shrinks with its stock; a drop site pops in with a pulse. */
  function drawFood(f) {
    const fd = RUN.foods[f];
    const since = t - T0 - fd.appears_ms;
    if (since < 0) return;
    const left = colonyStock(ix, RUN, f, t);
    const share = Math.max(0, left / fd.stock);
    const pop = ease(Math.min(1, since / 700));
    const r = (left > 0 ? 14 + 46 * Math.sqrt(share) : 9) * pop;
    // the pulse where a drop site appears
    if (since < 3000 && fd.appears_ms > 0) {
      const u = since / 3000;
      g.globalCompositeOperation = 'lighter';
      for (const d of [0, 0.25]) {
        const w = Math.max(0, u - d);
        if (w <= 0) continue;
        g.strokeStyle = rgba(f, 0.8 * (1 - w));
        g.lineWidth = 2.5 * dpr();
        g.beginPath();
        path(ring(fd.x, fd.y, 30 + 280 * w, 48));
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    const c = project(fd.x, fd.y, 0);
    if (!c) return;
    // the shadow, then a heap of crumbs
    g.beginPath();
    path(ring(fd.x, fd.y, r * 1.35, 28));
    g.fillStyle = 'rgba(0,0,0,0.38)';
    g.fill();
    if (left > 0) {
      g.globalCompositeOperation = 'lighter';
      const glow = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], (focal / c[2]) * r * 3.2);
      glow.addColorStop(0, rgba(f, 0.28));
      glow.addColorStop(1, rgba(f, 0));
      g.fillStyle = glow;
      g.fillRect(c[0] - (focal / c[2]) * r * 3.2, c[1] - (focal / c[2]) * r * 3.2, (focal / c[2]) * r * 6.4, (focal / c[2]) * r * 6.4);
      g.globalCompositeOperation = 'source-over';
      const crumbs = Math.round(8 + 26 * Math.sqrt(share));
      for (let j = 0; j < crumbs; j++) {
        const a = rnd(j + f * 100) * 2 * Math.PI;
        const rr = Math.sqrt(rnd(j + f * 100 + 50)) * r;
        const hz = r * 0.5 * (1 - rr / (r + 1));
        const p = project(fd.x + Math.cos(a) * rr, fd.y + Math.sin(a) * rr, hz);
        if (!p) continue;
        const cr = Math.max(1.2, (focal / p[2]) * (4 + 5 * rnd(j + 77)));
        const shade = 0.7 + 0.5 * (hz / (r * 0.5 + 1));
        g.fillStyle = `rgb(${Math.min(255, Math.round(cols[f][0] * shade))},${Math.min(255, Math.round(cols[f][1] * shade))},${Math.min(255, Math.round(cols[f][2] * shade))})`;
        g.beginPath();
        g.arc(p[0], p[1], cr, 0, 2 * Math.PI);
        g.fill();
      }
    } else {
      g.fillStyle = 'rgba(70,60,45,0.8)';
      g.beginPath();
      g.ellipse(c[0], c[1], (focal / c[2]) * r, (focal / c[2]) * r * 0.55, 0, 0, 2 * Math.PI);
      g.fill();
    }
    label(fd.id, fd.x, fd.y, r + 22, left > 0 ? `rgb(${cols[f].join(',')})` : 'rgba(180,170,150,0.7)', left > 0 ? `${left}` : 'gone');
  }

  // The ants as last drawn, to pick from.
  let shown = [];
  /** One ant, as a small figure: head, thorax and abdomen along its heading, six legs, a crumb when carrying. */
  function drawAnt(a, p, i) {
    const px = focal / p[2];
    const L = Math.min(antLen(), (34 * dpr()) / px); // never more than 34 px long on the screen
    const len = L * px;
    const hx = Math.cos(a.yaw);
    const hy = Math.sin(a.yaw);
    const along = (d, z = 0) => project(a.x + hx * d, a.y + hy * d, z);
    const col = a.state === 'idle' ? '#a8532d' : '#d1642f';
    const crumb = a.carry ? cols[a.food] : null;
    if (len < 4.5) {
      g.fillStyle = col;
      g.fillRect(p[0] - 1, p[1] - 1, Math.max(2, len * 0.6), Math.max(2, len * 0.6));
      if (crumb) {
        g.fillStyle = `rgb(${crumb.join(',')})`;
        g.fillRect(p[0] - 1, p[1] - 3, 2.5, 2.5);
      }
      return;
    }
    // shadow
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.ellipse(p[0] + len * 0.05, p[1] + len * 0.12, len * 0.5, len * 0.2, 0, 0, 2 * Math.PI);
    g.fill();
    const stride = a.state === 'idle' ? t / 400 : t / 70;
    const moving = a.state !== 'idle';
    // legs: three pairs from the thorax, alternating
    g.strokeStyle = 'rgba(40,22,12,0.95)';
    g.lineWidth = Math.max(1, len * 0.06);
    const th = [along(0.1 * L, 0.2 * L), along(0.1 * L, 0.2 * L)];
    for (let leg = 0; leg < 3; leg++) {
      for (const sd of [-1, 1]) {
        const ph = Math.sin(stride + leg * 2.1 + (sd > 0 ? 3.14 : 0)) * (moving ? 0.22 : 0.04);
        const d0 = (0.25 - leg * 0.17) * L;
        const base = project(a.x + hx * d0, a.y + hy * d0, 0.15 * L);
        const tip = project(a.x + hx * (d0 + ph * L) - hy * sd * 0.42 * L, a.y + hy * (d0 + ph * L) + hx * sd * 0.42 * L, 0);
        if (!base || !tip) continue;
        g.beginPath();
        g.moveTo(base[0], base[1]);
        g.lineTo(tip[0], tip[1]);
        g.stroke();
      }
    }
    void th;
    // body: abdomen, thorax, head, back to front
    for (const [d, r, c2] of [[-0.42, 0.26, col], [-0.08, 0.17, col], [0.24, 0.2, '#8f3f20']]) {
      const b = along(d * L, 0.18 * L);
      if (!b) continue;
      const rr = Math.max(1.2, (focal / b[2]) * r * L);
      g.fillStyle = c2;
      g.beginPath();
      g.arc(b[0], b[1], rr, 0, 2 * Math.PI);
      g.fill();
      g.fillStyle = 'rgba(255,220,180,0.25)';
      g.beginPath();
      g.arc(b[0] - rr * 0.25, b[1] - rr * 0.3, rr * 0.45, 0, 2 * Math.PI);
      g.fill();
    }
    if (crumb) {
      const b = along(0.52 * L, 0.2 * L);
      if (b) {
        const rr = Math.max(1.6, (focal / b[2]) * 0.13 * L);
        g.globalCompositeOperation = 'lighter';
        const gl = g.createRadialGradient(b[0], b[1], 0, b[0], b[1], rr * 2);
        gl.addColorStop(0, `rgba(${crumb.join(',')},0.5)`);
        gl.addColorStop(1, `rgba(${crumb.join(',')},0)`);
        g.fillStyle = gl;
        g.fillRect(b[0] - rr * 2, b[1] - rr * 2, rr * 4, rr * 4);
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = `rgb(${crumb.join(',')})`;
        g.beginPath();
        g.arc(b[0], b[1], rr, 0, 2 * Math.PI);
        g.fill();
      }
    }
    void i;
  }

  const infoEls = Array.from({ length: 5 }, () => document.createElement('span'));
  $('info').replaceChildren(...infoEls);
  $('name').textContent = `${n} ants`;
  function draw() {
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#080b0a');
    sky.addColorStop(1, '#141b13');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    setCamera(t);
    drawGround();
    RUN.foods.forEach((f, k) => drawTrail(k, k));
    drawNest();
    RUN.foods.forEach((_, k) => drawFood(k));

    const list = [];
    for (let i = 0; i < n; i++) {
      const a = colonyAnt(ix, RUN, i, t);
      const p = project(a.x, a.y, 0);
      if (p) list.push({ i, a, p });
    }
    list.sort((u, v) => v.p[2] - u.p[2]);
    shown = list;
    // An ant too near the camera is faded, then left out: the followed one stays.
    const near = 5 * antLen();
    for (const { i, a, p } of list) {
      const keep = i === picked;
      if (!keep && p[2] < near) continue;
      g.globalAlpha = keep ? 1 : Math.min(1, (p[2] - near) / near);
      drawAnt(a, p, i);
    }
    g.globalAlpha = 1;
    for (const l of labels) drawLabel(...l);
    labels = [];

    // The picked ant: a ring and its neuron's id.
    const hit = picked >= 0 && list.find((d) => d.i === picked);
    if (hit) {
      const r = Math.max(10 * dpr(), (focal / hit.p[2]) * antLen() * 0.9);
      g.strokeStyle = 'rgba(255,255,255,0.92)';
      g.lineWidth = 1.5 * dpr();
      g.beginPath();
      g.arc(hit.p[0], hit.p[1] - r * 0.2, r, 0, 2 * Math.PI);
      g.stroke();
      g.fillStyle = '#fff';
      g.font = `${12 * dpr()}px system-ui, sans-serif`;
      const what = hit.a.carry ? `carrying ${RUN.foods[hit.a.food].id}` : hit.a.state === 'out' ? `walking to ${RUN.foods[hit.a.food].id}` : hit.a.state === 'home' ? 'coming back empty' : 'at the nest';
      g.fillText(`${idOf(picked)} \u00b7 ${what}`, hit.p[0] + r + 5 * dpr(), hit.p[1]);
    }

    const lead = colonyLeading(ix, t);
    [`t ${((t - T0) / 1000).toFixed(1)}s`, `deliveries ${colonyDelivered(ix, t)}`, `leading ${lead >= 0 ? RUN.foods[lead].id : '-'}`, `out ${colonyOut(ix, t)}/${n}`, $('info').dataset.note ?? ''].forEach((s, j) => {
      if (infoEls[j].textContent !== s) infoEls[j].textContent = s;
    });
    if ($('chase')) {
      if (cam.chase && picked >= 0) {
        const a = colonyAnt(ix, RUN, picked, t);
        $('chase').textContent = `following ${idOf(picked)}: ${a.carry ? `carrying ${RUN.foods[a.food].id}` : a.state === 'out' ? `walking to ${RUN.foods[a.food].id}` : a.state === 'home' ? 'coming back empty' : 'at the nest'}`;
      } else $('chase').textContent = '';
    }
    if ($('follow')) {
      $('follow').style.display = picked >= 0 ? 'inline-block' : 'none';
      $('follow').setAttribute('aria-pressed', String(cam.chase));
      $('follow').classList.toggle('on', cam.chase);
    }
    const sv = String(Math.round(t - T0));
    if ($('seek').value !== sv && !seeking) $('seek').value = sv;
  }

  // Timeline: a mark where a food appears or runs dry.
  const marks = [];
  RUN.foods.forEach((f, k) => {
    if (f.appears_ms > 0) marks.push([T0 + f.appears_ms, `+ ${f.id}`]);
    const dry = ix.stock[k].find((s) => s[1] <= 0);
    if (dry) marks.push([dry[0], `${f.id} gone`]);
  });
  marks.sort((a, b) => a[0] - b[0]);
  const bands = $('bands');
  marks.forEach(([ms, text], j) => {
    const b = document.createElement('div');
    b.className = 'band';
    b.style.left = `${((ms - T0) / (END - T0)) * 100}%`;
    // two rows, each label as wide as the room to the next one on its row; the tick stays where the label is cut off
    b.style.top = j % 2 ? '17px' : '0';
    b.style.width = `${(((marks[j + 2]?.[0] ?? END) - ms) / (END - T0)) * 100}%`;
    b.textContent = text;
    b.onclick = () => jump(ms);
    bands.appendChild(b);
  });
  $('seek').max = String(Math.round(END - T0));
  let seeking = false;
  $('seek').oninput = (e) => {
    seeking = true;
    jump(T0 + Number(e.target.value));
    seeking = false;
  };
  $('play').onclick = () => {
    playing = !playing;
    $('play').textContent = playing ? 'pause' : 'play';
    if (synced) reanchor();
  };
  $('speed').onchange = (e) => {
    speed = Number(e.target.value);
    if (synced) reanchor();
  };
  $('size').oninput = (e) => {
    scale = Number(e.target.value);
    scaleByHand = true;
  };
  for (const v of Object.keys(views))
    if ($(`v-${v}`))
      $(`v-${v}`).onclick = () => {
        endChase(false);
        views[v]();
      };

  // A picked ant, by number (-1: none). A page that holds this one (agent-neuron-viz's view pane) is
  // told each pick and may make one: {type: "neuron-select", id} with the ant's neuron id.
  let picked = -1;
  /** Follow the picked ant: the chase camera at ground level behind it, leaving the one in use to come back to. */
  function startChase() {
    if (picked < 0) return;
    if (!cam.chase) before = { ...cam };
    cam.chaseYaw = colonyAnt(ix, RUN, picked, t).yaw;
    Object.assign(cam, { chase: true, spin: false });
  }
  /** Leave the chase camera; `back`: return to the camera it left (false: a view or a drag is taking over). */
  // `tell`: a chase ended here (a drag, Escape, the follow button) is told to the page that holds
  // the player, so its own "follow" ends too; one the page ended is not echoed.
  function endChase(back = true, tell = true) {
    const was = cam.chase;
    if (cam.chase && back && before) Object.assign(cam, before);
    cam.chase = false;
    if (was && tell && held) window.parent.postMessage({ type: 'follow', id: null }, '*');
    before = null;
    if ($('chase')) $('chase').textContent = '';
  }
  function pick(i, tell) {
    picked = i;
    if (i < 0) endChase();
    document.body.dataset.picked = i >= 0 ? idOf(i) : '';
    if (tell && held) window.parent.postMessage({ type: 'neuron-select', id: i >= 0 ? idOf(i) : null }, '*');
  }
  addEventListener('message', (e) => {
    if (!held || e.source !== window.parent) return;
    const d = e.data;
    if (d?.type === 'neuron-select') pick(d.id === null ? -1 : indexOf(d.id), false);
    else if (d?.type === 'follow') {
      // {type: 'follow', id}: pick that ant and chase it; null (or an id that is no ant) goes back to the camera before.
      const i = d.id === null ? -1 : indexOf(d.id);
      if (i < 0) endChase(true, false);
      else {
        pick(i, false);
        startChase();
      }
    } else if (d?.type === 'clock' && clock.set(d, performance.now())) {
      synced = true;
      playing = clock.playing();
      speed = clock.rate();
      $('play').textContent = playing ? 'pause' : 'play';
    }
  });
  // Listening now (the run is in): the page that holds the player may have spoken while it loaded,
  // so it is asked to say again where the clock is, what is picked and what is followed.
  if (held) window.parent.postMessage({ type: 'ready' }, '*');

  // Drag to orbit, pinch or wheel to come nearer, tap to pick an ant. Any of them takes the camera from the chase.
  let drag = null;
  let pressed = null;
  let pinch = null;
  const touches = new Map(); // pointer id to [x, y], those down
  const spread = () => Math.hypot(...[0, 1].map((a) => [...touches.values()][0][a] - [...touches.values()][1][a])) || 1;
  const leave = () => {
    endChase(false);
    cam.hand = true;
  };
  canvas.onpointerdown = (e) => {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
    if (touches.size === 1) {
      drag = [e.clientX, e.clientY];
      pressed = [e.clientX, e.clientY];
    } else if (touches.size === 2) {
      drag = pressed = null;
      pinch = { d: spread(), dist: cam.dist };
    }
  };
  canvas.onpointermove = (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && touches.size === 2) {
      leave();
      cam.dist = Math.max(150, Math.min(R * 5, (pinch.dist * pinch.d) / spread()));
      return;
    }
    if (!drag) return;
    // A finger moves more than a mouse in a tap: 10 px before it is a drag.
    if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > (e.pointerType === 'mouse' ? 4 : 10)) {
      pressed = null;
      cam.spin = false;
      endChase(false);
      cam.hand = true;
    }
    if (pressed) return;
    cam.yaw -= (e.clientX - drag[0]) * 0.005;
    cam.pitch = Math.max(0.04, Math.min(1.5, cam.pitch + (e.clientY - drag[1]) * 0.005));
    drag = [e.clientX, e.clientY];
  };
  canvas.onpointerup = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    drag = null;
    if (!pressed) return;
    pressed = null;
    // A tap: the nearest ant drawn within 14 px of it (28 for a finger), or none.
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) * W) / r.width;
    const y = ((e.clientY - r.top) * H) / r.height;
    let best = -1;
    let bestD = (e.pointerType === 'mouse' ? 14 : 28) * (W / r.width);
    for (const d of shown) {
      const dd = Math.hypot(d.p[0] - x, d.p[1] - y);
      if (dd < bestD) [best, bestD] = [d.i, dd];
    }
    pick(best, true);
  };
  canvas.onpointercancel = (e) => {
    touches.delete(e.pointerId);
    pinch = drag = pressed = null;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    leave();
    cam.dist = Math.max(150, Math.min(R * 5, cam.dist * Math.exp(e.deltaY * 0.001)));
  };
  if ($('follow'))
    $('follow').onclick = () => {
      if (cam.chase) endChase();
      else startChase();
    };
  if ($('more')) $('more').onclick = () => $('bar').classList.toggle('open');
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') endChase();
    if (e.key === ' ') $('play').click();
    if (e.key === 'ArrowRight') jump(t + RUN.tick);
    if (e.key === 'ArrowLeft') jump(t - RUN.tick);
  });

  function resize() {
    const r = canvas.getBoundingClientRect();
    W = canvas.width = Math.round(r.width * devicePixelRatio);
    H = canvas.height = Math.round(r.height * devicePixelRatio);
    if (!cam.hand && !cam.chase) views[cam.view]();
  }
  addEventListener('resize', resize);
  resize();

  // A link can open at a moment and a view: #t=<seconds>&view=<low|side|top|orbit>&size=<n>&paused
  // (and ?view=..., ?embed=1: no timeline or buttons, the host's are used)
  const want = new URLSearchParams(location.hash.slice(1));
  for (const [key, v] of q) if (!want.has(key)) want.set(key, v);
  if (embed) $('bar').style.display = 'none';
  if (want.has('t')) t = Math.max(T0, Math.min(END, T0 + Number(want.get('t')) * 1000));
  if (views[want.get('view')]) views[want.get('view')]();
  else if (want.has('view')) console.warn(`no view '${want.get('view')}'`);
  if (want.has('size')) {
    $('size').value = String((scale = Number(want.get('size'))));
    scaleByHand = true;
  }
  if (want.has('paused')) $('play').click();

  let then = performance.now();
  function loop(now) {
    // A frame's time can come before the one the page started with.
    const dt = Math.max(0, Math.min(0.25, (now - then) / 1000));
    then = now;
    if (synced) {
      // Following the host: its anchor, run on at its rate (no wrap at the end: the host seeks).
      playing = clock.playing();
      t = Math.max(T0, Math.min(END, clock.at(now)));
    } else if (playing) {
      t += dt * 1000 * speed;
      if (t >= END) t = T0;
    }
    if (!scaleByHand && scale !== autoScale()) $('size').value = String((scale = autoScale()));
    if (cam.spin) cam.yaw += dt * 0.12;
    if (cam.chase && picked >= 0) cam.chaseYaw = colonyEase(cam.chaseYaw, colonyAnt(ix, RUN, picked, t).yaw, dt);
    draw();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  return { cam, jump, pick, ix };
}

if (typeof document !== 'undefined') {
  const url = new URLSearchParams(location.search).get('frames') || 'colony.json.gz';
  if (typeof RUN !== 'undefined') colonyPlayer(RUN);
  else {
    // A dark pane over the canvas (embed=1 too, which hides only the bar) until the run is in.
    const pane = document.createElement('div');
    pane.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;background:#0b0d0a;color:#fff;font:600 18px system-ui,sans-serif;z-index:5';
    pane.textContent = colonyProgress(0, 0);
    document.body.appendChild(pane);
    colonyLoad(url, (got, total) => (pane.textContent = colonyProgress(got, total))).then(
      (run) => {
        pane.remove();
        colonyPlayer(run);
      },
      (e) => {
        pane.textContent = 'The colony did not load: ' + String(e.message ?? e);
        document.getElementById('name').textContent = 'the run did not load';
        document.getElementById('info').textContent = String(e.message ?? e);
      },
    );
  }
}
