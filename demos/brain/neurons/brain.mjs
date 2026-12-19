// The brain's switchboard: one serve neuron, the only thing that is not a vault.
// It owns no note. It sends a question to every vault (its answer names no `to`:
// every link of the group) and a write to the one vault the write names (`to`),
// and when the vaults' answers come back as one gathered call (SPEC 5.5) it
// merges them: the best notes first, each cited by vault and note. A write's
// answer comes back the same way, one vault's, applied or refused.
//
// level 1 line: a first call carries `payload`; a gathered call carries `inputs`.
import readline from 'node:readline';

const TOP = 5;
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let hello = false;

function merge(inputs) {
  const answers = inputs.filter((x) => x.kind === 'hits');
  if (!answers.length) return inputs.map((x) => ({ ...x }))[0];
  const all = answers.flatMap((a) => a.hits.map((h) => ({ ...h, vault: a.vault })));
  all.sort((x, y) => y.score - x.score || (x.note < y.note ? -1 : 1));
  const cites = all.slice(0, TOP);
  return {
    kind: 'answer',
    id: answers[0].id,
    asked: answers.length,
    vaultsWithHits: new Set(all.map((h) => h.vault)).size,
    citations: cites.map((c) => ({ vault: c.vault, note: c.note, title: c.title, score: c.score })),
    text: cites.map((c) => `${c.snippet || c.title} [${c.note}]`).join(' '),
  };
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: 1 });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  if (Array.isArray(m.inputs)) return send({ type: 'answer', re: m.re, payload: merge(m.inputs.map((x) => x.payload ?? x)), to: [] });
  const p = m.payload;
  if (p.kind === 'write') return send({ type: 'answer', re: m.re, payload: p, to: [p.vault] });
  send({ type: 'answer', re: m.re, payload: p });
});
