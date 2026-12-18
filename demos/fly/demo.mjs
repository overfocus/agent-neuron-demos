// The drone swarm, flown in a web page: the swarm's network and drone program (demos/swarm) on the engine built as
// WebAssembly (agent-neuron's page host, decision 0033). The visitor picks the formations; the world plans each from
// where the drones are; each tick the world gives each drone only its own line and the drones near it (`itemsTo`,
// decision 0034), so the engine's work grows with the drones, not with their square.
//
//   npm run demo fly -- --open                   serve the live page (demos/fly/page.html) and open it
//   npm run demo fly                             headless: how much engine work a second of flight takes,
//   npm run demo fly -- --drones 100,400 --deliver all     at each drone count (each: one item a drone; all: the
//                                                whole sky to every drone, as the recorded swarm)
//
// Under 1000 ms of work a second of flight keeps up with the clock; a page wants well under, to leave time to draw.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shape, SHAPES } from '../swarm/shapes.mjs';
import { openPage } from './engine/page.mjs';
import { sky } from './sky.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMOS = path.dirname(HERE);
const SPACING = 4;

export const meta = {
  name: 'fly',
  title: 'The drone swarm in a web page: formations a visitor picks, on the engine built as WebAssembly',
  about: "The swarm's world and drones as page programs on agent-neuron's page host; each drone told only its own line and its neighbours (itemsTo); a live page to fly it, and a bench of the engine's work at each drone count.",
  variants: ['--open', '--drones <n,...>', '--deliver <each|all>', '--tick <ms>'],
};

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

/** n drones fly a show of formations on the page host, timed: ms of work a second of flight, reports, settled. */
export async function bench(n, { tick = 200, deliver = 'each', seconds = 45, show = ['sphere', 'helix', 'wall'] } = {}) {
  const wasm = fs.readFileSync(path.join(HERE, 'engine/neuron.wasm'));
  const s = sky({ drones: n, tick, deliver, pad: SHAPES.pad(n, SPACING) });
  const page = await openPage(wasm, s.network, s.programs);
  const per = Math.floor(seconds / show.length);
  let work = 0;
  let reported = 0;
  let ticks = 0;
  for (let t = 1; t * tick <= seconds * 1000; t++) {
    const ms = t * tick;
    const f = show[Math.floor((ms - tick) / (per * 1000))];
    const t0 = performance.now();
    if ((ms - tick) % (per * 1000) === 0 && f) page.inject({ source: 'control', payload: { formation: f, shape: f, slots: shape(f, n, SPACING) } });
    page.inject({ source: 'control', payload: { t, dt: tick / 1000 } });
    page.advance(ms);
    page.events();
    work += performance.now() - t0;
    if (t > 1) {
      reported += s.state.reports / n;
      ticks += 1;
    }
  }
  const st = s.state;
  let settled = 0;
  for (let i = 0; i < n; i++) if (Math.hypot(st.tgt[4 * i] - st.pos[3 * i], st.tgt[4 * i + 1] - st.pos[3 * i + 1], st.tgt[4 * i + 2] - st.pos[3 * i + 2]) < 1) settled += 1;
  return { n, msPerSecond: work / seconds, reported: reported / ticks, settled: settled / n, stats: page.stats() };
}

function serve(say) {
  // The page imports the swarm's own modules (../swarm/), so the server's root is demos/.
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = path.join(DEMOS, url.pathname === '/' ? 'fly/page.html' : path.normalize(url.pathname).replace(/^\/+/, ''));
    if (!file.startsWith(DEMOS) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}/fly/page.html`;
    say(`The drone swarm, live: ${url} (Ctrl-C to stop)`);
    if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  });
  return new Promise(() => {});
}

export async function main({ flags = [], say = console.log } = {}) {
  if (flags.includes('--open')) return serve(say);
  const deliver = flag(flags, 'deliver', 'each');
  if (!['each', 'all'].includes(deliver)) throw new Error(`--deliver is each or all, not '${deliver}'`);
  const tick = Number(flag(flags, 'tick', 200));
  const counts = String(flag(flags, 'drones', '50,100,200,400')).split(',').map(Number);
  if (!counts.every((c) => Number.isInteger(c) && c > 0)) throw new Error('--drones is a list of whole numbers: 50,100,200');
  const rows = [];
  for (const n of counts) {
    const r = await bench(n, { tick, deliver });
    rows.push(r);
    say(`${deliver}, a tick every ${tick} ms, ${String(n).padStart(5)} drones: ${r.msPerSecond.toFixed(0).padStart(6)} ms of work a second of flight, ${(r.reported * 100).toFixed(1)}% reported each tick, ${(r.settled * 100).toFixed(0)}% settled at the end`);
  }
  return { code: 0, rows };
}
