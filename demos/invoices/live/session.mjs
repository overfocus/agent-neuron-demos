// Accounts payable, live: the invoices network (../invoices.network.json) on the engine built as WebAssembly
// (agent-neuron's page host, decision 0033), with the visitor as the controller and the CFO. Works in a browser and
// in Node 22 (test/invoices-live.test.mjs).
//
// The page host asks the page what each call does (`programs`), and runs everything else as the engine always does:
// the routing, the threshold-2 join of the dual approval, the effect on paying (a crash after the money moved is
// `unknown`), the timeouts. The page host has no `human` neuron (a person's answer is not known when the call
// starts), so the controller and the CFO are `run` programs of the page (one call an item, as a person has many
// items open at once; a `serve` would take them one at a time) whose answer is the visitor's. When the
// visitor answers, the session opens the engine again and replays the run from the start (every injection at its
// time) with that answer known, given at the moment it was clicked: the engine is deterministic, so the replay is
// the same run up to that moment, and from it the run the visitor's answer makes. A run of a few minutes replays in
// milliseconds.
//
// Who may answer what is the grants file (../invoices.grants.json), checked as the engine's own desk checks it: a
// person not granted the item is refused with the desk's 403 and its words.
//
//   const s = await openSession({ wasm, network, data, grants });
//   s.advance(5000);                                   // run to 5 s of the run: the feed's invoices arrive on time
//   s.view();                                          // {t, invoices, desk, ledger, trace}
//   s.answer('ada', 'controller', 'INV-102', 'pay');  // {ok: true} | {status: 403 | 410, error}
//   s.send({ vendor: 'v-fuel', amount: 700 });         // a new invoice, now: its id
//   s.resend('INV-101');                               // the same vendor invoice again, under a new id of ours
//   s.reconcile('INV-108');                            // ask the ledger about an unknown
import { openPage } from '../engine/page.mjs';
import * as R from '../rules.mjs';

/** The people: `run` programs of the page whose answers are the visitor's. */
export const PEOPLE_NEURONS = ['controller', 'dual-controller', 'cfo'];

/** How long each agent takes, ms: slow enough to watch. */
const TAKES = { match: 700, auto: 120, ask: 120, 'ask-dual': 120, dual: 120, pay: 900, remit: 300, lookup: 500 };
const PEOPLE_TIMEOUT = 1_800_000;
/** The feed: the data's invoices, spread out so a visitor can follow them (the command line plays them 4 times as fast). */
const FEED_PACE = 4;

/** The network file as the page host runs it: the same neurons and links, each program the page's. */
export function pageNetwork(net) {
  return {
    ...net,
    neurons: net.neurons.map((n) => {
      const { run, human, env, ...rest } = n;
      if (n.source) return rest;
      if (human) return { ...rest, run: ['page'], timeout: n.timeout ?? PEOPLE_TIMEOUT };
      return { ...rest, run: ['page'] };
    }),
  };
}

