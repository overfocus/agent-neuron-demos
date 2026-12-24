// MOSAN's memory on the engine: what does it learn when failures say nothing?
//
//   npm run demo mosan                          three memories, 60 tries each, then the sweep
//   npm run demo mosan -- --trials 120 --gpus 2
//   npm run demo mosan -- --sweep-only          no engine: the same memory on a virtual clock
//
// After MOSAN, the multi-objective state-action network (Sagnelli et al., Mach.
// Learn.: Sci. Technol. 7 055009, 2026): a memory of what each action did, one
// number per objective, that picks the next experiment. See memory.mjs for what is
// kept of it. The world is invented (world.mjs).
//
// A failed call forwards nothing (agent-neuron SPEC 6.1), so a memory on the path
// hears of its successes only. Three ways to live with that on today's engine:
//
//   silent    it learns from the answers that come back
//   guess     it takes a try it has not heard from for `patience` ms for a failure
//   told      each try also goes to an echo neuron (`cat`), and the decider gathers
//             (SPEC 5.5). A gather closes when every call it waits for has ended,
//             failed ones too, so an echo that comes back alone is a failed try
//
// agent-neuron decision 0041 asked whether the engine should report ends itself. It
// would tell the memory what `told` hears, and why a try failed. Decided: not built,
// on what this demo measures.
//
// The rule for reading it, fixed before the first run: the memory is a reason to
// change the engine only if `told` beats `guess`, the best a program does alone, by
// 10% or more of worth per try in the default setting and in at least half of
// the sweep. Beating `silent` is not enough.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { payloadData, startRun } from '../../lib/run.mjs';
import { createMemory, worth } from './memory.mjs';
import { ACTIONS, outcome } from './world.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const N = (f) => path.join(HERE, 'neurons', f);
export const MODES = ['silent', 'guess', 'told'];

export const meta = {
  name: 'mosan',
  title: 'MOSAN: a memory that picks the next experiment, and the failures it never hears of',
  about: 'A multi-objective state-action memory after MOSAN, run three ways: hearing successes only, guessing at failures from silence, and told how every try ended.',
  variants: ['--trials <n>', '--every <ms>', '--gpus <n>', '--fail <scale>', '--rule <mosan|mean>', '--seed <n>', '--seeds <n>', '--no-sweep', '--sweep-only'],
};

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

const patienceOf = (mode, o) => (mode === 'guess' ? Math.round(o.limit * 1.5) : 0);

export function network(mode, o) {
  const told = mode === 'told';
  return {
    version: 0,
    name: `mosan-${mode}`,
    description: 'A memory picks the next experiment from what the earlier ones did.',
    neurons: [
      { id: 'rounds', description: 'Asks for the next try.', source: true },
      { id: 'decider', description: 'Owns the memory: picks a try, and learns from what comes back.', serve: ['node', N('decider.mjs'), String(o.seed), o.rule, String(patienceOf(mode, o)), String(o.limit)], maxHops: 4, ...(told && { gather: true, within: 600000 }) },
      {
        id: 'trial',
        description: 'One try: it answers, crashes or hangs.',
        run: ['node', N('trial.mjs'), String(o.seed), String(o.fail)],
        timeout: o.limit,
        ...(o.gpus && { maxInflight: o.gpus }),
      },
      ...(told ? [{ id: 'echo', description: 'Sends each try back as it came, so a failed one is still gathered.', run: ['cat'] }] : []),
    ],
    links: [
      { from: 'rounds', to: 'decider' },
      { from: 'decider', to: 'trial' },
      { from: 'trial', to: 'decider' },
      ...(told ? [{ from: 'decider', to: 'echo' }, { from: 'echo', to: 'decider' }] : []),
    ],
  };
}

/** What a list of tries came to. The world says how each ended, whatever the memory heard. */
export function summarize(tries, o) {
  const ends = tries.map((t) => ({ ...t, ...outcome(o.seed, t.action, t.n, o.fail) }));
  const failed = ends.filter((e) => e.end !== 'ok').length;
  return {
    tries: ends.length,
    failed,
    failedShare: failed / ends.length,
    giants: ends.filter((e) => e.action === 'giant').length,
    minutes: ends.reduce((a, e) => a + e.minutes, 0),
    error: ends.reduce((left, e) => left * (1 - e.gain), 0.5),
    worthPerTry: ends.reduce((a, e) => a + worth([e.gain, e.minutes]), 0) / ends.length,
  };
}

