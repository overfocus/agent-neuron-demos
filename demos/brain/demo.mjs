// The brain: many vaults, each owned by a neuron, one network.
//
//   npm run demo brain                          12 vaults: questions, writes, a merged cited answer
//   npm run demo brain -- --vaults 100          (or 1000)
//   npm run demo brain -- --peers 3             the vaults placed by range on 3 loopback peers (one machine)
//   npm run demo brain -- --bench               12, 100 and 1,000 vaults: the measured numbers
//   npm run demo brain -- --salience            three vaults on journals, the same question twice a day apart: the notes run 1 used rank higher
//                                               (its own three vaults: --vaults, --seed and --record do not apply)
//   npm run demo brain -- --record <dir>        real runs kept as files for the site: viewer scenarios (12 and 100 vaults), brain.json, brain-100.json and brain-salience.json (see record())
//
// A vault is an Obsidian-style folder of markdown notes with [[wikilinks]]. Each
// is owned by one neuron `v-<i>` (the copies of one counted entry `v`, agent-neuron
// v0.14.0 or later, served by one shared program, `neurons/vault-serve.mjs`). The
// switchboard (`neurons/brain.mjs`) fans a question out to every vault (an answer
// that names no `to`) and merges what comes back as one gathered call (`gather`,
// SPEC 5.5): the best notes, each cited by vault and note. A write is one signal to
// the vault it names (`to`); that vault applies it or refuses it (a note it does not
// own, a path outside what the file's `may.write` declares), and the trace records
// both. There is no shared writable store and nothing to merge.
//
// Salience is `--salience` (neurons/vault-journal.mjs, salience.mjs): three vaults, each its owner's peer with
// a journal (agent-neuron decision 0035, v0.19.0 or later); a vault ranks by what its own journal says it used.
//
// The data is invented: eight made-up topics and the vaults and notes drawn from --seed.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ENGINE, ensureEngine, runDir } from '../../lib/engine.mjs';
import { startPeer, writePeers } from '../../lib/peers.mjs';
import { startRun } from '../../lib/run.mjs';
import * as memory from './salience.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const meta = {
  name: 'brain',
  title: 'The brain: many owned vaults, one merged cited answer',
  about: 'A brain made of vaults of markdown notes, each owned by a neuron: a question fans out and comes back as one cited answer; a write goes to the one vault that owns the note, which applies or refuses it.',
  variants: ['--vaults <n>', '--peers <n>', '--salience', '--bench', '--seed <n>', '--record <dir>'],
};

// Invented material: each topic has its own nouns; a vault leans on two topics.
export const TOPICS = {
  tides: ['harbour', 'ebb', 'mooring', 'spring tide', 'sandbar', 'buoy', 'slipway', 'breakwater'],
  glass: ['furnace', 'blowpipe', 'annealing', 'cullet', 'lampwork', 'kiln', 'marver', 'pontil'],
  orchards: ['pruning', 'grafting', 'cider', 'rootstock', 'windfall', 'blossom', 'espalier', 'press'],
  bridges: ['girder', 'abutment', 'pier', 'span', 'rivet', 'suspension', 'cantilever', 'deck'],
  lanterns: ['wick', 'shutter', 'tallow', 'lens', 'bracket', 'chimney', 'reflector', 'hook'],
  beekeeping: ['hive', 'smoker', 'brood', 'swarm', 'honeycomb', 'queen', 'frame', 'nectar'],
  ferries: ['ramp', 'timetable', 'hawser', 'deckhand', 'crossing', 'ticket', 'berth', 'wake'],
  clocks: ['escapement', 'pendulum', 'mainspring', 'dial', 'chime', 'balance', 'winding', 'gear'],
};
const NAMES = Object.keys(TOPICS);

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

const NOTES_PER_VAULT = 4;

