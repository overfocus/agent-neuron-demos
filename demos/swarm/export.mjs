// Export a swarm run for a host page (agent-neuron-site's viz pane): a folder
// that holds no engine and no demo code, only what is needed to show the run.
//
//   npm run demo swarm -- --drones 1233 --program "sphere,helix,text=KFTCDA.COM@orbit,land" --export kftcda
//   npm run demo swarm -- --export-only kftcda       the last run (runs/swarm/), exported again
//   npm run demo swarm -- --export-refresh kftcda   an export again without its run: only player.html, viewer.js and
//                           hint.json's viz fields (vizHint) are rewritten; frames, events, tally and facts stay
//   (also --export-fps <n> frames a second, default 10; --export-sample <k> one drone in k's traffic)
//
// writes runs/swarm-export/<name>/:
//   player.html       a small shell: loads ./viewer.js, which loads ?frames= (default ./frames.json.gz)
//   viewer.js         the player (copied)
//   frames.json.gz    {n, tick, t0, delta, frames}: the player's RUN, thinned to --export-fps (a
//                     frame is never made up: the source's own rate, 5 a second at the default
//                     tick, is the most there is), positions and attitude (to 8 mrad) stored apart,
//                     each as the change from the frame before, so that they compress
//   network.json      the network as the engine describes it (describe_network over MCP), each
//                     copy of the counted drone entry `d` named, with copyOf
//   events.jsonl.gz   the stream's events, slimmed (below)
//   hint.json         vizHint(drones), title, program, args
//   tally.jsonl.gz    the engine's tally of the run (SPEC 9.2, agent-neuron v0.15.0 or later), as written
//   facts.json        numbers measured from the run (only those that were)
//
// events: every event that is not a drone's, and the drone events of one drone in k (k: the
// viz hint's sample unless --export-sample), each as {type, t, id, from, to, neuron, reason,
// replyTo, cause, status} and, of its payload, only the field the hint's key names (shape).
// A drone's `to` list keeps the other neurons and the drones in the sample. Errors and drops are
// kept whatever drone they name.
//
// t is the run's clock in ms, the same axis as the stream's t: frame k is at t0 + k * tick.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ENGINE, RUNS } from '../../lib/engine.mjs';
import { page, vizHint } from './demo.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DRONE = /^d-(\d+)$/;

/** The attitude's unit in the export: 8 milliradians (0.46 degrees). Finer is mostly noise, and the largest part of the file. */
export const Q = 8;

/**
 * A frame line as the player keeps it (viewer.js, swarmUnpack): positions and attitude apart (they
 * compress far better so), each as the change from `prev`, the frame before's {p, a}; the attitude in units of Q.
 */
export function slimFrame(f, prev) {
  const raw = Buffer.from(f.pos, 'base64'); // a pooled slice: copy the exact bytes
  const all = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const n = all.length / 6;
  const now = { p: new Int16Array(3 * n), a: new Int16Array(3 * n) };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 3; j++) {
      now.p[3 * i + j] = all[6 * i + j];
      now.a[3 * i + j] = Math.round(all[6 * i + 3 + j] / Q);
    }
  const diff = (x, y) => Buffer.from(x.map((v, i) => (y ? v - y[i] : v)).buffer).toString('base64'); // Int16 wraps, as the player adds it back
  const r2 = (x) => (x == null ? x : Math.round(x * 100) / 100);
  return {
    now,
    frame: {
      t: f.t,
      formation: f.formation,
      settled: Math.round(f.settled * 1000) / 1000,
      minSep: r2(f.minSep),
      reports: f.reports,
      pos: diff(now.p, prev?.p),
      att: diff(now.a, prev?.a),
      ...(f.col && { col: f.col }),
      ...(f.cam && { cam: { eye: f.cam.eye.map(r2), look: f.cam.look.map(r2), fov: f.cam.fov } }),
    },
  };
}

/** The frames file's run: every `stride`-th frame (a colour change on one dropped goes to the next kept). */
export function framesFile(lines, { drones, tick, fps }) {
  const stride = Math.max(1, Math.round(1000 / tick / fps));
  const out = [];
  let prev = null;
  let col = null;
  lines.forEach((f, k) => {
    if (f.col) col = f.col;
    if (k % stride) return;
    const { now, frame } = slimFrame({ ...f, ...(col && { col }) }, prev);
    col = null;
    prev = now;
    out.push(frame);
  });
  return { n: drones, tick: tick * stride, t0: lines[0].t * tick, delta: true, q: Q, frames: out };
}