/** The same memory and world with no engine, on a virtual clock: for many seeds. */
export function simulate(mode, o) {
  const memory = createMemory({ seed: o.seed, rule: o.rule, patience: patienceOf(mode, o) });
  const RUN_MS = 60;
  const slots = o.gpus ? Array(o.gpus).fill(0) : null;
  let reports = [];
  const tries = [];
  for (let i = 0; i < o.trials; i++) {
    const now = i * o.every;
    reports.sort((a, b) => a.at - b.at);
    while (reports.length && reports[0].at <= now) memory.hear(reports.shift());
    const t = memory.choose(i, now);
    tries.push(t);
    const end = outcome(o.seed, t.action, t.n, o.fail);
    let start = now;
    let slot = -1;
    if (slots) {
      slot = slots.indexOf(Math.min(...slots));
      start = Math.max(now, slots[slot]);
    }
    const at = start + (end.end === 'hang' ? o.limit : RUN_MS);
    if (slots) slots[slot] = at;
    if (end.end === 'ok' || mode === 'told') reports.push({ ...t, ...end, at });
  }
  return { ...summarize(tries, o), givenUp: memory.givenUp, givenUpWrongly: memory.givenUpWrongly };
}

/** What a try is worth on average when the action is drawn at random, and when it is always the best one: the room there is to learn in. */
export function bounds(o, seeds = 200, n = 50) {
  const per = Object.keys(ACTIONS).map((a) => mean(Array.from({ length: seeds * n }, (_, i) => outcome((i % seeds) + 1, a, Math.floor(i / seeds) + 1, o.fail)).map((e) => worth([e.gain, e.minutes]))));
  return { random: mean(per), best: Math.max(...per) };
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** `told` against `guess` and `silent` over many seeds; the interval is 1.96 standard errors of the paired difference. */
export function compare(o, seeds) {
  const by = Object.fromEntries(MODES.map((m) => [m, Array.from({ length: seeds }, (_, i) => simulate(m, { ...o, seed: i + 1 }))]));
  const w = (m) => by[m].map((r) => r.worthPerTry);
  const base = mean(w('guess'));
  const diffs = w('told').map((x, i) => x - w('guess')[i]);
  const d = mean(diffs);
  const se = Math.sqrt(mean(diffs.map((x) => (x - d) ** 2)) / (seeds - 1));
  return {
    worth: Object.fromEntries(MODES.map((m) => [m, mean(w(m))])),
    failedShare: Object.fromEntries(MODES.map((m) => [m, mean(by[m].map((r) => r.failedShare))])),
    wrongly: mean(by.guess.map((r) => r.givenUpWrongly)),
    toldOverGuess: d / Math.abs(base),
    interval: (1.96 * se) / Math.abs(base),
  };
}

/** The settings of the sweep: one thing changed at a time from the default. */
export function sweepSettings(o) {
  return [
    ['default', {}],
    ['half the failures', { fail: 0.5 }],
    ['1.25x the failures', { fail: 1.25 }],
    ['one try at a time', { every: Math.round(o.limit * 1.6) }],
    ['200 tries', { trials: 200 }],
    ['2 machines, tries wait', { gpus: 2 }],
    ['plain mean, not Q', { rule: 'mean' }],
    ['plain mean, 2 machines', { rule: 'mean', gpus: 2 }],
  ].map(([name, change]) => ({ name, o: { ...o, ...change } }));
}

async function runMode(mode, o, say) {
  const dir = runDir(`mosan-${mode}`);
  const file = path.join(dir, `mosan-${mode}.network.json`);
  fs.writeFileSync(file, JSON.stringify(network(mode, o), null, 2));
  const inputs = path.join(dir, 'rounds.jsonl');
  fs.writeFileSync(inputs, Array.from({ length: o.trials }, (_, i) => JSON.stringify({ at: i * o.every, source: 'rounds', payload: { round: i } })).join('\n') + '\n');
  say(`${mode}: ${o.trials} tries ...`);
  const run = startRun({ name: 'mosan', title: `mosan, ${mode}`, dir, network: file, inputs });
  const { code } = await run.done;
  const { events } = JSON.parse(fs.readFileSync(run.files.trace, 'utf8'));
  const tries = events.filter((e) => e.type === 'answer' && e.from === 'decider').map(payloadData);
  // A failure reached the decider when it was called (its quiet) on a trace whose trial forwarded nothing.
  const on = (type, from) => new Set(events.filter((e) => e.type === type && e.from === from).map((e) => e.trace));
  const reported = on('signal', 'trial');
  const heardFailures = [...on('quiet', 'decider')].filter((t) => !reported.has(t)).length;
  const errors = events.filter((e) => e.type === 'error');
  return { mode, code, ...summarize(tries, o), picks: tries, heard: reported.size, heardFailures, errorsInTrace: errors.length, errorCodes: [...new Set(errors.map((e) => e.code))].sort() };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;

export async function main({ say = console.log, flags = [] } = {}) {
  const o = {
    trials: Number(flag(flags, 'trials', 60)),
    every: Number(flag(flags, 'every', 150)),
    limit: 1000,
    gpus: Number(flag(flags, 'gpus', 0)),
    fail: Number(flag(flags, 'fail', 1)),
    rule: flag(flags, 'rule', 'mosan'),
    seed: Number(flag(flags, 'seed', 7)),
  };
  const results = {};
  if (!flags.includes('--sweep-only')) {
    // Three light runs, each in a folder of its own, at the same time: mostly waiting, not work.
    for (const r of await Promise.all(MODES.map((m) => runMode(m, o, say)))) results[r.mode] = r;
    say(`\n${''.padEnd(30)}${MODES.map((m) => m.padStart(10)).join('')}`);
    const row = (label, f) => say(`${label.padEnd(30)}${MODES.map((m) => String(f(results[m])).padStart(10)).join('')}`);
    row('tries', (r) => r.tries);
    row('failed', (r) => r.failed);
    row('failures the memory heard of', (r) => r.heardFailures);
    row('failures in the trace', (r) => r.errorsInTrace);
    row('tries of the giant', (r) => r.giants);
    row('minutes spent (invented)', (r) => r.minutes);
    row('error left (from 50%)', (r) => pct(r.error));
    say('(one seed: the sweep below is the comparison)');
  }
  let sweep = null;
  if (!flags.includes('--no-sweep')) {
    const seeds = Number(flag(flags, 'seeds', 500));
    sweep = sweepSettings(o).map(({ name, o: s }) => ({ name, ...compare(s, seeds) }));
    say(`\nThe same memory on a virtual clock, ${seeds} seeds each. Worth is 100 x (share of error removed - 0.005 x minutes), per try.\n`);
    say(`${'setting'.padEnd(26)}${MODES.map((m) => m.padStart(9)).join('')}${'told over guess'.padStart(20)}${'failed tries (s/g/t)'.padStart(24)}${'guessed wrong'.padStart(15)}`);
    for (const s of sweep) {
      say(
        `${s.name.padEnd(26)}${MODES.map((m) => (100 * s.worth[m]).toFixed(2).padStart(9)).join('')}${`${pct(s.toldOverGuess)} ±${pct(s.interval)}`.padStart(20)}${MODES.map((m) => `${Math.round(100 * s.failedShare[m])}%`).join('/').padStart(24)}${s.wrongly.toFixed(1).padStart(15)}`,
      );
    }
    const b = bounds(o);
    say(`\nIn the default world a try picked at random is worth ${(100 * b.random).toFixed(2)}, and the best action ${(100 * b.best).toFixed(2)}.`);
    const enough = sweep.filter((s) => s.toldOverGuess - s.interval >= 0 && s.toldOverGuess >= 0.1);
    const met = enough.some((s) => s.name === 'default') && enough.length >= sweep.length / 2;
    say(`\ntold beats guess by 10% or more in ${enough.length} of ${sweep.length} settings: the rule set before the run ${met ? 'is met' : 'is not met'}.`);
    results.met = met;
  }
  const code = MODES.some((m) => results[m] && results[m].code !== 0) ? 1 : 0;
  return { ...results, code, options: o, sweep };
}