/** Write `vaults` invented vaults under `root`: `v-<i>/<topic>-<k>.md`, each linking to a sibling and, now and then, to another vault. */
export function makeVaults(root, vaults, seed) {
  const draw = mulberry32(seed);
  const pick = (a) => a[Math.floor(draw() * a.length)];
  for (let i = 0; i < vaults; i++) {
    const own = [NAMES[i % NAMES.length], NAMES[(i * 3 + 1) % NAMES.length]];
    const dir = path.join(root, `v-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let k = 0; k < NOTES_PER_VAULT; k++) {
      const topic = own[k % 2];
      const [a, b] = [pick(TOPICS[topic]), pick(TOPICS[topic])];
      const sibling = `${own[(k + 1) % 2]}-${(k + 1) % NOTES_PER_VAULT}`;
      const far = `v-${Math.floor(draw() * vaults)}/${NAMES[Math.floor(draw() * NAMES.length)]}-${k % 2 ? 1 : 0}`;
      const body = [
        `# ${topic} ${a} ${k}`,
        '',
        `Notes on ${topic}: the ${a} matters because of the ${b}, and the keeper of this vault learned it by doing.`,
        `See also [[${sibling}]] and, from another vault, [[${far}]].`,
        '',
      ].join('\n');
      fs.writeFileSync(path.join(dir, `${topic}-${k}.md`), body);
    }
  }
}

/** The network file: a source, the switchboard, and the vaults as the copies of one counted entry. */
export function network({ vaults, dir }) {
  const vaultFile = path.join(dir, 'vault.neuron.json');
  fs.writeFileSync(
    vaultFile,
    JSON.stringify(
      {
        version: '0.15',
        description: 'A vault: a folder of markdown notes it owns. It answers a question from its own notes and applies or refuses a write to them. One shared program holds every vault, each by its id.',
        serve: ['node', path.join(HERE, 'neurons', 'vault-serve.mjs'), 'vaults'],
        share: true,
        effect: true,
        timeout: 10000,
        may: { read: ['vaults'], write: ['vaults'] },
      },
      null,
      2,
    ),
  );
  return {
    version: '0.15',
    name: 'brain',
    description: `${vaults} vaults, each owned by a neuron. A question goes to every vault and comes back as one cited answer; a write goes to the one vault it names.`,
    neurons: [
      { id: 'ask', description: 'Where questions and writes enter.', source: true },
      {
        id: 'brain',
        description: 'Sends a question to every vault, a write to the vault it names, and merges the answers into one cited answer.',
        serve: ['node', path.join(HERE, 'neurons', 'brain.mjs')],
        gather: true,
        within: 20000,
        maxHops: 4,
      },
      { id: 'v', neuron: 'vault.neuron.json', count: vaults, maxHops: 4 },
    ],
    links: [
      { from: 'ask', to: 'brain' },
      { from: 'brain', to: 'v', group: true },
      { from: 'v', to: 'brain', group: true },
    ],
  };
}

/** The ranges of vaults a peer each holds, as placement keys: `v-0..v-3`, or `v-7` for one. */
export function placement(vaults, peers) {
  const out = {};
  for (let k = 0; k < peers; k++) {
    const a = Math.floor((k * vaults) / peers);
    const b = Math.floor(((k + 1) * vaults) / peers) - 1;
    out[a === b ? `v-${a}` : `v-${a}..v-${b}`] = `p${k}`;
  }
  return out;
}

const QUESTIONS = ['tides harbour mooring', 'clocks escapement pendulum', 'beekeeping hive swarm', 'bridges girder span'];

/** The inputs: questions, a write that is applied and a question that finds it, and the refused writes. */
export function script(vaults, gap) {
  const lines = [];
  const add = (payload) => lines.push({ at: lines.length * gap, source: 'ask', payload });
  QUESTIONS.slice(0, 2).forEach((q, i) => add({ kind: 'ask', id: `q${i + 1}`, q }));
  const mine = Math.min(3, vaults - 1);
  const other = (mine + 1) % vaults;
  add({ kind: 'write', id: 'w1', vault: `v-${mine}`, note: `v-${mine}/quillfeather-0.md`, text: `# quillfeather\n\nA note about the quillfeather ledger, added to this vault by its owner. See [[v-${mine}/tides-0]].\n` });
  add({ kind: 'ask', id: 'q3', q: 'quillfeather ledger' });
  // refused: v-<mine> is told to write a note that v-<other> owns, and one outside the vaults.
  add({ kind: 'write', id: 'w2', vault: `v-${mine}`, note: `v-${other}/tides-0.md`, text: '# overwritten\n' });
  add({ kind: 'write', id: 'w3', vault: `v-${mine}`, note: `v-${mine}/../../escape.md`, text: '# escaped\n' });
  QUESTIONS.slice(2).forEach((q, i) => add({ kind: 'ask', id: `q${i + 4}`, q }));
  return lines;
}

