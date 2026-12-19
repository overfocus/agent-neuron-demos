// The brain remembers what it used: salience across runs (agent-neuron decision 0035, the journal).
//
//   npm run demo brain -- --salience      two runs a day apart, the same question twice
//
// Three invented vaults, each run as its owner's own engine: `peer --network vault.json --journal vault.journal`.
// A vault's hosted file declares a `ground` (its own, SPEC 4.5): every answer names the note it ranked first
// and the file's deposit writes that place, `notes/tide-tables.md`, a string and no neuron. The engine keeps
// the places in the vault's journal between runs, aged by the wall clock; the vault's program reads that same
// file to rank (SPEC 4.5.2 "Reading it"): a note's text score times one plus its salience. The switchboard
// is unchanged (`neurons/brain.mjs`): the vaults' answers come back as one gathered call, merged by score.
//
// A hosted file with a ground takes two copies: the driver's names each vault as a `network` neuron and
// declares none (4.5), the vault's own declares one. Run 1 asks the question cold, then questions that find
// other notes; run 2, a day later, asks the first question again and the notes the first run used rank higher.
//
// No day passes here. "A day later" is the journals' own instants (`run` start, `ground` at) moved back a day
// while no engine holds them, which is what a day's wait would have made of them.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureEngine, runDir } from '../../lib/engine.mjs';
import { startPeer, writePeers } from '../../lib/peers.mjs';
import { startRun } from '../../lib/run.mjs';
import { readJournal } from './journal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DAY = 86400000;
/** A half-life of about eight days (decision 0035): a month leaves about a thirteenth of a trail. */
export const EVAPORATE = 1e-6;

// Invented notes. Each vault has a note the question finds best (the tide tables, the slip log, the lamp log) and,
// less well, a note about its own kind of work; the primers' words occur only in that second note.
const note = (title, ...body) => `# ${title}\n\n${body.join(' ')}\n`;
export const VAULTS = {
  quayside: {
    'tide-tables': note('Tide tables', 'The harbour tide tables give each tide to the minute. Check the tide before any mooring.', 'See [[mooring-rules]].'),
    'mooring-rules': note('Mooring rules', 'A mooring is made fast at the bollard with a doubled warp; a slack warp drifts with the tide.', 'The harbour master checks each bollard.'),
    'ferry-timetable': note('Ferry timetable', 'The ferry leaves at the half hour and the deckhand takes the ticket.'),
    'sandbar-survey': note('Sandbar survey', 'The sandbar moves each winter; the survey is in the chart room.'),
  },
  boatyard: {
    'slip-log': note('Slip log', 'The slip log lists each hull hauled at the harbour, the tide it came in on and the berth it left from.'),
    'mooring-cradles': note('Mooring cradles', 'A hull waits in a cradle on the slipway; the cradle chocks go under the keel before the mooring is cast off.'),
    'paint-schedule': note('Paint schedule', 'Antifouling goes on in spring, topcoat in summer.'),
    'rigging-notes': note('Rigging notes', 'Splice the shackle, serve the lanyard, check the block.'),
  },
  lighthouse: {
    'lamp-log': note('Lamp log', 'The lamp is lit at dusk by the tide clock; the harbour keeper writes the tide and the weather.'),
    'lens-care': note('Lens care', 'Polish the lens with soft cloth; the mooring of the lens frame is checked yearly.'),
    'oil-store': note('Oil store', 'Paraffin stands in the cellar, ten casks, counted on Sunday.'),
    'stair-count': note('Stair count', 'There are one hundred and twelve steps to the gallery.'),
  },
};
export const QUESTION = 'harbour mooring tide';
/** Questions that find only a vault's second note. */
export const PRIMERS = [
  { id: 'p1', q: 'bollard warp' },
  { id: 'p2', q: 'bollard doubled' },
  { id: 'p3', q: 'bollard' },
  { id: 'p4', q: 'cradle chocks keel' },
  { id: 'p5', q: 'cradle slipway' },
  { id: 'p6', q: 'chocks' },
];
const NAMES = Object.keys(VAULTS);

/** The vaults' folders under `root`: `<vault>/notes/<note>.md`. */
export function makeVaults(root) {
  for (const [vault, notes] of Object.entries(VAULTS)) {
    fs.mkdirSync(path.join(root, vault, 'notes'), { recursive: true });
    for (const [name, text] of Object.entries(notes)) fs.writeFileSync(path.join(root, vault, 'notes', `${name}.md`), text);
  }
}

