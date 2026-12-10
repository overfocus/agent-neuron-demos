// The board of the feed demo: one serve neuron that every post and every note
// passes through.
//
//   node board.mjs feed <k> <explore> <seed> <agent ids, comma-separated>
//   node board.mjs broadcast
//
// broadcast: every post goes on along every link, to every agent: the answer
// names no `to`.
//
// feed: a personal feed. The board keeps, per agent, how many notes it has left
// on each topic (what it saw on the board; it never reads an agent's notebook),
// and sends each post only to the k agents whose record on that topic is best,
// plus `explore` more drawn at random from the rest, by naming them in the
// answer's `to`. Ties break by the seeded draw, so identical agents are told
// apart only by what they then do. A note is recorded and answered quiet: it
// goes no further.
import readline from 'node:readline';

const [mode, k = '3', explore = '1', seed = '7', ids = ''] = process.argv.slice(2);
const agents = ids.split(',').filter(Boolean);
const record = Object.fromEntries(agents.map((a) => [a, {}]));

let s = Number(seed) >>> 0;
const draw = () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const lines = readline.createInterface({ input: process.stdin });
let hello = false;
lines.on('line', (line) => {
  const m = JSON.parse(line);
  if (!hello) {
    hello = true;
    return send({ v: 1, type: 'ready', maxInflight: 1 });
  }
  if (m.type === 'ping') return send({ type: 'pong', n: m.n });
  if (m.type === 'cancel') return send({ type: 'quiet', re: m.re });
  if (m.type !== 'signal') return;
  const p = m.payload;
  if (p.note) {
    const r = (record[p.agent] ??= {});
    r[p.topic] = (r[p.topic] ?? 0) + 1;
    return send({ type: 'quiet', re: m.re });
  }
  if (mode === 'broadcast') return send({ type: 'answer', re: m.re, payload: p });
  const ranked = agents
    .map((a) => ({ a, score: record[a][p.topic] ?? 0, tie: draw() }))
    .sort((x, y) => y.score - x.score || x.tie - y.tie);
  const chosen = ranked.slice(0, Number(k)).map((r) => r.a);
  const rest = ranked.slice(Number(k)).map((r) => r.a);
  for (let i = 0; i < Number(explore) && rest.length; i++) chosen.push(rest.splice(Math.floor(draw() * rest.length), 1)[0]);
  send({ type: 'answer', re: m.re, payload: p, to: chosen });
});