/** What a run did, read off its trace: per input (a trace each), its answer, its calls, its lines and its time. */
export function summarize(trace, { vaults }) {
  const inputs = {}; // input id -> {trace, t0, lines, calls, to}
  for (const e of trace.events) {
    const d = e.payload?.data;
    if (e.type === 'signal' && e.from === 'ask') inputs[d.id] = { id: d.id, kind: d.kind, trace: e.trace, t0: e.t, lines: 0, calls: 0 };
  }
  const byTrace = Object.fromEntries(Object.values(inputs).map((i) => [i.trace, i]));
  const answers = [];
  const writes = [];
  for (const e of trace.events) {
    const i = byTrace[e.trace];
    if (!i) continue;
    i.lines += 1;
    const d = e.payload?.data;
    if (e.type === 'signal' && e.from === 'brain' && d?.kind === 'write') i.to = e.to; // the one owner the write was sent to
    if (e.type === 'answer' && /^v-\d+$/.test(e.from)) {
      i.calls += 1;
      if (d?.kind === 'written' || d?.kind === 'refused') writes.push({ ...d, owner: e.from, to: i.to, t: e.t });
    }
    if (e.type === 'answer' && e.from === 'brain' && d?.kind === 'answer') {
      answers.push({ ...d, ms: e.t - i.t0 });
      i.ms = e.t - i.t0;
    }
    if (e.type === 'answer' && e.from === 'brain' && d?.kind === 'write') i.write = true;
  }
  const write = Object.fromEntries(writes.map((w) => [w.id, w]));
  for (const w of writes) inputs[w.id].ms = w.t - inputs[w.id].t0;
  return { answers, writes, write, inputs, vaults, events: trace.events.length };
}

