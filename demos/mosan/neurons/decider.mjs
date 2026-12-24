// The decider: one serve process that owns the memory. A round asks it for the
// next try; what comes back teaches it. A trial that failed sends it nothing.
//
// With `gather` and the echo neuron it still learns of the failure: the gather
// closes when both the try's calls have ended, so a call that brings the echo
// and no trial is a try that failed, and the echo says which.
//
//   node decider.mjs <seed> <rule> <patience ms> <limit ms>
import readline from 'node:readline';
import { createMemory } from '../memory.mjs';
import { CRASH_MINUTES, HUNG_MINUTES } from '../world.mjs';

const [seed, rule, patience, limit] = process.argv.slice(2);
const memory = createMemory({ seed: Number(seed), rule, patience: Number(patience) });
const sentAt = new Map();
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

/** One gathered call: the trial's own report, or the failure its absence means. */
function gathered({ inputs, from }) {
  const at = from.indexOf('trial');
  if (at >= 0) return inputs[at];
  const { trial, action } = inputs[from.indexOf('echo')];
  // Nothing says how it failed; the time it took tells a hang from a crash.
  const hang = performance.now() - sentAt.get(trial) >= Number(limit);
  return { trial, action, end: hang ? 'hang' : 'crash', gain: 0, minutes: hang ? HUNG_MINUTES : CRASH_MINUTES };
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'hello') return send({ v: 1, type: 'ready' });
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  if (m.payload.round !== undefined) {
    const now = performance.now();
    sentAt.set(m.payload.round, now);
    return send({ type: 'answer', re: m.re, payload: memory.choose(m.payload.round, now) });
  }
  memory.hear(m.from ? gathered(m) : m.payload);
  send({ type: 'quiet', re: m.re });
});
