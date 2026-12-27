// The board's rules: what the neuron that owns the cards does with each signal. neurons/board.mjs runs them as a program,
// and live/session.mjs in a web page.
//
// Three ideas carry it:
//   - A card in Ready is a call left open. The board answers it when there is room in Doing, highest priority first,
//     and a card's priority grows while it waits (the queue of the `queue` demo).
//   - Every stage is asked from here, under the card's id as the key. So a newer signal about a card makes the engine
//     stop whatever was still being done to the older one: a vote, a check, a question on somebody's desk.
//   - A card has a `turn`, one more each time it is sent anywhere. An answer about an older turn is late, and is dropped.
import { createQueue } from '../queue/queue.mjs';

const GROWTH = 0.05; // points of priority a waiting card gains per second
const FIRST = 100; // what a card that was already started has over one that was not
const AT_REST = ['Backlog', 'Done', 'Cancelled'];

/** How soon a card in Ready is taken: the highest goes first. */
export const score = (c, now) => c.priority + (c.first ? FIRST : 0) + (GROWTH * (now - (c.since ?? now))) / 1000;

/**
 * @param {object} o
 * @param {number} o.doing        how many cards may be in Doing
 * @param {{next: number, cards: object}} o.state  the cards, changed in place
 * @param {() => number} o.now    the time, ms
 * @returns {(payload: any, reply: (r: object | null) => void) => void}  one signal in; `reply` is called now, or once the card is let out of Ready
 */
