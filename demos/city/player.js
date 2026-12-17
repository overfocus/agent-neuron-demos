// The ant city, live: the agent-neuron engine (WebAssembly, the page host) runs the colony of colony.mjs in this
// page, a frame at a time, and this draws it on a tilted 3D ground. Tap the ground to put food down; tap an ant to
// pick it and read what its neuron did. Plain canvas, no libraries.
//
// The ground is x right, y away from the camera at yaw -pi/2, z up; its unit is a millisecond of walking.
// ?embed=1: a page that holds this one starts and stops it ('play' / 'pause' messages) as it scrolls by.
import { openPage } from './engine/page.mjs';
import { ANTS, CITIES, DAUGHTERS, KIND, MAP_R, NEED, PATCHES, SITES, TICK, colony, firstFood, network, siteAt, thetaBuild, thetaForage } from './colony.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const g = canvas.getContext('2d');
const q = new URLSearchParams(location.search);
const embed = q.get('embed') === '1';
let SEED = Number(q.get('seed')) || 1 + Math.floor(Math.random() * 1e6);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const frac = (x) => x - Math.floor(x);
const ease = (s) => s * s * (3 - 2 * s);
const dpr = () => Math.max(1, devicePixelRatio || 1);
const NEURONS = 3 + ANTS + CITIES * (4 + PATCHES + SITES);

// ---- The run: the engine, the colony's programs, the world they act in --------------------------------------------

let wasm = null; // the compiled module, kept for a reset
let run = null; // {page, col, t, nextTick, nextWild, ...}

async function loadEngine(onProgress) {
  const r = await fetch(new URL('./engine/neuron.wasm', import.meta.url));
  if (!r.ok) throw new Error(`the engine did not load (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  const rd = r.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(got, total);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) (bytes.set(c, at), (at += c.length));
  return WebAssembly.compile(bytes);
}

async function start() {
  const stories = [];
  const col = colony({ seed: SEED, story: (t, text) => stories.push({ t, text }) });
  const page = await openPage(wasm, network({ seed: SEED % 100000 }), col.programs);
  const next = {
    page,
    col,
    stories,
    shown: [],
    t: 0, // ms of the run the engine has reached
    nextTick: 0,
    nextWild: 15000,
    events: 0,
    rate: [], // [wall ms, events] for events a second
    ground: new Map(), // place -> [v, t]
    log: new Map(), // ant number -> its last engine events, in words
    drops: [], // [x, y, t] pulses
    pick: -1,
    started: performance.now(),
  };
  // The new run replaces the old one whole: nothing reads a half-made run.
  for (const inj of firstFood(col, SEED)) page.inject(inj);
  const first = page.events();
  run = next;
  see(first);
}

/** Run the engine to `to` ms: the clock's ticks injected on time, a wild patch now and then. */
function step(to) {
  const { page, col } = run;
  while (run.nextTick <= to) {
    page.advance(run.nextTick);
    page.inject({ source: 'clock', payload: { tick: run.nextTick / TICK } });
    if (run.nextTick >= run.nextWild) {
      run.nextWild += 15000;
      const w = col.wild(run.nextTick);
      if (w) page.inject(w);
    }
    run.nextTick += TICK;
    see(page.events());
  }
  page.advance(to);
  see(page.events());
  run.t = to;
}

/** Put food down at (x, y) of the ground: the world gets a patch and the engine its injection. */
function dropFood(x, y) {
  if (Math.hypot(x, y) > MAP_R) return say('That is off the map.');
  const inj = run.col.drop(x, y, run.t, { stock: 50 });
  if (!inj) return say('Every patch still has food on it: let the ants clear one first.');
  run.page.inject(inj);
  see(run.page.events());
  run.drops.push([x, y, run.t]);
  $('hint').classList.add('done');
}

// ---- What the engine said: scent, counts, and each ant's own story ------------------------------------------------

const antOf = (e) => {
  const d = e.payload?.data;
  if (d && typeof d.ant === 'string') return Number(d.ant.slice(2));
  if (/^a-\d+$/.test(e.from ?? '')) return Number(e.from.slice(2));
  if (d && typeof d.hatch === 'string') return Number(d.hatch.slice(2));
  return -1;
};

function words(e, i) {
  const d = e.payload?.data ?? {};
  const ant = run.col.ants[i];
  if (e.type === 'signal' && e.from === `a-${i}`) {
    const to = e.to?.[0] ?? '';
    const heard = d.heard ?? {};
    if (to.startsWith('out-')) return `chose to forage: its nest drummed hunger ${heard.hunger}, its threshold is ${thetaForage(i).toFixed(1)}`;
    if (to.startsWith('dig-')) return `chose to build: its nest drummed ${heard.build} for building, its threshold is ${thetaBuild(i).toFixed(1)}`;
    if (to.startsWith('nest-')) return `went with the daughter queen to city ${d.city}`;
  }
  if (e.type === 'signal' && /^out-/.test(e.from)) {
    const k = Number(e.to[0].split('-')[2]);
    return run.col.world.patches[k] ? `the engine's draw sent it down ${e.to[0]}, to patch ${k}` : `the engine's draw sent it down ${e.to[0]}, a trail to no food: it scouts`;
  }
  if (e.type === 'signal' && /^dig-/.test(e.from)) {
    const j = Number(e.to[0].split('-')[2]);
    return `the engine's draw sent it to ${e.to[0]}, a ${KIND[j]}`;
  }
  if (e.type === 'answer' && /^t-/.test(e.from)) return d.food ? `came home with food, laying scent +${d.add} on ${d.place}` : `found patch ${d.patch} empty${d.add < 0 ? ' and marked the trail dead' : ''}`;
  if (e.type === 'answer' && /^s-/.test(e.from)) return d.built ? `laid the last pellet: the ${d.built} is built` : `laid pellet ${d.pellet} of ${NEED}, and cement scent`;
  if (e.type === 'signal' && /^q-/.test(e.from) && d.hatch === `a-${i}`) return `hatched: the queen of city ${d.city} laid it`;
  return null;
}