/** The files of one session under `dir`: the vaults, each one's two copies of its file and its journal, and the driver's network. */
export function files(dir) {
  const root = path.join(dir, 'vaults');
  makeVaults(root);
  const out = { root, network: path.join(dir, 'brain-salience.network.json'), vaults: {} };
  for (const vault of NAMES) {
    const hosted = path.join(dir, `${vault}.hosted.json`);
    const copy = path.join(dir, `${vault}.network.json`);
    const journal = path.join(dir, `${vault}.journal`);
    const one = {
      version: '0.15',
      name: `${vault}-vault`,
      description: `The vault ${vault}: one program that answers from its own notes, ranked by its own journal.`,
      neurons: [{ id: 'vault', description: 'Answers a question from the notes of this vault, best first by text and salience.', run: ['node', path.join(HERE, 'neurons', 'vault-journal.mjs'), path.join(root, vault), vault, journal], timeout: 10000 }],
      links: [],
      entry: 'vault',
      exit: 'vault',
    };
    fs.writeFileSync(copy, JSON.stringify(one, null, 2)); // the driver's: a composed file declares no ground
    fs.writeFileSync(hosted, JSON.stringify({ ...one, ground: { deposit: { on: 'place', add: 'amount' }, evaporate: EVAPORATE } }, null, 2));
    out.vaults[vault] = { hosted, copy, journal };
  }
  fs.writeFileSync(
    out.network,
    JSON.stringify(
      {
        version: '0.15',
        name: 'brain-salience',
        description: `${NAMES.length} vaults, each its owner's own engine with its own journal. A question goes to every vault and comes back as one cited answer, ranked by what each vault has used.`,
        neurons: [
          { id: 'ask', description: 'Where questions enter.', source: true },
          { id: 'brain', description: 'Sends a question to every vault and merges the answers into one cited answer.', serve: ['node', path.join(HERE, 'neurons', 'brain.mjs')], gather: true, within: 20000, maxHops: 4 },
          ...NAMES.map((v) => ({ id: v, description: `The vault ${v}, hosted by its owner's peer.`, network: path.basename(out.vaults[v].copy), timeout: 10000 })),
        ],
        links: [{ from: 'ask', to: 'brain' }, ...NAMES.flatMap((v) => [{ from: 'brain', to: v }, { from: v, to: 'brain' }])],
      },
      null,
      2,
    ),
  );
  return out;
}

/** Move a journal's instants back `days` whole days (its `run` starts and `ground` writes). No engine may hold it. */
export function age(journal, days) {
  if (!fs.existsSync(journal)) return;
  const text = fs.readFileSync(journal, 'utf8').split('\n').map((line) => {
    if (!line.trim()) return line;
    const l = JSON.parse(line);
    if (l.k === 'run') l.start -= days * DAY;
    if (l.k === 'ground') l.at -= days * DAY;
    return JSON.stringify(l);
  });
  fs.writeFileSync(journal, text.join('\n'));
}

/** Every note's salience now, read off its vault's journal: `{vault, note, salience}` for every note, 0 for one never used. */
export function salience(f, now = Date.now()) {
  return NAMES.flatMap((vault) => {
    const trail = readJournal(f.vaults[vault].journal, now).places;
    return Object.keys(VAULTS[vault]).map((n) => ({ vault, note: `notes/${n}.md`, salience: trail[`notes/${n}.md`]?.value ?? 0 }));
  });
}

/** One run: the vaults' peers up on their journals, the questions asked, the peers stopped. What each question was ranked as and touched. */
export async function session(f, dir, questions, { gap = 1500 } = {}) {
  const engine = ensureEngine();
  fs.mkdirSync(dir, { recursive: true });
  const token = randomBytes(16).toString('hex');
  const workers = [];
  const stop = () => workers.forEach((w) => w.kill());
  process.on('exit', stop);
  try {
    for (const v of NAMES) workers.push(await startPeer({ engine, name: `p-${v}`, cwd: dir, args: ['--network', f.vaults[v].hosted, '--journal', f.vaults[v].journal], token, log: path.join(dir, `peer-${v}.log`) }));
    const peers = writePeers(path.join(dir, 'peers.json'), { self: 'brain', peers: workers.map((w) => ({ name: w.name, address: `127.0.0.1:${w.port}`, token })), placement: Object.fromEntries(NAMES.map((v) => [v, `p-${v}`])) });
    const inputs = path.join(dir, 'inputs.jsonl');
    fs.writeFileSync(inputs, questions.map((q, i) => JSON.stringify({ at: i * gap, source: 'ask', payload: { kind: 'ask', id: q.id, q: q.q } })).join('\n') + '\n');
    const run = startRun({ name: 'brain-salience', title: 'brain: salience', dir, network: f.network, inputs, tail: false, peers });
    const { code } = await run.done;
    const trace = JSON.parse(fs.readFileSync(run.files.trace, 'utf8'));
    return { code, trace: run.files.trace, ...read(trace, questions) };
  } finally {
    stop();
    process.off('exit', stop);
    await Promise.all(workers.map((w) => w.done)); // a killed peer lets go of its journal's lock before the next touches it
  }
}