export async function openSession({ wasm, network, data, grants }) {
  const mod = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
  const d = structuredClone(data);
  const feed = d.invoices.map((inv) => ({ t: inv.at * FEED_PACE, source: 'invoices', payload: { id: inv.id } }));
  for (const inv of d.invoices) delete inv.at;
  const net = pageNetwork(network);
  const made = []; // the injections made so far, in order: {t, source, payload}
  const decisions = new Map(); // `${neuron}:${invoice}` -> {text, at, by, why}
  let page = null;
  let ledger = [];
  let events = [];
  let t = 0;
  let next = 101 + d.invoices.length;
  const newId = () => {
    while (d.invoices.some((x) => x.id === `INV-${next}`)) next += 1;
    return `INV-${next++}`;
  };

  function programs() {
    const book = []; // this run's ledger: the bank's record of what moved
    ledger = book;
    const reply = (prog, v) => ({ after: TAKES[prog] ?? 100, reply: v === undefined ? { quiet: true } : { answer: v } });
    return {
      call(prog, input, now) {
        if (PEOPLE_NEURONS.includes(prog)) {
          const dec = decisions.get(`${prog}:${input.id}`);
          // Undecided: the person has not answered; the call waits, as a person's does, until the timeout.
          if (!dec) return { after: PEOPLE_TIMEOUT * 2, reply: { quiet: true } };
          return { after: Math.max(0, dec.at - now), reply: { answer: dec.text } };
        }
        switch (prog) {
          case 'match':
            return reply(prog, R.match(input.id, d));
          case 'auto':
            return reply(prog, R.auto(input, d));
          case 'ask':
            return reply(prog, R.ask(input, d));
          case 'ask-dual':
            return reply(prog, R.askDual(input, d));
          case 'dual':
            return reply(prog, R.dual(input.inputs ?? []));
          case 'pay': {
            const id = R.toPay(input);
            if (!id) return reply(prog, undefined);
            const inv = d.invoices.find((x) => x.id === id);
            const key = R.keyOf(inv);
            const first = book.find((p) => p.key === key);
            if (first) return reply(prog, R.alreadyLine(id, first, inv));
            book.push({ id, key, vendor: inv.vendor, amount: inv.amount, t: now + TAKES.pay });
            if (inv.crash) return { after: TAKES.pay, reply: { error: 'connection to the bank dropped after the payment was sent' } };
            return reply(prog, R.paidLine(inv));
          }
          case 'remit':
            return reply(prog, R.remitLine(input));
          case 'lookup': {
            const inv = d.invoices.find((x) => x.id === input.id);
            // The ledger as it stands when the lookup runs.
            return reply(prog, R.lookupLine(input.id, inv, book.filter((p) => p.t <= now)));
          }
          default:
            return { after: 0, reply: { error: `no program for ${prog}` } };
        }
      },
    };
  }

  /** Open the engine and run it again from the start to `t`, with every injection made at its time. */
  async function replay() {
    page = await openPage(mod, net, programs());
    events = [];
    for (const inj of made) {
      page.advance(inj.t);
      page.inject({ source: inj.source, payload: inj.payload });
    }
    page.advance(t);
    events.push(...page.events());
  }
  await replay();

  function injectNow(source, payload) {
    made.push({ t, source, payload });
    page.inject({ source, payload });
  }

  const s = {
    get t() {
      return t;
    },
    /** Run to `to` ms of the run; the feed's invoices are injected at their times on the way. */
    advance(to) {
      for (const f of feed) {
        if (f.done || f.t > to) continue;
        if (f.t > t) {
          page.advance(f.t);
          t = f.t;
        }
        injectNow(f.source, f.payload);
        f.done = true;
      }
      page.advance(to);
      t = Math.max(t, to);
      events.push(...page.events());
    },
    /** A person answers an item on the desk: refused unless the grants give them its neuron and it is still open. */
    async answer(personId, neuron, invoiceId, optionId, why = '') {
      const person = grants.people.find((p) => p.id === personId);
      if (!person) return { status: 404, error: `no person ${personId}` };
      if (!person.answers.includes(neuron)) return { status: 403, error: `${person.name} may not answer this item (it is not granted to them)` };
      const item = s.view().desk.find((x) => x.neuron === neuron && x.id === invoiceId);
      if (!item) return { status: 410, error: 'this item is no longer open' };
      const opt = item.options.find((o) => o.id === optionId);
      if (!opt) return { status: 400, error: `no option ${optionId}` };
      decisions.set(`${neuron}:${invoiceId}`, { text: opt.text, at: t, by: personId, why: why.trim(), option: optionId });
      await replay();
      return { ok: true };
    },
    /** A new invoice from a vendor, arriving now. `matches: false` bills a fifth over its order. */
    send({ vendor, amount, matches = true }) {
      const v = d.vendors[vendor];
      if (!v) throw new Error(`no vendor ${vendor}`);
      const a = Math.max(1, Math.round(Number(amount) || 0));
      const id = newId();
      const prefix = v.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
      d.invoices.push({ id, vendor, number: `${prefix}-${9000 + next}`, amount: a, po: matches ? a : Math.round(a / 1.2), received: true });
      injectNow('invoices', { id });
      return id;
    },
    /** The same vendor invoice again, under a new id of ours: what a vendor's reminder or a double scan looks like. */
    resend(invoiceId) {
      const inv = d.invoices.find((x) => x.id === invoiceId);
      const id = newId();
      d.invoices.push({ ...inv, id, crash: false, resent: true });
      injectNow('invoices', { id });
      return id;
    },
    reconcile(invoiceId) {
      injectNow('reconcile', { id: invoiceId });
    },
    /** Every event the engine reported in this run, oldest first. */
    events: () => events,
    decisions: () => [...decisions.entries()].map(([k, v]) => ({ key: k, ...v })),
    vendors: () => d.vendors,
    limits: () => ({ autoLimit: d.autoLimit, dualLimit: d.dualLimit }),
    view: () => view(events, d, ledger, decisions, t, grants),
  };
  return s;
}

