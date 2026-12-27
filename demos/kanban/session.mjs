// A board that is open: one live run of kanban.network.json, and what somebody (a page, a test) can do with it.
//
// It is also the run's observer (SPEC 9). A neuron that fails tells no other neuron, so this reads the live stream,
// and what it sees go wrong with a card it injects through the `watch` source: the board then asks a person.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, state } from '../../lib/desk.mjs';
import { ensureEngine, runDir } from '../../lib/engine.mjs';
import { startRun } from '../../lib/run.mjs';
import { createWatch, effort } from './watch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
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

  const log = [];
  const line = (feature, card, text) => { const l = { n: log.length, feature, card, text }; log.push(l); onLine(l); };
  const cards = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).cards; } catch { return {}; } };

  const run = startRun({
    name, title: meta.title, dir, network, view, onLog,
    grants: path.join(HERE, 'team.grants.json'), peopleCount: 2,
    env: { KANBAN_BOARD: file, KANBAN_PACE: String(pace), PATH: `${path.dirname(ensureEngine())}${path.delimiter}${process.env.PATH}` },
    onEvent: (e) => watch.seen(e),
  });

  const watch = createWatch({ line, lost: (card, code, neuron) => run.send({ source: 'watch', payload: { lost: card.id, turn: card.turn, code, neuron }, budget: effort(cards()[card.id]?.size) }) });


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
    edit: (id, change) => run.send({ source: 'cards', payload: { edit: { ...change, id } }, budget: effort(change.size ?? cards()[id]?.size, true) }),
    move: (id, what, priority) => run.send({ source: 'moves', payload: { move: id, do: what, priority }, budget: effort(cards()[id]?.size, what === 'back') }),
    importIssues: () => run.send({ source: 'import', payload: { tool: 'list_issues', arguments: {} } }),
    view: () => ({ cards: Object.values(cards()).map((c) => ({ ...c, script: undefined, worker: watch.workerOf[c.id] })), record: watch.record(), log: log.slice(-60) }),
    close: async () => { run.stop(); await run.done; },
  };
}

export const meta = {
  name: 'kanban',
  title: 'The board: cards that move because work was done, or somebody said yes',
  about: 'A kanban board as a network. Add, edit and approve cards while scripted workers build, check, review and ship them.',
  variants: ['--board <file>', '--empty'],
};