function engineVersion() {
  const r = spawnSync(ENGINE, ['--version'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'unknown';
}

/** One run of the brain: vaults made, network checked and run. */
export async function once(o, say) {
  const dir = runDir(o.peers ? `brain-peers${o.peers}` : 'brain');
  const root = path.join(dir, 'vaults');
  makeVaults(root, o.vaults, o.seed);
  const netFile = path.join(dir, 'brain.network.json');
  fs.writeFileSync(netFile, JSON.stringify(network({ vaults: o.vaults, dir }), null, 2));
  const engine = ensureEngine();
  const chk = spawnSync(engine, ['check', netFile], { encoding: 'utf8' });
  if (chk.status !== 0) throw new Error(`neuron-engine check refused the network:\n${chk.stdout}${chk.stderr}`);
  const inFile = path.join(dir, 'inputs.jsonl');
  const gap = o.gap ?? Math.max(250, o.vaults * 2);
  fs.writeFileSync(inFile, script(o.vaults, gap).map((l) => JSON.stringify(l)).join('\n') + '\n');

  const workers = [];
  const stop = () => workers.forEach((w) => w.kill());
  process.on('exit', stop);
  let peersFile;
  try {
    if (o.peers) {
      const token = randomBytes(16).toString('hex');
      for (let k = 0; k < o.peers; k++) workers.push(await startPeer({ engine, name: `p${k}`, cwd: dir, args: ['--serve'], token, log: path.join(dir, `peer-p${k}.log`) }));
      peersFile = writePeers(path.join(dir, 'peers.json'), {
        self: 'brain',
        peers: workers.map((w) => ({ name: w.name, address: `127.0.0.1:${w.port}`, token })),
        placement: placement(o.vaults, o.peers),
      });
      say(`brain: ${o.vaults} vaults placed by range on ${o.peers} peers, all on this machine (${workers.map((w) => `${w.name} :${w.port}`).join(', ')})`);
    }
    const started = Date.now();
    const run = startRun({ name: 'brain', title: `brain: ${o.vaults} vaults`, dir, network: netFile, inputs: inFile, tail: false, peers: peersFile });
    const { code } = await run.done;
    const seconds = (Date.now() - started) / 1000;
    const trace = JSON.parse(fs.readFileSync(run.files.trace, 'utf8'));
    return { code, seconds, dir, root, files: { network: netFile, trace: run.files.trace }, workers: workers.map((w) => ({ name: w.name, pid: w.child.pid })), ...summarize(trace, o) };
  } finally {
    stop();
    process.off('exit', stop);
  }
}

function report(r, say) {
  for (const q of r.answers) {
    say(`\n${q.id}: ${q.asked} vaults asked, ${q.vaultsWithHits} had something; one answer, cited from ${new Set(q.citations.map((c) => c.vault)).size} vaults, in ${q.ms} ms:`);
    for (const c of q.citations) say(`  [${c.note}] ${c.title}`);
  }
  say('');
  for (const w of r.writes) say(`write ${w.id}: sent to ${w.to.join(', ')}; ${w.owner} ${w.kind === 'written' ? `applied it (${w.note})` : `refused it (${w.reason}: ${w.why})`}`);
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** The numbers of a run, as the site will show them. */
export function measures(r) {
  const qs = Object.values(r.inputs).filter((i) => i.kind === 'ask');
  const ws = Object.values(r.inputs).filter((i) => i.kind === 'write');
  return {
    vaults: r.vaults,
    questions: qs.length,
    answerMsMedian: median(qs.map((q) => q.ms)),
    answerMsMax: Math.max(...qs.map((q) => q.ms)),
    vaultCallsPerQuestion: median(qs.map((q) => q.calls)),
    vaultCallsPerWrite: median(ws.map((w) => w.calls)),
    writesApplied: r.writes.filter((w) => w.kind === 'written').length,
    writesRefused: r.writes.filter((w) => w.kind === 'refused').length,
    traceLinesPerQuestion: median(qs.map((q) => q.lines)),
    traceLinesPerWrite: median(ws.map((w) => w.lines)),
    traceLines: r.events,
  };
}

export async function main({ say = console.log, flags = [] } = {}) {
  const o = {
    vaults: Number(flag(flags, 'vaults', 12)),
    peers: Number(flag(flags, 'peers', 0)),
    seed: Number(flag(flags, 'seed', 5)),
    gap: flags.includes('--gap') ? Number(flag(flags, 'gap')) : undefined,
  };
  if (!Number.isInteger(o.vaults) || o.vaults < 2) throw new Error('--vaults is a whole number, at least 2');
  if (!Number.isInteger(o.peers) || o.peers < 0 || o.peers > o.vaults) throw new Error('--peers is a whole number of peers (0: none), no more than the vaults');
  if (flags.includes('--salience')) return memory.main({ say });
  if (flags.includes('--record')) {
    const dir = flag(flags, 'record', '');
    if (!dir || dir.startsWith('--')) throw new Error('--record names a directory: npm run demo brain -- --record runs/brain-record');
    return record(path.resolve(dir), o, say);
  }
  if (flags.includes('--bench')) return bench(o, say);
  say(`brain: ${o.vaults} invented vaults under runs/, one counted entry of one shared program`);
  const r = await once(o, say);
  report(r, say);
  const m = measures(r);
  say(`\n${r.code === 0 ? 'done' : `engine exited ${r.code}`}: ${m.questions} questions, median ${m.answerMsMedian} ms, ${m.vaultCallsPerQuestion} vault calls a question, writes ${m.writesApplied} applied / ${m.writesRefused} refused, ${m.traceLinesPerQuestion} trace lines a question`);
  return { code: r.code, ...r, measures: m };
}

/** 12, 100 and 1,000 vaults on this machine, and the numbers. */
async function bench(o, say) {
  const rows = [];
  for (const [vaults, peers] of [[12, 0], [100, 0], [1000, 0], [1000, 4]]) {
    const r = await once({ ...o, vaults, peers }, () => {});
    rows.push({ ...measures(r), peers, seconds: r.seconds, code: r.code });
  }
  const version = engineVersion();
  say(`engine: ${version} (everything on one machine; the last row's vaults on 4 loopback peers)`);
  say(['vaults', 'peers', 'questions', 'median ms', 'max ms', 'vault calls/q', 'writes applied', 'writes refused', 'trace lines/q', 'trace lines/write'].join('\t'));
  for (const m of rows) say([m.vaults, m.peers, m.questions, m.answerMsMedian, m.answerMsMax, m.vaultCallsPerQuestion, m.writesApplied, m.writesRefused, m.traceLinesPerQuestion, m.traceLinesPerWrite].join('\t'));
  const out = path.join(runDir('brain-bench'), 'bench.json');
  fs.writeFileSync(out, JSON.stringify({ engine: version, rows }, null, 2));
  say(`written to ${out}`);
  return { code: rows.some((r) => r.code !== 0) ? 1 : 0, engine: version, rows };
}

// --record: real runs kept as files the site replays. Nothing is simulated: the scenarios hold the engine's
// own events (slimmed, as the site's scene scripts slim them) and brain.json is read off the traces and the vault folders.

/** The fields the viewer reads; of a payload only the small ones (the hits list is dropped: its notes are in brain.json). */
function slim(e) {
  const o = { type: e.type, t: e.t };
  for (const k of ['id', 'from', 'to', 'neuron', 'reason', 'replyTo', 'cause', 'status', 'what', 'message', 'code']) if (e[k] !== undefined) o[k] = e[k];
  const d = e.payload?.type === 'json' ? e.payload.data : null;
  if (d && typeof d === 'object') {
    const keep = {};
    for (const k of ['kind', 'id', 'vault', 'q', 'note', 'reason']) if (d[k] !== undefined) keep[k] = d[k];
    if (Object.keys(keep).length) o.payload = { type: 'json', data: keep };
  }
  return o;
}

/** The viewer's own placement (SPEC 2.2 `at`, descriptive): the vaults on a sphere round the switchboard, the source off to one side. */
function place(neurons) {
  const vs = neurons.filter((n) => /^v-\d+$/.test(n.id));
  const at = { ask: [-2.2, 0, 0], brain: [0, 0, 0] };
  vs.forEach((n, i) => {
    const y = 1 - (2 * (i + 0.5)) / vs.length;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    at[n.id] = [Math.cos(a) * r, y, Math.sin(a) * r].map((x) => Math.round(x * 1000) / 1000);
  });
  return neurons.map((n) => (at[n.id] ? { ...n, at: at[n.id] } : n));
}

function scenario(r, title) {
  const t = JSON.parse(fs.readFileSync(r.files.trace, 'utf8'));
  const network = { name: t.demo ?? 'brain', description: t.description ?? '', neurons: place(t.neurons ?? []), links: t.links ?? [] };
  // The viewer needs a `swarm` hint to play a scenario: the switchboard is the hub and an item is coloured by its input id.
  const swarm = { hub: 'brain', key: 'id', item: 'id', keys: Object.keys(r.inputs) };
  return { title, network, swarm, events: (t.events ?? []).map(slim), autoplay: true };
}

const noteTitle = (file) => (fs.readFileSync(file, 'utf8').match(/^# (.*)$/m) ?? [])[1] ?? path.basename(file);

/** Vaults, notes and wikilinks read off the folders a run left; a note a write added says which write. */
function readVaults(r, peers) {
  const topics = (i) => [NAMES[i % NAMES.length], NAMES[(i * 3 + 1) % NAMES.length]];
  const written = Object.fromEntries(r.writes.filter((w) => w.kind === 'written').map((w) => [w.note, w.id]));
  const vaults = [];
  const notes = [];
  const links = [];
  for (let i = 0; i < r.vaults; i++) {
    const id = `v-${i}`;
    const files = fs.readdirSync(path.join(r.root, id)).filter((f) => f.endsWith('.md')).sort();
    vaults.push({ id, owner: `keeper of ${topics(i).join(' and ')}`, notes: files.length, peer: peers[id] ?? null });
    for (const f of files) {
      const note = `${id}/${f}`;
      notes.push({ id: note, vault: id, title: noteTitle(path.join(r.root, note)), ...(written[note] && { writtenBy: written[note] }) });
    }
  }
  const have = new Set(notes.map((n) => n.id));
  for (const n of notes) {
    for (const m of fs.readFileSync(path.join(r.root, n.id), 'utf8').matchAll(/\[\[([^\]]+)\]\]/g)) {
      const to = `${m[1].includes('/') ? m[1] : `${n.vault}/${m[1]}`}.md`;
      links.push({ from: n.id, to, crossVault: to.split('/')[0] !== n.vault, exists: have.has(to) });
    }
  }
  return { vaults, notes, links };
}

/** The questions and writes of a run, read off its trace: who asked, which vaults answered, what was cited, what was refused and why. */
export function readRun(r) {
  const trace = JSON.parse(fs.readFileSync(r.files.trace, 'utf8'));
  const sent = {};
  for (const e of trace.events) if (e.type === 'signal' && e.from === 'ask') sent[e.payload.data.id] = e;
  const questions = [];
  const writes = [];
  for (const [id, e] of Object.entries(sent)) {
    const d = e.payload.data;
    const mine = trace.events.filter((x) => x.trace === e.trace);
    const base = { id, asker: e.from, via: e.to[0], trace: e.trace, t: e.t, traceLines: mine.length };
    if (d.kind === 'ask') {
      const hits = mine.filter((x) => x.type === 'answer' && /^v-\d+$/.test(x.from) && x.payload.data.kind === 'hits');
      const final = mine.find((x) => x.type === 'answer' && x.from === 'brain' && x.payload.data.kind === 'answer').payload.data;
      questions.push({ ...base, q: d.q, asked: final.asked, answered: hits.map((h) => ({ vault: h.from, hits: h.payload.data.hits.length })).filter((h) => h.hits), cited: final.citations, ms: r.inputs[id].ms });
    } else {
      const ans = mine.find((x) => x.type === 'answer' && /^v-\d+$/.test(x.from));
      const a = ans.payload.data;
      writes.push({ ...base, vault: d.vault, note: d.note, result: a.kind === 'written' ? 'applied' : 'refused', reason: a.reason ?? null, why: a.why ?? null, owner: ans.from, ms: r.inputs[id].ms });
    }
  }
  return { questions, writes };
}

/** Run the brain at 12 and 100 vaults for the viewer, 12 on 3 loopback peers for the 2D pictures, and the bench rows for the scale chart. */
async function record(dir, o, say) {
  fs.mkdirSync(dir, { recursive: true });
  const made = [];
  const gz = (name, obj) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, name.endsWith('.gz') ? zlib.gzipSync(JSON.stringify(obj), { level: 9 }) : JSON.stringify(obj));
    made.push(file);
    say(`${name}  ${(fs.statSync(file).size / 1024).toFixed(1)} KiB`);
  };
  const rows = [];
  for (const vaults of [12, 100]) {
    const r = await once({ ...o, vaults, peers: 0 }, () => {});
    if (r.code !== 0) throw new Error(`engine exited ${r.code} at ${vaults} vaults`);
    gz(`brain-${vaults}.json.gz`, scenario(r, `The brain: ${vaults} vaults, each owned by a neuron`));
    rows.push({ ...measures(r), peers: 0, seconds: r.seconds });
    if (vaults === 100) gz('brain-100.json', { v: 1, engine: engineVersion(), seed: o.seed, note: 'invented vaults; the 100-vault run, all on this machine', ...readVaults(r, {}), ...readRun(r) });
  }
  const p = await once({ ...o, vaults: 12, peers: 3 }, () => {});
  if (p.code !== 0) throw new Error(`engine exited ${p.code} on 3 peers`);
  for (const [vaults, peers] of [[1000, 0], [1000, 4]]) {
    const r = await once({ ...o, vaults, peers }, () => {});
    if (r.code !== 0) throw new Error(`engine exited ${r.code} at ${vaults} vaults`);
    rows.push({ ...measures(r), peers, seconds: r.seconds });
  }
  const place3 = placement(12, 3);
  const peerOf = {};
  for (let i = 0; i < 12; i++) for (const [k, name] of Object.entries(place3)) {
    const [a, b = a] = k.split('..').map((x) => Number(x.slice(2)));
    if (i >= a && i <= b) peerOf[`v-${i}`] = name;
  }
  gz('brain.json', {
    v: 1,
    engine: engineVersion(),
    seed: o.seed,
    note: 'invented vaults; 12 vaults placed on 3 loopback peers on one machine; bench rows: 12 and 100 vaults, then 1,000 vaults, and 1,000 over 4 loopback peers',
    ...readVaults(p, peerOf),
    ...readRun(p),
    bench: rows,
  });
  gz('brain-salience.json', { engine: engineVersion(), ...(await memory.series()) });
  return { code: 0, files: made };
}
