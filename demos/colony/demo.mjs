// The colony: n ants, a few food sources, a nest, and no one in charge.
//
//   npm run demo colony                          24 ants, 45 seconds
//   npm run demo colony -- --ants 200 --seconds 75
//   npm run demo colony -- --ants 200 --seconds 75 --export colony-200   and write runs/colony-export/colony-200/
//   npm run demo colony -- --export-only colony-200      the last run (runs/colony/), exported again
//   npm run demo colony -- --export-refresh colony-200   an export again without its run: only the player and the hint
//
// The ants are ONE counted entry `a` (agent-neuron v0.14.0 or later, SPEC 2.11):
// the engine makes it the neurons a-0 ... a-<n-1>, each an http neuron on one
// radio host (neurons/host.mjs) - one server for every ant, as the swarm's drones
// have - and each decides alone, by its own response threshold from its number
// (eager 2 to reluctant 14). The trails live in the ENGINE (agent-neuron decision
// 0012): the network file declares a ground block and the nest lays on the
// delivered food's place through its answer's add; the engine evaporates each
// place (0.25 a second) and routes every return that names no `to` along one
// link by max(0, base + ground[to])^power - the strong trail's food, or, through
// the base mass on links whose place has no deposit, now and then another
// food. An ant's answer names no `to` (an http answer has no envelope), so the
// draw routes every trip. There are no ant-to-ant links: the engine has none for
// copies (SPEC 2.11). Recruitment runs through the nest's drum: the nest answers
// EVERY arrival to every ant (nest -> a, a group link) - the colony's drumbeat,
// the true stock and its route - and an idle ant that hears it rolls its
// threshold and sets out. The nearest food runs out; a new patch appears a
// quarter in. Watch the traffic move.
//
// The foods are http neurons on the same host: a food holds its call for the
// walk out and the walk home, so the delivery reaches the nest when the ant does,
// and the stream says when each ant set out and when it came home (colony.json.gz
// is derived from it; the player in 3D draws it, see export.mjs).
//
// Three more patches, the drop sites, are drawn by mulberry32 from --seed
// (default 11): distance 500-1400 ms, stock 200-400, an angle anywhere round
// the nest, and an appear time inside 0.3-0.8 of the run. Same seed, same
// schedule, so takes and tests reproduce; --seed 0 means an unseeded draw: a
// different map every take. The stocks scale with the colony (n / 24, at least
// 1): a bigger colony needs a bigger larder to tell the same story.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { startRun } from '../../lib/run.mjs';
import { readEnv } from './neurons/env.mjs';
import { startHost, thetaOf } from './neurons/host.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const N = (f) => path.join(HERE, 'neurons', f);
const TICK_MS = 250;
const EVAPORATE = 0.25; // per second, in the network file's ground block

export const meta = {
  name: 'colony',
  title: 'The colony: n ants, food, and no one in charge',
  about: 'Response thresholds, recruitment and evaporation, with the ants one counted entry on one server, the trail kept as the engine\'s ground and the nest\'s drumbeat as the only shared news; and a 3D player of the run.',
  variants: ['--ants <n>', '--seconds <s>', '--seed <n>', '--export <name>', '--export-only <name>', '--export-refresh <name>', '--tally-every <ms>', '--export-sample <k>'],
};

/**
 * The food sources: near and small, middling, far and rich, and one that
 * appears later. `angle` places each on the map around the nest (degrees),
 * at its distance: the map's unit is a millisecond of walking. The berries
 * and the late honeydew are on opposite sides, so the switch crosses the map.
 */
export const FOODS = [
  { id: 'berries', distance: 400, stock: 60, appears: 0, angle: 20, about: 'near, small: runs out part-way' },
  { id: 'seeds', distance: 1000, stock: 400, appears: 0, angle: 115, about: 'middle distance, plenty' },
  { id: 'carcass', distance: 1400, stock: 400, appears: 0, angle: 290, about: 'far, plenty' },
  { id: 'honeydew', distance: 450, stock: 400, appears: 0.25, angle: 200, about: 'near, plenty, appears a quarter of the way in' },
];

const round = (v) => Math.round(v * 10) / 10;

