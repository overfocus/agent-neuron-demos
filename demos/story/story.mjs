// The story: the neuron that owns the book. It asks the writers for a next passage, and puts what they wrote to the readers.
//
//   node story.mjs --readers you [--writers noir,joker,dreamer] [--echo echo]
//
// The book is a tree, kept in the file STORY_BOOK names. Every passage a writer sends is kept, chosen or not, so going
// back adds a branch and loses nothing. There is one word for every move, a passage's id: a choice, a way back and
// another try are all "go to n3". What a reader's button sends is its words and then "(n3#7)": the passage, and the number
// of the question, so that a late vote on an old question is known for one.
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? [] : process.argv[i + 1].split(','); };
const WRITERS = arg('writers'), READERS = arg('readers'), [ECHO] = arg('echo');
const FILE = process.env.STORY_BOOK;
const PAGE = 'page'; // the one key: a newer question, to anyone, replaces the older ones

const book = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : JSON.parse(fs.readFileSync(fileURLToPath(new URL('opening.json', import.meta.url)), 'utf8'));
const save = () => { fs.writeFileSync(`${FILE}.new`, JSON.stringify(book, null, 2)); fs.renameSync(`${FILE}.new`, FILE); };
const children = (id) => Object.values(book.passages).filter((p) => p.after === id);
const path = (id) => { const p = book.passages[id]; return p.after ? [...path(p.after), p] : [p]; };

/** Go to a passage: put its next passages to the readers, or ask for some when it has none. */
function go(id, news = []) {
  book.at = id;
  book.question += 1;
  save();
  if (children(id).length || !WRITERS.length) return ask(id, news);
  const story = path(id).map(({ text }) => text);
  return { payload: { tool: 'continue', arguments: { story }, carry: { after: id, question: book.question } }, to: [...WRITERS, ...(ECHO ? [ECHO] : [])], replaces: PAGE };
}

/** The question a reader sees: this passage, what may come next, and the way back. */
function ask(id, news = []) {
  const p = book.passages[id], next = children(id), to = (x, words) => `${words} (${x}#${book.question})`;
  return {
    payload: {
      title: `${book.title}, page ${path(id).length}`,
      notes: [...news, p.text, ...next.map((n) => `${n.by}: ${n.text}`)],
      options: [
        ...next.map((n) => ({ id: n.id, label: `${n.by}: ${n.label}`, text: to(n.id, n.label) })),
        ...(next.length ? [] : [{ id: 'again', label: 'Ask the writers again', text: to(id, 'Ask again') }]),
        ...(p.after ? [{ id: 'back', label: 'Go back a page', text: to(p.after, 'Go back') }] : []),
      ],
    },
    to: READERS,
    replaces: PAGE,
  };
}

/** What the writers sent. It is kept whatever happened meanwhile, and shown only if nobody has moved on. */
function written(replies, carry, asked) {
  replies.sort((a, b) => asked.indexOf(a.by) - asked.indexOf(b.by)); // they come in the order they finished
  for (const { by, result } of replies) {
    const id = `n${Object.keys(book.passages).length}`;
    book.passages[id] = { id, after: carry.after, by, label: result.label, text: result.text };
  }
  save();
  if (carry.question !== book.question) return null;
  const missing = asked.filter((w) => !replies.some((r) => r.by === w));
  if (missing.length === asked.length) return ask(carry.after, ['(No writer answered. They may be stuck, or this story may have used up its budget: the terminal says which.)']);
  return ask(carry.after, missing.length ? [`(${missing.join(' and ')} sent nothing this time)`] : []);
}

/** The readers' votes: the most wanted passage, and on a tie the one asked for first. */
function voted(votes) {
  const now = votes.map((v) => (/\((n\d+)#(\d+)\)$/.exec(v) ?? []).slice(1)).filter(([id, q]) => book.passages[id] && Number(q) === book.question).map(([id]) => id);
  if (!now.length) return null;
  const count = (id) => now.filter((v) => v === id).length;
  const won = now.reduce((best, id) => (count(id) > count(best) ? id : best));
  return go(won, READERS.length > 1 ? [`(${count(won)} of ${READERS.length} readers chose this)`] : []);
}

function read({ payload, inputs = [payload], from = [] }) {
  if (payload === 'start') return go(book.at);
  if (book.passages[payload]) return go(payload); // typed by a person: a plain id, at any time
  if (inputs.some((i) => i?.tool)) {
    const replies = inputs.map((i, k) => ({ by: from[k] ?? WRITERS[0], result: i.result })).filter((r) => r.result);
    return written(replies, inputs[0].carry, WRITERS);
  }
  return voted(inputs);
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.type === 'hello') send({ type: 'ready', v: 1 });
  if (m.type === 'ping') send({ type: 'pong', n: m.n });
  if (m.type === 'signal') {
    const answer = read(m);
    send(answer ? { type: 'answer', re: m.re, ...answer } : { type: 'quiet', re: m.re });
  }
});
