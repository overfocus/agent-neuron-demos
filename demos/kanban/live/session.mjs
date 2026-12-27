// The board in a web page: ../kanban.network.json on the engine built as WebAssembly (agent-neuron's page host, decision
// 0033), with the visitor as the lead and the developer. Works in a browser and in Node 22 (test/kanban-live.test.mjs).
//
// The page host asks the page what each call does and does the rest itself: the routing, the draw, the votes, the
// budgets, the retries, the cuts, the effect. The programs are the demo's own (../board.mjs, ../programs.mjs). What differs:
//   - The page host has no people and no `http`: `approve`, `help` and `ship` are programs of the page. Who may answer
//     is ../team.grants.json, checked here in the words the engine's desk uses.
//   - It has no composed networks, so `checks` runs ../checks.network.json on a second engine of its own.
//   - It must be told how long a call takes when the call starts. A card waiting in Ready, or for a person, does not know.
//     So when one is let go, the engine is opened again and the run replayed from the start with that moment known. It is
//     deterministic, so the replay is the same run up to there.
//
//   const s = await openSession({ wasm, network, checks, grants, cards });
//   s.advance(5000);  s.move('c1', 'ready');  s.choose('sam', 'c1', 'ship');  s.view();
import { createBoard, score } from '../board.mjs';
import { openPage } from '../engine/page.mjs';
import * as P from '../programs.mjs';
import { createWatch, effort } from '../watch.mjs';

const NEVER = 10 ** 11; // ms: longer than any timeout in the file
const num = (id) => Number(id.slice(id.lastIndexOf('-') + 1));

/** The network file as the page host runs it: the same neurons, options and links, each program the page's. */
export function pageNetwork(net) {
  return {
    ...net,
    neurons: net.neurons.map(({ env, serve, run, network, http, human, ...n }) => (n.source ? n : { ...n, ...(serve ? { serve: ['page'] } : { run: ['page'] }) })),
  };
}

/** The checks' own engine: each card's checks run through it to their end, and say how long that took. */
async function openChecks(mod, file) {
  const net = pageNetwork(file);
  delete net.entry;
  delete net.exit;
  net.neurons.unshift({ id: 'in', source: true });
  net.links = [{ from: 'in', to: file.entry }, ...net.links]; // a new list: the file is the caller's, who may open another board
  const known = new Map();
  const page = await openPage(mod, net, {
    start: () => ({ maxInflight: 24 }),
    call: (prog, input) => answer(prog === 'split' ? P.split(input, input.inputs) : prog === 'check' ? P.check(input) : { after: 0, reply: { payload: input } }),
  });
  return (card) => {
    const key = JSON.stringify([card.items, card.title, card.rounds, card.script]);
    if (!known.has(key)) {
      const from = page.now();
      page.inject({ source: 'in', payload: { card } });
      page.advance(from + 60_000);
      const events = page.events(), said = (n) => events.filter((e) => e.type === 'answer' && e.from === n);
      const end = said('report')[0];
      known.set(key, { after: end ? end.t - from : 30_000, said: end?.payload.data, items: said('check').map((e) => ({ item: e.payload.data.item, at: e.t - from })) });
    }
    return known.get(key);
  };
}

/** A program's answer in the words of the page host. */
function answer({ after = 0, reply }) {
  if (reply === undefined) return { after: NEVER, reply: { quiet: true } };
  if (reply === null) return { after, reply: { quiet: true } };
  if (reply.error) return { after, reply };
  const { payload, ...rest } = reply;
  return { after, reply: { answer: payload, ...rest } };
}

