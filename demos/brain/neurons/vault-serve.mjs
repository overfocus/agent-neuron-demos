// The vaults of the brain demo: every vault is a neuron `v-<i>` of the network and
// this one shared serve program holds them all (SPEC 2.10), one folder each under
// the vaults root it is started with. A vault owns exactly its own folder: it reads
// its notes to answer a question, and it applies a write to its own notes or refuses
// it. Nothing else touches a vault's files.
//
//   node vault-serve.mjs <vaults root>
//
// Signals (the signal line's `as` names the vault):
//   {kind: 'ask', id, q}                    -> {kind: 'hits', id, vault, hits: [{note, title, score, snippet}]}
//   {kind: 'write', id, vault, note, text}  -> {kind: 'written', ...} or {kind: 'refused', reason, ...}
// A note is cited as `<vault>/<file>.md`. A write is refused when the note's path
// leaves the vaults root (reason `outside-may-write`, what the file's `may.write`
// declares) or names a note another vault owns (`not-owner`).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const root = path.resolve(process.argv[2]);
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'is', 'what', 'which', 'who', 'how', 'for', 'about', 'on']);
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

const terms = (q) => String(q).toLowerCase().match(/[a-z0-9-]+/g)?.filter((w) => !STOP.has(w)) ?? [];
const count = (text, w) => text.split(w).length - 1;

function ask(vault, q) {
  const dir = path.join(root, vault);
  const ts = terms(q);
  const hits = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort() : []) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const lines = text.split('\n');
    const title = lines[0].replace(/^#\s*/, '');
    const low = text.toLowerCase();
    const score = ts.reduce((a, w) => a + count(low, w) + 3 * count(title.toLowerCase(), w), 0);
    if (!score) continue;
    const snippet = lines.slice(1).find((l) => ts.some((w) => l.toLowerCase().includes(w)))?.trim() ?? '';
    hits.push({ note: `${vault}/${f}`, title, score, snippet });
  }
  hits.sort((a, b) => b.score - a.score || (a.note < b.note ? -1 : 1));
  return hits.slice(0, 2);
}

function write(vault, m) {
  const note = String(m.note ?? '');
  const target = path.resolve(root, note);
  const refuse = (reason, why) => ({ kind: 'refused', id: m.id, vault, note, reason, why });
  if (path.relative(root, target).startsWith('..') || path.isAbsolute(path.relative(root, target))) {
    return refuse('outside-may-write', `${note} is outside the vaults this file may write`);
  }
  const owner = path.relative(root, target).split(path.sep)[0];
  if (owner !== vault) return refuse('not-owner', `${note} belongs to ${owner}, not ${vault}`);
  if (!target.endsWith('.md')) return refuse('not-a-note', `${note} is not a markdown note`);
  const existed = fs.existsSync(target);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, String(m.text ?? ''));
  return { kind: 'written', id: m.id, vault, note, created: !existed };
}

let hello = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: 4096 });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  const vault = m.as;
  if (!/^v-\d+$/.test(vault ?? '')) return send({ type: 'error', re: m.re, message: `a signal for '${vault}', not a vault v-<i>` });
  const p = m.payload;
  if (p.kind === 'ask') return send({ type: 'answer', re: m.re, payload: { kind: 'hits', id: p.id, vault, hits: ask(vault, p.q) } });
  if (p.kind === 'write') return send({ type: 'answer', re: m.re, payload: write(vault, p) });
  send({ type: 'error', re: m.re, message: `unknown kind '${p.kind}'` });
});
