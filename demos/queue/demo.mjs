// A large priority queue: priority can be set, and it grows with age.
//
//   npm run demo queue                              10,000 jobs, three ways, then the growth sweep
//   npm run demo queue -- --jobs 30000 --workers 32
//   npm run demo queue -- --growth 2                points of priority gained per second waited
//   npm run demo queue -- --no-sweep
//   npm run demo queue -- --sweep-only              no engine: the same queue on a virtual clock
//   npm run demo queue -- --scale 1000,10000,50000  every job at once, no work: what the queue costs
//
// More work arrives than the workers can do, for a while; then it stops and the
// backlog drains. The same jobs go through three queues:
//
//   arrival   the order they came in: fair, and an urgent job waits like any other
//   strict    the highest priority first: low jobs wait until nothing else is left
//   aging     priority + growth x seconds waited: urgent jobs still go ahead, but
//             only of jobs that have not waited long
//
// With aging, a job is never overtaken by one that arrived more than
// (difference in priority / growth) seconds after it. While jobs wait, some are
// escalated: their priority is set again, and they keep their age.
//
// The engine itself queues in order of arrival only (`maxInflight`, SPEC 2.4), so
// the priority queue is a neuron: neurons/queue.mjs holds a call open for each
// waiting job and answers them in its own order. What that costs:
//
//   - an open call lasts a week at most (`timeout`, SPEC 2.4), so no job can wait longer. The queue
//     has a `silence` of 30 seconds, so a hung queue is still found soon;
//   - the backlog is in one process: if it dies, every waiting job fails (SPEC 3.2);
//   - a worker that failed would send no "done" (a failure forwards nothing, SPEC 6.1)
//     and would get no more jobs. These workers do not fail; the `mosan` demo shows
//     how a neuron can hear of failures (`gather` and an echo).
//
// How each could be addressed is in the README, "The queue's limits".
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { payloadData, startRun } from '../../lib/run.mjs';
import { createQueue } from './queue.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const N = (f) => path.join(HERE, 'neurons', f);
export const MODES = ['arrival', 'strict', 'aging'];
/** The kinds of job: a priority, and how much of the work is of this kind. */
export const KINDS = { urgent: { priority: 9, share: 0.1 }, normal: { priority: 5, share: 0.5 }, low: { priority: 1, share: 0.4 } };
const MEAN_MS = 8;

export const meta = {
  name: 'queue',
  title: 'A large priority queue: priority can be set, and grows with age',
  about: 'The same overload through three queues: order of arrival, strict priority, and priority that grows while a job waits.',
  variants: ['--jobs <n>', '--workers <n>', '--load <x>', '--growth <points per second>', '--mode <arrival|strict|aging>', '--seed <n>', '--seeds <n>', '--no-sweep', '--sweep-only', '--scale <n,n,...>'],
};

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const growthOf = (mode, o) => ({ arrival: Infinity, strict: 0, aging: o.growth })[mode];

/** The jobs, and the changes of priority: one low job in twenty is escalated to urgent 300 ms after it came. */
export function workload(o) {
  const draw = mulberry32(o.seed);
  const perMs = (o.workers / MEAN_MS) * o.load;
  const jobs = Array.from({ length: o.jobs }, (_, i) => {
    let r = draw();
    const kind = Object.keys(KINDS).find((k) => (r -= KINDS[k].share) < 0) ?? 'low';
    return { at: Math.floor(i / perMs), id: `j${i}`, kind, priority: KINDS[kind].priority, ms: MEAN_MS - 4 + Math.floor(draw() * 9) };
  });
  const changes = jobs.filter((j) => j.kind === 'low' && draw() < 0.05).map((j) => ({ at: j.at + 300, set: j.id, priority: KINDS.urgent.priority }));
  return { jobs, changes };
}