function see(events) {
  run.events += events.length;
  for (const e of events) {
    if (e.type === 'ground') {
      run.ground.set(e.place, [e.v, e.t]);
      continue;
    }
    if (e.type !== 'signal' && e.type !== 'answer') continue;
    const i = antOf(e);
    if (i < 0 || i >= ANTS) continue;
    const w = words(e, i);
    if (!w) continue;
    let l = run.log.get(i);
    if (!l) run.log.set(i, (l = []));
    l.push({ t: e.t, w, raw: `${e.type} ${e.from} \u2192 ${(e.to ?? []).length > 3 ? `${e.to.length} neurons` : (e.to ?? []).join(', ')}` });
    if (l.length > 7) l.shift();
  }
}

/** The engine's ground at a place, now: its last write, evaporated since. */
const EVAPORATE = network().ground.evaporate;
function scent(place) {
  const w = run.ground.get(place);
  return w ? Math.max(0, w[0] * Math.exp((-EVAPORATE * (run.t - w[1])) / 1000)) : 0;
}

// ---- Where an ant is -----------------------------------------------------------------------------------------------

/** Where ant i idles at t: its own spot about its city's nest, drifting a little. */
function mill(i, t, city) {
  const a = frac(i * 0.61803398875) * 2 * Math.PI;
  const r = 105 + 110 * frac(i * 0.7548776662);
  const s = t / 1000;
  return [city.x + r * Math.cos(a) + 12 * Math.sin(s * 0.9 + i * 1.7), city.y + r * Math.sin(a) + 12 * Math.cos(s * 0.7 + i * 2.3)];
}

/** Ant i at time t: {x, y, yaw, state: idle|out|home|move, carry, walk}, or null for an egg. */
function antAt(i, t) {
  const me = run.col.ants[i];
  if (!me.hatched) return null;
  const cities = run.col.world.cities;
  const w = run.col.world.walk[i] ?? null;
  const pos = (u) => {
    if (!w || u < w.leave || u >= w.home) {
      const [x, y] = mill(i, u, cities[me.home]);
      return { x, y, state: 'idle' };
    }
    if (w.kind === 'move') {
      const from = cities[w.from];
      const A = mill(i, w.leave, from);
      const B = mill(i, w.home, cities[w.city]);
      const e = ease(Math.min(1, (u - w.leave) / Math.max(1, w.home - w.leave)));
      return { x: A[0] + (B[0] - A[0]) * e, y: A[1] + (B[1] - A[1]) * e, state: 'move' };
    }
    const home = cities[w.city];
    const out = u < w.arrive;
    const A = out ? mill(i, w.leave, home) : [w.to.x, w.to.y];
    const B = out ? [w.to.x, w.to.y] : mill(i, w.home, home);
    const span = out ? w.arrive - w.leave : w.home - w.arrive;
    const s = Math.min(1, Math.max(0, (u - (out ? w.leave : w.arrive)) / Math.max(1, span * 0.9)));
    const e = ease(s);
    const side = Math.sin(i * 12.9898 + (out ? 0 : 1)) * 24 * Math.sin(Math.PI * e);
    const lx = B[0] - A[0];
    const ly = B[1] - A[1];
    const ll = Math.hypot(lx, ly) || 1;
    return { x: A[0] + lx * e - (ly / ll) * side, y: A[1] + ly * e + (lx / ll) * side, state: out ? 'out' : 'home' };
  };
  const p = pos(t);
  const p2 = pos(t + 60);
  const moved = Math.hypot(p2.x - p.x, p2.y - p.y);
  const yaw = moved > 0.01 ? Math.atan2(p2.y - p.y, p2.x - p.x) : frac(i * 0.37) * 6.28 + t / 3000;
  const carry = w && t >= w.leave && t < w.home && (w.kind === 'build' ? p.state === 'out' : w.kind === 'forage' && w.carry && p.state === 'home') ? w.kind : null;
  return { ...p, yaw, carry, walk: w };
}

// ---- The camera ----------------------------------------------------------------------------------------------------

