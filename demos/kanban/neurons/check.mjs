// Checks one item, scripted. `script.hangs` names an item whose first check never ends.
import { later, serve } from './serve.mjs';

serve(({ payload: { card, item, of } }, reply) => {
  if (card.script?.hangs === item && card.rounds === 0) return () => {};
  return later(700 + 300 * of.indexOf(item), () => reply({ payload: { card, item, of, ok: true } }));
}, { maxInflight: 24 });
