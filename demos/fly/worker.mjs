// The engine's side of the live swarm, in a worker: the page host (engine/page.mjs), the sky's programs (sky.mjs) and
// the ground station's clock run here, off the page's thread, so a tick's work never holds up a frame being drawn.
// The page (player.js) only draws. Messages:
//   in:  {type: 'start', wasm, drones, tick, spacing, limits}   the engine's bytes (transferred), the swarm, its speeds
//        {type: 'pick', what, body}                     a formation the visitor picked (as the viewer sends it)
//        {type: 'shown', on}                            whether the page is on the screen: the clock runs only then
//   out: {type: 'ready'} | {type: 'frame', f} | {type: 'picked', ok, error?} | {type: 'pace', note} | {type: 'failed', error}
// A frame is the recorded swarm's frame line (demos/swarm/neurons/world.mjs), with `pos` and `col` as typed arrays
// (transferred, not copied) where the recorded file has base64.
import { shape, SHAPES } from '../swarm/shapes.mjs';
import { openPage } from './engine/page.mjs';
import { sky } from './sky.mjs';

const MENU = ['wall', 'sphere', 'helix', 'wave', 'ring', 'chevron', 'text', 'land'];

let s = null;
let page = null;
let n = 0;
let TICK = 200;
let SPACING = 4;
let pending = null;
let shown = false;
let timer = null;
let next = 0; // when the next tick is due (the worker's performance.now())
let t = 0;
let colors = -1;
let work = 0; // ms of engine work, flight flown and time shown since the last pace note
let flown = 0;
let since = 0;

function frame() {
  const st = s.state;
  const six = new Int16Array(6 * n);
  let settled = 0;
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) {
      six[6 * i + a] = Math.round(st.pos[3 * i + a] * 10);
      six[6 * i + 3 + a] = Math.round(st.att[3 * i + a] * 1000);
    }
    if (Math.hypot(st.tgt[4 * i] - st.pos[3 * i], st.tgt[4 * i + 1] - st.pos[3 * i + 1], st.tgt[4 * i + 2] - st.pos[3 * i + 2]) < 1) settled += 1;
  }
  const f = { t: st.t, formation: st.formation, settled: settled / n, minSep: st.minSep, reports: st.reports, pos: six };
  const moved = [six.buffer];
  if (st.colors !== colors) {
    f.col = st.col.slice();
    moved.push(f.col.buffer);
    colors = st.colors;
  }
  postMessage({ type: 'frame', f }, moved);
}

/** One tick: the visitor's pick if any, the clock's tick, the engine run to it. */
function tick() {
  const began = performance.now();
  t += 1;
  if (pending) {
    page.inject({ source: 'control', payload: pending });
    pending = null;
  }
  page.inject({ source: 'control', payload: { t, dt: TICK / 1000 } });
  page.advance(t * TICK);
  page.events(); // nothing here reads them; taken so they are not kept
  frame();
  work += performance.now() - began;
  flown += TICK;
}

/** The clock: each tick when it is due. Behind by more than a few ticks, it lets them go: the show runs slower. */
function run() {
  timer = null;
  if (!shown) return;
  const now = performance.now();
  for (let k = 0; k < 4 && now >= next; k++) {
    tick();
    next += TICK;
  }
  if (now - next > 4 * TICK) next = now + TICK;
  if (flown >= 3000) {
    const wall = now - since;
    const pace = flown / Math.max(1, wall);
    postMessage({ type: 'pace', note: `${n} drones \u00b7 ${Math.round((work * 1000) / flown)} ms of engine work a second${pace < 0.9 ? ' \u00b7 slower than the clock: try fewer drones' : ''}` });
    work = 0;
    flown = 0;
    since = now;
  }
  timer = setTimeout(run, Math.max(0, next - performance.now()));
}

function pick(what, body) {
  const name = what === 'end' ? 'land' : body.text !== undefined ? `text=${String(body.text).slice(0, 40)}` : String(body.name ?? '');
  if (!name.startsWith('text=') && !MENU.includes(name)) return { ok: false, error: `no formation '${name}'` };
  const label = name.startsWith('text=') ? name.slice(5) : name;
  pending = { formation: label, shape: name.startsWith('text=') ? 'text' : name, slots: name === 'land' ? shape('pad', n, SPACING) : shape(name, n, SPACING) };
  return { ok: true, formation: label };
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'start') {
      n = m.drones;
      TICK = m.tick;
      SPACING = m.spacing;
      s = sky({ drones: n, tick: TICK, deliver: 'each', pad: SHAPES.pad(n, SPACING), limits: m.limits });
      page = await openPage(m.wasm, s.network, s.programs);
      pending = { formation: 'sphere', shape: 'sphere', slots: shape('sphere', n, SPACING) };
      frame();
      postMessage({ type: 'ready' });
    } else if (m.type === 'pick') {
      postMessage({ type: 'picked', ...pick(m.what, m.body ?? {}) });
    } else if (m.type === 'shown') {
      const was = shown;
      shown = !!m.on && !!page;
      if (shown && !was) {
        next = performance.now() + TICK;
        since = performance.now();
        work = 0;
        flown = 0;
      }
      if (shown && !timer) timer = setTimeout(run, TICK);
    }
  } catch (err) {
    postMessage({ type: 'failed', error: String(err?.message ?? err) });
  }
};
