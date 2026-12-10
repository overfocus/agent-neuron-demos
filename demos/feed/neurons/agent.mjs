// One agent of the feed demo: a run neuron, started once per post it is shown.
//
//   node agent.mjs <id> <notebook dir>
//
// Every agent is the same program. What makes one different from another is its
// notebook (<dir>/<id>.json): how many posts of each topic it has taken up. An
// agent takes a post up with a chance that grows with its share of experience in
// that topic, so whatever it happens to do early it gets better at, and keeps
// doing. Taking a post up is leaving a note: the answer goes back to the board.
// Declining is quiet.
//
// The chance is drawn from a hash of (agent, post), not from Math.random, so the
// same notebook and the same post always decide the same way.
import fs from 'node:fs';
import path from 'node:path';

const [id, dir] = process.argv.slice(2);
const post = JSON.parse(fs.readFileSync(0, 'utf8'));
const file = path.join(dir, `${id}.json`);
const book = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { taken: {}, shown: 0 };
book.shown += 1;

const TOPICS = 8;
const total = Object.values(book.taken).reduce((a, b) => a + b, 0);
const share = ((book.taken[post.topic] ?? 0) + 0.5) / (total + 0.5 * TOPICS);
const chance = Math.min(0.95, 0.2 + 1.6 * share);

// FNV-1a of "<agent>|<post>", as a number in [0, 1).
let h = 0x811c9dc5;
for (const c of `${id}|${post.id}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
const roll = (h >>> 0) / 4294967296;

if (roll < chance) {
  book.taken[post.topic] = (book.taken[post.topic] ?? 0) + 1;
  fs.writeFileSync(file, JSON.stringify(book));
  process.stdout.write(JSON.stringify({ note: true, agent: id, post: post.id, topic: post.topic }));
} else {
  fs.writeFileSync(file, JSON.stringify(book));
}
