// The colony's run for a 3D player, and its export for a host page (agent-neuron-site's
// viz pane): a folder that holds no engine and no demo code, only what is needed to show the run.
//
//   npm run demo colony -- --ants 200 --seconds 75 --export colony-200
//   npm run demo colony -- --export-only colony-200       the last run (runs/colony/), exported again
//   npm run demo colony -- --export-refresh colony-200    an export again without its run: only player.html, viewer.js
//                           and hint.json's viz fields (vizHint) are rewritten; the run, events, tally and facts stay
//   (also --export-sample <k>: one ant in k's traffic in events.jsonl.gz)
//
// writes runs/colony-export/<name>/:
//   player.html       a small shell: loads ./viewer.js, which loads ?frames= (default ./colony.json.gz)
//   viewer.js         the player (copied)
//   colony.json.gz    the player's RUN (below), derived from the stream, never simulated apart from it
//   network.json      the network as the engine describes it (describe_network over MCP), each copy of the
//                     counted entry `a` named, with copyOf
//   events.jsonl.gz   the stream's events, slimmed: all non-ant traffic, and one ant in k (below)
//   tally.jsonl.gz    the engine's tally of the run (SPEC 9.2, agent-neuron v0.15.0 or later), as written
//   hint.json         vizHint(ants), title, args
//   facts.json        numbers measured from the run (only those that were)
//
// The RUN, colony.json.gz (v 1), all times ms on the run's clock, the stream's t axis:
//   { v:1, ants, tick, t0, end, evaporate, nest:{x,y}, hint,
//     foods:[{id, x, y, stock, appears_ms, distance}],
//     trips:[[ant, food, leave, at, home, delivered]],   ant a number (a-N), food an index into foods;
//                                                         leave: the ant's trip message set out (its answer),
//                                                         home: the food's answer, the delivery at the nest,
//                                                         at: the middle (the walk out and the walk home are the
//                                                         same length), delivered 0 when the patch was empty
//     ground:[[t, food, v]],   each of the nest's writes to the engine's ground (the stream's `ground` events):
//                              the value at t is v * exp(-evaporate * (t' - t) / 1000) at t' >= t
//     stock:[[[t, left]]] }    per food, what its answer said was left, at the time an ant took a unit
//
// events: every event that is not an ant's, and the ant events of one ant in k (k: the viz hint's
// sample unless --export-sample), each as {type, t, id, from, to, neuron, reason, replyTo, cause,
// status} and, of its payload, only the field the hint's key names (food). A `to` list keeps the
// other neurons and the ants in the sample. Errors are kept whatever ant they name.
// An ant's answer and its forwarded signal say `food` = the food the trip actually went to (where the
// engine's draw sent it, read from the signal whose `cause` is the answer's id), and `meant` = the food
// the ant named, when that differs; an answer the draw sent nowhere is kept as it was.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { RUNS } from '../../lib/engine.mjs';
import { describe, engineVersion } from '../swarm/export.mjs';
import { page, vizHint } from './demo.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANT = /^a-(\d+)$/;
const r3 = (v) => Math.round(v * 1000) / 1000;

/**
 * The fold of the stream into the run: the trips, the ground's writes and the stock a food
 * said it had. Feed it each event of interest with `push`; `result()` gives the RUN's parts.
 * A trip is the ant's message to a food (its answer, forwarded: a `signal` from a-N to a food,
 * `t` the moment it set out) and that food's answer to it (`replyTo`: the ant home, `t` the
 * delivery); a food's quiet answer (a patch that has not appeared) is no trip.
 */
