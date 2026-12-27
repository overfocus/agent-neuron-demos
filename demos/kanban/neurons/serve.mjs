// The lines of a `serve` neuron (SPEC 3.2), for the programs in this folder.
//
//   serve(handler, { maxInflight })
//
// handler(message, reply) answers now or later, or never (a call left open): reply(null) is quiet, reply({payload, to,
// replaces, itemsTo}) an answer, reply({error}) a failure. It may return a function that stops the work of a cancelled call.
import readline from 'node:readline';

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
/** Scripted work takes `ms`, times KANBAN_PACE. */
export const pace = (ms) => ms * Number(process.env.KANBAN_PACE ?? 1);

export function serve(handler, { maxInflight = 1 } = {}) {
  const stops = new Map();
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    const m = JSON.parse(line);
    if (m.type === 'hello') send({ type: 'ready', v: 1, maxInflight });
    if (m.type === 'ping') send({ type: 'pong', n: m.n });
    const reply = (r) => {
      stops.delete(m.re);
      send(!r ? { type: 'quiet', re: m.re } : r.error ? { type: 'error', re: m.re, message: r.error } : { type: 'answer', re: m.re, ...r });
    };
    if (m.type === 'cancel') {
      stops.get(m.re)?.();
      reply(null);
    }
    if (m.type === 'signal') {
      const stop = handler(m, reply);
      if (typeof stop === 'function') stops.set(m.re, stop);
    }
  }).on('close', () => process.exit(0));
}

/** Do a program's work: its reply once the time it takes is over, or never. What this returns stops it. */
export function later({ after, reply: r }, reply) {
  if (r === undefined) return () => {};
  const t = setTimeout(() => reply(r), pace(after));
  return () => clearTimeout(t);
}
