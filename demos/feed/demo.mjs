// The feed: identical agents, one board, and a personal feed for each of them.
//
//   npm run demo feed                                  both modes, 24 agents, 240 posts
//   npm run demo feed -- --agents 100 --posts 400     the scale the problem is about
//   npm run demo feed -- --mode feed                  one mode only (broadcast | feed)
//   npm run watch feed -- --agents 120 --posts 600 --every 60 --mode feed
//                                                     the swarm view in agent-neuron-viz
//
// Two outside ideas, put on the engine (agent-neuron decision 0028):
//
// - A board that sends every post to every agent fills every agent with posts it
//   will never use, and has many agents do the same work. Making agents fetch
//   for themselves loses the bigger picture. The middle way is a feed per agent:
//   something that scores each post for each agent and shows it to a few.
// - Agents that start identical can grow into specialists through what they
//   happen to do, leaving notes on a shared board as they go.
//
// Here every agent is the same program (a serve neuron: one process each for the
// whole run) with its own notebook.
// The board is one serve neuron. In broadcast mode its answer names no `to`, so
// every post goes along every link. In feed mode it keeps a record of who left
// notes on which topic and names, in the answer's `to`, the k agents with the
// best record on the post's topic plus one drawn at random. No new engine
// feature: a reply naming a subset of its links (SPEC 3.2, 4.4) is the feed.
//
// The data is invented: eight made-up topics, posts drawn from --seed (default 7).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { startRun } from '../../lib/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const N = (f) => path.join(HERE, 'neurons', f);

export const TOPICS = ['tides', 'glass', 'orchards', 'bridges', 'lanterns', 'beekeeping', 'ferries', 'clocks'];

export const meta = {
  name: 'feed',
  title: 'The feed: identical agents, one board, a personal feed each',
  about: 'Broadcast against a scored feed on the same board: what each agent is shown, how much work is done twice, what nobody picks up, and whether identical agents grow into specialists.',
  variants: ['--agents <n>', '--posts <n>', '--mode <broadcast|feed|both>', '--k <n>', '--seed <n>', '--every <ms>'],
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

/** The network file for one mode: a source, the board, and n identical agents linked both ways. */
export function network({ mode, agents, k, explore, seed, notebooks }) {
  const ids = Array.from({ length: agents }, (_, i) => `a${String(i + 1).padStart(String(agents).length, '0')}`);
  const boardCmd = mode === 'feed' ? ['node', N('board.mjs'), 'feed', String(k), String(explore), String(seed), ids.join(',')] : ['node', N('board.mjs'), 'broadcast'];
  return {
    ids,
    file: {
      version: 0,
      name: `feed-${mode}`,
      description:
        mode === 'feed'
          ? `A board that shows each post to the ${k} agents with the best record on its topic, plus ${explore} at random.`
          : 'A board that shows every post to every agent.',
      neurons: [
        { id: 'posts', description: 'Where posts enter.', source: true },
        { id: 'board', description: mode === 'feed' ? 'Scores each post for each agent and names who sees it.' : 'Passes every post to every agent.', serve: boardCmd, maxHops: 4 },
        ...ids.map((id) => ({
          id,
          description:
            'An agent: takes a post up (a note back to the board) or lets it pass. All agents are the same program; only their notebooks differ. ' +
            'It takes a post when its roll (a hash of agent and post) is under its chance: 0.2 + 1.6 × its share of notes on that topic, at most 0.95.',
          // Broadcast: 16 posts at once (see agent.mjs); the feed: 1.
          serve: ['node', N('agent.mjs'), id, notebooks, mode === 'broadcast' ? '16' : '1'],
          maxHops: 2,
          may: { read: [HERE, notebooks], write: [notebooks] },
        })),
      ],
      links: [{ from: 'posts', to: 'board' }, ...ids.flatMap((id) => [{ from: 'board', to: id }, { from: id, to: 'board' }])],
    },
  };
}

/** The posts: a topic each, drawn from the seed, one every `every` ms. */
export function posts({ count, seed, every = 25 }) {
  const draw = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => {
    const topic = TOPICS[Math.floor(draw() * TOPICS.length)];
    return { at: i * every, source: 'posts', payload: { id: `p${String(i + 1).padStart(3, '0')}`, topic, text: `A question about ${topic}.` } };
  });
}

