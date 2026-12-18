// The drone swarm, flown in the page: the engine (agent-neuron's page host, WebAssembly) runs the swarm's network
// in a worker (worker.mjs), the drones flying the swarm's own program (sky.mjs), and the swarm's 3D viewer
// (../swarm/viewer.js) draws each tick as the world sees it, here on the page's thread. A tick's work never holds up a
// frame. A visitor picks the formations; the world plans each from where the drones are.
//
//   ?drones=<n>   how many (50 to 400; a phone starts with 50, a computer with 200: the engine's work grows with each
//                 drone, about a third of a millisecond a drone a second of flight on a laptop)
//   ?held=1       a page that holds this one starts and stops it ('play' / 'pause' messages) as it scrolls by
//   ?debug=1      window.fly: the worker, the last frame and the frames drawn, for a browser check
const MENU = ['wall', 'sphere', 'helix', 'wave', 'ring', 'chevron', 'text', 'land'];
export const COUNTS = [50, 100, 200, 400]; // 800: since agent-neuron 1669d97 the engine keeps up (about 0.2 to 0.6 s of work a second in Chrome), but drawing 800 drones runs at about 18 frames a second
// ms: the ground station's clock. Twice the recorded swarm's: the engine's work is a tick's, so this halves it, and the
// viewer eases each drone between ticks (the recorded runs are drawn from 2.5 frames a second). The drones fly the
// same: at 200 drones the closest pass and the landing are as at 200 ms (npm run demo fly -- --tick 400).
const TICK = 400;
const SPACING = 4; // m between neighbours
// Twice the recorded swarm's top speeds, and four times its acceleration: every flight takes half as long. At 200 and
// 400 drones the closest pass stays 2.4 to 2.7 m (at three times, 1.4 m), and every formation settles (test/fly.test.mjs).
const LIMITS = { vmax: 20, vz: 10, acc: 24 };
const KEEP = 750; // frames the viewer keeps: five minutes to scrub back through

const q = new URLSearchParams(location.search);
const coarse = matchMedia('(pointer: coarse)').matches;
const n = COUNTS.includes(Number(q.get('drones'))) ? Number(q.get('drones')) : coarse ? 50 : 200;
const held = q.get('held') === '1';
const $ = (id) => document.getElementById(id);
// Listening from the start: the page that holds this one says 'play' when its frame loads, before the engine has.
let shownOn = !held;
let worker = null;
const tellShown = () => worker?.postMessage({ type: 'shown', on: shownOn && !document.hidden });
addEventListener('message', (e) => {
  if (e.data === 'play') shownOn = true;
  if (e.data === 'pause') shownOn = false;
  tellShown();
});
document.addEventListener('visibilitychange', tellShown);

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

async function start() {
  const pane = $('loading');
  const bytes = await loadEngine((got, total) => (pane.textContent = total ? `Loading the engine\u2026 ${Math.min(100, Math.floor((got * 100) / total))}%` : `Loading the engine\u2026 ${Math.round(got / 1024)} KB`));
  worker = new Worker(new URL('worker.mjs', import.meta.url), { type: 'module' });
  let add = null;
  let last = null;
  const waiting = []; // the viewer's picks, answered in order
  worker.onerror = (e) => {
    pane.hidden = false;
    pane.textContent = `The swarm stopped: ${e.message ?? e}`;
  };
  await new Promise((ready, failed) => {
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'frame') {
        last = m.f;
        add?.(m.f);
      } else if (m.type === 'pace') $('info').dataset.note = m.note;
      else if (m.type === 'picked') waiting.shift()?.(m);
      else if (m.type === 'ready') ready();
      else if (m.type === 'failed') failed(new Error(m.error));
    };
    worker.postMessage({ type: 'start', wasm: bytes, drones: n, tick: TICK, spacing: SPACING, limits: LIMITS }, [bytes]);
  });

  // The viewer: the swarm's, live, fed from the worker.
  const debug = {};
  window.swarmPlayer({
    debug,
    n,
    tick: TICK,
    frames: last ? [last] : [],
    live: true,
    keep: KEEP,
    direct: MENU,
    feed: (f) => (add = f),
    send: (what, body) => new Promise((answer) => {
      waiting.push(answer);
      worker.postMessage({ type: 'pick', what, body });
    }),
  });
  pane.hidden = true;
  if (q.get('debug') === '1') window.fly = { worker, debug, get last() { return last; } };
  if (window.parent !== window) window.parent.postMessage({ type: 'ready' }, '*');
  tellShown();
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
