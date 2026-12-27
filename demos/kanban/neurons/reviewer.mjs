// A reviewer, scripted: `node neurons/reviewer.mjs <number>`.
import { review } from '../programs.mjs';
import { later, serve } from './serve.mjs';

const me = Number(process.argv[2]), tripped = new Set();
serve(({ payload }, reply) => later(review(me, payload, tripped), reply), { maxInflight: 4 });