/** What a run did, read off its trace. */
export function summarize(trace, ids) {
  const shown = Object.fromEntries(ids.map((id) => [id, 0]));
  const notes = Object.fromEntries(ids.map((id) => [id, {}]));
  const takers = {};
  let postsIn = 0;
  for (const e of trace.events) {
    if (e.type === 'signal' && e.from === 'posts') postsIn += 1;
    if (e.type === 'signal' && e.from === 'board') for (const to of e.to) if (to in shown) shown[to] += 1;
    if (e.type === 'answer' && e.from in notes && e.payload?.data?.note) {
      const { topic, post } = e.payload.data;
      notes[e.from][topic] = (notes[e.from][topic] ?? 0) + 1;
      (takers[post] ??= []).push(e.from);
    }
  }
  const deliveries = Object.values(shown).reduce((a, b) => a + b, 0);
  const noteCount = Object.values(takers).reduce((a, t) => a + t.length, 0);
  const covered = Object.keys(takers).length;
  // Specialisation: for each agent with notes, the share of its notes on its own top topic.
  const tops = ids
    .map((id) => {
      const entries = Object.entries(notes[id]);
      const total = entries.reduce((a, [, n]) => a + n, 0);
      if (!total) return null;
      const [topic, n] = entries.sort((x, y) => y[1] - x[1])[0];
      return { id, topic, share: n / total, total };
    })
    .filter(Boolean);
  const meanShare = tops.length ? tops.reduce((a, t) => a + t.share, 0) / tops.length : 0;
  return {
    posts: postsIn,
    deliveries,
    shownPerAgent: deliveries / ids.length,
    notes: noteCount,
    duplicates: noteCount - covered,
    notesPerCoveredPost: covered ? noteCount / covered : 0,
    covered,
    missed: postsIn - covered,
    specialists: tops.length,
    meanTopShare: meanShare,
    topicsWithASpecialist: new Set(tops.filter((t) => t.share >= 0.5).map((t) => t.topic)).size,
    chanceShare: 1 / TOPICS.length,
  };
}

async function runMode(mode, o, say) {
  const dir = runDir(`feed-${mode}`);
  const notebooks = path.join(dir, 'notebooks');
  fs.mkdirSync(notebooks, { recursive: true });
  const { ids, file } = network({ mode, agents: o.agents, k: o.k, explore: o.explore, seed: o.seed, notebooks });
  const netFile = path.join(dir, `feed-${mode}.network.json`);
  fs.writeFileSync(netFile, JSON.stringify(file, null, 2));
  const inputs = path.join(dir, 'posts.jsonl');
  fs.writeFileSync(inputs, posts({ count: o.posts, seed: o.seed, every: o.every }).map((p) => JSON.stringify(p)).join('\n') + '\n');
  say(`${mode}: ${o.agents} agents, ${o.posts} posts${mode === 'feed' ? `, k ${o.k} + ${o.explore} at random` : ''} ...`);
  const started = Date.now();
  const run = startRun({ name: 'feed', title: `${mode}: ${o.agents} agents`, dir, network: netFile, inputs, swarm: { hub: 'board', key: 'topic', keys: TOPICS } });
  const { code } = await run.done;
  const trace = JSON.parse(fs.readFileSync(run.files.trace, 'utf8'));
  return { mode, code, seconds: (Date.now() - started) / 1000, ...summarize(trace, ids) };
}

const pct = (x) => `${Math.round(x * 100)}%`;

export async function main({ say = console.log, flags = [] } = {}) {
  const o = {
    agents: Number(flag(flags, 'agents', 24)),
    posts: Number(flag(flags, 'posts', 240)),
    k: Number(flag(flags, 'k', 3)),
    explore: Number(flag(flags, 'explore', 1)),
    seed: Number(flag(flags, 'seed', 7)),
    every: Number(flag(flags, 'every', 25)),
  };
  const mode = flag(flags, 'mode', 'both');
  const modes = mode === 'both' ? ['broadcast', 'feed'] : [mode];
  const results = {};
  for (const m of modes) results[m] = await runMode(m, o, say);

  say('');
  say(`${''.padEnd(26)}${modes.map((m) => m.padStart(12)).join('')}`);
  const row = (label, f) => say(`${label.padEnd(26)}${modes.map((m) => String(f(results[m])).padStart(12)).join('')}`);
  row('posts shown to agents', (r) => r.deliveries);
  row('shown per agent', (r) => r.shownPerAgent.toFixed(1));
  row('notes left', (r) => r.notes);
  row('same post taken twice+', (r) => r.duplicates);
  row('posts nobody took', (r) => `${r.missed} (${pct(r.missed / r.posts)})`);
  row('agents with notes', (r) => r.specialists);
  row('top-topic share', (r) => `${pct(r.meanTopShare)}`);
  row('topics with a specialist', (r) => `${r.topicsWithASpecialist}/${TOPICS.length}`);
  row('seconds', (r) => r.seconds.toFixed(1));
  say(`\n(a top-topic share of ${pct(1 / TOPICS.length)} is no specialisation at all; a specialist is an agent with half its notes or more on one topic)`);
  const code = Object.values(results).some((r) => r.code !== 0) ? 1 : 0;
  return { code, options: o, ...results };
}