/**
 * The drop-site draw: three extra patches from `--seed` via mulberry32, each
 * 500-1400 ms from the nest, 200-400 units, any angle round the nest,
 * appearing inside 0.3-0.8 of the run. The same seed always draws the same
 * schedule, so takes and tests reproduce; `--seed 0` leaves the draw to
 * Math.random: a different map every take.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const drawDrops = (seed) => {
  const draw = seed === 0 ? Math.random : mulberry32(seed);
  return Array.from({ length: 3 }, (_, i) => ({
    id: `drop-${i + 1}`,
    distance: Math.round(500 + draw() * 900),
    stock: Math.round(200 + draw() * 200),
    angle: draw() * 360,
    appears: 0.3 + draw() * 0.5,
    about: 'a seeded drop site, drawn from the run seed',
  }));
};

/** Where each neuron sits (decision 0011's `at`): the nest at the origin, food at its distance. The ants are one entry: one place, just over the nest. */
function mapOf(foods) {
  const at = { nest: [0, 0, 0], clock: [-1100, 900, -200], a: [0, 0, 90] };
  for (const f of foods) {
    const a = (f.angle * Math.PI) / 180;
    at[f.id] = [round(f.distance * Math.cos(a)), round(f.distance * Math.sin(a)), 0];
  }
  return at;
}

/** The ants' neuron ids, as the engine names the copies of the counted entry `a`. */
export const antIdsOf = (n) => Array.from({ length: n }, (_, i) => `a-${i}`);

/** The food ids every run has: the four named, and the three drop sites. */
export const FOOD_IDS = [...FOODS.map((f) => f.id), 'drop-1', 'drop-2', 'drop-3'];

/** The stocks scale with the colony: n / 24 and at least 1, so the same story is told at 200 ants. */
export const larder = (ants) => Math.max(1, ants / 24);

/** The foods of a run: the four, and the drops of its seed, stocks scaled to the colony. */
export function foodsOf(ants, seed) {
  const k = larder(ants);
  return [...FOODS, ...drawDrops(seed)].map((f) => ({ ...f, stock: Math.round(f.stock * k) }));
}

export function buildNetwork(dir, ants, seconds, seed = 11, port = 0) {
  const foods = foodsOf(ants, seed);
  const drops = foods.filter((f) => f.id.startsWith('drop-'));
  const antIds = antIdsOf(ants);
  const at = mapOf(foods);
  const net = {
    version: '0.14',
    name: 'colony',
    description: `${ants} ants, ${foods.length} food sources (three of them drop sites, drawn by seed ${seed}), one nest. No neuron assigns work: each ant decides by its own threshold against the colony's hunger, and its trip is routed by the engine's ground - the nest lays pheromone per delivery, the engine evaporates it and picks the trail. Every arrival is drummed to every ant.`,
    ground: {
      // The pheromone as the engine keeps it (decision 0012). The nest's
      // answer names the place (payload food) and the amount (add: 600 over
      // the trip's ms, or -0.5 for an arrival that found the patch empty:
      // a dead trail). evaporate a second; every return that names no `to`
      // is routed by the draw: max(0, base + ground[to])^power, in link
      // declaration order, worded by seed - so a take reproduces.
      deposit: { by: 'nest', on: 'food', add: 'add' },
      evaporate: EVAPORATE,
      select: true,
      base: 2,
      power: 2,
      seed,
    },
    neurons: [
      { id: 'clock', description: `A tick every ${TICK_MS} ms: each ant's moment to decide.`, at: at.clock, source: true },
      { id: 'nest', at: at.nest, description: 'Feeds on deliveries and lays pheromone on the trail each came from (more for a shorter trip). Marks a trail dead when an arrival finds its patch empty. Answers every arrival to every ant - the colony\'s drumbeat: the true stock and its route. Hunger and the food notes live on env.json; the trail itself is the ground above.', serve: ['node', N('nest.mjs'), antIds.join(',')], env: ['COLONY_DIR'] },
      {
        id: 'a',
        at: at.a,
        // n ants, a-0 ... a-<n-1>; {i} is each one's number, from which the host takes its threshold.
        count: ants,
        // maxHops 6: on the SPEC's 2(d-1) arithmetic each neuron on a path
        // adds two hops (reply, then forward). A tick is hops 0 (depth 1),
        // the trip lands at the food at hops 2, the delivery at the nest at 4,
        // and the nest's drumbeat rides hops 6 back to the ants. The drums
        // born of a recruited ant's trip come back at hops 12 and die on this
        // limit: only the foragers' returns drum.
        maxHops: 6,
        description: 'An ant: forages when the colony is hungry enough for its own response threshold (from its number), goes to the food it last heard the colony drum about, and lets the engine\'s ground pick where its trip goes - the strong trail, or, through the base mass, now and then another food.',
        http: `http://127.0.0.1:${port}/a/{i}`,
        timeout: 5000,
      },
      ...foods.map((f) => ({
        id: f.id,
        at: at[f.id],
        description: `Food, ${f.about}: ${f.stock} units, ${f.distance} ms from the nest${f.appears ? `, appears at ${Math.round(f.appears * seconds)} s` : ''}. Holds an ant's call for its walk out and its walk home.`,
        http: `http://127.0.0.1:${port}/f/${f.id}`,
        timeout: 2 * f.distance + 6000,
      })),
    ],
    links: [
      { from: 'clock', to: 'a', group: true },
      ...foods.map((f) => ({ from: 'a', to: f.id, group: true })),
      ...foods.map((f) => ({ from: f.id, to: 'nest' })),
      { from: 'nest', to: 'a', group: true }, // the drumbeat's legs
    ],
  };
  const file = path.join(dir, 'colony.network.json');
  fs.writeFileSync(file, JSON.stringify(net, null, 2));
  const ticks = Math.floor((seconds * 1000) / TICK_MS);
  const inputs = path.join(dir, 'colony.inputs.jsonl');
  fs.writeFileSync(inputs, Array.from({ length: ticks }, (_, n) => JSON.stringify({ at: n * TICK_MS, source: 'clock', payload: { tick: n } })).join('\n') + '\n');
  return {
    file,
    inputs,
    antIds,
    foods,
    ground: { evaporate: EVAPORATE },
    drops: drops.map((d) => ({ id: d.id, appear: Math.round(d.appears * seconds * 10) / 10 })),
  };
}

