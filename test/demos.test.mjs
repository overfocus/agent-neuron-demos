// Every demo, run headless against the real engine, with the outcome it
// promises asserted. Needs the agent-neuron checkout next to this repo (or
// AGENT_NEURON_ROOT); the engine is built when missing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const quiet = () => {};
const run = async (name, opts = {}) => (await import(`../demos/${name}/demo.mjs`)).main({ say: quiet, headless: true, ...opts });

test('quorum: agreement merges the agreed branch; Lin is refused on the lead gate', async () => {
  const r = await run('quorum');
  assert.deepEqual(r.merged, ['agent/patch-a']);
  assert.deepEqual(r.answers.map((a) => a.by), ['ada', 'lin', 'sam']);
  assert.equal(r.refusals.length, 1);
  assert.equal(r.refusals[0].by, 'lin');
});

test('quorum --tie: a split goes to the lead, whose No merges nothing', async () => {
  const r = await run('quorum', { flags: ['--tie'] });
  assert.deepEqual(r.merged, []);
  assert.equal(r.answers.at(-1).kind, 'no');
});

test('backlog: the house rules route the work; every decision has who and why', async () => {
  const r = await run('backlog');
  assert.equal(r.bugs.landedAuto.length, 10);
  assert.deepEqual(r.bugs.flagged.sort(), ['BUG-04', 'BUG-09', 'BUG-12', 'BUG-13']);
  assert.deepEqual(r.bugs.landedByLead, ['BUG-04']);
  assert.equal(r.bugs.refusedByBudget, 1);
  assert.equal(r.requirements.filter((p) => p.startsWith('scheduled')).length, 4);
  assert.deepEqual(r.architecture.sort(), ['ARCH-1 adopted', 'ARCH-2 rejected']);
  assert.equal(r.decisions, 20);
  assert.ok(r.answers.every((a) => a.by));
});

test('spend: the lowered ceiling spends less and finishes the same tasks', async () => {
  const r = await run('spend');
  assert.equal(r.cap, 9);
  const done = (x) => x.rows.filter((row) => row.status === 'done').map((row) => row.task);
  assert.deepEqual(done(r.r2), done(r.r1));
  assert.ok(r.r2.total < r.r1.total);
  assert.ok(r.r2.rows.every((row) => row.spent <= 9));
});

test('refunds: each refund paid once, the stale answer held back, the unknown reconciled', async () => {
  const r = await run('refunds');
  const ids = r.ledger.map((p) => p.id).sort();
  assert.deepEqual(ids, ['R-1', 'R-2', 'R-3', 'R-5', 'R-6', 'R-7']);
  assert.equal(r.held, 1);
  assert.deepEqual(r.unknowns, ['R-6']);
  assert.match(r.findings[0], /R-6 WAS paid/);
  assert.equal(r.receipts, 5);
});

test('invoices: small clean ones pay alone, two must approve the large, flags go to a person, a duplicate is paid once, the unknown is reconciled', async () => {
  const r = await run('invoices');
  assert.deepEqual(r.ledger.map((p) => p.id).sort(), ['INV-101', 'INV-102', 'INV-103', 'INV-108'], 'INV-104: the CFO denied; 105, 107: held on their flags; 106: the duplicate');
  assert.deepEqual(r.notPaid.sort(), ['INV-104', 'INV-105', 'INV-106', 'INV-107']);
  assert.equal(r.refused, 403, 'the CFO may not answer the controller item');
  assert.deepEqual(r.unknowns, ['INV-108']);
  assert.match(r.findings[0], /INV-108 WAS paid/);
  assert.ok(r.remits.some((t) => /INV-106: already paid as INV-101/.test(t)), 'the duplicate is answered with the first payment');
  assert.ok(r.answers.every((a) => a.why), 'every decision says why');
});