let W = 0;
let H = 0;
let focal = 1;
let eye = [0, 0, 0];
let basis = null;
const cam = { yaw: -1.95, pitch: 0.78, dist: 4000, mid: [0, 0, 0], hand: false, chase: false, chaseYaw: 0, view: 'low' };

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
function project(x, y, z) {
  const d = [x - eye[0], y - eye[1], z - eye[2]];
  const depth = d[0] * basis.fw[0] + d[1] * basis.fw[1] + d[2] * basis.fw[2];
  if (depth < 1) return null;
  const sx = d[0] * basis.r[0] + d[1] * basis.r[1] + d[2] * basis.r[2];
  const sy = d[0] * basis.u[0] + d[1] * basis.u[1] + d[2] * basis.u[2];
  return [W / 2 + (sx / depth) * focal, H * 0.47 - (sy / depth) * focal, depth];
}
/** The ground point under a screen point, or null when the ray misses the ground. */
function unproject(px, py) {
  const a = (px - W / 2) / focal;
  const b = (H * 0.47 - py) / focal;
  const dir = [0, 1, 2].map((k) => basis.fw[k] + a * basis.r[k] + b * basis.u[k]);
  if (dir[2] >= -1e-6) return null;
  const s = -eye[2] / dir[2];
  return [eye[0] + dir[0] * s, eye[1] + dir[1] * s];
}

/** What the camera should show: every founded city and the food about them. */
function fitTarget() {
  const pts = [];
  for (const c of run.col.world.cities) if (c.founded) pts.push([c.x, c.y]);
  for (const p of run.col.world.patches) if (p && p.stock > 0) pts.push([p.x, p.y]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const spread = Math.max(700, ...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy))) + 250;
  const tall = H > W * 1.05;
  return { mid: [cx, cy, 0], dist: spread * (tall ? 1.75 : 1.25) };
}
const views = {
  low: { pitch: 0.78, k: 1 },
  top: { pitch: 1.45, k: 1.05 },
  side: { pitch: 0.3, k: 0.85 },
};
function setView(v) {
  cam.view = v;
  cam.hand = false;
  cam.chase = false;
  cam.pitch = views[v].pitch;
  if (v === 'side') cam.yaw = -Math.PI / 2;
}

function setCamera(dt) {
  if (cam.chase && run.pick >= 0) {
    const a = antAt(run.pick, run.t);
    if (a) {
      cam.chaseYaw += Math.atan2(Math.sin(a.yaw - cam.chaseYaw), Math.cos(a.yaw - cam.chaseYaw)) * Math.min(1, dt * 3);
      const len = 120;
      const c = Math.cos(cam.chaseYaw);
      const s = Math.sin(cam.chaseYaw);
      eye = [a.x - c * 6 * len, a.y - s * 6 * len, 7 * len];
      aim([a.x + c * 1.5 * len, a.y + s * 1.5 * len, 0], 55);
      return;
    }
  }
  if (!cam.hand) {
    const f = fitTarget();
    const k = Math.min(1, dt * 1.5);
    for (let j = 0; j < 3; j++) cam.mid[j] += (f.mid[j] - cam.mid[j]) * k;
    cam.dist += (f.dist * views[cam.view].k - cam.dist) * k;
  }
  const cp = Math.cos(cam.pitch);
  eye = [cam.mid[0] + cam.dist * cp * Math.cos(cam.yaw), cam.mid[1] + cam.dist * cp * Math.sin(cam.yaw), cam.dist * Math.sin(cam.pitch)];
  aim(cam.mid, 50);
}

// ---- The art: sprite stacks ---------------------------------------------------------------------------------------
// Each object is a strip of horizontal slices, ground on the left, carved from four pixel-art views (art/views.py) by
// sprite-stacking.dev's slicer. A stack is drawn slice by slice, each lifted a little and turned to face its way.

const ART = { ant: 6, queen: 8, mound: 16, nursery: 13, granary: 22, gallery: 32, pile: 8 }; // name -> slices
const art = {};
const tinted = new Map(); // patch -> the pile in its colour
async function loadArt() {
  await Promise.all(
    Object.entries(ART).map(async ([name, count]) => {
      const img = new Image();
      img.src = new URL(`./art/${name}.png`, import.meta.url);
      await img.decode();
      art[name] = { img, count, w: img.width / count, h: img.height };
    }),
  );
}
function pileOf(k) {
  if (tinted.has(k)) return tinted.get(k);
  const { img, count, w, h } = art.pile;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = 'multiply';
  x.fillStyle = PATCH_COLOURS[k];
  x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(img, 0, 0);
  const t = { img: c, count, w, h };
  tinted.set(k, t);
  return t;
}

/** A stack standing at (x, y) of the ground, `unit` ground units to its pixel, its front toward heading `yaw`
 *  (or facing the camera when yaw is null), `upTo` of its slices (0..1) built. */
