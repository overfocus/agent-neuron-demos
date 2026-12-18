// Invoices: accounts payable where money moves only when the rules say so.
//
//   npm run demo invoices                 Ada (controller) and Lin (CFO) decide on the desk
//   npm run demo invoices -- --headless   they decide as invoices.data.json says
//
// Watch for: a clean 640 paying on its own; the controller's calls up to 25,000; dual control over it (INV-103:
// both approve and it pays; INV-104: Lin denies and nothing moves); a price off the order and a bank account changed
// yesterday, each shown to Ada as a flag; Lin trying to approve the controller's item and being refused (segregation
// of duties); a resent invoice (INV-106) paid once; and a payment whose connection drops after the money moved
// (INV-108), recorded unknown and settled by a reconcile run that asks the ledger.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, play, state } from '../../lib/desk.mjs';
import { runDir } from '../../lib/engine.mjs';
import { deskLine, printTable } from '../../lib/narrate.mjs';
import { payloadText, startRun } from '../../lib/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, 'invoices.data.json');

export const meta = {
  name: 'invoices',
  title: 'Invoices: money moves only when the rules say so',
  about: 'Accounts payable: small clean invoices pay on their own, the controller decides the middle, two people must approve the large ones; flags go to a person; a duplicate is paid once; an unknown is reconciled.',
  variants: [],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function main({ headless = false, say = console.log } = {}) {
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  const dir = runDir('invoices');
  const inputs = path.join(dir, 'invoices.inputs.jsonl');
  const lines = data.invoices.map((inv) => ({ at: inv.at, source: 'invoices', replaces: inv.id, payload: { id: inv.id } }));
  fs.writeFileSync(inputs, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  say(`${data.invoices.length} invoices. At most ${data.autoLimit} and clean: paid on their own. To ${data.dualLimit}: Ada, the controller. Over it: Ada and Lin, the CFO, both.`);

  const env = { INVOICE_DATA: DATA, DEMO_DIR: dir };
  const run = startRun({
    name: 'invoices',
    title: meta.title,
    dir,
    network: path.join(HERE, 'invoices.network.json'),
    inputs,
    grants: path.join(HERE, 'invoices.grants.json'),
    peopleCount: 2,
    env,
    onDesk: (kind, a) => say(deskLine(run, kind, a)),
    onEvent: (ev) => {
      if (ev.type === 'answer' && ev.from === 'match') {
        const m = JSON.parse(payloadText(ev));
        say(`match: ${m.id} ${m.vendorName} ${m.amount}${m.flags.length ? `  FLAGS: ${m.flags.join('; ')}` : '  clean'}`);
      }
      if (ev.type === 'answer' && ev.from === 'auto') say(`auto: ${JSON.parse(payloadText(ev)).id} pays without a person`);
      if (ev.type === 'answer' && ev.from === 'dual') say(`dual: both approved - ${payloadText(ev)}`);
      if (ev.type === 'answer' && ev.from === 'pay') say(`pay: ${payloadText(ev)}`);
      if (ev.type === 'unknown') say(`pay: UNKNOWN - ${ev.message.split('\n')[0]}`);
    },
  });
  await run.desk;
  printTable(run, say);
  let refused = null;
  if (headless) {
    const { ada, lin } = run.people;
    // Lin, the CFO, tries to approve INV-102 herself: it is the controller's item, and the desk refuses her.
    let item = null;
    for (let i = 0; i < 200 && !item; i++) {
      item = (await state(lin.seat))?.items?.find((it) => it.status === 'waiting' && it.payload.title.startsWith('INV-102'));
      if (!item) await sleep(50);
    }
    if (item) {
      refused = await answer(lin.seat, { item: item.id, kind: 'choose', option: 'pay', why: 'I can sign this off' });
      say(`(Lin answers Ada's INV-102 item: ${refused.status} ${refused.json?.error ?? ''})`);
    }
    const decide = (who) => (it) => {
      const pick = data.headless[who][it.payload.title.split(':')[0]];
      return pick ? { kind: 'choose', option: pick.choose, why: pick.why } : null;
    };
    await Promise.all([play(ada.seat, decide('ada'), () => run.exited), play(lin.seat, decide('lin'), () => run.exited)]);
  }
  await run.done;

  // Every unknown is asked about: a new run reads the ledger by the idempotency key.
  const unknowns = [...new Set(run.events.filter((e) => e.type === 'unknown').map((e) => payloadText(e).match(/INV-\d+/)?.[0]).filter(Boolean))];
  const findings = [];
  if (unknowns.length) {
    say(`\nReconciling ${unknowns.join(', ')}: a new run asks the ledger.`);
    const rdir = path.join(dir, 'reconcile');
    fs.mkdirSync(rdir, { recursive: true });
    const rin = path.join(rdir, 'reconcile.inputs.jsonl');
    fs.writeFileSync(rin, unknowns.map((id, i) => JSON.stringify({ at: i * 100, source: 'reconcile', payload: { id } })).join('\n') + '\n');
    const rec = startRun({ name: 'invoices', title: `${meta.title} - reconcile`, dir: rdir, network: path.join(HERE, 'invoices.network.json'), inputs: rin, env });
    await rec.done;
    for (const e of rec.events.filter((x) => x.type === 'answer' && x.from === 'lookup')) {
      findings.push(payloadText(e));
      say(`lookup: ${payloadText(e)}`);
    }
  }
  const ledger = fs.existsSync(path.join(dir, 'paid.jsonl')) ? fs.readFileSync(path.join(dir, 'paid.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  const remits = run.events.filter((e) => e.type === 'answer' && e.from === 'remit').map((e) => payloadText(e));
  const total = ledger.reduce((s, p) => s + p.amount, 0);
  const notPaid = data.invoices.map((i) => i.id).filter((id) => !ledger.some((p) => p.id === id));
  say('');
  say(`Paid: ${ledger.map((p) => `${p.id} ${p.amount.toLocaleString('en-US')}`).join(', ')} (${total.toLocaleString('en-US')} in all, each invoice once).`);
  const dupOf = (id) => {
    const inv = data.invoices.find((i) => i.id === id);
    return ledger.find((p) => p.key === `${inv.vendor}:${inv.number}`)?.id;
  };
  say(`Not paid: ${notPaid.map((id) => (dupOf(id) ? `${id} (a duplicate of ${dupOf(id)})` : id)).join(', ')}. Unknown: ${unknowns.length}, reconciled. Every decision above has who and why.`);
  return { ledger, remits, unknowns, findings, notPaid, refused: refused?.status ?? null, answers: run.deskAnswers, refusals: run.refusals, code: 0 };
}