test('aml: two flags open a case, fewer are cleared on the record, a stale case is withdrawn and its late answer refused', async () => {
  const r = await run('aml');
  assert.deepEqual(r.cleared.map((c) => c.customer).sort(), ['cust-1040', 'cust-2231']);
  assert.equal(r.late, 410);
  assert.deepEqual(r.reports.sort(), ['cust-3302 (T-03, T-03b)', 'cust-5120 (T-05, T-06)'], 'the new case carries both wires');
  assert.ok(r.answers.some((a) => a.by === 'kit' && /^close cust-4418/.test(a.text) && a.why), 'cust-4418 closed, with its reason');
});

test('oncall: the stale ask is withdrawn and its late answer refused', async () => {
  const r = await run('oncall');
  assert.equal(r.late, 410);
  assert.deepEqual(r.actions, ['payments: roll back deploy 2026.11.08-3']);
});

test('companies: the hire crosses two boundaries and returns composed; the desk killed mid-hire is unknown; the same rules rebuild in-house', async () => {
  const r = await run('companies');
  assert.equal(r.code, 0);
  // The composed answer carries every office's mark: ours, the pilot office's
  // team, and the chart room two boundaries deep.
  assert.ok(r.wire.answer && r.wire.answer.boarded === true && r.wire.answer.room === 'chart' && r.wire.answer.office === 'pilot-office');
  assert.ok(r.wire.answer.chart.includes('04:20'), JSON.stringify(r.wire.answer));
  // ARR-1 cleared on Kit's word; ARR-2's hire went unknown and Kit held.
  assert.deepEqual(r.wire.actions, ['ARR-1, fuel, pilot meets at 04:20']);
  assert.deepEqual(r.wire.desk.map((a) => a.option), ['clear', 'hold']);
  assert.equal(r.wire.unknowns, true);
  // Our own ledger kept both arrivals, whatever the border did.
  assert.equal(r.wire.journal.length, 2);
  // Their team answered even with their own desk dark: the boundary held.
  assert.ok(r.wire.answer2 && r.wire.answer2.boarded === true);
  assert.deepEqual([r.wire.code, r.house.code], [0, 0]);
  // Take two: no peers file at all - the same rules clear both in-house.
  assert.equal(r.house.actions.length, 2);
  assert.ok(r.house.answer && r.house.answer.boarded === true);
});

test('colony: ants forage without a scheduler, and the eager ones do more of it', async () => {
  const r = await run('colony', { flags: ['--ants', '12', '--seconds', '15'] });
  assert.equal(r.code, 0);
  assert.ok(r.deliveries.length > 10, `only ${r.deliveries.length} deliveries`);
  assert.ok(r.eager > r.reluctant, `eager ${r.eager} vs reluctant ${r.reluctant}`);
  // Loose assertions that hold under the default seed 11. The ants and the
  // food run on live Math.random (never seeded), so nothing counts arrivals:
  // only what the seed pins - the drop schedule - and what the demo promises.
  assert.equal(r.seed, 11);
  assert.ok(r.drops.length >= 1, 'no drop site in the schedule');
  assert.ok(r.drops.every((d) => d.appear >= 0.3 * 15 && d.appear <= 0.8 * 15), `a drop outside the appear window: ${JSON.stringify(r.drops)}`);
  assert.ok(Array.isArray(r.empties) && r.empties.every((e) => typeof e.food === 'string'), 'empties not shaped');
  // The ground the engine keeps: the nest's drumbeat writes the trail per
  // arrival, the settle beat reports, and the drops arrive on schedule.
  assert.ok(r.groundWrites >= 10, `only ${r.groundWrites} ground writes`);
  assert.ok(r.drops.some((d) => d.id.startsWith('drop-')), 'no drop in the schedule');
  assert.ok('wasted' in r && Array.isArray(r.empties), 'the dry report is missing');
  // The ants are one counted entry on one server, with group links and no ant-to-ant link (SPEC 2.11).
  const net = JSON.parse(fs.readFileSync(r.files.network, 'utf8'));
  const a = net.neurons.find((n) => n.id === 'a');
  assert.equal(a.count, 12);
  assert.ok(a.http.includes('{i}'));
  assert.ok(net.links.filter((l) => l.from === 'a' || l.to === 'a').every((l) => l.group === true));
  assert.ok(!net.links.some((l) => l.from === 'a' && l.to === 'a'));
  // The trips come from the stream: each ant set out, got there in the middle, and came home with or without a crumb.
  assert.ok(r.trips.length >= r.deliveries.length, `${r.trips.length} trips for ${r.deliveries.length} deliveries`);
  assert.ok(r.trips.every(([ant, food, leave, at, home]) => ant < 12 && food < 7 && leave < at && at < home), 'a trip out of order');
  assert.ok(r.trips.some((t) => t[5] === 1) && r.trips.every((t) => t[5] === 0 || t[5] === 1));
});