/** What the page shows, read from the engine's events: each invoice's state, the desk's open items, the ledger. */
export function view(events, d, ledger, decisions, now, grants) {
  const pl = (e) => (e.payload?.type === 'text' ? e.payload.text : e.payload?.data);
  const byTrace = new Map();
  const invoices = [];
  const asked = new Map(); // signal id -> {neuron, trace}
  const desk = new Map(); // `${neuron}:${id}` -> item
  const lookups = [];
  for (const e of events) {
    if (e.type === 'signal' && e.from === 'invoices') {
      const inv = d.invoices.find((x) => x.id === pl(e).id);
      const row = { id: inv.id, vendor: d.vendors[inv.vendor].name, number: inv.number, amount: inv.amount, resent: !!inv.resent, at: e.t, state: 'matching', flags: [], route: null, result: null, trace: e.trace, waiting: [] };
      byTrace.set(e.trace, row);
      invoices.push(row);
      continue;
    }
    if (e.type === 'signal' && e.from === 'reconcile') {
      lookups.push({ trace: e.trace, id: pl(e).id, at: e.t, result: null });
      continue;
    }
    const row = byTrace.get(e.trace);
    const lk = lookups.find((l) => l.trace === e.trace);
    if (lk) {
      if (e.type === 'answer' && e.from === 'lookup') lk.result = pl(e);
      continue;
    }
    if (!row) continue;
    if (e.type === 'answer' && e.from === 'match') {
      row.flags = pl(e).flags;
      row.state = 'routing';
    }
    if (e.type === 'signal' && e.from === 'auto') row.route = 'auto';
    if (e.type === 'signal' && e.from === 'ask') row.route = 'controller';
    if (e.type === 'signal' && e.from === 'ask-dual') row.route = 'dual';
    if (e.type === 'signal' && (e.from === 'ask' || e.from === 'ask-dual')) {
      for (const n of e.to) {
        asked.set(e.id, { trace: e.trace });
        desk.set(`${n}:${row.id}`, { neuron: n, id: row.id, signal: e.id, at: e.t, ...pl(e) });
      }
      row.state = 'waiting';
    }
    if (['answer', 'quiet', 'error'].includes(e.type) && ['controller', 'dual-controller', 'cfo'].includes(e.from)) {
      const k = `${e.from}:${row.id}`;
      const item = desk.get(k);
      if (item) item.closed = e.type === 'answer' ? 'answered' : e.type === 'error' ? 'timed out' : 'quiet';
      if (e.type === 'answer' && /^hold /.test(pl(e))) {
        row.state = 'held';
        row.result = 'held by the controller';
      }
      if (e.type === 'error') {
        row.state = 'timed out';
        row.result = 'no answer in time: nothing was paid';
      }
    }
    if (e.type === 'signal' && e.to.includes('pay') && row.state !== 'held') row.state = 'paying';
    if (e.type === 'answer' && e.from === 'pay') {
      const already = /already paid/.test(pl(e));
      row.state = already ? 'duplicate' : 'paid';
      row.result = pl(e);
    }
    if (e.type === 'unknown' && e.neuron === 'pay') {
      row.state = 'unknown';
      row.result = `unknown: ${e.message.replace(/^exit 1: /, '')}`;
    }
    if (e.type === 'finished' && row.state === 'waiting' && row.route === 'dual') {
      // the join's group ended without a payment: one of them denied
      row.state = 'denied';
      row.result = 'not paid: both must approve';
    }
  }
  for (const row of invoices) {
    if (row.state !== 'waiting') continue;
    row.waiting = [...desk.values()].filter((i) => i.id === row.id && !i.closed).map((i) => i.neuron);
    const no = [...desk.values()].filter((i) => i.id === row.id && i.closed && decisions.get(`${i.neuron}:${i.id}`)?.option === 'deny');
    if (row.route === 'dual' && no.length) {
      row.state = 'denied';
      row.result = `denied by ${no.map((i) => grants.people.find((p) => p.id === decisions.get(`${i.neuron}:${i.id}`).by)?.name).join(' and ')}: one No pays nothing`;
    }
  }
  const who = (neuron) => grants.people.filter((p) => p.answers.includes(neuron)).map((p) => p.name);
  const items = [...desk.values()].map((i) => ({ ...i, who: who(i.neuron), decision: decisions.get(`${i.neuron}:${i.id}`) ?? null }));
  return {
    t: now,
    invoices,
    desk: items.filter((i) => !i.closed),
    answered: items.filter((i) => i.closed),
    ledger: ledger.filter((p) => p.t <= now),
    lookups,
  };
}
