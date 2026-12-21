// One agent of the feed demo: a serve neuron, one long-lived process for the
// whole run, shown posts one at a time on stdin (JSON lines).
//
//   node agent.mjs <id> <notebook dir> [<posts at once>]
//
// Every agent is the same program. What makes one different from another is its
// notebook: how many posts of each topic it has taken up. It lives in the
// process and is written to <dir>/<id>.json, so a run's notebooks can be read
// afterwards: when it has changed, at most every 200 ms, and once more when the
// run ends (stdin closes). Not after every post: in a 120-agent broadcast that
// was 36,000 file writes, each one before the reply, each waking every file
// watcher on the machine. An agent takes a post up with a chance that
// grows with its share of experience in that topic, so whatever it happens to
// do early it gets better at, and keeps doing. Taking a post up is leaving a
// note: the answer goes back to the board, with the numbers it decided by
// (share, chance and roll, rounded), so a viewer can show why. Declining is a
// quiet reply.
//
// The chance is drawn from a hash of (agent, post), not from Math.random, so the
// same notebook and the same post always decide the same way.
//
// A serve neuron, not a run neuron: starting a process per post shown cost
// about 8 ms each, which at 120 agents in broadcast (36,000 posts shown) was
// five minutes of process start-up for three seconds of posts.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const TOPICS = 8;
const [id, dir] = process.argv.slice(2);
const file = path.join(dir, `${id}.json`);
const book = { taken: {}, shown: 0 };

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

// Posts at once (maxInflight, default 1): above 1, posts wait in the pipe and
// one wake-up of this process decides several, where at 1 every post waits for
// the reply to the one before. The engine starts calls in the order they
// arrived (SPEC 5.1) and this process reads its lines in order, so its
// decisions are the same either way. The demo asks for 16 in broadcast, where
// it is 36,000 posts shown at 120 agents and nothing else depends on when a
// note lands, and 1 in the feed, whose board picks agents by the notes it has
// already seen.
const INFLIGHT = Math.max(1, Number(process.argv[4] ?? 1) | 0);
const SAVE_MS = 200;
let dirty = true;
let timer = null;
function save() {
  timer = null;
  if (!dirty) return;
  dirty = false;
  fs.writeFileSync(file, JSON.stringify(book));
}
save();

function decide(post) {
  book.shown += 1;
  const total = Object.values(book.taken).reduce((a, b) => a + b, 0);
  const share = ((book.taken[post.topic] ?? 0) + 0.5) / (total + 0.5 * TOPICS);
  const chance = Math.min(0.95, 0.2 + 1.6 * share);
  // FNV-1a of "<agent>|<post>", as a number in [0, 1).
  let h = 0x811c9dc5;
  for (const c of `${id}|${post.id}`) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  const roll = (h >>> 0) / 4294967296;
  const take = roll < chance;
  if (take) book.taken[post.topic] = (book.taken[post.topic] ?? 0) + 1;
  dirty = true;
  if (!timer) timer = setTimeout(save, SAVE_MS);
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return take ? { share: r3(share), chance: r3(chance), roll: r3(roll) } : null;
}

let hello = false;
const lines = readline.createInterface({ input: process.stdin });
lines.on('close', () => {
  clearTimeout(timer);
  save();
});
lines.on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: INFLIGHT });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  const post = m.payload;
  const why = decide(post);
  if (why) send({ type: 'answer', re: m.re, payload: { note: true, agent: id, post: post.id, topic: post.topic, ...why } });
  else send({ type: 'quiet', re: m.re });
});