export function foldStream(foods) {
  const index = new Map(foods.map((f, i) => [f.id, i]));
  const pending = new Map(); // signal id -> [ant, food, leave]
  const trips = [];
  const ground = [];
  const stock = foods.map(() => []);
  let t0 = null;
  let end = 0;
  let ticks = 0;
  return {
    push(e) {
      end = Math.max(end, e.t ?? 0);
      if (e.type === 'ground') {
        if (index.has(e.place)) ground.push([e.t, index.get(e.place), r3(e.v)]);
      } else if (e.type === 'signal') {
        if (e.from === 'clock') {
          t0 ??= e.t;
          ticks += 1;
        } else if (ANT.test(e.from ?? '') && index.has(e.to?.[0])) pending.set(e.id, [Number(e.from.slice(2)), index.get(e.to[0]), e.t]);
      } else if (e.type === 'answer' || e.type === 'quiet') {
        const p = pending.get(e.replyTo);
        if (!p || !index.has(e.from)) return;
        pending.delete(e.replyTo);
        if (e.type === 'quiet') return;
        const d = e.payload?.data ?? {};
        const at = Math.round((p[2] + e.t) / 2);
        trips.push([p[0], p[1], p[2], at, e.t, d.emptied ? 0 : 1]);
        if (!d.emptied) stock[p[1]].push([at, d.left]);
      }
    },
    // The stock only goes down, but the arrivals' times are the middles of their trips, a few ms off
    // the order they were served in: sorted by time, each says no more than the one before.
    result: () => ({ trips: trips.sort((a, b) => a[2] - b[2] || a[0] - b[0]), ground, stock: stock.map((s) => s.sort((a, b) => a[0] - b[0]).map((x, k, all) => (all[k] = [x[0], Math.min(x[1], all[k - 1]?.[1] ?? x[1])]))), t0: t0 ?? 0, end, ticks, open: pending.size }),
  };
}

