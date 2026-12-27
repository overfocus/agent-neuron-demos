// A worker, scripted: `node neurons/dev.mjs <number>`. A card may say how many of its tries go wrong (`script.flaws`);
// for one that does not, worker 2 is careless with the first try.
import { later, serve } from './serve.mjs';

const me = Number(process.argv[2]);
serve(({ payload: { card, stopped } }, reply) => {
  if (stopped) return reply(null);
  if (card.script?.crash === 'dev' && card.rounds === 0) process.exit(1);
  const flaw = card.rounds < (card.script?.flaws ?? (me === 2 ? 1 : 0));
  return later({ S: 1500, M: 2500, L: 3500 }[card.size], () => reply({ payload: { did: 'dev', card, work: { worker: `dev-${me}`, flaw } } }));
}, { maxInflight: 2 });