export function network(mode, o) {
  return {
    version: '0.16',
    name: `queue-${mode}`,
    description: 'Jobs wait in one neuron, which picks the next one for each free worker.',
    neurons: [
      { id: 'jobs', description: 'Where jobs arrive.', source: true },
      { id: 'changes', description: 'Sets the priority of a job that is already waiting.', source: true },
      { id: 'queue', description: 'Holds every waiting job and picks the next.', serve: ['node', N('queue.mjs'), String(growthOf(mode, o)), String(o.workers)], timeout: 604800000, silence: 30000, maxHops: 4 },
      { id: 'w', neuron: 'worker.neuron.json', count: o.workers },
    ],
    links: [
      { from: 'jobs', to: 'queue' },
      { from: 'changes', to: 'queue' },
      { from: 'queue', to: 'w', group: true },
      { from: 'w', to: 'queue', group: true },
    ],
  };
}

const workerFile = (o) => ({
  version: '0.15',
  description: 'A worker: does one job at a time and says when it is done. One program holds them all.',
  serve: ['node', N('worker.mjs'), String(o.workers)],
  share: true,
});

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);

/** How long each kind waited, in ms. An escalated job is a kind of its own. */
export function waits(started, escalated) {
  const by = Object.fromEntries([...Object.keys(KINDS), 'escalated'].map((k) => [k, []]));
  for (const s of started) by[escalated.has(s.id) ? 'escalated' : s.kind].push(s.started - s.arrived);
  return Object.fromEntries(
    Object.entries(by).map(([k, xs]) => {
      xs.sort((a, b) => a - b);
      return [k, { n: xs.length, p50: quantile(xs, 0.5), p95: quantile(xs, 0.95), max: xs.at(-1) ?? 0 }];
    }),
  );
}

/**
 * Checks a run without trusting the queue's heap: goes through what it did in
 * order and, each time a job was taken, scores every waiting job from scratch.
 * Returns how many times a job with a higher score was left waiting.
 */
export function audit(started, changes, growth) {
  const steps = [];
  for (const s of started) {
    steps[s.added] = { add: s };
    steps[s.taken] = { take: s };
  }
  for (const c of changes) steps[c.step] = { change: c };
  const waiting = new Map();
  let wrong = 0;
  let peak = 0;
  for (const s of steps) {
    if (!s) throw new Error('a step is missing from the trace');
    if (s.add) waiting.set(s.add.id, { at: s.add.arrived, priority: s.add.given });
    else if (s.change) {
      const w = waiting.get(s.change.set);
      if (Boolean(w) !== s.change.applied) wrong += 1;
      if (w) w.priority = s.change.priority;
    } else {
      const now = s.take.started;
      const score = (w) => (growth === Infinity ? now - w.at : w.priority + (growth * (now - w.at)) / 1000);
      const mine = score(waiting.get(s.take.id));
      for (const w of waiting.values()) {
        if (score(w) > mine + 1e-6) {
          wrong += 1;
          break;
        }
      }
      waiting.delete(s.take.id);
    }
    peak = Math.max(peak, waiting.size);
  }
  return { wrong, peak };
}