const HEAD = /^\{"type":"(\w+)","t":\d+(?:,"id":"(\d+)")?(?:,"from":"([\w-]+)")?/;

/** The stream's lines of interest, parsed: ground, a clock tick, an ant's message to a food, a food's reply. */
export async function readStream(file, onEvent, { foodIds }) {
  const foods = new Set(foodIds);
  for await (const l of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    const m = HEAD.exec(l);
    if (!m) continue;
    const [, type, , from] = m;
    if (type === 'ground' || (type === 'signal' && (from === 'clock' || ANT.test(from ?? ''))) || ((type === 'answer' || type === 'quiet') && foods.has(from))) onEvent(JSON.parse(l));
  }
}

/** runs/colony/ (stream.jsonl, run.json, colony.network.json) to the RUN. */
export async function colonyFromStream(dir) {
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
  const net = JSON.parse(fs.readFileSync(path.join(dir, 'colony.network.json'), 'utf8'));
  const at = Object.fromEntries(net.neurons.map((n) => [n.id, n.at]));
  const foods = info.foods.map((f) => ({ id: f.id, x: at[f.id][0], y: at[f.id][1], stock: f.stock, appears_ms: f.appears, distance: f.distance }));
  const fold = foldStream(foods);
  await readStream(path.join(dir, 'stream.jsonl'), fold.push, { foodIds: foods.map((f) => f.id) });
  const got = fold.result();
  const run = { v: 1, ants: info.ants, tick: info.tick, t0: got.t0, end: got.end, evaporate: info.evaporate, nest: { x: at.nest[0], y: at.nest[1] }, hint: vizHint(info.ants), foods, trips: got.trips, ground: got.ground, stock: got.stock };
  return { run, info, ticks: got.ticks };
}

export function writeColony(dir, colony) {
  fs.writeFileSync(path.join(dir, 'colony.json.gz'), zlib.gzipSync(JSON.stringify(colony.run), { level: 9 }));
}

/** An event as the viz needs it, or null when it is an ant's the sample does not keep. */
export function slimEvent(e, { sample, key }) {
  const ants = [e.from, e.neuron, ...(e.to ?? [])].map((x) => ANT.exec(x ?? '')).filter(Boolean).map((m) => Number(m[1]));
  const keep = (i) => i % sample === 0;
  if (ants.length && !keep(ants[0]) && !ants.some(keep) && e.type !== 'error') return null;
  if (e.type === 'drop' && e.neuron && ANT.test(e.neuron) && !keep(Number(e.neuron.slice(2)))) return null;
  const o = {};
  for (const k of ['type', 't', 'id', 'from']) if (e[k] !== undefined) o[k] = e[k];
  if (e.to) o.to = e.to.filter((x) => !ANT.test(x) || keep(Number(x.slice(2))));
  for (const k of ['neuron', 'reason', 'replyTo', 'cause', 'status', 'place', 'v']) if (e[k] !== undefined) o[k] = e[k];
  const v = e.payload?.type === 'json' ? e.payload.data?.[key] : undefined;
  if (v !== undefined) o.payload = { type: 'json', data: { [key]: v } };
  return o;
}

/**
 * One pass over the stream: the slimmed events to `out` (a stream); how many were written.
 * An ant's answer names the food it MEANT (its rumour of the nest's drum), but the engine's draw
 * sends the trip where the ground says: the answer's forward, the signal whose `cause` is the answer's
 * id, goes to a food. So that a viz reading the key (food) sees where the ant really went, both the
 * answer and its signal say that food, and the one the ant meant is kept as `meant` when it differs.
 * An answer with no signal after it (the draw sent it nowhere) stays as the ant said it.
 */
export async function slimStream(file, out, { sample, key }) {
  let sent = 0;
  const ANTHEAD = /^\{"type":"\w+","t":\d+,"id":"\d+","from":"a-(\d+)"/;
  const pending = new Map(); // an ant's answer id -> its slimmed event, until its signal comes
  const write = (s) => {
    out.write(`${JSON.stringify(s)}\n`);
    sent += 1;
  };
  for await (const l of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (!l) continue;
    const m = ANTHEAD.exec(l);
    if (m && Number(m[1]) % sample && !l.includes('"error"')) continue; // an ant's own: only the sample's are read in full
    const e = JSON.parse(l);
    const s = slimEvent(e, { sample, key });
    if (!s) continue;
    if (s.type === 'answer' && ANT.test(s.from ?? '') && s.payload) {
      pending.set(s.id, s);
      continue;
    }
    const a = s.type === 'signal' && ANT.test(s.from ?? '') ? pending.get(s.cause) : null;
    if (a) {
      pending.delete(s.cause);
      const went = s.to?.[0];
      if (went && !ANT.test(went) && s.payload && a.payload.data[key] !== went) {
        for (const x of [a, s]) {
          x.payload.data.meant = x.payload.data[key];
          x.payload.data[key] = went;
        }
      }
      write(a);
    }
    write(s);
  }
  for (const a of pending.values()) write(a);
  return sent;
}

const med = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];

/**
 * What the engine's tally (SPEC 9.2, one line per neuron and link a window) says of the counted entry `a`:
 * its calls (a tick or a drum reaching an ant, to its answer or its quiet) a second, and their time.
 * The span is the windows that had traffic. The median is of the windows' medians, the max the most.
 */
export function tallyFacts(file) {
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    // Only the tally's own lines: v0.17.0 also writes {type: 'idle', t} when every trace has finished.
    .filter((r) => r.type === 'tally');
  const a = rows.filter((r) => r.neuron === 'a' && r.ms);
  const every = rows[0]?.every;
  if (!a.length || !every) return null;
  const span = new Set(rows.map((r) => r.t)).size * (every / 1000);
  return {
    tally_every_ms: every,
    ant_calls_per_s: Math.round(a.reduce((x, r) => x + (r.ended ?? 0), 0) / span),
    ant_call_ms: { median: med(a.map((r) => r.ms.median)), max: Math.max(...a.map((r) => r.ms.most)), what: "the `a` lines' calls: a tick or a drum reaching an ant, to its answer or quiet (median of each window's median)" },
  };
}

const sec = (ms) => (ms == null ? null : Math.round(ms / 100) / 10);

/** Numbers measured from the run's trips and stock; nothing here is a guess. */
export function factsOf(run, { seed, seconds, tally, engine, events }) {
  const delivered = run.trips.filter((t) => t[5]);
  const first = (pred) => run.trips.filter(pred).reduce((m, t) => Math.min(m, t[3]), Infinity);
  const when = (v) => (Number.isFinite(v) ? sec(v - run.t0) : null);
  const idx = (id) => run.foods.findIndex((f) => f.id === id);
  const dry = (id) => {
    const i = idx(id);
    const s = run.stock[i].find((x) => x[1] <= 0);
    return s ? sec(s[0] - run.t0) : null;
  };
  const drops = run.foods.map((f, i) => ({ f, i })).filter(({ f }) => f.id.startsWith('drop-'));
  return {
    ants: run.ants,
    seed,
    seconds_set: seconds,
    duration_s: sec(run.end - run.t0),
    deliveries: delivered.length,
    trips: run.trips.length,
    wasted_trips: run.trips.length - delivered.length,
    berries_dry_s: dry('berries'),
    honeydew_appears_s: sec(run.foods[idx('honeydew')]?.appears_ms),
    honeydew_found_s: when(first((t) => t[1] === idx('honeydew') && t[5])),
    drops_found: drops.filter(({ i }) => run.trips.some((t) => t[1] === i && t[5])).length,
    drops_drawn: drops.length,
    drops: drops.map(({ f, i }) => ({ id: f.id, appears_s: sec(f.appears_ms), found_s: when(first((t) => t[1] === i && t[5])), deliveries: delivered.filter((t) => t[1] === i).length })),
    ...tally,
    events,
    engine,
  };
}

/** runs/colony/ (a finished run) to runs/colony-export/<name>/. Returns the files' sizes in bytes and the facts. */
export async function exportRun(name, { dir = path.join(RUNS, 'colony'), sample, say = () => {} } = {}) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`--export <name>: letters, digits, - and _ only, not '${name}'`);
  const to = path.join(RUNS, 'colony-export', name);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const colony = await colonyFromStream(dir);
  const { run, info } = colony;
  const hint = vizHint(info.ants);
  const k = Math.max(1, Math.round(Number(sample ?? hint.sample)));
  writeColony(to, colony);

  say(`exporting ${name}: network ...`);
  const net = await describe(path.join(dir, 'colony.network.json'));
  delete net.file; // a path on this machine
  fs.writeFileSync(path.join(to, 'network.json'), JSON.stringify(net));

  say(`exporting ${name}: events (one ant in ${k}) ...`);
  const gz = zlib.createGzip({ level: 9 });
  const sink = fs.createWriteStream(path.join(to, 'events.jsonl.gz'));
  gz.pipe(sink);
  const done = new Promise((r) => sink.on('finish', r));
  const events = await slimStream(path.join(dir, 'stream.jsonl'), gz, { sample: k, key: hint.key });
  gz.end();
  await done;

  fs.writeFileSync(path.join(to, 'hint.json'), JSON.stringify({ ...hint, sample: k, title: info.title, args: info.args, ants: info.ants }, null, 2));
  const tallyFile = path.join(dir, 'tally.jsonl');
  const haveTally = fs.existsSync(tallyFile);
  if (haveTally) fs.writeFileSync(path.join(to, 'tally.jsonl.gz'), zlib.gzipSync(fs.readFileSync(tallyFile), { level: 9 }));
  const facts = factsOf(run, { seed: info.seed, seconds: info.seconds, tally: haveTally ? tallyFacts(tallyFile) : null, engine: engineVersion(), events });
  fs.writeFileSync(path.join(to, 'facts.json'), JSON.stringify(facts, null, 2));
  fs.copyFileSync(path.join(HERE, 'viewer.js'), path.join(to, 'viewer.js'));
  fs.writeFileSync(path.join(to, 'player.html'), page('<script src="viewer.js"></script>', info.title));

  const sizes = Object.fromEntries(fs.readdirSync(to).map((f) => [f, fs.statSync(path.join(to, f)).size]));
  return { dir: to, sizes, facts, trips: run.trips.length };
}

