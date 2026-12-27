// A board that is open: one live run of kanban.network.json, and what somebody (a page, a test) can do with it.
//
// It is also the run's observer (SPEC 9). A neuron that fails tells no other neuron, so this reads the live stream,
// and what it sees go wrong with a card it injects through the `watch` source: the board then asks a person.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, state } from '../../lib/desk.mjs';
import { ensureEngine, runDir } from '../../lib/engine.mjs';
import { payloadData, startRun } from '../../lib/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EFFORT = { S: 19, M: 28, L: 60 }; // a round of work is 9: a small card has two tries, a middling one three
export const WORKERS = { 'dev-0': 'Ann', 'dev-1': 'Bo', 'dev-2': 'Cy' };
const REVIEWERS = { 'reviewer-0': 'Ivo', 'reviewer-1': 'Jun', 'reviewer-2': 'Kit' };

/**
 * @param {object} o
 * @param {string} o.deploy  where `ship` posts a card
 * @param {string} [o.board] the file the cards are kept in (default: the run's own folder, which is emptied)
 * @param {number} [o.pace]  how long scripted work takes, 1 being for people to watch
 * @param {string} [o.view]  the board's page, for a viewer
 * @param {(line: object) => void} [o.onLine]  each line of the log: what an engine feature just did to a card
 */
export function openBoard({ name = 'kanban', deploy, board, pace = 1, view, onLine = () => {}, onLog = () => {} }) {
  const dir = runDir(name);
  const file = path.resolve(board ?? path.join(dir, 'board.json'));
  // The network file as it is in the repo, but for where its programs are and the port `ship` posts to.
  const net = fs.readFileSync(path.join(HERE, 'kanban.network.json'), 'utf8')
    .replaceAll('"neurons/', `"${HERE}/neurons/`).replace('"checks.network.json"', JSON.stringify(path.join(HERE, 'checks.network.json')))
    .replace('http://127.0.0.1:4787/deploy', deploy);
  const network = path.join(dir, 'kanban.network.json');
  fs.writeFileSync(network, net);

  const log = [], workerOf = {}, record = {}, dead = new Map(), asked = new Map();
  const line = (feature, card, text) => { const l = { n: log.length, feature, card, text }; log.push(l); onLine(l); };
  const cards = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).cards; } catch { return {}; } };
  const effortOf = (id) => ({ effort: EFFORT[cards()[id]?.size ?? 'M'] });

  const run = startRun({
    name, title: meta.title, dir, network, view, onLog,
    grants: path.join(HERE, 'team.grants.json'), peopleCount: 2,
    env: { KANBAN_BOARD: file, KANBAN_PACE: String(pace), PATH: `${path.dirname(ensureEngine())}${path.delimiter}${process.env.PATH}` },
    onEvent: seen,
  });

  const lost = (card, code, neuron) => run.send({ source: 'watch', payload: { lost: card.id, turn: card.turn, code, neuron }, budget: effortOf(card.id) });

  function seen(e) {
    const data = payloadData(e), at = e.neuron ?? e.from;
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

  /** A person's button. The page speaks for whoever sits there; the engine decides whether they may. */
  async function choose(who, id, option) {
    const person = run.people[who];
    const seats = person ? [person.seat] : [];
    for (const seat of seats) {
      const item = (await state(seat))?.items?.find((i) => i.status === 'waiting' && i.payload?.card?.id === id);
      if (!item) break;
      const r = await answer(seat, { item: item.id, kind: 'choose', option });
      if (r.status === 200) return { ok: true };
      line('roles', id, `${person.name} may not answer this: the engine refused it.`);
      return { ok: false, why: r.json?.error ?? 'refused' };
    }
    return { ok: false, why: 'nobody is asking about this card any more' };
  }

  return {
    run, file, log, cards, choose,
    ready: run.desk,
    add: (card) => run.send({ source: 'cards', payload: { add: card } }),
    edit: (id, change) => run.send({ source: 'cards', payload: { edit: { ...change, id } }, budget: { effort: EFFORT[change.size ?? cards()[id]?.size ?? 'M'] } }),
    move: (id, what, priority) => run.send({ source: 'moves', payload: { move: id, do: what, priority }, budget: effortOf(id) }),
    importIssues: () => run.send({ source: 'import', payload: { tool: 'list_issues', arguments: {} } }),
    view: () => ({ cards: Object.values(cards()).map((c) => ({ ...c, script: undefined, worker: workerOf[c.id] })), record: Object.fromEntries(Object.entries(WORKERS).map(([id, n]) => [n, Math.max(0, 2 + (record[id] ?? 0))])), log: log.slice(-60) }),
    close: async () => { run.stop(); await run.done; },
  };
}

export const meta = {
  name: 'kanban',
  title: 'The board: cards that move because work was done, or somebody said yes',
  about: 'A kanban board as a network. Add, edit and approve cards while scripted workers build, check, review and ship them.',
  variants: ['--board <file>', '--empty'],
};
