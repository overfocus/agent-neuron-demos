// The drone swarm, flown in the page: the engine (agent-neuron's page host, WebAssembly) runs the swarm's network
// here, the drones fly the swarm's own program (sky.mjs), and the swarm's 3D viewer (../swarm/viewer.js) draws each
// tick as the world sees it. A visitor picks the formations; the world plans each from where the drones are.
//
//   ?drones=<n>   how many (50 to 400; a phone starts with 50, a computer with 200: the engine's work grows with each
//                 drone, about a third of a millisecond a drone a second of flight on a laptop)
//   ?held=1       a page that holds this one starts and stops it ('play' / 'pause' messages) as it scrolls by
//   ?debug=1      window.fly: the sky, the page host and the pace, for a browser check
import { shape, SHAPES } from '../swarm/shapes.mjs';
import { openPage } from './engine/page.mjs';
import { sky } from './sky.mjs';

const MENU = ['wall', 'sphere', 'helix', 'wave', 'ring', 'chevron', 'text', 'land'];
export const COUNTS = [50, 100, 200, 400]; // 800 takes a laptop's browser about three seconds of work a second
const TICK = 200; // ms: the ground station's clock, as the recorded swarm's
const SPACING = 4; // m between neighbours
const KEEP = 1500; // frames the viewer keeps: five minutes to scrub back through
const BUDGET = 24; // ms of engine work a drawn frame may take; past it the show runs slower than the clock

const q = new URLSearchParams(location.search);
const coarse = matchMedia('(pointer: coarse)').matches;
const n = COUNTS.includes(Number(q.get('drones'))) ? Number(q.get('drones')) : coarse ? 50 : 200;
const held = q.get('held') === '1';
const $ = (id) => document.getElementById(id);
// Listening from the start: the page that holds this one says 'play' when its frame loads, before the engine has.
let shownOn = !held;
addEventListener('message', (e) => {
  if (e.data === 'play') shownOn = true;
  if (e.data === 'pause') shownOn = false;
});

const b64 = (a) => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};

/** The engine's bytes, with progress. */
async function loadEngine(onProgress) {
  const r = await fetch('engine/neuron.wasm');
  if (!r.ok) throw new Error(`engine/neuron.wasm: ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0;
  const reader = r.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(got, total);
  }
  return new Blob(parts).arrayBuffer();
}

/** The frame the viewer draws, from what the world knows now (the recorded swarm's frame line). */
function frameOf(s, colors) {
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
  const f = { t: st.t, formation: st.formation, settled: settled / n, minSep: st.minSep, reports: st.reports, pos: b64(six) };
  if (colors) f.col = b64(st.col);
  return f;
}

async function start() {
  const pane = $('loading');
  const bytes = await loadEngine((got, total) => (pane.textContent = total ? `Loading the engine\u2026 ${Math.min(100, Math.floor((got * 100) / total))}%` : `Loading the engine\u2026 ${Math.round(got / 1024)} KB`));
  const s = sky({ drones: n, tick: TICK, deliver: 'each', pad: SHAPES.pad(n, SPACING) });
  const page = await openPage(bytes, s.network, s.programs);

  // What the visitor picked, sent in at the next tick: the world plans it from where the drones are then.
  let pending = { formation: 'sphere', shape: 'sphere', slots: shape('sphere', n, SPACING) };
  function pick(what, body) {
    const name = what === 'end' ? 'land' : body.text !== undefined ? `text=${String(body.text).slice(0, 40)}` : String(body.name ?? '');
    if (!name.startsWith('text=') && !MENU.includes(name)) return { ok: false, error: `no formation '${name}'` };
    const label = name.startsWith('text=') ? name.slice(5) : name;
    pending = { formation: label, shape: name.startsWith('text=') ? 'text' : name, slots: name === 'land' ? shape('pad', n, SPACING) : shape(name, n, SPACING) };
    return { ok: true, formation: label };
  }

  let add = null;
  let colors = -1;
  const emit = () => {
    if (!add) return;
    add(frameOf(s, s.state.colors !== colors));
    colors = s.state.colors;
  };

  // The clock: a tick every TICK ms of the page's time, while the page is on the screen. Each tick: the visitor's
  // pick if any, the tick, the engine run to it. When the work outruns BUDGET a frame, the rest waits: the show slows.
  let t = 0;
  let owed = 0; // ms of flight due and not flown
  let work = 0; // ms of engine work, and of flight, over the last few seconds: the pace
  let flown = 0;
  let wall = 0; // ms of the page's time on the screen, over the same seconds
  let then = performance.now();
  function clock(now) {
    const dt = Math.min(250, now - then);
    then = now;
    if (shownOn && !document.hidden) {
      owed = Math.min(owed + dt, 4 * TICK);
      wall += dt;
      const began = performance.now();
      while (owed >= TICK && performance.now() - began < BUDGET) {
        t += 1;
        if (pending) {
          page.inject({ source: 'control', payload: pending });
          pending = null;
        }
        page.inject({ source: 'control', payload: { t, dt: TICK / 1000 } });
        page.advance(t * TICK);
        page.events(); // nothing here reads them; taken so they are not kept
        owed -= TICK;
        flown += TICK;
        emit();
      }
      work += performance.now() - began;
      if (flown >= 3000) {
        // The pace: flight flown over time shown (a tick is flown when it is due, so a little under 1 is on time).
        const pace = flown / Math.max(1, wall);
        $('info').dataset.note = `${n} drones \u00b7 ${Math.round((work * 1000) / flown)} ms of engine work a second${pace < 0.9 ? ' \u00b7 slower than the clock: try fewer drones' : ''}`;
        work = 0;
        flown = 0;
        wall = 0;
      }
    }
    requestAnimationFrame(clock);
  }

  // The viewer: the swarm's, live, fed from here.
  window.swarmPlayer({
    n,
    tick: TICK,
    frames: [],
    live: true,
    keep: KEEP,
    direct: MENU,
    feed: (f) => {
      add = f;
      emit();
    },
    send: pick,
  });
  $('name').textContent = `${n} drones, live`;
  pane.hidden = true;
  if (q.get('debug') === '1') window.fly = { sky: s, page, get t() { return t; }, pick };
  if (window.parent !== window) window.parent.postMessage({ type: 'ready' }, '*');
  requestAnimationFrame(clock);
}

// How many drones: a choice in the formation box, which opens the page again with that many.
{
  const box = $('direct');
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', 'how many drones');
  for (const c of COUNTS) sel.append(new Option(`${c} drones`, String(c), c === n, c === n));
  sel.onchange = () => {
    q.set('drones', sel.value);
    location.search = q.toString();
  };
  box.prepend(sel);
}

start().catch((e) => {
  $('loading').textContent = `The swarm did not start: ${e.message ?? e}`;
  console.error(e);
});