function drawStack(s, x, y, unit, yaw = null, upTo = 1, minPx = 0) {
  const b = project(x, y, 0);
  if (!b) return null;
  const up = project(x, y, unit);
  let px = (focal / b[2]) * unit;
  let lift = up ? b[1] - up[1] : px * 0.5;
  if (px < minPx) ((lift *= minPx / px), (px = minPx));
  const squash = Math.max(0.12, Math.min(1, -basis.fw[2]));
  let turn = 0;
  if (yaw !== null) {
    const f = project(x + Math.cos(yaw) * 20, y + Math.sin(yaw) * 20, 0);
    if (f) {
      const ux = f[0] - b[0];
      const uy = (f[1] - b[1]) / squash;
      turn = Math.atan2(-ux, uy);
    }
  }
  const n = Math.max(1, Math.ceil(s.count * upTo));
  g.imageSmoothingEnabled = false;
  for (let z = 0; z < n; z++) {
    g.setTransform(px, 0, 0, px * squash, b[0], b[1] - z * lift);
    g.rotate(turn);
    g.drawImage(s.img, z * s.w, 0, s.w, s.h, -s.w / 2, -s.h / 2, s.w, s.h);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  return [b[0], b[1] - n * lift, px];
}

// ---- Drawing -------------------------------------------------------------------------------------------------------

const PATCH_COLOURS = ['#ff5d73', '#ffd23f', '#35e0cf', '#a98bff', '#ff9a4d', '#7ddc6a', '#5aa9ff', '#ff7ad9', '#e6e1c5', '#4dd0ff', '#ffb36b', '#c3f25c'];
const rgb = (hex) => [1, 3, 5].map((j) => parseInt(hex.slice(j, j + 2), 16));
const PC = PATCH_COLOURS.map(rgb);
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const rnd = (k) => frac(Math.sin(k * 127.1 + 311.7) * 43758.5453);
const specks = Array.from({ length: 900 }, (_, k) => {
  const a = rnd(k) * 2 * Math.PI;
  const r = Math.sqrt(rnd(k + 999)) * MAP_R;
  return [Math.cos(a) * r, Math.sin(a) * r, 0.6 + rnd(k + 5000) * 1.6, rnd(k + 7000)];
});

function ring(cx, cy, r, steps = 64, z = 0) {
  return Array.from({ length: steps + 1 }, (_, k) => project(cx + r * Math.cos((k / steps) * 2 * Math.PI), cy + r * Math.sin((k / steps) * 2 * Math.PI), z));
}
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

function drawGround() {
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#070a08');
  sky.addColorStop(1, '#131a12');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  for (let k = 0; k < 7; k++) {
    const l = k / 6;
    const pts = ring(0, 0, MAP_R * (1 - k / 7), 96);
    if (pts.some((p) => !p)) continue; // a ring that passes behind the camera would fill wrongly
    g.beginPath();
    path(pts);
    g.fillStyle = `rgb(${Math.round(19 + 16 * l)},${Math.round(24 + 18 * l)},${Math.round(16 + 11 * l)})`;
    g.fill();
  }
  g.strokeStyle = 'rgba(150,190,120,0.06)';
  g.lineWidth = 1;
  g.beginPath();
  for (let v = -3500; v <= 3500; v += 500) {
    const h = Math.sqrt(Math.max(0, MAP_R * MAP_R - v * v));
    const a = project(v, -h, 0);
    const b = project(v, h, 0);
    const c = project(-h, v, 0);
    const d = project(h, v, 0);
    if (a && b) (g.moveTo(a[0], a[1]), g.lineTo(b[0], b[1]));
    if (c && d) (g.moveTo(c[0], c[1]), g.lineTo(d[0], d[1]));
  }
  g.stroke();
  for (const [x, y, s, c] of specks) {
    const p = project(x, y, 0);
    if (!p) continue;
    const px = Math.max(0.8, Math.min(4 * dpr(), (focal / p[2]) * s * 3));
    g.fillStyle = c < 0.5 ? 'rgba(120,150,90,0.32)' : 'rgba(150,130,100,0.28)';
    g.fillRect(p[0], p[1], px, Math.max(0.6, px * 0.6));
  }
}

/** A trail: a glowing ribbon from a city to a patch, as strong as the engine's ground says. */
function drawTrail(c, k) {
  const v = scent(`t-${c}-${k}`);
  const city = run.col.world.cities[c];
  const p = run.col.world.patches[k];
  if (v < 0.15 || !p || !city.founded) return;
  const s = 1 - Math.exp(-v / 18);
  const dx = p.x - city.x;
  const dy = p.y - city.y;
  const dl = Math.hypot(dx, dy) || 1;
  const bow = 0.08 * dl * (k % 2 ? 1 : -1);
  const pts = Array.from({ length: 20 }, (_, j) => {
    const u = j / 19;
    const off = bow * 4 * u * (1 - u);
    return project(city.x + dx * u - (dy / dl) * off, city.y + dy * u + (dx / dl) * off, 0);
  });
  const wpx = (focal / (pts.find(Boolean)?.[2] ?? 3000)) * (10 + 60 * s);
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const [w, a] of [[1, 0.08], [0.45, 0.16], [0.18, 0.28 + 0.4 * s]]) {
    g.beginPath();
    path(pts);
    g.strokeStyle = rgba(PC[k], a * (0.3 + 0.7 * s));
    g.lineWidth = Math.max(1, wpx * w);
    g.stroke();
  }
  g.setLineDash([5 * dpr(), 14 * dpr()]);
  g.lineDashOffset = -(run.t / 18) * dpr();
  g.beginPath();
  path(pts);
  g.strokeStyle = rgba(PC[k], 0.3 + 0.5 * s);
  g.lineWidth = Math.max(1, dpr());
  g.stroke();
  g.setLineDash([]);
  g.lineCap = 'butt';
  g.globalCompositeOperation = 'source-over';
}

