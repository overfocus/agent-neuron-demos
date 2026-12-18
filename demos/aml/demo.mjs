// AML: transaction monitoring where a case needs two signals, a person files, and a case never outlives its facts.
//
//   npm run demo aml                 Kit, the analyst, decides on the desk (open cust-5120's case before 5 s)
//   npm run demo aml -- --headless   Kit is still reading cust-5120's first case when newer activity replaces it
//
// Each customer's activity goes to three check agents at once (sanctions, velocity, counterparty); the case waits for
// all three (threshold 3) and opens only on two flags or more. One flag is cleared, and the clearing is recorded with
// what every check said. While Kit reads cust-5120's case, a second wire to the same near-match arrives: the engine
// cuts the stale case, the desk withdraws it, Kit's answer to it is refused, and the new case carries both wires.
// Filing with the regulator is an effect.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer, nextItem, pause, play } from '../../lib/desk.mjs';
import { runDir } from '../../lib/engine.mjs';
import { deskLine, printTable } from '../../lib/narrate.mjs';
import { payloadText, startRun } from '../../lib/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, 'aml.data.json');

export const meta = {
  name: 'aml',
  title: 'AML: two signals open a case, a person files, stale cases are withdrawn',
  about: 'Three check agents per customer; a case opens on two flags, one flag is cleared on the record; newer activity withdraws the waiting case and its late answer is refused; filing is an effect.',
  variants: [],
};

export async function main({ headless = false, say = console.log } = {}) {
  const data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  const dir = runDir('aml');
  const inputs = path.join(dir, 'aml.inputs.jsonl');
  const lines = data.feed.map((f) => ({ at: f.at, source: 'activity', replaces: f.customer, payload: { customer: f.customer, txns: f.txns } }));
  fs.writeFileSync(inputs, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  say(`${Object.keys(data.customers).length} customers, ${data.feed.length} batches of activity; three checks each; a case opens on two flags.`);

  const run = startRun({
    name: 'aml',
    title: meta.title,
    dir,
    network: path.join(HERE, 'aml.network.json'),
    inputs,
    grants: path.join(HERE, 'aml.grants.json'),
    peopleCount: 1,
    env: { AML_DATA: DATA, DEMO_DIR: dir },
    onDesk: (kind, a) => say(deskLine(run, kind, a)),
    onEvent: (ev) => {
      if (ev.type === 'signal' && ev.from === 'activity') say(`activity: ${ev.payload.data.customer} ${ev.payload.data.txns.join(', ')}`);
      if (ev.type === 'answer' && ['sanctions', 'velocity', 'counterparty'].includes(ev.from)) {
        const r = JSON.parse(payloadText(ev));
        if (r.hit) say(`${ev.from}: FLAG ${r.customer} - ${r.note}`);
      }
      if (ev.type === 'answer' && ev.from === 'clear') say(`clear: ${payloadText(ev)}`);
      if (ev.type === 'drop' && ev.neuron === 'analyst') say(`desk: the case at analyst is withdrawn (${ev.reason}, ${ev.phase}): newer activity replaced it`);
      if (ev.type === 'answer' && ev.from === 'file') say(`file: ${payloadText(ev)}`);
    },
  });
  await run.desk;
  printTable(run, say);
  let late = null;
  if (headless) {
    const seat = run.people.kit.seat;
    const first = await nextItem(seat, (i) => i.payload.title.startsWith('cust-5120'));
    say(`(Kit opens "${first.payload.title}" and starts reading...)`);
    await nextItem(seat, (i) => i.id !== first.id && i.payload.title.startsWith('cust-5120'));
    await pause();
    late = await answer(seat, { item: first.id, kind: 'choose', option: 'file', why: 'a near-match on the sanctions list' });
    say(`(Kit answers the first cust-5120 case anyway: ${late.status} ${late.json?.error ?? ''})`);
    await play(
      seat,
      (it) => {
        const pick = data.headless[it.payload.title.split(' ')[0]];
        return pick ? { kind: 'choose', option: pick.choose, why: pick.why } : null;
      },
      () => run.exited,
    );
  }
  await run.done;
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').filter(Boolean) : []);
  const reports = read('reports.log');
  const cleared = read('cleared.jsonl').map((l) => JSON.parse(l));
  const closed = run.deskAnswers.filter((a) => /^close /.test(String(a.text ?? a.option ?? ''))).length;
  say('');
  say(`Filed: ${reports.join('; ') || 'nothing'}.`);
  say(`Cleared on the record: ${cleared.map((c) => `${c.customer} (${c.hits} of 3)`).join(', ')}. Every case and every clearing says which check said what.`);
  return { reports, cleared, late: late?.status ?? null, answers: run.deskAnswers, closed, code: 0 };
}