/** The network as the engine describes it: describe_network over MCP (`neuron-engine mcp`). */
export function describe(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(ENGINE, ['mcp'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => (child.kill(), reject(new Error('describe_network: no answer in 60 s'))), 60000);
    const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    readline.createInterface({ input: child.stdout }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.id === 1) send({ method: 'notifications/initialized' }), send({ id: 2, method: 'tools/call', params: { name: 'describe_network', arguments: { file: path.resolve(file) } } });
      if (m.id !== 2) return;
      clearTimeout(timer);
      child.kill();
      const body = JSON.parse(m.result?.content?.[0]?.text ?? 'null');
      if (m.result?.isError || !body?.ok) reject(new Error(`describe_network: ${JSON.stringify(body ?? m.error)}`));
      else resolve(body.network);
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'swarm-export', version: '0' } } });
  });
}

/** An event as the viz needs it, or null when it is a drone's the sample does not keep. */
export function slimEvent(e, { sample, key }) {
  const drones = [e.from, e.neuron, ...(e.to ?? [])].map((x) => DRONE.exec(x ?? '')).filter(Boolean).map((m) => Number(m[1]));
  const keep = (i) => i % sample === 0;
  if (drones.length && !keep(drones[0]) && !drones.some(keep) && e.type !== 'error' && e.type !== 'drop') return null;
  const o = {};
  for (const k of ['type', 't', 'id', 'from']) if (e[k] !== undefined) o[k] = e[k];
  if (e.to) o.to = e.to.filter((x) => !DRONE.test(x) || keep(Number(x.slice(2))));
  for (const k of ['neuron', 'reason', 'replyTo', 'cause', 'status']) if (e[k] !== undefined) o[k] = e[k];
  const v = e.payload?.type === 'json' ? e.payload.data?.[key] : undefined;
  if (v !== undefined) o.payload = { type: 'json', data: { [key]: v } };
  return o;
}

/** One pass over the stream: the slimmed events to `out` (a stream), and the world's calls. */
export async function readStream(file, out, { sample, key }) {
  let worldCalls = 0;
  let sent = 0;
  const HEAD = /^\{"type":"(\w+)","t":(\d+),"id":"(\d+)","from":"d-(\d+)"/;
  for await (const l of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (!l) continue;
    const m = HEAD.exec(l);
    let e = null;
    if (m) {
      // A drone's own: only the sample's events (and errors, drops) are read in full.
      if (Number(m[4]) % sample && !l.includes('"error"') && !l.includes('"late"')) continue;
    }
    e = JSON.parse(l);
    if (e.type === 'quiet' && e.from === 'world') worldCalls += 1;
    const s = slimEvent(e, { sample, key });
    if (s) {
      out.write(`${JSON.stringify(s)}\n`);
      sent += 1;
    }
  }
  return { worldCalls, events: sent };
}

const med = (a) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)];

/**
 * What the engine's tally (SPEC 9.2, one line per neuron and link a window) says: the counted
 * entry `d`'s calls (a tick reaching a drone, to its answer) and the world's quiet answers, a second.
 * The span is the windows that had traffic. The median is of the windows' medians, the max the most.
 */
export function tallyFacts(file) {
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    // Only the tally's own lines: v0.17.0 also writes {type: 'idle', t} when every trace has finished.
    .filter((r) => r.type === 'tally');
  const d = rows.filter((r) => r.neuron === 'd' && r.ms);
  const world = rows.filter((r) => r.neuron === 'world');
  const every = rows[0]?.every;
  if (!d.length || !every) return null;
  const span = new Set(rows.map((r) => r.t)).size * (every / 1000);
  const sum = (a, f) => a.reduce((x, r) => x + (f(r) ?? 0), 0);
  return {
    tally_every_ms: every,
    drone_calls_per_s: Math.round(sum(d, (r) => r.ended) / span),
    drone_call_ms: { median: med(d.map((r) => r.ms.median)), max: Math.max(...d.map((r) => r.ms.most)), what: "the `d` lines' calls: a tick reaching a drone, to its answer (median of each window's median)" },
    world_calls_per_s: Math.round((sum(world, (r) => r.events?.quiet) / span) * 10) / 10,
  };
}

/** Numbers measured from the frames and the stream; nothing here is a guess. */
export function factsOf(frames, { drones, tick, show, dropped, stream, tally, engine }) {
  const last = frames.at(-1);
  const span = (last.ms - frames[0].ms) / 1000;
  const sepMin = frames.reduce((m, f) => (f.minSep !== null && f.minSep < m ? f.minSep : m), Infinity);
  const late = frames.reduce((a, f) => a + (f.late ?? 0), 0) + dropped;
  const total = frames.reduce((a, f) => a + f.reports + (f.late ?? 0), 0) + dropped;
  return {
    drones,
    duration_s: Math.round(((last.t * tick) / 1000) * 10) / 10,
    ticks_per_s: Math.round(((frames.length - 1) / span) * 100) / 100,
    formations: show.map((f) => f.name),
    ...(Number.isFinite(sepMin) && { closest_pass_m: Math.round(sepMin * 100) / 100 }),
    reports_total: total,
    reports_late: late,
    world_calls: stream.worldCalls,
    ...tally,
    engine,
  };
}

