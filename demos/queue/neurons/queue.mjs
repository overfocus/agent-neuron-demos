// The queue: one serve process that holds every waiting job.
//
//   node queue.mjs <growth per second | Infinity> <workers>
//
// A job that waits is a call left open. When a worker is free the queue answers
// the call of the job that is next, naming that worker in `to`, whatever order the
// calls came in. So each job keeps its own trace from arrival to done.
//
// The engine starts no call beyond `maxInflight`, and a worker's "done" is a call
// too: if waiting jobs could take every place, no "done" would get in and the queue
// would stop for good. So it asks for far more places than there can be jobs.
import readline from 'node:readline';
import { createQueue } from '../queue.mjs';

const PLACES = 10_000_000;
const [growth, workers] = process.argv.slice(2).map(Number);
const queue = createQueue(growth);
const open = new Map(); // job id -> its call
const jobOf = new Map(); // call -> job id
const idle = Array.from({ length: workers }, (_, i) => `w-${i}`);
let step = 0; // what the queue did, in order: a run is checked against it
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

function startNext() {
  while (idle.length && queue.size) {
    const next = queue.take();
    const { re, job, added } = open.get(next.id);
    open.delete(next.id);
    jobOf.delete(re);
    const now = performance.now();
    send({ type: 'answer', re, to: [idle.shift()], payload: { ...job, priority: next.priority, given: job.priority, arrived: next.at, started: now, added, taken: step++ } });
  }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'hello') return send({ v: 1, type: 'ready', maxInflight: PLACES });
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') {
    // The job was withdrawn while it waited.
    const id = jobOf.get(m.re);
    if (id !== undefined) {
      queue.remove(id);
      open.delete(id);
      jobOf.delete(m.re);
    }
    return send({ type: 'quiet', re: m.re });
  }
  if (m.type !== 'signal') return;
  const p = m.payload;
  if (p.done !== undefined) {
    idle.push(p.worker);
    send({ type: 'quiet', re: m.re });
  } else if (p.set !== undefined) {
    // `to: []`: the change is in the trace and goes no further.
    const applied = queue.set(p.set, p.priority);
    send({ type: 'answer', re: m.re, to: [], payload: { set: p.set, priority: p.priority, applied, at: performance.now(), step: step++ } });
  } else {
    queue.add(p.id, p.priority, performance.now());
    open.set(p.id, { re: m.re, job: p, added: step++ });
    jobOf.set(m.re, p.id);
  }
  startNext();
});