let labels = [];
const label = (...a) => labels.push(a);
function drawLabel(text, x, y, z, colour, sub) {
  const p = project(x, y, z);
  if (!p) return;
  const fs = 11.5 * dpr();
  g.font = `600 ${fs}px system-ui, sans-serif`;
  g.textAlign = 'center';
  const half = (g.measureText(text).width || 0) / 2 + 3 * dpr();
  p[0] = Math.max(half, Math.min(W - half, p[0]));
  g.lineWidth = 3 * dpr();
  g.strokeStyle = 'rgba(8,10,6,0.85)';
  g.strokeText(text, p[0], p[1]);
  g.fillStyle = colour;
  g.fillText(text, p[0], p[1]);
  if (sub) {
    g.font = `${10 * dpr()}px system-ui, sans-serif`;
    g.strokeText(sub, p[0], p[1] + fs);
    g.fillStyle = 'rgba(225,230,215,0.78)';
    g.fillText(sub, p[0], p[1] + fs);
  }
  g.textAlign = 'left';
}

function drawPatch(k) {
  const p = run.col.world.patches[k];
  if (!p) return;
  const since = run.t - p.at;
  const share = Math.max(0, p.stock / p.max);
  const pop = ease(Math.min(1, since / 600));
  const r = (p.stock > 0 ? 16 + 44 * Math.sqrt(share) : 10) * pop;
  const c = project(p.x, p.y, 0);
  if (!c) return;
  g.beginPath();
  path(ring(p.x, p.y, r * 1.35, 24));
  g.fillStyle = 'rgba(0,0,0,0.36)';
  g.fill();
  if (p.stock > 0) {
    const px = focal / c[2];
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(c[0], c[1], 0, c[0], c[1], px * r * 3.2);
    glow.addColorStop(0, rgba(PC[k], 0.3));
    glow.addColorStop(1, rgba(PC[k], 0));
    g.fillStyle = glow;
    g.fillRect(c[0] - px * r * 3.2, c[1] - px * r * 3.2, px * r * 6.4, px * r * 6.4);
    g.globalCompositeOperation = 'source-over';
    drawStack(pileOf(k), p.x, p.y, (r * 2) / art.pile.w, null, 0.4 + 0.6 * Math.sqrt(share));
    label(p.wild ? 'wild food' : 'your food', p.x, p.y, r + 30, `rgb(${PC[k].join(',')})`, `${p.stock} left`);
  } else {
    g.fillStyle = 'rgba(70,60,45,0.7)';
    g.beginPath();
    g.ellipse(c[0], c[1], (focal / c[2]) * r, (focal / c[2]) * r * 0.55, 0, 0, 2 * Math.PI);
    g.fill();
  }
}

function drawCity(c) {
  const w = run.col.world;
  const city = w.cities[c];
  if (!city.founded || (city.at !== null && run.t < city.at)) return;
  const n = run.col.nests[c];
  // roads to its mother: a worn path
  for (const [m, ds] of Object.entries(DAUGHTERS)) {
    if (!ds.includes(c)) continue;
    const mother = w.cities[m];
    g.setLineDash([3 * dpr(), 8 * dpr()]);
    g.beginPath();
    path(Array.from({ length: 16 }, (_, j) => project(mother.x + ((city.x - mother.x) * j) / 15, mother.y + ((city.y - mother.y) * j) / 15, 0)));
    g.strokeStyle = 'rgba(210,190,150,0.22)';
    g.lineWidth = 2 * dpr();
    g.stroke();
    g.setLineDash([]);
  }
  // the sites, back to front: a cement-scent glow, the dome rising
  const order = Array.from({ length: SITES }, (_, j) => j).sort((a, b) => {
    const pa = project(siteAt(city, a).x, siteAt(city, a).y, 0);
    const pb = project(siteAt(city, b).x, siteAt(city, b).y, 0);
    return (pb?.[2] ?? 0) - (pa?.[2] ?? 0);
  });
  for (const j of order) {
    const at = siteAt(city, j);
    const pel = w.sites[c][j];
    const v = scent(`s-${c}-${j}`);
    if (v > 0.2 && pel < NEED) {
      g.globalCompositeOperation = 'lighter';
      g.beginPath();
      path(ring(at.x, at.y, 46 + 6 * Math.sin(run.t / 300 + j), 24));
      g.strokeStyle = `rgba(255,220,150,${Math.min(0.6, 0.12 + v / 25)})`;
      g.lineWidth = 2 * dpr();
      g.stroke();
      g.globalCompositeOperation = 'source-over';
    }
    if (pel === 0) {
      g.beginPath();
      path(ring(at.x, at.y, 34, 20));
      g.strokeStyle = 'rgba(200,180,140,0.18)';
      g.lineWidth = dpr();
      g.stroke();
      continue;
    }
    const h = Math.min(1, pel / NEED);
    const kind = art[KIND[j]];
    g.globalAlpha = h < 1 ? 0.72 : 1;
    drawStack(kind, at.x, at.y, (KIND[j] === 'gallery' ? 64 : KIND[j] === 'granary' ? 80 : 92) / kind.w, Math.atan2(city.y - at.y, city.x - at.x), Math.max(0.1, h));
    g.globalAlpha = 1;
  }
  // the nest: a mound, its mouth, the queen's glow inside
  drawStack(art.mound, city.x, city.y, 170 / art.mound.w, Math.PI / 2);
  // the queen, by the mouth of her nest, turning slowly
  const qa = run.t / 4000 + c;
  drawStack(art.queen, city.x + 30 * Math.cos(qa), city.y - 95 + 14 * Math.sin(qa), 2.6, qa + Math.PI / 2, 1, 1.3 * dpr());
  const top = project(city.x, city.y, 60);
  if (top) {
    const pulse = 0.5 + 0.5 * Math.sin(run.t / 400 + c);
    g.globalCompositeOperation = 'lighter';
    const gl = g.createRadialGradient(top[0], top[1], 0, top[0], top[1], 26 * dpr());
    gl.addColorStop(0, `rgba(255,200,120,${0.35 + 0.25 * pulse})`);
    gl.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = gl;
    g.fillRect(top[0] - 26 * dpr(), top[1] - 26 * dpr(), 52 * dpr(), 52 * dpr());
    g.globalCompositeOperation = 'source-over';
  }
  const built = w.built[c].filter((x) => x !== null && x <= run.t).length;
  const hungry = n.store < 2 ? ' \u00b7 hungry' : '';
  label(`city ${c}`, city.x, city.y, 150, '#f4e6c8', `${n.pop} ants \u00b7 ${built}/${SITES} chambers${hungry}`);
}

