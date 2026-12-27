// The checks of one card: sends every item out, and is called once more when they have all ended (`gather`, SPEC 5.5).
// An item nobody answered for is one whose check hung or died.
import { serve } from './serve.mjs';

serve(({ payload, inputs }, reply) => {
  if (!inputs) {
    const { card } = payload, items = card.items.length ? card.items : [card.title];
    return reply({ payload: items.map((item) => ({ card, item, of: items })), to: ['check'] });
  }
  const { card, of } = inputs[0];
  const results = of.map((item) => ({ item, ok: inputs.find((i) => i.item === item)?.ok ?? null }));
  const bad = results.filter((r) => !r.ok);
  return reply({ payload: [{ did: 'checks', card, ok: !bad.length, results, why: bad.map((r) => `${r.item}: ${r.ok === null ? 'the check never ended' : 'failed'}`).join('; ') }], to: ['report'] });
});
