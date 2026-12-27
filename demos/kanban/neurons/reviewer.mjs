// A reviewer, scripted: `node neurons/reviewer.mjs <number>`. All three see a flaw. Reviewer 2 also objects to a card with
// more than four items, and is outvoted. `script.trips` makes reviewer 1 fail once, which `retry` puts right.
import { later, serve } from './serve.mjs';

const me = Number(process.argv[2]);
const tripped = new Set();
serve(({ payload: { card } }, reply) => {
  if (me === 1 && card.script?.trips && !tripped.has(card.id)) {
    tripped.add(card.id);
    return reply({ error: 'lost my place' });
  }
  const why = card.work.flaw ? 'it does not do what the card says' : me === 2 && card.items.length > 4 ? 'too much in one card' : '';
  return later(900 + 500 * me, () => reply({ payload: { card, by: me, ok: !why, why }, to: [why ? 'fail' : 'pass'] }));
}, { maxInflight: 4 });