function drawAnt(a, p, i, picked) {
  const px = focal / p[2];
  const L = Math.min(48, (26 * dpr()) / px);
  const len = L * px;
  const hx = Math.cos(a.yaw);
  const hy = Math.sin(a.yaw);
  const along = (d, z = 0) => project(a.x + hx * d, a.y + hy * d, z);
  const col = a.state === 'idle' ? '#a8532d' : a.state === 'move' ? '#e0a050' : '#d1642f';
  if (len < 4.5) {
    g.fillStyle = col;
    g.fillRect(p[0] - 1, p[1] - 1, Math.max(2, len * 0.6), Math.max(2, len * 0.6));
    if (a.carry) {
      g.fillStyle = a.carry === 'build' ? '#efe2c2' : `rgb(${PC[a.walk.patch].join(',')})`;
      g.fillRect(p[0] - 1, p[1] - 3, 2.5, 2.5);
    }
    return;
  }
  g.fillStyle = 'rgba(0,0,0,0.33)';
  g.beginPath();
  g.ellipse(p[0] + len * 0.05, p[1] + len * 0.12, len * 0.5, len * 0.2, 0, 0, 2 * Math.PI);
  g.fill();
  const moving = a.state !== 'idle';
  const stride = moving ? run.t / 70 : run.t / 400;
  g.strokeStyle = 'rgba(40,22,12,0.95)';
  g.lineWidth = Math.max(1, len * 0.06);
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
  drawStack(art.ant, a.x, a.y, L / art.ant.h, a.yaw);
  if (a.state !== 'idle') {
    // a walker's back glows a little, so the busy ones read at a glance
    const b = along(-0.2 * L, 0.3 * L);
    if (b) {
      g.fillStyle = a.state === 'move' ? 'rgba(255,200,110,0.55)' : 'rgba(255,150,90,0.35)';
      g.beginPath();
      g.arc(b[0], b[1], Math.max(1, (focal / b[2]) * 0.1 * L), 0, 2 * Math.PI);
      g.fill();
    }
  }
  if (a.carry) {
    const b = along(0.52 * L, 0.2 * L);
    if (b) {
      g.fillStyle = a.carry === 'build' ? '#efe2c2' : `rgb(${PC[a.walk.patch].join(',')})`;
      g.beginPath();
      g.arc(b[0], b[1], Math.max(1.6, (focal / b[2]) * 0.14 * L), 0, 2 * Math.PI);
      g.fill();
    }
  }
  if (picked) {
    const r = Math.max(11 * dpr(), len * 0.9);
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 1.5 * dpr();
    g.beginPath();
    g.arc(p[0], p[1] - r * 0.2, r, 0, 2 * Math.PI);
    g.stroke();
  }
}

