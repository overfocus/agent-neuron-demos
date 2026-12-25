// The workers: one process for all of them, each with one job at a time (the
// queue sees to that). The work is invented: it waits the job's `ms`.
//
//   node worker.mjs <workers>
import readline from 'node:readline';

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'hello') return send({ v: 1, type: 'ready', maxInflight: Number(process.argv[2]) });
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  const finish = () => send({ type: 'answer', re: m.re, payload: { done: m.payload.id, worker: m.as } });
  if (m.payload.ms) setTimeout(finish, m.payload.ms);
  else finish();
});
