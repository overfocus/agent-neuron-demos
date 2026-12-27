// What the scripted programs around the board do, as plain functions: the programs in neurons/ run them on this computer,
// and live/session.mjs in a web page. Each answers `{after, reply}`: how long the work takes at an easy pace, in ms, and
// the reply. No reply is work that never ends.

/** Names no worker: the ground draws one. A stopped card goes to one of them, who does
 *  nothing: under the card's key that cuts whoever had it, because a key reaches every link of its sender (SPEC 5.4). */
export const assign = (p) => ({ after: 0, reply: { payload: p, replaces: p.card.id, ...(p.stopped && { to: ['dev-0'] }) } });

/** A worker. `script.flaws` says how many of a card's tries go wrong; without one, worker 2 is careless with the first. */
export function dev(me, { card, stopped }) {
  if (stopped) return { after: 0, reply: null };
  const flaw = card.rounds < (card.script?.flaws ?? (me === 2 ? 1 : 0));
  return { after: { S: 1500, M: 2500, L: 3500 }[card.size], reply: { payload: { did: 'dev', card, work: { worker: `dev-${me}`, flaw } } } };
}

/** The checks of one card: every item goes out, and it is called again when they have all ended (`gather`). */
export function split(payload, inputs) {
  if (!inputs) {
    const { card } = payload, items = card.items.length ? card.items : [card.title];
    return { after: 0, reply: { payload: items.map((item) => ({ card, item, of: items })), to: ['check'] } };
  }
  const { card, of } = inputs[0];
  const results = of.map((item) => ({ item, ok: inputs.find((i) => i.item === item)?.ok ?? null })); // null: its check hung or died
  const bad = results.filter((r) => !r.ok);
  const why = bad.map((r) => `${r.item}: ${r.ok === null ? 'the check never ended' : 'failed'}`).join('; ');
  return { after: 0, reply: { payload: [{ did: 'checks', card, ok: !bad.length, results, why }], to: ['report'] } };
}

/** Checks one item. `script.hangs` names an item whose first check never ends. */
export function check({ card, item, of }) {
  if (card.script?.hangs === item && card.rounds === 0) return {};
  return { after: 700 + 300 * of.indexOf(item), reply: { payload: { card, item, of, ok: true } } };
}

/** A reviewer. All three see a flaw; reviewer 2 also objects to a card with more than four items, and is outvoted.
 *  `script.trips` makes reviewer 1 fail once: `tripped` is that reviewer's own memory of it. */
export function review(me, { card }, tripped) {
  if (me === 1 && card.script?.trips && !tripped.has(card.id)) {
    tripped.add(card.id);
    return { after: 0, reply: { error: 'lost my place' } };
  }
  const why = card.work.flaw ? 'it does not do what the card says' : me === 2 && card.items.length > 4 ? 'too much in one card' : '';
  return { after: 900 + 500 * me, reply: { payload: { card, by: me, ok: !why, why }, to: [why ? 'fail' : 'pass'] } };
}

/** Two reviewers agree. `worker` and `credit` are what the network's ground reads: they raise or lower that worker's
 *  record. When all three agree the third vote stays held, and may meet a vote from the card's next turn: two votes about
 *  different turns are no verdict. */
export function verdict(did, inputs) {
  const card = inputs.map((i) => i.card).sort((a, b) => b.turn - a.turn)[0];
  if (!inputs.every((i) => i.card.turn === card.turn)) return { did: 'unsure', card };
  const why = did === 'pass' ? 'Two reviewers passed it.' : `Two reviewers sent it back: ${[...new Set(inputs.map((i) => i.why))].join('; ')}.`;
  return { did, card, why, worker: card.work.worker, credit: did === 'pass' ? 1 : -0.5 };
}

/** The tracker's list, as one item per issue (`each`). */
export const unpack = ({ result }) => result.issues.map((add) => ({ add }));

/** The tracker's open issues. Made up. */
export const ISSUES = [
  { title: 'Bread of the week', size: 'S', priority: 2, items: ['Shows this week', 'Changes on Monday'] },
  { title: 'Map to the shop', size: 'S', priority: 1, items: ['Opens in a map app', 'Has the address as text'] },
  { title: 'Order by phone button', size: 'S', priority: 3, items: ['Dials on a phone', 'Shows the number elsewhere'] },
];
