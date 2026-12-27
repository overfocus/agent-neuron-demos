// A worker, scripted: `node neurons/dev.mjs <number>`. `script.crash` makes the worker's program die, for the tests.
import { dev } from '../programs.mjs';
import { later, serve } from './serve.mjs';

const me = Number(process.argv[2]);
serve(({ payload }, reply) => {
  if (payload.card.script?.crash === 'dev' && !payload.stopped && payload.card.rounds === 0) process.exit(1);
  return later(dev(me, payload), reply);
}, { maxInflight: 2 });
