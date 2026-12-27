// The observer: what it makes of the run's events. A neuron that fails tells no other neuron, so somebody outside has
// to look: `lost` is called for a card that something went wrong with, and `line` for the log, in plain words.
const EFFORT = { S: 19, M: 28, L: 60 }; // a round of work is 9: a small card has two tries, a middling one three
/** What a card may spend from here on. Stopping work under way is itself a call to a worker, and costs 4. */
export const effort = (size = 'M', stops = false) => ({ effort: Math.min(60, EFFORT[size] + (stops ? 4 : 0)) });
export const WORKERS = { 'dev-0': 'Ann', 'dev-1': 'Bo', 'dev-2': 'Cy' };
export const REVIEWERS = { 'reviewer-0': 'Ivo', 'reviewer-1': 'Jun', 'reviewer-2': 'Kit' };

/** The JSON value of an event's payload. */
const dataOf = (e) => (e.payload?.type === 'json' ? e.payload.data : undefined);

/**
 * @param {object} o
 * @param {(card: {id: string, turn: number}, code: string, neuron: string) => void} o.lost
 * @param {(feature: string, card: string | null, text: string, t: number) => void} o.line
 */
export function createWatch({ lost, line: say }) {
  const workerOf = {}, record = {}, dead = new Map(), asked = new Map();
  function seen(e) {
    const line = (feature, card, text) => say(feature, card, text, e.t);
    const data = dataOf(e), at = e.neuron ?? e.from;
    if (e.type === 'signal' && e.to?.includes('approve')) asked.set(e.id, data.card);
    const card = data?.card ?? (e.type === 'quiet' ? asked.get(e.replyTo) : undefined); // a quiet has no payload
    if (e.type === 'answer' && e.from === 'unpack') line('each', null, `The tracker's list came apart into ${Array.isArray(data) ? data.length : 'its'} cards.`);
    if (e.type === 'ground') { record[e.place] = e.v; return; }
    if (!card) return;
    const reviewer = REVIEWERS[at];
    if (e.type === 'signal' && e.from === 'assign' && !data.stopped) {
      const who = e.to[0];
      workerOf[card.id] = WORKERS[who];
      line('ground', card.id, `${WORKERS[who]} was drawn for it.`);
    }
    if (e.type === 'signal' && e.from === 'checks') line('gather', card.id, `${data.results.length === 1 ? 'One check ran, and' : `${data.results.length} checks ran at once, and`} came back as one answer${data.ok ? '' : `: ${data.why}`}.`);
    if (e.type === 'signal' && (e.from === 'pass' || e.from === 'fail') && data.did === e.from) line('threshold', card.id, data.why);
    if (e.type === 'signal' && e.from === 'ship') line('effect', card.id, 'It is live, once.');
    if (e.type === 'drop' && e.reason === 'replaced' && e.phase === 'running') {
      if (reviewer) line('replaces', card.id, `${reviewer} was still reading. The vote was no longer needed, so it was stopped.`);
      else if (WORKERS[at]) line('replaces', card.id, `${WORKERS[at]}'s work on it was stopped.`);
      else if (at !== 'assign') line('replaces', card.id, `What "${at}" was doing with it was stopped.`);
    }
    if (e.type === 'drop' && e.reason === 'hops') { line('maxHops', card.id, 'It has gone round as often as the network allows.'); lost(card, 'hops', at); }
    if (e.type === 'drop' && e.reason === 'expired') lost(card, 'expired', at);
    if (e.type === 'unknown') { line('effect', card.id, 'The line dropped while it was going live. The engine says "unknown", and does not try again.'); lost(card, 'unknown', at); }
    if (e.type === 'quiet' && at === 'approve') lost(card, 'quiet', at);
    if (e.type !== 'error') return;
    if (reviewer) {
      // Two of three can still agree without one. A reviewer is out when refused, or when the second try failed too.
      const key = `${card.id}#${card.turn}`, out = dead.get(key) ?? {};
      out[at] = (out[at] ?? 0) + (e.code === 'budget' ? 2 : 1);
      dead.set(key, out);
      if (out[at] === 1) line('retry', card.id, `${reviewer} failed (${e.message}), and was asked again.`);
      if (Object.values(out).filter((n) => n >= 2).length < 2) return;
      dead.delete(key);
    } else if (at === 'help') return;
    if (e.code === 'budget') line('budget', card.id, `It has no effort left for ${WORKERS[at] ?? reviewer ?? at}.`);
    lost(card, e.code, WORKERS[at] ?? at);
  }
  return {
    seen, workerOf,
    /** Each worker's weight in the ground's draw, as it was last written: the network file's `base`, 2, and their record. */
    record: () => Object.fromEntries(Object.entries(WORKERS).map(([id, n]) => [n, Math.max(0, 2 + (record[id] ?? 0))])),
  };
}