let shown = [];
function draw(dt) {
  setCamera(dt);
  drawGround();
  const w = run.col.world;
  for (let c = 0; c < CITIES; c++) for (let k = 0; k < PATCHES; k++) drawTrail(c, k);
  for (let k = 0; k < PATCHES; k++) drawPatch(k);
  // drop pulses
  run.drops = run.drops.filter(([, , t]) => run.t - t < 1500);
  g.globalCompositeOperation = 'lighter';
  for (const [x, y, t] of run.drops) {
    const u = (run.t - t) / 1500;
    g.beginPath();
    path(ring(x, y, 30 + 260 * u, 40));
    g.strokeStyle = `rgba(255,230,160,${0.8 * (1 - u)})`;
    g.lineWidth = 2.5 * dpr();
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
  for (let c = 0; c < CITIES; c++) drawCity(c);
  const list = [];
  for (let i = 0; i < ANTS; i++) {
    const a = antAt(i, run.t);
    if (!a) continue;
    const p = project(a.x, a.y, 0);
    if (p) list.push({ i, a, p });
  }
  list.sort((u, v) => v.p[2] - u.p[2]);
  shown = list;
  for (const { i, a, p } of list) drawAnt(a, p, i, i === run.pick);
  if (q.get('labels') !== '0') for (const l of labels) drawLabel(...l);
  labels = [];
  void w;
}

// ---- The page around it --------------------------------------------------------------------------------------------

let note = null;
function say(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(note);
  note = setTimeout(() => $('toast').classList.remove('on'), 2600);
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function hud() {
  const w = run.col.world;
  const cities = w.cities.filter((c) => c.founded && (c.at === null || run.t >= c.at)).length;
  const ants = run.col.ants.filter((a) => a.hatched).length;
  const built = w.built.flat().filter((x) => x !== null && x <= run.t).length;
  const now = performance.now();
  run.rate.push([now, run.events]);
  while (run.rate.length > 2 && now - run.rate[0][0] > 2000) run.rate.shift();
  const [t0, e0] = run.rate[0];
  const perS = now > t0 ? ((run.events - e0) * 1000) / (now - t0) : 0;
  const set = (id, text) => {
    if ($(id).textContent !== text) $(id).textContent = text;
  };
  set('stat', `${clock(run.t)} \u00b7 ${cities} cit${cities === 1 ? 'y' : 'ies'} \u00b7 ${ants} ants \u00b7 ${built} chambers \u00b7 ${fmt(w.deliveries)} deliveries`);
  set('engine', `agent-neuron, running in this page: ${fmt(NEURONS)} neurons \u00b7 ${fmt(perS)} events a second \u00b7 ${fmt(run.events)} so far`);
  // the stories, newest first, the last few
  while (run.stories.length && run.stories[0].t <= run.t) {
    run.shown.unshift(run.stories.shift());
    run.shown.length = Math.min(run.shown.length, 12);
    run.stories.sort((a, b) => a.t - b.t);
  }
  const top = run.shown.slice(0, 3).map((s) => `${clock(s.t)}  ${s.text}`).join('\n');
  set('story', top);
  // the picked ant
  const card = $('card');
  if (run.pick < 0) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const i = run.pick;
  const me = run.col.ants[i];
  const a = antAt(i, run.t);
  const doing = !a ? 'an egg' : a.state === 'idle' ? `at home in city ${me.home}` : a.state === 'move' ? `moving to city ${me.home}` : a.walk.kind === 'build' ? (a.state === 'out' ? `carrying a pellet to a ${KIND[a.walk.site]}` : 'walking home from the building') : a.walk.kind === 'scout' ? 'scouting' : a.carry ? `carrying food home` : `walking to patch ${a.walk.patch}`;
  set('card-id', `a-${i}`);
  set('card-doing', doing);
  set('card-theta', `thresholds: forage ${thetaForage(i).toFixed(1)}, build ${thetaBuild(i).toFixed(1)} \u00b7 last heard: hunger ${me.hunger}, build ${me.build}`);
  const log = (run.log.get(i) ?? []).slice().reverse();
  const html = log.map((l) => `<li><span class="t">${(l.t / 1000).toFixed(1)} s</span> ${l.w}<span class="raw">${l.raw}</span></li>`).join('') || '<li>Nothing yet: its neuron has only answered ticks, quietly.</li>';
  if ($('card-log').dataset.html !== html) ($('card-log').innerHTML = html), ($('card-log').dataset.html = html);
  $('follow').classList.toggle('on', cam.chase);
  $('follow').setAttribute('aria-pressed', String(cam.chase));
}

function pick(i) {
  run.pick = i;
  if (i < 0) cam.chase = false;
}

// pointer: drag to orbit, wheel or pinch to come nearer, tap an ant to pick it, tap the ground to drop food
let drag = null;
let pressed = null;
let pinch = null;
const touches = new Map();
const spread = () => {
  const [a, b] = [...touches.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
};
canvas.addEventListener('pointerdown', (e) => {
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  canvas.setPointerCapture(e.pointerId);
  if (touches.size === 1) (drag = [e.clientX, e.clientY]), (pressed = [e.clientX, e.clientY]);
  else if (touches.size === 2) (drag = pressed = null), (pinch = { d: spread(), dist: cam.dist });
});
canvas.addEventListener('pointermove', (e) => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (pinch && touches.size === 2) {
    cam.hand = true;
    cam.chase = false;
    cam.dist = Math.max(400, Math.min(MAP_R * 4, (pinch.dist * pinch.d) / spread()));
    return;
  }
  if (!drag) return;
  if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > (e.pointerType === 'mouse' ? 4 : 10)) {
    pressed = null;
    cam.hand = true;
    cam.chase = false;
  }
  if (pressed) return;
  cam.yaw -= (e.clientX - drag[0]) * 0.005;
  cam.pitch = Math.max(0.08, Math.min(1.5, cam.pitch + (e.clientY - drag[1]) * 0.005));
  drag = [e.clientX, e.clientY];
});
canvas.addEventListener('pointerup', (e) => {
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  drag = null;
  if (!pressed || !run) return;
  pressed = null;
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) * W) / r.width;
  const y = ((e.clientY - r.top) * H) / r.height;
  let best = -1;
  let bestD = (e.pointerType === 'mouse' ? 12 : 22) * (W / r.width);
  for (const d of shown) {
    const dd = Math.hypot(d.p[0] - x, d.p[1] - y);
    if (dd < bestD) [best, bestD] = [d.i, dd];
  }
  if (best >= 0) return pick(best === run.pick ? -1 : best);
  const at = unproject(x, y);
  if (at) dropFood(at[0], at[1]);
});
canvas.addEventListener('pointercancel', (e) => {
  touches.delete(e.pointerId);
  pinch = drag = pressed = null;
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    cam.hand = true;
    cam.chase = false;
    cam.dist = Math.max(400, Math.min(MAP_R * 4, cam.dist * Math.exp(e.deltaY * 0.001)));
  },
  { passive: false },
);