export async function openSession({ wasm, network, checks, grants, cards = [] }) {
  const mod = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const net = pageNetwork(network);
  const check = await openChecks(mod, checks);
  const doing = Number(network.neurons.find((n) => n.id === 'board').serve.at(-1));

  const made = []; // the injections, in order: {t, source, payload, budget}
  const released = new Map(); // the board's calls that were let go: the call's number -> {at, reply}
  const decisions = new Map(); // `approve c1#7` -> {at, text}
  const log = [];
  let page, state, live, asks, checking, events = [], seen = 0, t = 0;
  let again = null; // the moment a call was let go in this pass. What came after it has to be played again.

  function programs() {
    state = { next: 1, cards: {} };
    live = [];
    asks = new Map();
    checking = {};
    const tripped = new Set(), dropped = new Set();
    let now = 0, calls = 0;
    const board = createBoard({ doing, state, now: () => now });

    function owner(input) {
      const n = calls++;
      let said, late = false;
      board(input, (reply) => {
        if (!late) said = { reply };
        // A card in Ready is let go while a later call is handled. Only the first such moment of a pass is sure.
        else if (!released.has(n) && (again ?? now + 1) === now + 1) { released.set(n, { at: now + 1, reply: structuredClone(reply) }); again = now + 1; }
      });
      late = true;
      if (said) return answer(said);
      const go = released.get(n);
      return go ? answer({ after: go.at - now, reply: go.reply }) : answer({});
    }
    function person(neuron, input) {
      const key = `${neuron} ${input.card.id}#${input.card.turn}`, said = decisions.get(key);
      asks.set(key, input);
      return said ? { after: Math.max(0, said.at - now), reply: { answer: said.text } } : answer({});
    }
    function checked(input) {
      const c = check(input.card);
      checking[input.card.id] = { turn: input.card.turn, from: now, items: c.items };
      return { after: c.after, reply: c.said ? { answer: { ...c.said, card: input.card } } : { error: 'the checks never answered' } };
    }
    function ship({ card }) {
      if (!live.includes(card.id)) live.push(card.id); // the place knows a card by its id
      if (!card.script?.drops || dropped.has(card.id)) return { after: 900, reply: { answer: { did: 'live', card } } };
      dropped.add(card.id);
      return { after: 900, reply: { error: 'the line dropped' } }; // it is live, and nobody hears
    }
    return {
      start: () => ({ maxInflight: 100_000 }),
      call(prog, input, at) {
        now = at;
        if (prog.startsWith('dev-')) return answer(P.dev(num(prog), input));
        if (prog.startsWith('reviewer-')) return answer(P.review(num(prog), input, tripped));
        switch (prog) {
          case 'board': return owner(input);
          case 'assign': return answer(P.assign(input));
          case 'checks': return checked(input);
          case 'pass': case 'fail': return { after: 60, reply: { answer: P.verdict(prog, input.inputs) } };
          case 'approve': case 'help': return person(prog, input);
          case 'ship': return ship(input);
          case 'stop': return { after: 0, reply: { answer: input } };
          case 'tracker': return { after: 300, reply: { answer: { tool: input.tool, result: { issues: P.ISSUES } } } };
          case 'unpack': return { after: 60, reply: { answer: P.unpack(input) } };
          default: return { after: 0, reply: { error: `no program for ${prog}` } };
        }
      },
    };
  }

  async function replay() {
    page = await openPage(mod, net, programs());
    events = [];
    for (const { t: at, ...injection } of made) { page.advance(at); page.inject(injection); }
  }
  /** Run to `to`, playing the run again for every card that was let go on the way, and tell the observer what is new. */
  async function settle(to) {
    page.advance(to);
    while (again !== null) { again = null; await replay(); page.advance(to); }
    t = to;
    events.push(...page.events());
    for (; seen < events.length; seen++) { tell(events[seen]); watch.seen(events[seen]); }
  }
  // What each card has spent and how its reviewers voted, read from the events.
  const waitsFor = new Set(network.neurons.filter((n) => n.threshold).map((n) => n.id)); // these cost nothing
  const cost = (id) => network.neurons.find((n) => n.id === id || (n.count && id.startsWith(`${n.id}-`))).cost.effort;
  const traceOf = new Map(), purse = new Map(), votes = {};
  let roots = 0;
  function tell(e) {
    const card = e.payload?.data?.card;
    if (e.type === 'signal') {
      traceOf.set(e.id, e.trace);
      if (!e.cause) purse.set(e.trace, { of: made[roots++].budget?.effort ?? net.budget.effort, spent: 0 });
      if (card && e.from === 'board') state.cards[card.id].turn === card.turn && (trace[card.id] = e.trace);
      if (card && e.from.startsWith('reviewer-')) (votes[`${card.id}#${card.turn}`] ??= {})[e.from] = e.payload.data.ok ? 'pass' : 'fail';
    }
    if (e.type === 'drop' && card && e.neuron.startsWith('reviewer-')) (votes[`${card.id}#${card.turn}`] ??= {})[e.neuron] = 'cut';
    // The engine's own count comes only when a trace is over (`remaining`); until then this adds up what each call costs.
    const p = purse.get(e.trace);
    if (e.type === 'signal') for (const n of e.to) if (!waitsFor.has(n)) p.spent += cost(n);
    if (e.type === 'error' && e.code === 'budget') p.spent -= cost(e.neuron);
    if (e.type === 'drop' && e.phase === 'waiting') p.spent -= cost(e.neuron);
    if (e.type === 'note' && e.what === 'retry') purse.get(traceOf.get(e.trigger)).spent += cost(e.neuron);
    if (e.type === 'finished') p.left = e.remaining.effort;
  }
  const trace = {}; // card id -> the trace it is on
  function inject(source, payload, budget) {
    const injection = { source, payload, ...(budget && { budget }) };
    made.push({ t, ...injection });
    page.inject(injection);
  }
  const line = (feature, card, text, at) => log.push({ n: log.length, feature, card, text, t: at ?? t });
  const watch = createWatch({ line, lost: (card, code, neuron) => inject('watch', { lost: card.id, turn: card.turn, code, neuron }, effort(state.cards[card.id]?.size)) });

  // One thing at a time: a replay waits for the engine to open.
  let last = Promise.resolve();
  const turn = (f) => { const r = last.then(f); last = r.catch(() => {}); return r; };

  await replay();
  for (const card of cards) inject('cards', { add: card });
  await settle(1);

  return {
    get t() { return t; },
    get log() { return log; },
    /** Every event so far, oldest first. What was there stays there: a replay only changes what is still to come. */
    get events() { return events; },
    get live() { return live; },
    /** What every trace had to spend, what it spent, and what the engine says was left when it was over. */
    get purses() { return [...purse.values()]; },
    cards: () => state.cards,
    advance: (ms) => turn(() => settle(t + ms)),
    add: (card) => turn(() => { inject('cards', { add: card }); return settle(t + 1); }),
    edit: (id, change) => turn(() => { inject('cards', { edit: { ...change, id } }, effort(change.size ?? state.cards[id]?.size, true)); return settle(t + 1); }),
    move: (id, what, priority) => turn(() => { inject('moves', { move: id, do: what, priority }, effort(state.cards[id]?.size, what === 'back')); return settle(t + 1); }),
    importIssues: () => turn(() => { inject('import', { tool: 'list_issues', arguments: {} }); return settle(t + 1); }),
    /** A person presses a button on a card they are asked about. */
    choose: (who, id, option) => turn(async () => {
      const c = state.cards[id], person = grants.people.find((p) => p.id === who);
      const neuron = c?.column === 'Approve' ? 'approve' : c?.column === 'Blocked' ? 'help' : null;
      const key = neuron && `${neuron} ${id}#${c.turn}`, asked = asks.get(key)?.options.find((o) => o.id === option);
      if (!asked) return { ok: false, why: 'nobody is asking about this card any more' };
      if (!person?.answers.includes(neuron)) {
        line('roles', id, `${person?.name ?? who} may not answer this, and was refused.`);
        return { ok: false, why: `${person?.name ?? who} may not answer this item (it is not granted to them)` };
      }
      decisions.set(key, { at: t + 1, text: asked.text });
      await replay();
      await settle(t + 1);
      return { ok: true };
    }),
    view: () => ({
      t, live, log, record: watch.record(),
      cards: Object.values(state.cards).map((c) => ({
        ...c, script: undefined, worker: watch.workerOf[c.id], score: score(c, t), votes: votes[`${c.id}#${c.turn}`],
        effort: purse.has(trace[c.id]) ? { left: purse.get(trace[c.id]).of - purse.get(trace[c.id]).spent, of: purse.get(trace[c.id]).of } : null,
        checking: c.column === 'Testing' && checking[c.id]?.turn === c.turn ? { ms: t - checking[c.id].from, items: checking[c.id].items } : null,
      })),
    }),
  };
}