test('feed: a scored feed shows each agent k + 1 posts in n, wastes less work, and identical agents specialise', async () => {
  const r = await run('feed', { flags: ['--agents', '12', '--posts', '120'] });
  assert.equal(r.code, 0);
  const { broadcast: b, feed: f } = r;
  // Exact, whatever the timing: broadcast shows every post to every agent; the
  // feed names k + 1 agents per post (3 by record, 1 at random).
  assert.equal(b.deliveries, 120 * 12);
  assert.equal(f.deliveries, 120 * 4);
  // What the demo promises, with room for live timing (the agents are real
  // processes and their notes reach the board when they land).
  assert.ok(f.duplicates * 2 < b.duplicates, `duplicates: feed ${f.duplicates}, broadcast ${b.duplicates}`);
  assert.ok(f.missed <= 0.15 * f.posts, `the feed missed ${f.missed} of ${f.posts}`);
  assert.ok(f.meanTopShare > b.meanTopShare + 0.08, `top-topic share: feed ${f.meanTopShare}, broadcast ${b.meanTopShare}`);
  // Every take carries the numbers it was decided by, and they agree with the rule: roll under chance.
  const { RUNS } = await import('../lib/engine.mjs');
  const trace = JSON.parse(fs.readFileSync(path.join(RUNS, 'feed-feed', 'trace.json'), 'utf8'));
  const notes = trace.events.filter((e) => e.type === 'answer' && e.payload?.data?.note).map((e) => e.payload.data);
  assert.ok(notes.length > 0);
  for (const n of notes) assert.ok(n.roll < n.chance && n.chance <= 0.95 && n.share > 0, `a take that breaks the rule: ${JSON.stringify(n)}`);
});

test('swarm: drones fly a program of 3D formations, settle, keep clear, turn to their heading, and every call lands', async () => {
  const r = await run('swarm', { flags: ['--drones', '30', '--program', 'sphere:12,text=HI:14'] });
  assert.equal(r.code, 0);
  assert.equal(r.failures, 0, `failed calls: ${JSON.stringify(r.failed)}`);
  // Every drone answered every tick but the first (the pad has no view yet).
  assert.ok(r.meanReported > 0.95, `reports per tick: ${r.meanReported}`);
  assert.equal(r.lostReports, 0, 'every drone report reaches the world');
  // Gathered (agent-neuron v0.13): a tick's reports are one call of the world,
  // so its quiet answers are about one a tick, not one a drone a tick.
  assert.ok(r.worldCalls > 0 && r.worldCalls <= r.ticks + 10, `world calls ${r.worldCalls} for ${r.ticks} ticks`);
  for (const row of r.rows) assert.ok(row.endSettled >= 0.9, `${row.formation} ended ${row.endSettled} settled`);
  assert.ok(r.pace < 1.2, `the clock ran at ${r.pace}x`);
  // At the end of the text every lit drone faces the audience (yaw -pi/2), within 0.1 rad.
  const last = r.frames.at(-1);
  const raw = Buffer.from(last.pos, 'base64');
  const pos = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const col = Buffer.from(r.frames.findLast((f) => f.col).col, 'base64');
  let lit = 0;
  for (let i = 0; i < 30; i++) {
    if (col[3 * i] + col[3 * i + 1] + col[3 * i + 2] === 0) continue;
    lit += 1;
    assert.ok(Math.abs(pos[6 * i + 3] / 1000 + Math.PI / 2) < 0.1, `drone ${i} yaw ${pos[6 * i + 3] / 1000}`);
    assert.ok(pos[6 * i + 2] / 10 > 20, `drone ${i} is in the air`);
  }
  assert.ok(lit >= 20, `lit drones: ${lit}`);
  const html = fs.readFileSync(r.files.html, 'utf8');
  assert.ok(html.includes('const RUN=') && html.includes('function turn('), 'the player holds the frames and the viewer');
});

