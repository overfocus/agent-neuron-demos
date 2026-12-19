// A vault of the salience demo: the program of one hosted vault file (`peer --network vault.json --journal ...`).
// It answers a question from its own notes and ranks them by what the question's words find, times one plus the
// note's salience: the value its own journal holds for the note, aged to now (agent-neuron SPEC 4.5.2, "Reading
// it"). It names the note it ranked first as the place to deposit (`place`, `amount`): the hosted file's
// `ground.deposit` writes it, and its `exit` neuron's reply deposits like any other.
//
//   node vault-journal.mjs <this vault's folder> <vault name> <its journal>
//
// One line in (the question), one line out (the hits). A note is `notes/<file>.md`, the place's name too.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { readJournal } from '../journal.mjs';

const [dir, vault, journal] = process.argv.slice(2);
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'is', 'what', 'which', 'who', 'how', 'for', 'about', 'on']);
const terms = (q) => String(q).toLowerCase().match(/[a-z0-9-]+/g)?.filter((w) => !STOP.has(w)) ?? [];
const count = (text, w) => text.split(w).length - 1;

/** The vault's notes that a question finds, best first, two of them (the text scoring of `vault-serve.mjs`, copied: that program serves on import). */
function ask(q, now = Date.now()) {
  const ts = terms(q);
  const trail = readJournal(journal, now).places;
  const hits = [];
  for (const f of fs.readdirSync(path.join(dir, 'notes')).filter((x) => x.endsWith('.md')).sort()) {
    const text = fs.readFileSync(path.join(dir, 'notes', f), 'utf8');
    const lines = text.split('\n');
    const title = lines[0].replace(/^#\s*/, '');
    const low = text.toLowerCase();
    const found = ts.reduce((a, w) => a + count(low, w) + 3 * count(title.toLowerCase(), w), 0);
    if (!found) continue;
    const note = `notes/${f}`;
    const salience = trail[note]?.value ?? 0;
    hits.push({ note, title, text: found, salience, score: found * (1 + salience) });
  }
  hits.sort((a, b) => b.score - a.score || (a.note < b.note ? -1 : 1));
  return hits.slice(0, 2);
}

readline.createInterface({ input: process.stdin }).once('line', (line) => {
  const p = JSON.parse(line);
  const hits = ask(p.q);
  process.stdout.write(`${JSON.stringify({ kind: 'hits', id: p.id, vault, hits, ...(hits.length && { place: hits[0].note, amount: 1 }) })}\n`);
});