/**
 * An export made before the player or the viz hint changed, brought up to date without the run
 * it came from (runs/colony/ holds only the last one): player.html and viewer.js are written again,
 * and hint.json gets vizHint's fields again, keeping its `sample`, title and args (what the run's
 * events were exported with). Everything else in the folder is left as it was.
 */
export function refreshExport(name) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`--export-refresh <name>: letters, digits, - and _ only, not '${name}'`);
  const to = path.join(RUNS, 'colony-export', name);
  const hintFile = path.join(to, 'hint.json');
  if (!fs.existsSync(hintFile)) throw new Error(`no export '${name}' in ${path.join(RUNS, 'colony-export')}`);
  const old = JSON.parse(fs.readFileSync(hintFile, 'utf8'));
  const n = Number(old.ants) || Number(/\d+/.exec(old.title)?.[0]);
  fs.writeFileSync(hintFile, JSON.stringify({ ...old, ...vizHint(n), sample: old.sample }, null, 2));
  fs.copyFileSync(path.join(HERE, 'viewer.js'), path.join(to, 'viewer.js'));
  fs.writeFileSync(path.join(to, 'player.html'), page('<script src="viewer.js"></script>', old.title));
  return { dir: to, sizes: Object.fromEntries(fs.readdirSync(to).map((f) => [f, fs.statSync(path.join(to, f)).size])) };
}
