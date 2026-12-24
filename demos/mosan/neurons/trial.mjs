// One try, a process per call: it answers, exits 1, or never ends.
//
//   node trial.mjs <seed> <fail scale>
import fs from 'node:fs';
import { outcome } from '../world.mjs';

const [seed, scale] = process.argv.slice(2);
const { trial, action, n } = JSON.parse(fs.readFileSync(0, 'utf8'));
const o = outcome(Number(seed), action, n, Number(scale));
if (o.end === 'crash') {
  console.error('out of memory (invented)');
  process.exit(1);
}
if (o.end === 'hang') setInterval(() => {}, 1000);
else console.log(JSON.stringify({ trial, action, ...o }));