/** The same queue and jobs with no engine, on a virtual clock. */
export function simulate(growth, o) {
  const { jobs, changes } = workload(o);
  const queue = createQueue(growth);
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const inputs = [...jobs, ...changes].sort((a, b) => a.at - b.at);
  const free = Array(o.workers).fill(0); // when each worker is free, soonest first
  const started = [];
  const escalated = new Set();
  let next = 0;
  const takeIn = (until) => {
    for (; next < inputs.length && inputs[next].at <= until; next++) {
      const x = inputs[next];
      if (x.set === undefined) queue.add(x.id, x.priority, x.at);
      else if (queue.set(x.set, x.priority)) escalated.add(x.set);
    }
  };
  while (started.length < jobs.length) {
    let now = free.shift();
    takeIn(now);
    while (!queue.size) {
      now = inputs[next].at;
      takeIn(now);
    }
    const t = queue.take();
    const job = byId.get(t.id);
    started.push({ ...job, arrived: t.at, started: now });
    const end = now + job.ms;
    const i = free.findIndex((f) => f > end);
    free.splice(i < 0 ? free.length : i, 0, end);
  }
  return waits(started, escalated);
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

function writeRun(dir, mode, o, { jobs, changes }) {
  const file = path.join(dir, `queue-${mode}.network.json`);
  fs.writeFileSync(file, JSON.stringify(network(mode, o), null, 2));
  fs.writeFileSync(path.join(dir, 'worker.neuron.json'), JSON.stringify(workerFile(o), null, 2));
  const inputs = path.join(dir, 'inputs.jsonl');
  const lines = [...jobs.map(({ at, ...payload }) => ({ at, source: 'jobs', payload })), ...changes.map(({ at, ...payload }) => ({ at, source: 'changes', payload }))].sort((a, b) => a.at - b.at);
  fs.writeFileSync(inputs, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return { file, inputs };
}

/** What the queue and the workers answered, read from the stream line by line: a large run's trace is too big for one string. */
async function readRun(stream) {
  const started = [];
  const changes = [];
  const done = new Set();
  let failures = 0;
  let twice = 0;
  for await (const line of readline.createInterface({ input: fs.createReadStream(stream) })) {
    if (line.startsWith('{"type":"signal"')) continue;
    const e = JSON.parse(line);
    if (e.type === 'error' || e.type === 'drop') failures += 1;
    if (e.type !== 'answer') continue;
    const p = payloadData(e);
    if (p.done !== undefined) {
      if (done.has(p.done)) twice += 1;
      done.add(p.done);
    } else if (p.set !== undefined) changes.push(p);
    else started.push(p);
  }
  return { started, changes, done: done.size, twice, failures };
}

async function runMode(mode, o, say) {
  const dir = runDir(`queue-${mode}`);
  const load = workload(o);
  const { file, inputs } = writeRun(dir, mode, o, load);
  say(`${mode}: ${o.jobs} jobs, ${o.workers} workers ...`);
  const run = startRun({ name: 'queue', title: `queue, ${mode}`, dir, network: file, inputs, tail: false });
  const { code } = await run.done;
  const r = await readRun(run.files.stream);
  const escalated = new Set(r.changes.filter((c) => c.applied).map((c) => c.set));
  return {
    mode,
    code,
    done: r.done,
    twice: r.twice,
    failures: r.failures,
    changes: r.changes.length,
    escalated: escalated.size,
    seconds: (Math.max(...r.started.map((s) => s.started)) - Math.min(...r.started.map((s) => s.arrived))) / 1000,
    waits: waits(r.started, escalated),
    ...audit(r.started, r.changes, growthOf(mode, o)),
  };
}

/** Every job at once and no work to do: what is left is the cost of the queue and the engine. */
async function scale(n, o) {
  const dir = runDir('queue-scale');
  const load = workload({ ...o, jobs: n });
  const jobs = load.jobs.map((j) => ({ ...j, at: 0, ms: 0 }));
  const { file, inputs } = writeRun(dir, 'aging', o, { jobs, changes: [] });
  const run = startRun({ name: 'queue', title: `queue, ${n} at once`, dir, network: file, inputs, tail: false });
  let memory = 0;
  const watch = setInterval(() => {
    try {
      memory = Math.max(memory, Number(execFileSync('ps', ['-o', 'rss=', '-p', String(run.child.pid)], { encoding: 'utf8' })) / 1024);
    } catch {
      // the engine has just ended
    }
  }, 200);
  const { code } = await run.done;
  clearInterval(watch);
  const r = await readRun(run.files.stream);
  const seconds = (Math.max(...r.started.map((s) => s.started)) - Math.min(...r.started.map((s) => s.arrived))) / 1000;
  let deepest = 0;
  const steps = [];
  for (const s of r.started) {
    steps[s.added] = 1;
    steps[s.taken] = -1;
  }
  steps.reduce((d, s) => ((deepest = Math.max(deepest, d + s)), d + s), 0);
  return { jobs: n, code, done: r.done, failures: r.failures, seconds, perSecond: n / seconds, deepest, memory };
}

const secs = (ms) => `${(ms / 1000).toFixed(2)} s`;

export async function main({ say = console.log, flags = [] } = {}) {
  const o = {
    jobs: Number(flag(flags, 'jobs', 10000)),
    workers: Number(flag(flags, 'workers', 16)),
    load: Number(flag(flags, 'load', 1.8)),
    growth: Number(flag(flags, 'growth', 4)),
    seed: Number(flag(flags, 'seed', 7)),
  };
  const sizes = flag(flags, 'scale', null);
  if (sizes) {
    const rows = [];
    say('Every job at once, no work to do.\n');
    say(`${'jobs'.padStart(9)}${'done'.padStart(9)}${'failed'.padStart(8)}${'most waiting'.padStart(14)}${'seconds'.padStart(9)}${'jobs a second'.padStart(15)}${'engine memory'.padStart(15)}`);
    for (const n of sizes.split(',').map(Number)) {
      const r = await scale(n, o);
      rows.push(r);
      say(`${String(n).padStart(9)}${String(r.done).padStart(9)}${String(r.failures).padStart(8)}${String(r.deepest).padStart(14)}${r.seconds.toFixed(1).padStart(9)}${String(Math.round(r.perSecond)).padStart(15)}${`${Math.round(r.memory)} MB`.padStart(15)}`);
    }
    return { code: rows.some((r) => r.code !== 0 || r.done !== r.jobs) ? 1 : 0, options: o, scale: rows };
  }

  const only = flag(flags, 'mode', null);
  const modes = only ? [only] : MODES;
  const results = {};
  if (!flags.includes('--sweep-only')) {
    // One after another: the waits are measured in real time, and should not share the machine.
    for (const m of modes) results[m] = await runMode(m, o, say);
    say(`\n${''.padEnd(36)}${modes.map((m) => m.padStart(10)).join('')}`);
    const row = (label, f) => say(`${label.padEnd(36)}${modes.map((m) => String(f(results[m])).padStart(10)).join('')}`);
    row('jobs done', (r) => r.done);
    row('most jobs waiting at once', (r) => r.peak);
    for (const k of Object.keys(KINDS)) {
      row(`${k}: usual wait (half are under)`, (r) => secs(r.waits[k].p50));
      row(`${k}: longest wait`, (r) => secs(r.waits[k].max));
    }
    row('escalated: usual wait, from arrival', (r) => secs(r.waits.escalated.p50));
    row('seconds, start to finish', (r) => r.seconds.toFixed(1));
    row('wrong picks', (r) => r.wrong);
    say('(a wrong pick is a job started while one with a higher score waited, scored again from the trace)');
  }

  let sweep = null;
  if (!flags.includes('--no-sweep')) {
    const seeds = Number(flag(flags, 'seeds', 20));
    sweep = [0, 1, 2, 4, 8, 16, 32, Infinity].map((growth) => {
      const runs = Array.from({ length: seeds }, (_, i) => simulate(growth, { ...o, seed: i + 1 }));
      const m = (k, f) => mean(runs.map((r) => r[k][f]));
      return { growth, urgent: m('urgent', 'p95'), normal: m('normal', 'p95'), low: m('low', 'max'), escalated: m('escalated', 'p50') };
    });
    say(`\nHow fast should priority grow? The same queue on a virtual clock, ${seeds} seeds each.\n`);
    say(`${'points a second'.padEnd(20)}${'urgent, 95% under'.padStart(20)}${'normal, 95% under'.padStart(20)}${'low, longest'.padStart(15)}`);
    const name = (g) => (g === 0 ? '0 (strict)' : g === Infinity ? 'arrival' : String(g));
    for (const s of sweep) say(`${name(s.growth).padEnd(20)}${secs(s.urgent).padStart(20)}${secs(s.normal).padStart(20)}${secs(s.low).padStart(15)}`);
  }
  const bad = Object.values(results).some((r) => r.code !== 0 || r.done !== o.jobs || r.wrong || r.failures);
  return { ...results, code: bad ? 1 : 0, options: o, sweep };
}