test('swarm --drones-as serve: the drones are one counted entry of a shared serve file, and the placement covers every drone once', async () => {
  const { network, placement } = await import('../demos/swarm/demo.mjs');
  const { ensureEngine, runDir } = await import('../lib/engine.mjs');
  const { spawnSync } = await import('node:child_process');
  const dir = runDir('swarm-shape');
  const { file } = network({ drones: 40, port: 1, frames: path.join(dir, 'frames.jsonl'), tick: 200, as: 'serve', dir });
  const d = file.neurons.find((n) => n.id === 'd');
  assert.equal(d.count, 40);
  assert.equal(d.http, undefined);
  assert.ok(d.neuron.endsWith('drone.neuron.json') && !path.isAbsolute(d.neuron), `the file is named relative to the network file: ${d.neuron}`);
  assert.deepEqual(file.links.filter((l) => l.group).map((l) => `${l.from}>${l.to}`), ['world>d', 'd>world']);
  const net = path.join(dir, 'swarm.network.json');
  fs.writeFileSync(net, JSON.stringify(file));
  const out = spawnSync(ensureEngine(), ['check', net], { encoding: 'utf8' });
  assert.match(out.stdout + out.stderr, /0 errors/, out.stdout + out.stderr);
  // 4 peers hold 10 drones each; 3 hold 13, 13, 14; each drone is on exactly one.
  assert.deepEqual(placement(40, 4), { 'd-0..d-9': 'p0', 'd-10..d-19': 'p1', 'd-20..d-29': 'p2', 'd-30..d-39': 'p3' });
  assert.deepEqual(placement(3, 3), { 'd-0': 'p0', 'd-1': 'p1', 'd-2': 'p2' });
  // http drones are URLs, not something a peer can hold; and a peer needs a drone.
  await assert.rejects(run('swarm', { flags: ['--drones', '10', '--peers', '2'] }), /--peers needs --drones-as serve/);
  await assert.rejects(run('swarm', { flags: ['--drones', '1', '--drones-as', 'serve', '--peers', '2'] }), /more than the 1 drones/);
  await assert.rejects(run('swarm', { flags: ['--drones-as', 'tcp'] }), /http or serve/);
});

const flown = (r) => r.frames.map((f) => f.pos);

test('swarm --drones-as serve: each drone ends where the http drone does, in one shared process', async () => {
  const flags = ['--drones', '20', '--program', 'sphere:8,text=HI:8'];
  const http = await run('swarm', { flags });
  const serve = await run('swarm', { flags: [...flags, '--drones-as', 'serve'] });
  assert.equal(serve.code, 0);
  assert.equal(serve.failures, 0, `failed calls: ${JSON.stringify(serve.failed)}`);
  assert.equal(serve.lostReports, 0);
  assert.equal(serve.connections, 1, 'only the camera is on the radio');
  assert.equal(serve.calls, 20 * serve.ticks, 'one call a drone a tick');
  assert.deepEqual(flown(serve), flown(http), 'every drone, every tick, the same place and attitude');
  assert.equal(serve.rows.at(-1).endSettled >= 0.9, true);
});

