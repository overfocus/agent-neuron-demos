// Two reviewers agree: `node neurons/verdict.mjs pass|fail`. `worker` and `credit` are what the network's ground reads:
// they raise or lower that worker's record. When all three agree the third vote stays held, and may meet a vote from the
// card's next turn: two votes about different turns are no verdict.
import fs from 'node:fs';

const did = process.argv[2];
const { inputs } = JSON.parse(fs.readFileSync(0, 'utf8'));
const card = inputs.map((i) => i.card).sort((a, b) => b.turn - a.turn)[0];
const same = inputs.every((i) => i.card.turn === card.turn);
const why = did === 'pass' ? 'Two reviewers passed it.' : `Two reviewers sent it back: ${[...new Set(inputs.map((i) => i.why))].join('; ')}.`;
console.log(JSON.stringify(same ? { did, card, why, worker: card.work.worker, credit: did === 'pass' ? 1 : -0.5 } : { did: 'unsure', card }));
