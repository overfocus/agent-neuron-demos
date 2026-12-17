// The drones as one shared serve program (SPEC 2.10, level 1), the other way to
// run what drone.mjs's radio serves over http: every drone of the process is a
// neuron `d-<i>` of the network, each signal line says which in `as`, and the
// program keeps each drone's own memory by it (the same `stepper` the radio
// uses, so a drone flies the same either way). It does not assume it holds all
// the drones: a peer may hold a range, and a drone's view is the whole swarm's
// whatever it holds. Started by drone.neuron.json.
import readline from 'node:readline';
import { stepper } from './drone.mjs';

const answer = stepper();
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let hello = false;

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: 4096 });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  const i = /^d-(\d+)$/.exec(m.as ?? '');
  if (!i) return send({ type: 'error', re: m.re, message: `a signal for '${m.as}', not a drone d-<i>` });
  send({ type: 'answer', re: m.re, payload: answer(Number(i[1]), m.payload) });
});