test('swarm --peers 2: the drones on two loopback peers all report, equal the local run, and no peer is left running', async () => {
  const flags = ['--drones', '20', '--program', 'sphere:8,text=HI:8', '--drones-as', 'serve'];
  const local = await run('swarm', { flags });
  const r = await run('swarm', { flags: [...flags, '--peers', '2'] });
  assert.equal(r.code, 0);
  assert.equal(r.failures, 0, `failed calls: ${JSON.stringify(r.failed)}`);
  assert.equal(r.lostReports, 0);
  assert.ok(r.meanReported > 0.99, `reports per tick: ${r.meanReported}`);
  assert.equal(r.calls, 20 * r.ticks);
  assert.deepEqual(flown(r), flown(local));
  assert.equal(r.workers.length, 2);
  const placed = JSON.parse(fs.readFileSync(path.join(path.dirname(r.files.network), 'peers.json'), 'utf8')).placement;
  assert.deepEqual(placed, { 'd-0..d-9': 'p0', 'd-10..d-19': 'p1' });
  await new Promise((ok) => setTimeout(ok, 500));
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  assert.deepEqual(r.workers.filter((w) => alive(w.pid)), [], 'the peers are stopped');
  const { spawnSync } = await import('node:child_process');
  assert.equal(spawnSync('pgrep', ['-f', 'drone-serve.mjs']).status, 1, 'no shared drone program is left running');
});

test('swarm --direct: formations picked during a live run are planned from where the drones are, mid-flight too', async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let url;
  const said = [];
  const pick = (body, route = 'formation') => fetch(new URL(route, url), { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  const running = run('swarm', {
    flags: ['--direct', '--drones', '24'],
    say: (l) => {
      said.push(l);
      url ??= /direct them at (http:\/\/\S+)/.exec(l)?.[1];
    },
  });
  while (!url) await sleep(50);
  await sleep(600);
  assert.deepEqual(await pick({ name: 'sphere' }), { ok: true, formation: 'sphere' });
  await sleep(3000); // mid-flight
  assert.deepEqual(await pick({ name: 'helix' }), { ok: true, formation: 'helix' });
  assert.equal((await pick({ name: 'blob' })).ok, false);
  await sleep(14000);
  assert.deepEqual(await pick({ text: 'HI' }), { ok: true, formation: 'HI' });
  await sleep(12000);
  await pick({}, 'end');
  const r = await running;
  assert.equal(r.failures, 0, JSON.stringify(r.failed));
  assert.equal(r.lostReports, 0);
  const rows = Object.fromEntries(r.rows.map((x) => [x.formation, x]));
  assert.deepEqual(Object.keys(rows), ['sphere', 'helix', 'HI']);
  assert.ok(rows.helix.endSettled >= 0.9, `helix settled ${rows.helix.endSettled}`);
  assert.ok(rows.HI.endSettled >= 0.9, `HI settled ${rows.HI.endSettled}`);
  for (const x of r.rows) assert.ok(!(x.minSep < 1.5), `${x.formation}: closest ${x.minSep}`);
});

test('brain: a question fans out to every vault and comes back as one answer cited from several; a write is applied by its owner only; a refused write changes nothing', async () => {
  const { RUNS } = await import('../lib/engine.mjs');
  const r = await run('brain');
  assert.equal(r.code, 0);
  const root = r.root;
  assert.ok(root.startsWith(RUNS), 'the vaults are under runs/');
  // 1. one merged answer per question, cited from more than one vault, every vault asked
  const q1 = r.answers.find((a) => a.id === 'q1');
  assert.equal(q1.asked, 12);
  assert.ok(new Set(q1.citations.map((c) => c.vault)).size > 1, JSON.stringify(q1.citations));
  assert.ok(q1.citations.every((c) => fs.existsSync(path.join(root, c.note))), 'each citation names a real note');
  assert.equal(r.inputs.q1.calls, 12);
  // 2. the write is applied by v-3 alone: the trace sends it to that one vault, and the note is there
  assert.deepEqual(r.write.w1.to, ['v-3']);
  assert.equal(r.write.w1.kind, 'written');
  assert.match(fs.readFileSync(path.join(root, 'v-3/quillfeather-0.md'), 'utf8'), /quillfeather ledger/);
  assert.deepEqual(r.answers.find((a) => a.id === 'q3').citations.map((c) => c.note), ['v-3/quillfeather-0.md'], 'a later question finds the written note');
  // 3. the refused writes: named in the trace, and no file changed (every other note is as generated)
  assert.deepEqual([r.write.w2.kind, r.write.w2.reason], ['refused', 'not-owner']);
  assert.deepEqual([r.write.w3.kind, r.write.w3.reason], ['refused', 'outside-may-write']);
  assert.ok(!fs.existsSync(path.join(root, '../../escape.md')));
  const fresh = path.join(RUNS, 'brain-fresh');
  fs.rmSync(fresh, { recursive: true, force: true });
  (await import('../demos/brain/demo.mjs')).makeVaults(fresh, 12, 5);
  const tree = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => f.endsWith('.md')).sort();
  const was = tree(fresh);
  assert.deepEqual(tree(root), [...was, 'v-3/quillfeather-0.md'].sort());
  for (const f of was) assert.equal(fs.readFileSync(path.join(root, f), 'utf8'), fs.readFileSync(path.join(fresh, f), 'utf8'), f);
  // the trace records both outcomes: the refusals as vault answers
  const trace = r.files.trace;
  assert.ok(fs.readFileSync(trace, 'utf8').includes('"reason":"not-owner"') && fs.readFileSync(trace, 'utf8').includes('"reason":"outside-may-write"'));
  assert.deepEqual(Object.values(r.write).map((w) => w.kind), ['written', 'refused', 'refused']);
});