/** `neuron-engine --version`: "0.14.0 (2bfbe69)". */
export function engineVersion() {
  const w = spawnSync(ENGINE, ['--version'], { encoding: 'utf8' }).stdout.trim().split(' ');
  return w.length === 3 ? `${w[1]} (${w[2].slice(0, 7)})` : w.join(' ');
}

/**
 * runs/swarm/ (a finished run: frames.jsonl, stream.jsonl, run.json) to runs/swarm-export/<name>/.
 * Returns the files' sizes in bytes and the facts.
 */
export async function exportRun(name, { dir = path.join(RUNS, 'swarm'), fps = 10, sample, say = () => {} } = {}) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`--export <name>: letters, digits, - and _ only, not '${name}'`);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
  const to = path.join(RUNS, 'swarm-export', name);
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const lines = fs.readFileSync(path.join(dir, 'frames.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (!lines.length) throw new Error('the run has no frames');
  const hint = vizHint(info.drones);
  const k = Math.max(1, Math.round(Number(sample ?? hint.sample)));

  const file = framesFile(lines, { drones: info.drones, tick: info.tick, fps });
  fs.writeFileSync(path.join(to, 'frames.json.gz'), zlib.gzipSync(JSON.stringify(file), { level: 9 }));

  say(`exporting ${name}: network ...`);
  const net = await describe(path.join(dir, 'swarm.network.json'));
  delete net.file; // a path on this machine
  fs.writeFileSync(path.join(to, 'network.json'), JSON.stringify(net));

  say(`exporting ${name}: events (one drone in ${k}) ...`);
  const gz = zlib.createGzip({ level: 9 });
  const sink = fs.createWriteStream(path.join(to, 'events.jsonl.gz'));
  gz.pipe(sink);
  const done = new Promise((r) => sink.on('finish', r));
  const stream = await readStream(path.join(dir, 'stream.jsonl'), gz, { sample: k, key: hint.key });
  gz.end();
  await done;

  fs.writeFileSync(path.join(to, 'hint.json'), JSON.stringify({ ...hint, sample: k, title: info.title, program: info.program, args: info.args }, null, 2));
  const tallyFile = path.join(dir, 'tally.jsonl');
  const haveTally = fs.existsSync(tallyFile);
  if (haveTally) fs.writeFileSync(path.join(to, 'tally.jsonl.gz'), zlib.gzipSync(fs.readFileSync(tallyFile), { level: 9 }));
  const facts = factsOf(lines, { drones: info.drones, tick: info.tick, show: info.show, dropped: info.dropped, stream, tally: haveTally ? tallyFacts(tallyFile) : null, engine: engineVersion() });
  facts.events = stream.events;
  fs.writeFileSync(path.join(to, 'facts.json'), JSON.stringify(facts, null, 2));
  fs.copyFileSync(path.join(HERE, 'viewer.js'), path.join(to, 'viewer.js'));
  fs.writeFileSync(path.join(to, 'player.html'), page('<script src="viewer.js"></script>', info.title));

  const sizes = Object.fromEntries(fs.readdirSync(to).map((f) => [f, fs.statSync(path.join(to, f)).size]));
  return { dir: to, sizes, facts, frames: file.frames.length };
}

/**
 * An export made before the player or the viz hint changed, brought up to date without the run
 * it came from (runs/swarm/ holds only the last one): player.html and viewer.js are written again,
 * and hint.json gets vizHint's fields again, keeping its `sample`, title, program and args (what
 * the run's events were exported with). Everything else in the folder is left as it was.
 */
export function refreshExport(name) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`--export-refresh <name>: letters, digits, - and _ only, not '${name}'`);
  const to = path.join(RUNS, 'swarm-export', name);
  const hintFile = path.join(to, 'hint.json');
  if (!fs.existsSync(hintFile)) throw new Error(`no export '${name}' in ${path.join(RUNS, 'swarm-export')}`);
  const old = JSON.parse(fs.readFileSync(hintFile, 'utf8'));
  const n = Number(old.args?.[old.args.indexOf('--drones') + 1]) || Number(/\d+/.exec(old.title)?.[0]);
  fs.writeFileSync(hintFile, JSON.stringify({ ...old, ...vizHint(n), sample: old.sample }, null, 2));
  fs.copyFileSync(path.join(HERE, 'viewer.js'), path.join(to, 'viewer.js'));
  fs.writeFileSync(path.join(to, 'player.html'), page('<script src="viewer.js"></script>', old.title));
  return { dir: to, sizes: Object.fromEntries(fs.readdirSync(to).map((f) => [f, fs.statSync(path.join(to, f)).size])) };
}