/**
 * How agent-neuron-viz (attach mode) should draw a run: as a swarm about the nest,
 * each ant coloured by the food it carries (cluster: ants drift to the food they take
 * most), one ant in `sample` of a big run's traffic sent to the page; and the words
 * a caption uses ("a-12 . carrying seeds . 7 trips").
 */
export const vizHint = (ants) => ({ hub: 'nest', key: 'food', keys: FOOD_IDS, cluster: true, sample: Math.max(1, Math.ceil(ants / 25)), follow: 'agent', noun: 'ant', doing: 'carrying', answers: 'trips', lateness: false, keyLabel: 'food' });

/** The viewer's page around a run; `scripts` is what follows the markup. */
export function page(scripts, title) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
html,body{margin:0;height:100%;background:#0b0d0a;color:#d8dccf;font:13px system-ui,sans-serif;overflow:hidden}
#c{position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent}
#hud{position:absolute;left:16px;top:12px;pointer-events:none}
#name{font-size:22px;font-weight:600;letter-spacing:.04em;color:#fff}
#info{opacity:.8;margin-top:4px;font-variant-numeric:tabular-nums}
#info span{display:inline-block;margin-right:1.2em}
#chase{color:#fff;margin-top:4px}
#views{display:contents}
#more{display:none}
#follow.on{border-color:#e6b84c;background:#4a3a14;color:#fff}
#bar{position:absolute;left:0;right:0;bottom:0;padding:10px 16px 12px;background:linear-gradient(transparent,rgba(0,0,0,.7))}
#row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#seek{flex:1;min-width:160px}
#bands{position:relative;height:18px;margin-top:6px}
.band{position:absolute;top:0;height:16px;border-left:1px solid rgba(255,255,255,.4);padding-left:4px;font-size:11px;opacity:.8;overflow:hidden;white-space:nowrap;cursor:pointer}
button,select{background:#232a1f;color:inherit;border:1px solid #444e3c;border-radius:5px;padding:4px 10px;font:inherit}
label{opacity:.8}
@media (pointer:coarse){button,select{min-height:40px;min-width:40px}#seek{height:40px}}
/* a narrow frame (a phone, or the site's 280 to 350 px player): one row, the views behind a toggle */
@media (max-width:560px),(max-height:480px) and (pointer:coarse){
#hud{left:10px;top:8px;right:76px}
#name{font-size:18px}
#info{font-size:11px}
#info span{margin-right:.8em}
#bar{padding:6px 8px 8px}
#row{flex-wrap:nowrap;gap:6px}
button,select{min-height:40px;min-width:40px;padding:0 8px}
#seek{flex:1;min-width:0;height:40px}
#bands{display:none}
#more{display:block}
#views{display:none;position:absolute;left:8px;right:8px;bottom:100%;margin-bottom:4px;padding:6px;gap:6px;grid-template-columns:repeat(3,1fr);background:rgba(24,30,20,.95);border:1px solid #444e3c;border-radius:8px}
#bar.open #views{display:grid}
#views label{grid-column:1/-1;display:flex;gap:8px;align-items:center;min-height:40px}
#views label input{flex:1;height:40px;min-width:0}
#follow{position:fixed;right:8px;top:8px}
}
</style></head><body>
<canvas id="c"></canvas>
<div id="hud"><div id="name"></div><div id="info"></div><div id="chase"></div></div>
<div id="bar"><div id="row">
<button id="play">pause</button><input id="seek" type="range" min="0" value="0">
<select id="speed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option><option value="4">4x</option></select>
<button id="more" aria-label="camera views">views</button>
<span id="views"><button id="v-low">low</button><button id="v-side">side</button><button id="v-top">top</button><button id="v-orbit">orbit</button>
<label>ant size <input id="size" type="range" min="1" max="12" step="0.5" value="4"></label></span>
<button id="follow" aria-pressed="false" style="display:none">follow</button>
</div><div id="bands"></div></div>
${scripts}
</body></html>`;
}

/** The page with the run inline (runs/colony/player.html). */
function inline(run, title) {
  const viewer = fs.readFileSync(path.join(HERE, 'viewer.js'), 'utf8');
  return page(`<script>const RUN=${JSON.stringify(run)};</script>\n<script>${viewer.replace(/<\/script/gi, '<\\/script')}</script>`, title);
}

const flag = (flags, name, dflt) => {
  const i = flags.indexOf(name);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : dflt;
};
const num = (flags, name, dflt) => {
  const v = Number(flag(flags, name, dflt));
  return Number.isFinite(v) ? v : dflt;
};

/** Print what an export wrote. */
function exported(r, say) {
  say(`exported ${r.dir}`);
  for (const [f, b] of Object.entries(r.sizes)) say(`  ${f.padEnd(18)}${(b / 1024).toFixed(1).padStart(9)} KB`);
  return r;
}

export async function main({ flags = [], say = console.log } = {}) {
  const { exportRun, refreshExport, colonyFromStream, writeColony } = await import('./export.mjs');
  const x = { sample: flag(flags, '--export-sample', undefined), say };
  if (flags.includes('--export-refresh')) return { code: 0, export: exported(refreshExport(flag(flags, '--export-refresh')), say) };
  if (flags.includes('--export-only')) return { code: 0, export: exported(await exportRun(flag(flags, '--export-only'), x), say) };
  const ants = Math.max(1, Math.min(500, Math.floor(num(flags, '--ants', 24))));
  const seconds = Math.max(5, Math.min(600, num(flags, '--seconds', 45)));
  const seedReq = num(flags, '--seed', 11);
  const seed = seedReq >= 0 ? Math.floor(seedReq) : 11; // 0: an unseeded draw
  const tallyEvery = num(flags, '--tally-every', 1000);
  const dir = runDir('colony');
  process.env.COLONY_DIR = dir; // the nest's and the host's env.json
  const foodList = foodsOf(ants, seed);
  const host = await startHost({
    ants,
    foods: foodList.map((f) => ({ id: f.id, distance: f.distance, stock: f.stock, appears: Math.round(f.appears * seconds * 1000) })),
  });
  try {
    const { file, inputs, antIds, foods, drops, ground } = buildNetwork(dir, ants, seconds, seed, host.port);
    say(`${ants} ants (one counted entry, one server), ${foods.length} food sources (3 of them drop sites drawn by seed ${seed}${seed === 0 ? ', unseeded: a different map every take' : ''}), ${seconds} s.`);
    say(`  Foods: ${foods.map((f) => `${f.id} (${f.about}, ${f.stock})`).join('; ')}.`);

    let lastShown = -1;
    const groundState = new Map(); // place -> { v, at } from the stream's ground events
    let groundWrites = 0;
    let events = 0;
    const narrated = new Set(); // foods whose dry moment has been narrated once
    const wasteSeen = new Map(); // emptied arrivals each food has answered, as seen
    const foodIds = new Set(foods.map((f) => f.id));
    const run = startRun({
      name: 'colony',
      title: `colony: ${ants} ants`,
      dir,
      network: file,
      inputs,
      tally: path.join(dir, 'tally.jsonl'),
      tallyEvery,
      keep: false, // a big run's events are read again from the stream file, not held
      env: { COLONY_DIR: dir },
      ground,
      walk: antIds,
      onEvent: (ev) => {
        events += 1;
        if (ev.type === 'ground') {
          groundWrites += 1;
          groundState.set(ev.place, { v: ev.v, at: ev.t });
          return;
        }
        if (ev.type === 'signal' && ev.from === 'clock') {
          const sec = Math.floor(ev.t / 5000);
          if (sec === lastShown) return;
          lastShown = sec;
          try {
            const env = readEnv();
            const now = ev.t;
            const trails = foods
              .map((f) => {
                const g = groundState.get(f.id);
                const aged = g ? g.v * Math.exp(-EVAPORATE * ((now - g.at) / 1000)) : 0;
                return `${f.id} ${aged.toFixed(1).padStart(5)}`;
              })
              .join('  ');
            const lefts = foods.map((f) => `${f.id} ${String(env.lefts?.[f.id] ?? '-')}`).join(' ');
            say(`${String(sec * 5).padStart(3)} s  hunger ${env.hunger.toFixed(1).padStart(4)}  trails: ${trails}  stock: ${lefts}`);
          } catch {
            // the nest has not written yet
          }
          return;
        }
        // A food answering emptied: the first time, the patch went dry. Later
        // ones are the wasted arrivals the final report counts from the log.
        const d = ev.payload?.data;
        if (ev.type === 'answer' && d?.emptied && foodIds.has(ev.from)) {
          const n = (wasteSeen.get(ev.from) ?? 0) + 1;
          wasteSeen.set(ev.from, n);
          if (!narrated.has(ev.from)) {
            narrated.add(ev.from);
            say(`${ev.from} ran dry at ${Math.round(ev.t / 1000)} s: ${n} wasted trip${n === 1 ? '' : 's'} so far.`);
          }
        }
      },
    });
    const { code } = await run.done;

    const deliveries = fs.existsSync(path.join(dir, 'deliveries.jsonl'))
      ? fs.readFileSync(path.join(dir, 'deliveries.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
      : [];
    const t0 = run.started;
    const windows = Math.ceil(seconds / 5);
    say('');
    say('Deliveries per 5 seconds, by food (the traffic moves when a trail runs dry or a better one appears):');
    say(`  ${'s'.padStart(5)}  ${foods.map((f) => f.id.padStart(9)).join('')}  foragers`);
    const table = [];
    for (let w = 0; w < windows; w++) {
      const inW = deliveries.filter((d) => Math.floor((d.t - t0) / 5000) === w);
      const row = foods.map((f) => inW.filter((d) => d.food === f.id && !d.emptied).length);
      table.push(row);
      say(`  ${String(w * 5).padStart(5)}  ${row.map((n) => String(n).padStart(9)).join('')}  ${String(new Set(inW.map((d) => d.ant)).size).padStart(8)}`);
    }
    // Division of labour: the eager ants (low threshold) should do most trips.
    const trips = Object.fromEntries(antIds.map((a) => [a, deliveries.filter((d) => d.ant === a).length]));
    const theta = (i) => thetaOf(i, ants).toFixed(1);
    const third = Math.max(1, Math.floor(ants / 3));
    const eager = antIds.slice(0, third).reduce((s, a) => s + trips[a], 0) / third;
    const reluctant = antIds.slice(-third).reduce((s, a) => s + trips[a], 0) / third;
    say('');
    say(`Trips per ant: the eagerest third (threshold ${theta(0)}-${theta(third - 1)}) averaged ${eager.toFixed(1)}, the most reluctant third (${theta(ants - third)}-${theta(ants - 1)}) ${reluctant.toFixed(1)}.`);
    const last = table.slice(-2).reduce((acc, row) => acc.map((n, i) => n + row[i]), foods.map(() => 0));
    const won = foods[last.indexOf(Math.max(...last))];
    say(`At the end the colony was mostly on ${won.id} (${won.about}). Runs differ: a trail that takes hold early can keep the traffic even after a closer source appears, as real colonies do.`);
    // The dry patches: an emptied arrival is a wasted trip. The log's first
    // emptied line per food is when it went dry; every emptied arrival for it
    // from that one on is its wasted-trip count.
    const emptiedLines = deliveries.filter((d) => d.emptied);
    const firstDry = {};
    const wasted = Object.fromEntries(foods.map((f) => [f.id, 0]));
    for (const d of emptiedLines) wasted[d.food] += 1;
    for (const d of emptiedLines) if (firstDry[d.food] === undefined || d.t < firstDry[d.food]) firstDry[d.food] = d.t;
    const dry = foods.filter((f) => firstDry[f.id] !== undefined);
    say('');
    say(dry.length ? 'Dry patches, each arrival that found nothing after the first one a wasted trip:' : 'No patch ran dry this take.');
    for (const f of dry) say(`  ${f.id} went dry at ${Math.round((firstDry[f.id] - t0) / 1000)} s: ${wasted[f.id]} wasted trips since it did.`);
    const dropsOut = drops.map((d) => ({ ...d, drawn: deliveries.filter((x) => x.food === d.id && !x.emptied).length }));
    say('');
    say(`The drop sites, drawn by seed ${seed}: ${dropsOut.map((d) => `${d.id} appearing at ${d.appear} s, ${d.drawn} deliver${d.drawn === 1 ? 'y' : 'ies'} drawn`).join('; ')}.`);
    say(`${deliveries.filter((d) => !d.emptied).length} deliveries in all, ${emptiedLines.length} arrivals wasted on dry patches. Trace: ${run.files.trace}`);
    say(`The nest laid the trail ${groundWrites} time${groundWrites === 1 ? '' : 's'} (the engine's ground).`);
    // The settle beat: the last delivery home, and everything at rest.
    const home = deliveries.filter((d) => !d.emptied);
    const settled = home[home.length - 1];
    say(settled
      ? `the colony settled at ${Math.round((settled.t - t0) / 1000)} s on ${settled.food} - every delivery home, hunger at rest.`
      : 'the colony never settled - no delivery came home.');

    // The run for the 3D player, derived from the stream: runs/colony/colony.json.gz and player.html.
    const args = flags.filter((f, i) => !/^--export/.test(f) && !/^--export/.test(flags[i - 1] ?? ''));
    const title = `colony: ${ants} ants`;
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ ants, seconds, seed, tick: TICK_MS, title, args, foods: foods.map((f) => ({ id: f.id, stock: f.stock, appears: Math.round(f.appears * seconds * 1000), distance: f.distance, angle: f.angle })), evaporate: EVAPORATE }));
    const colony = await colonyFromStream(dir);
    writeColony(dir, colony);
    fs.writeFileSync(path.join(dir, 'player.html'), inline(colony.run, title));
    say(`${colony.run.trips.length} trips derived; the run drawn: ${path.join(dir, 'player.html')}`);
    const exp = flags.includes('--export') ? exported(await exportRun(flag(flags, '--export'), x), say) : null;
    return {
      code,
      deliveries,
      table,
      eager,
      reluctant,
      won: won.id,
      events,
      groundWrites,
      empties: dry.map((f) => ({ food: f.id, at: Math.round((firstDry[f.id] - t0) / 1000) })),
      wasted,
      drops: dropsOut,
      seed,
      ants,
      trips: colony.run.trips,
      colony: colony.run,
      export: exp,
      calls: host.stats.calls,
      files: { html: path.join(dir, 'player.html'), network: file },
    };
  } finally {
    await host.close();
  }
}