test('brain: at 100 vaults a question is 100 calls and the numbers are measured; --peers 3 gives the same answers on three loopback peers and leaves none running', async () => {
  const local = await run('brain', { flags: ['--vaults', '100'] });
  assert.equal(local.code, 0);
  const m = local.measures;
  assert.equal(m.vaultCallsPerQuestion, 100);
  assert.equal(m.vaultCallsPerWrite, 1);
  assert.deepEqual([m.writesApplied, m.writesRefused], [1, 2]);
  assert.ok(m.answerMsMedian > 0 && m.traceLinesPerQuestion > 200, JSON.stringify(m));
  const peers = await run('brain', { flags: ['--vaults', '100', '--peers', '3'] });
  assert.equal(peers.code, 0);
  const cites = (r) => r.answers.map((a) => [a.id, a.citations.map((c) => c.note)]);
  assert.deepEqual(cites(peers), cites(local));
  assert.deepEqual(peers.writes.map((w) => [w.id, w.kind, w.owner]), local.writes.map((w) => [w.id, w.kind, w.owner]));
  const placed = JSON.parse(fs.readFileSync(path.join(path.dirname(peers.files.network), 'peers.json'), 'utf8')).placement;
  assert.deepEqual(placed, { 'v-0..v-32': 'p0', 'v-33..v-65': 'p1', 'v-66..v-99': 'p2' });
  await new Promise((ok) => setTimeout(ok, 500));
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  assert.equal(peers.workers.length, 3);
  assert.deepEqual(peers.workers.filter((w) => alive(w.pid)), []);
});