export function createBoard({ doing, state, now }) {
  const cards = state.cards;
  for (const c of Object.values(cards)) if (!AT_REST.includes(c.column)) Object.assign(c, { column: 'Backlog', why: c.column === 'Shipping' ? 'The board was closed while this was going live. It may be live: look first.' : 'The board was closed while this was under way.' });

  const ready = createQueue(GROWTH);
  const held = new Map(); // card id -> the reply of the call it waits in

  const clean = (c) => ({
    title: String(c.title ?? '').trim().slice(0, 120) || 'Untitled',
    size: ['S', 'M', 'L'].includes(c.size) ? c.size : 'M',
    priority: Math.max(0, Math.min(9, Math.round(Number(c.priority ?? 1)) || 0)),
    items: (Array.isArray(c.items) ? c.items : []).map((i) => String(i).trim().slice(0, 120)).filter(Boolean).slice(0, 12),
  });

  function add(c) {
    const id = `c${state.next++}`;
    cards[id] = { id, ...clean(c), ...(c.script && { script: c.script }), column: 'Backlog', turn: 0, rounds: 0 };
  }

  /** Send a card to a stage: a new turn, under the card's own key. */
  function to(reply, c, column, where, payload = {}, why = '') {
    Object.assign(c, { column, why, turn: c.turn + 1, since: now() });
    const { id, turn, title, size, items, rounds, script, work } = c;
    reply({ payload: { ...payload, card: { id, turn, title, size, items, rounds, script, work } }, to: where, replaces: id });
  }

  /** Leave this call open until there is room in Doing. */
  function hold(reply, c, first, why = '') {
    Object.assign(c, { column: 'Ready', why, since: now(), first });
    held.set(c.id, reply);
    ready.add(c.id, c.priority + (first ? FIRST : 0), now());
  }
  function letGo(c) {
    ready.remove(c.id);
    held.get(c.id)?.(null);
    held.delete(c.id);
  }
  function pull() {
    while (ready.size && Object.values(cards).filter((c) => c.column === 'Doing').length < doing) {
      const { id } = ready.take(), reply = held.get(id);
      held.delete(id);
      to(reply, cards[id], 'Doing', ['assign'], {}, cards[id].why);
    }
  }

  const button = (c, id, label) => ({ id, label, text: `${id} (${c.id}#${c.turn + 1})` });
  function ask(reply, c, column, who, why, buttons) {
    to(reply, c, column, [who], {
      title: `${c.title} (${c.id})`,
      notes: [why, ...c.items.map((i) => `- ${i}`)],
      options: buttons.map(([id, label]) => button(c, id, label)),
    }, why);
  }
  /** Stop whatever is being done to a card, wherever it is, and have it come back here. */
  const stop = (reply, c, then, why) => to(reply, c, then === 'ready' ? 'Ready' : 'Cancelled', ['assign', 'stop'], { stopped: c.id, then }, why);
  const underWay = (c) => ['Doing', 'Testing', 'Review', 'Approve', 'Blocked'].includes(c.column);

  function moved(reply, c, move) {
    if (move.do === 'priority') {
      c.priority = clean({ priority: move.priority }).priority;
      ready.set(c.id, c.priority + (c.first ? FIRST : 0));
    } else if (move.do === 'ready' && AT_REST.includes(c.column) && c.column !== 'Done') {
      c.rounds = 0;
      return hold(reply, c, false);
    } else if (move.do === 'back' || move.do === 'cancel') {
      const cancel = move.do === 'cancel';
      if (underWay(c)) return stop(reply, c, cancel ? 'cancelled' : 'ready', cancel ? '' : 'Sent back by hand.');
      if (c.column === 'Ready' && held.has(c.id)) { letGo(c); c.column = cancel ? 'Cancelled' : 'Backlog'; }
      else if (c.column === 'Backlog' && cancel) c.column = 'Cancelled';
    }
    return reply(null);
  }

  function edited(reply, e) {
    const c = cards[e.id];
    if (!c || ['Shipping', 'Done'].includes(c.column)) return reply(null); // it has left: an effect is never cut
    Object.assign(c, clean({ ...c, ...e }));
    if (underWay(c)) return stop(reply, c, 'ready', 'Edited: the work on the old text was stopped.');
    if (held.has(c.id)) ready.set(c.id, c.priority + (c.first ? FIRST : 0));
    return reply(null);
  }

  const STUCK = {
    budget: 'It has used up its effort.',
    hops: 'It has gone round too many times.',
    expired: 'The reviewers could not agree in time.',
    quiet: 'The question was turned down without an answer.',
  };
  function lost(reply, c, { code, neuron }) {
    // A vote of this turn was used up beside one left over from an earlier turn, and the rest did not agree: ask again.
    if (code === 'expired' && c.mixed === c.turn) return to(reply, c, 'Review', ['reviewer']);
    if (c.column === 'Shipping') {
      return ask(reply, c, 'Blocked', 'help', 'The line dropped while it was going live. It may be live, or it may not: look before you choose.', [['shipped', 'It is live'], ['ship', 'It is not: ship it again'], ['cancel', 'Drop the card']]);
    }
    return ask(reply, c, 'Blocked', 'help', STUCK[code] ?? `${neuron} did not finish (${code}).`, [['again', 'Try again, with new effort'], ['cancel', 'Drop the card']]);
  }

  /** What a stage or a person says about the turn the card is on. */
  function told(reply, c, what, p) {
    if (what === 'dev') {
      c.work = p.work;
      return to(reply, c, 'Testing', ['checks']);
    }
    if (what === 'checks') {
      c.checks = p.results;
      if (p.ok) return to(reply, c, 'Review', ['reviewer']);
    }
    if (what === 'checks' || what === 'fail' || what === 'back') {
      c.rounds += 1;
      return hold(reply, c, true, p?.why ?? 'Sent back by the lead.');
    }
    if (what === 'unsure') { c.mixed = c.turn; return reply(null); } // the other two votes usually settle it: see lost()
    if (what === 'pass') return ask(reply, c, 'Approve', 'approve', p.why, [['ship', 'Ship it'], ['back', 'Send it back']]);
    if (what === 'ship') return to(reply, c, 'Shipping', ['ship']);
    if (what === 'again') { c.rounds = 0; return hold(reply, c, true, 'Given another try.'); }
    if (what === 'live' || what === 'shipped') Object.assign(c, { column: 'Done', why: what === 'shipped' ? 'Confirmed live by hand.' : '' });
    if (what === 'cancel') Object.assign(c, { column: 'Cancelled', why: '' });
    return reply(null);
  }

  return (p, reply) => {
    const said = typeof p === 'string' ? /^(\w+) \((c\d+)#(\d+)\)$/.exec(p) : null; // a person's button
    const about = said ? { id: said[2], turn: Number(said[3]) } : p.card;
    const c = cards[p.move ?? p.lost ?? about?.id];
    if (p.add) { add(p.add); reply(null); }
    else if (p.edit) edited(reply, p.edit);
    else if (!c) reply(null);
    else if (p.move) moved(reply, c, p);
    else if ((p.lost ? p.turn : about.turn) !== c.turn) reply(null); // late: the card has moved on
    else if (p.lost) lost(reply, c, p);
    else if (p.stopped) { if (p.then === 'ready') hold(reply, c, true, c.why); else reply(null); }
    else told(reply, c, said ? said[1] : p.did, p);
    pull();
  };
}