/** Off a trace: per question, the vaults' hits (text score, salience at the call, score), the merged ranking and the places touched. */
function read(trace, questions) {
  const sent = {};
  for (const e of trace.events) if (e.type === 'signal' && e.from === 'ask') sent[e.payload.data.id] = e.trace;
  return {
    questions: questions.map((q) => {
      const mine = trace.events.filter((e) => e.trace === sent[q.id] && e.type === 'answer');
      const vaults = mine.filter((e) => NAMES.includes(e.from)).map((e) => e.payload.data);
      const final = mine.find((e) => e.from === 'brain' && e.payload.data.kind === 'answer').payload.data;
      return {
        id: q.id,
        q: q.q,
        ranking: final.citations.map((c) => ({ ...c, ...vaults.find((v) => v.vault === c.vault).hits.find((h) => h.note === c.note) })),
        touched: vaults.filter((v) => v.place).map((v) => ({ vault: v.vault, note: v.place })), // the place each vault asked its engine to deposit on
      };
    }),
  };
}

const order = (rank) => rank.map((c) => `${c.vault}/${c.note}`);

/** The demo: run 1 asks the question cold and then the primers; a day later run 2 asks it again. */
export async function main({ say = console.log } = {}) {
  const dir = runDir('brain-salience');
  const f = files(dir);
  const chk = spawnSync(ensureEngine(), ['check', f.network], { encoding: 'utf8' });
  if (chk.status !== 0) throw new Error(`neuron-engine check refused the network:\n${chk.stdout}${chk.stderr}`);
  say(`brain --salience: ${NAMES.length} invented vaults, each its owner's peer with a journal (evaporate ${EVAPORATE}/s, a half-life of ${(Math.LN2 / EVAPORATE / (DAY / 1000)).toFixed(1)} days)`);
  const first = await session(f, path.join(dir, 'run-1'), [{ id: 'q1', q: QUESTION }, ...PRIMERS]);
  if (first.code !== 0) throw new Error(`engine exited ${first.code}`);
  for (const v of NAMES) age(f.vaults[v].journal, 1);
  say('a day passes (the journals\' instants moved back 24 hours)');
  const before = salience(f);
  const second = await session(f, path.join(dir, 'run-2'), [{ id: 'q1', q: QUESTION }]);
  if (second.code !== 0) throw new Error(`engine exited ${second.code}`);
  const [a, b] = [first.questions[0], second.questions[0]];
  const show = (r) => r.ranking.map((c, i) => `  ${i + 1}. ${c.vault}/${c.note}  text ${c.text} x (1 + salience ${c.salience.toFixed(2)}) = ${c.score.toFixed(1)}`).join('\n');
  say(`\nrun 1, "${QUESTION}", cold:\n${show(a)}\nrun 2, a day later, the same question:\n${show(b)}`);
  say(`\nthe ranking ${order(a.ranking).join() === order(b.ranking).join() ? 'did not change' : 'changed: the notes run 1 used rank higher'}`);
  return { code: 0, dir, files: f, first, second, before, changed: order(a.ranking).join() !== order(b.ranking).join() };
}

/** Simulated days and what is asked on each: the primed notes are left alone from day 2 on, so their trail has only time to fade; day 1 and day 30 ask the question again. */
export const SERIES = [
  [0, [{ id: 'q1', q: QUESTION }, ...PRIMERS]],
  [1, [{ id: 'q1', q: QUESTION }]],
  [2, [{ id: 'q1', q: 'ferry ticket' }]],
  [4, [{ id: 'q1', q: 'paint antifouling' }]],
  [7, [{ id: 'q1', q: 'paraffin casks' }]],
  [14, [{ id: 'q1', q: 'sandbar survey' }]],
  [30, [{ id: 'q1', q: QUESTION }]],
];

/**
 * The runs of SERIES, real ones, each on the journals the one before left, moved back by the days between them
 * (see the top of this file: the journals' own instants, nothing else). Per run: the salience of every note as
 * the journals hold it at the run's start, and per question its merged ranking and the notes it touched.
 */
export async function series(say = () => {}) {
  const dir = runDir('brain-salience-series');
  const f = files(dir);
  const runs = [];
  let was = 0;
  for (const [day, questions] of SERIES) {
    for (const v of NAMES) age(f.vaults[v].journal, day - was);
    was = day;
    const start = salience(f);
    const r = await session(f, path.join(dir, `day-${day}`), questions, { gap: 800 });
    if (r.code !== 0) throw new Error(`engine exited ${r.code} on day ${day}`);
    say(`day ${day}: ${questions.map((q) => q.q).join(' / ').slice(0, 60)}`);
    runs.push({ day, salience: start, questions: r.questions });
  }
  return {
    v: 1,
    note: 'invented vaults; real runs, one per simulated day, each vault its own peer with a journal; no day passes: between runs the journals\' run and ground instants are moved back by the days between them',
    evaporate: EVAPORATE,
    halfLifeDays: Math.LN2 / EVAPORATE / (DAY / 1000),
    vaults: NAMES.map((id) => ({ id, notes: Object.keys(VAULTS[id]).map((n) => `notes/${n}.md`) })),
    runs,
  };
}