test('brain --record: viewer scenarios at 12 and 100 vaults and one JSON for the 2D pictures, read off real runs', async () => {
  const { RUNS } = await import('../lib/engine.mjs');
  const { gunzipSync } = await import('node:zlib');
  const dir = path.join(RUNS, 'brain-record-test');
  fs.rmSync(dir, { recursive: true, force: true });
  const r = await run('brain', { flags: ['--record', dir] });
  assert.equal(r.code, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['brain-100.json', 'brain-100.json.gz', 'brain-12.json.gz', 'brain-salience.json', 'brain.json']);
  for (const n of [12, 100]) {
    const s = JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, `brain-${n}.json.gz`))));
    const vaults = s.network.neurons.filter((x) => /^v-\d+$/.test(x.id));
    assert.equal(vaults.length, n);
    assert.ok(s.network.neurons.every((x) => x.at), 'every neuron is placed');
    const ids = new Set(s.network.neurons.map((x) => x.id));
    assert.ok(s.events.length > 0 && s.events.every((e) => !e.from || ids.has(e.from)), 'events name neurons the network has');
  }
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'brain.json'), 'utf8'));
  assert.match(j.engine, /^neuron-engine \d/);
  for (const n of [12, 100]) {
    const s = JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, `brain-${n}.json.gz`))));
    const row = j.bench.find((b) => b.vaults === n && !b.peers);
    assert.equal(s.events.length, row.traceLines, `the ${n}-vault scenario holds every trace line, none dropped or invented`);
  }
  const j100 = JSON.parse(fs.readFileSync(path.join(dir, 'brain-100.json'), 'utf8'));
  assert.equal(j100.vaults.length, 100);
  assert.equal(j100.notes.length, 401);
  assert.ok(j100.vaults.every((v) => v.notes === 4 || v.notes === 5), 'every vault has its notes');
  assert.equal(j100.questions.length, 5);
  const have100 = new Set(j100.notes.map((n) => n.id));
  for (const q of j100.questions) assert.ok(q.asked === 100 && q.cited.length > 0 && q.cited.every((c) => have100.has(c.note)), q.id);
  assert.equal(j.vaults.length, 12);
  assert.deepEqual([...new Set(j.vaults.map((v) => v.peer))], ['p0', 'p1', 'p2']);
  const have = new Set(j.notes.map((n) => n.id));
  assert.ok(j.links.length > 0 && j.links.every((l) => have.has(l.from) && l.exists === have.has(l.to)));
  assert.equal(j.questions.length, 5);
  for (const q of j.questions) assert.ok(q.cited.every((c) => have.has(c.note)) && q.asked === 12, q.id);
  assert.deepEqual(j.writes.map((w) => [w.id, w.result, w.reason]), [['w1', 'applied', null], ['w2', 'refused', 'not-owner'], ['w3', 'refused', 'outside-may-write']]);
  assert.deepEqual(j.bench.map((b) => [b.vaults, b.peers]), [[12, 0], [100, 0], [1000, 0], [1000, 4]]);
  // the memory that fades: real runs on days 0, 1, 2, 4, 7, 14, 30, each note's salience read off the journals
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'brain-salience.json'), 'utf8'));
  assert.deepEqual(s.runs.map((x) => x.day), [0, 1, 2, 4, 7, 14, 30]);
  assert.equal(s.runs[0].salience.length, 12);
  assert.ok(s.runs[0].salience.every((x) => x.salience === 0), 'day 0 starts cold');
  const at = (day, note) => s.runs.find((x) => x.day === day).salience.find((x) => x.vault === 'quayside' && x.note === note).salience;
  const [d2, d4, d7, d14, d30] = [2, 4, 7, 14, 30].map((d) => at(d, 'notes/mooring-rules.md'));
  assert.ok(d2 > d4 && d4 > d7 && d7 > d14 && d14 > d30 && d30 < d2 / 8, 'an unused note fades');
  const order = (day) => s.runs.find((x) => x.day === day).questions[0].ranking.map((c) => `${c.vault}/${c.note}`);
  assert.notDeepEqual(order(1), order(0));
  assert.deepEqual(order(30), order(0), 'a month on, the cold ranking is back');
});
