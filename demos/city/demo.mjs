// The ant city, headless: the colony of colony.mjs on the agent-neuron engine built as WebAssembly (the page host,
// agent-neuron decision 0033), in Node, for as long as you like. The page (page.html, `npm run demo city -- --open`)
// runs the same engine and the same programs, and lets you put the food down yourself.
//
//   npm run demo city                          four minutes of the run, wild food only
//   npm run demo city -- --seconds 300 --feed  and a visitor who drops food by the hungriest city now and then
//   npm run demo city -- --open                serve page.html on 127.0.0.1 and open it
//   npm run demo city -- --seed 3
//
// engine/neuron.wasm and engine/page.mjs are copies of agent-neuron's rust-engine/web build (`npm run city:engine`
// makes them again from the checkout next to this repo; engine/ENGINE says which commit they are).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openPage } from './engine/page.mjs';
import { colony, firstFood, network, TICK, CITIES } from './colony.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const meta = {
  name: 'city',
  title: 'The ant city: a colony you feed, on the engine built as WebAssembly',
  about: 'Ants that forage and build by their own thresholds, queens that turn food into ants and found new cities, every trip routed by the engine\'s ground; the engine runs in the page, so a visitor can drop food.',
  variants: ['--seconds <s>', '--feed', '--seed <n>', '--open'],
};

const flag = (flags, name, dflt) => {
  const i = flags.indexOf(name);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : dflt;
};

/**
 * Run the colony for `seconds` of its own clock. `feed`: a visitor drops food near the hungriest city every 20 s.
 * Returns what happened, read off the engine's events and the world.
 */
/** `probe(t, stats, memoryBytes)`: each simulated minute, what the engine holds (it must stay bounded). */
export async function runCity({ seconds = 240, seed = 7, feed = false, say = () => {}, probe = null } = {}) {
  const lines = [];
  const col = colony({ seed, story: (t, text) => lines.push([t, text]) });
  const page = await openPage(fs.readFileSync(path.join(HERE, 'engine/neuron.wasm')), network({ seed }), col.programs);
  for (const inj of firstFood(col, seed)) page.inject(inj);
  const counts = { events: 0, signals: 0, calls: 0, ground: 0, drawn: 0, named: 0, errors: 0 };
  const types = new Map();
  const errors = [];
  const queenSays = new Set();
  const see = (events) => {
    for (const e of events) {
      counts.events += 1;
      types.set(e.type, (types.get(e.type) ?? 0) + 1);
      if (e.type === 'ground') counts.ground += 1;
      if (e.type === 'error' || e.type === 'unknown') {
        counts.errors += 1;
        if (errors.length < 5) errors.push(e);
      }
      // A trip's route: the way out (or the building ground) names no `to`, so its signal is the engine's draw.
      if (e.type === 'signal' && /^(out|dig)-/.test(e.from)) counts.drawn += 1;
      // What the queen ever says: an egg hatched, a daughter sent, a daughter's city founded. Never an order.
      if (e.type === 'signal' && /^q-/.test(e.from)) {
        const d = e.payload?.data ?? {};
        queenSays.add(['hatch', 'daughter', 'found'].find((k) => d[k] !== undefined) ?? JSON.stringify(d));
      }
      if (e.type === 'signal' && /^a-/.test(e.from) && /^(out|dig)-/.test(e.to?.[0] ?? '')) counts.named += 1;
    }
  };
  let shown = 0;
  for (let t = 0; t <= seconds * 1000; t += TICK) {
    page.advance(t);
    page.inject({ source: 'clock', payload: { tick: t / TICK } });
    if (t % 15000 === 0 && t > 0) {
      const w = col.wild(t);
      if (w) page.inject(w);
    }
    if (feed && t % 20000 === 10000) {
      // The visitor: food 700 from the hungriest founded city.
      const hungry = col.world.cities.filter((c) => c.founded).sort((a, b) => col.nests[a.c].store - col.nests[b.c].store)[0];
      const a = (t / 20000) * 2.1;
      const d = col.drop(hungry.x + 700 * Math.cos(a), hungry.y + 700 * Math.sin(a), t, { stock: 50 });
      if (d) page.inject(d);
    }
    see(page.events());
    if (probe && t % 60000 === 0) probe(t, page.stats(), page.memoryBytes());
    while (shown < lines.length) {
      const [at, text] = lines[shown++];
      say(`${String(Math.round(at / 1000)).padStart(4)} s  ${text}`);
      lines.sort((a, b) => a[0] - b[0]);
    }
  }
  page.advance(seconds * 1000 + 1);
  see(page.events());
  const w = col.world;
  const built = w.built.map((row) => row.filter((x) => x !== null).length);
  return {
    seconds,
    seed,
    hatched: w.hatched,
    deliveries: w.deliveries,
    pellets: w.pellets,
    chambers: built.reduce((a, b) => a + b, 0),
    built,
    cities: w.cities.filter((c) => c.founded).length,
    pop: col.nests.map((n) => n.pop),
    walks: w.walks,
    counts,
    types: Object.fromEntries(types),
    errors,
    queenSays: [...queenSays].sort(),
    story: lines,
    world: w,
  };
}

function serve(say) {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = path.join(HERE, url.pathname === '/' ? 'page.html' : path.normalize(url.pathname).replace(/^\/+/, ''));
    if (!file.startsWith(HERE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}/`;
    say(`The ant city: ${url} (Ctrl-C to stop)`);
    if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  });
  return new Promise(() => {});
}

export async function main({ flags = [], say = console.log } = {}) {
  if (flags.includes('--open')) return serve(say);
  const seconds = Math.max(10, Math.min(1800, Number(flag(flags, '--seconds', 240)) || 240));
  const seed = Math.max(1, Math.floor(Number(flag(flags, '--seed', 7)) || 7));
  const feed = flags.includes('--feed');
  say(`The ant city: ${seconds} s of the run on the engine built as WebAssembly, seed ${seed}${feed ? ', a visitor feeding the hungriest city' : ', wild food only'}.`);
  const started = Date.now();
  const r = await runCity({ seconds, seed, feed, say });
  say('');
  say(`${r.hatched} ants hatched, ${r.deliveries} deliveries, ${r.pellets} pellets, ${r.chambers} chambers in ${r.cities} cit${r.cities === 1 ? 'y' : 'ies'} (${r.built.slice(0, CITIES).join(' / ')}).`);
  say(`Ants at home: ${r.pop.join(' / ')}. The ants chose ${r.counts.named} trips (forage or build); the engine's draw chose where each went (${r.counts.drawn} draws).`);
  say(`${r.counts.events.toLocaleString('en-US')} events, ${r.counts.ground} ground writes, ${r.counts.errors} errors, in ${((Date.now() - started) / 1000).toFixed(1)} s of this machine.`);
  for (const e of r.errors) say(`  error: ${JSON.stringify(e)}`);
  return { code: r.counts.errors ? 1 : 0, ...r };
}