let playing = true;
let speed = 1;
let shownOn = !embed; // a page that holds this one says when it is on the screen
$('play').onclick = () => {
  playing = !playing;
  $('play').textContent = playing ? 'pause' : 'play';
};
$('speed').onchange = (e) => (speed = Number(e.target.value));
for (const v of Object.keys(views)) $(`v-${v}`).onclick = () => setView(v);
$('follow').onclick = () => {
  if (run.pick < 0) return;
  cam.chase = !cam.chase;
  if (cam.chase) cam.chaseYaw = antAt(run.pick, run.t)?.yaw ?? 0;
};
$('close').onclick = () => pick(-1);
$('reset').onclick = async () => {
  SEED = 1 + Math.floor(Math.random() * 1e6); // a new map, not the same one again
  await start();
  setView('low');
  say('A new colony: one city, twenty ants.');
};
$('more').onclick = () => $('bar').classList.toggle('open');
addEventListener('keydown', (e) => {
  if (e.key === ' ' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement)) {
    e.preventDefault();
    $('play').click();
  }
  if (e.key === 'Escape') pick(-1);
});
addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  if (e.data === 'play') shownOn = true;
  if (e.data === 'pause') shownOn = false;
});
document.addEventListener('visibilitychange', () => (then = performance.now()));

function resize() {
  const r = canvas.getBoundingClientRect();
  W = canvas.width = Math.round(r.width * devicePixelRatio);
  H = canvas.height = Math.round(r.height * devicePixelRatio);
}
addEventListener('resize', resize);

let then = performance.now();
function loop(now) {
  const dt = Math.max(0, Math.min(0.1, (now - then) / 1000));
  then = now;
  try {
    // Off the screen of the page that holds it, nothing moves: no run, no drawing.
    if (run && shownOn) {
      if (playing && !document.hidden) step(run.t + dt * 1000 * speed);
      draw(dt);
      hud();
    }
  } catch (e) {
    console.error(e);
    $('loading').hidden = false;
    $('loading').textContent = `The colony stopped: ${e.message ?? e}. Reload the page to start a new one.`;
    return;
  }
  requestAnimationFrame(loop);
}

// ---- A still: ?still=<seconds> runs a fed colony that far, then draws one frame with no HUD -----------------------
// For a poster or a social card: the frame is the run's own, nothing is staged but the visitor's food (a drop by the
// hungriest city every 20 s, as the headless demo's --feed does). ?view=low|top|side picks the camera. When the frame is
// drawn, <body data-still="ready">.
const still = Math.max(0, Number(q.get('still')) || 0);
function stillFrame(seconds) {
  document.body.classList.add('still');
  const col = run.col;
  for (let t = 0; t <= seconds * 1000; t += 10000) {
    if (t > 0 && t % 20000 === 10000) {
      const hungry = col.world.cities.filter((c) => c.founded).sort((a, b) => col.nests[a.c].store - col.nests[b.c].store)[0];
      const a = (t / 20000) * 2.1;
      const d = col.drop(hungry.x + 700 * Math.cos(a), hungry.y + 700 * Math.sin(a), t, { stock: 50 });
      if (d) run.page.inject(d);
    }
    step(Math.min(t + 10000, seconds * 1000));
  }
  setView(views[q.get('view')] ? q.get('view') : 'low');
  if (q.has('yaw')) cam.yaw = Number(q.get('yaw'));
  if (q.has('pitch')) cam.pitch = Number(q.get('pitch'));
  // ?zoom=: nearer (<1) or further (>1) than the fit; ?pan=: ground units toward the camera, so the scene rises.
  const f = fitTarget();
  cam.hand = true;
  cam.mid = [...f.mid];
  cam.dist = f.dist * views[cam.view].k * (Number(q.get('zoom')) || 1);
  const pan = Number(q.get('pan')) || 0;
  cam.mid[0] += pan * Math.cos(cam.yaw);
  cam.mid[1] += pan * Math.sin(cam.yaw);
  for (let k = 0; k < 4; k++) draw(1);
  document.body.dataset.still = 'ready';
}

// ---- Start: the engine downloads, the colony begins ----------------------------------------------------------------

if (embed) document.body.classList.add('embed');
// The copy on the project's site, opened on its own (a phone): a way back.
if (!embed && location.pathname.startsWith('/ants/live/')) $('back').hidden = false;
// ?debug=1: the run and the drawn ants, for a browser check
if (q.get('debug') === '1') window.city = { get run() { return run; }, get shown() { return shown; }, get size() { return [W, H]; } };
resize();
const pane = $('loading');
loadEngine((got, total) => (pane.textContent = total ? `Loading the engine\u2026 ${Math.min(100, Math.floor((got * 100) / total))}%` : `Loading the engine\u2026 ${Math.round(got / 1024)} KB`))
  .then(async (m) => {
    wasm = m;
    await loadArt();
    await start();
    pane.hidden = true;
    if (still) return stillFrame(still);
    // a page that holds this one is told it is ready, and says again whether it is on the screen
    if (window.parent !== window) window.parent.postMessage({ type: 'ready' }, '*');
    requestAnimationFrame(loop);
  })
  .catch((e) => {
    pane.textContent = `The colony did not start: ${e.message ?? e}`;
    console.error(e);
  });
