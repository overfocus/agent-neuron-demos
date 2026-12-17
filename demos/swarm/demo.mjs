// The drone swarm: n drones flying a program of 3D formations, on the engine.
//
//   npm run demo swarm                                    50 drones, the built-in show
//   npm run demo swarm -- --drones 1000                   a thousand (engine at or after decision 0030)
//   npm run demo swarm -- --program sphere,helix,text=HELLO:20,land
//   npm run demo swarm -- --program my-show.json          formations of your own (below)
//   npm run demo swarm -- --drones 1000 --drones-as serve   the drones as one shared serve program (agent-neuron
//                                                         v0.15, SPEC 2.10), not http
//   npm run demo swarm -- --drones 1000 --drones-as serve --peers 4   and placed on 4 loopback peers
//   npm run demo swarm -- --live                          watch it as it flies (prints the address)
//   npm run demo swarm -- --direct                        direct it: pick each formation on the page,
//                                                         flown from wherever the drones are
//
// Then open runs/swarm/player.html: the run in 3D, a quadcopter a drone, its
// light glowing, turned by its heading and tilted as it flies. Drag to orbit,
// wheel to come nearer, the buttons for the audience's view, the side, the
// top, or a slow orbit.
//
// The network: a `control` source (the ground station's clock and its show), a
// `world` serve neuron (where every drone is: the shared spatial state the
// engine does not have), and n drones, each an `http` neuron of its own on one
// radio host (neurons/drone.mjs), written as one entry `d` with `count`: the
// engine makes it the neurons d-0 ... d-<n-1>, each with its own URL, and a
// `group` link stands for a link to or from each (agent-neuron v0.14.0 or
// later, decision 0031). Each tick the world's answer goes to every
// drone; each drone answers where it flew to and how it is turned, and the
// engine gathers those answers into one call of the world (`gather`, agent-neuron
// v0.13.0 or later, decision 0031): one call a tick, not one a drone.
//
// A program is a list of formations, each held for some seconds:
// - `name`, `name:seconds`, `name@shot` or `name@shot:seconds`, the built-in
//   shapes (shapes.mjs): wall, sphere,
//   helix, wave, ring, chevron, text (AN), text=WORDS, and land (back on the
//   pad). Without seconds a formation is held long enough to fly to from the
//   one before, and a few seconds more; with too few, long enough to arrive.
//
// The show is planned before it flies (plan.mjs), as real shows are: which
// drone takes which slot, so the paths do not cross, and one flight time for
// all, so every drone leaves and arrives together.
// - or a JSON file, a list of formations:
//     { "name": "...", "seconds": 20, then one of
//       "shape": "sphere" | "text": "HELLO" |
//       "slots": [{ "p": [x, y, z], "yaw": 0, "color": "#ffaa00" }, ...],
//       and if you like "shot": "orbit" or {"mode": "follow", "drone": 12, "fov": 40} }
//   Metres, x right, y away from the audience, z up; yaw in radians from +x,
//   -1.5708 facing the audience; a colour "#rrggbb" or [r, g, b]. A formation
//   with fewer slots than drones leaves the rest where they are, lights off.
//
// The camera is a drone of the network too (neurons/camera.mjs): a shot per
// formation (audience, side, top, orbit, follow, flyby), each shape with its
// own when the program names none; the player's "camera" view is what it chose.
//
// It prints per formation how long the swarm took to settle and how close
// drones came. The positions are invented; nothing here is a real place.
//
// What it found (2026-12-16, an 8-core laptop): before agent-neuron decision
// 0030 the engine's http client opened a thread and a new TCP connection per
// call, and 200 drones (1000 calls a second) ran the machine out of local
// ports. With 0030 step 1 (connections kept) 1000 drones at 5 ticks a second
// report every tick, the clock at 1.00x, on about 150 connections.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { startRun } from '../../lib/run.mjs';
import { ensureEngine } from '../../lib/engine.mjs';
import { startPeer, writePeers } from '../../lib/peers.mjs';
import { exportRun, refreshExport } from './export.mjs';
import { startHost } from './neurons/drone.mjs';
import { planShow } from './plan.mjs';
import { color, shape, SHAPES, text } from './shapes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const meta = {
  name: 'swarm',
  title: 'The drone swarm: n drones flying a program of 3D formations',
  about: 'Drones as http neurons or one shared serve program (on this machine or spread over peers), a world neuron for where they are, and a show of 3D formations with a heading and a light a drone; how long each takes to settle, how close drones come, and a 3D player of the run.',
  variants: ['--drones <n>', '--drones-as <http|serve>', '--peers <n>', '--program <name[@shot][:seconds],...|file.json>', '--tick <ms>', '--spacing <m>', '--live', '--direct', '--minutes <n>', '--export <name>', '--export-only <name>', '--export-refresh <name>', '--tally-every <ms>', '--export-fps <n>', '--export-sample <k>'],
};

export const DEFAULT_PROGRAM = 'wall,sphere,helix,text,chevron,wave,land';

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

/** Seconds a formation is seen after its drones arrive, when the program gives none. */
export const SEEN = 8;

/** One formation's slots from its JSON form. */
function slotsOf(f, k, n, s) {
  if (f.shape) return shape(f.shape, n, s);
  if (f.text !== undefined) return text(f.text, n, s, { color: f.color });
  if (Array.isArray(f.slots))
    return f.slots.map((sl, j) => {
      if (!Array.isArray(sl.p) || sl.p.length !== 3 || !sl.p.every(Number.isFinite))
        throw new Error(`formation ${k + 1}, slot ${j + 1}: p must be [x, y, z] in metres`);
      return { p: sl.p, yaw: Number(sl.yaw ?? -Math.PI / 2), color: color(sl.color ?? [255, 255, 255]) };
    });
  throw new Error(`formation ${k + 1} needs "shape", "text" or "slots"`);
}

/** The camera's shot for a shape when the program names none. */
export const SHOTS = { wall: 'audience', sphere: 'orbit', helix: 'orbit', wave: 'top', ring: 'side', chevron: 'follow', text: 'audience', land: 'flyby' };
export const SHOT_MODES = ['audience', 'side', 'top', 'orbit', 'follow', 'flyby'];

function shotOf(given, name) {
  const s = typeof given === 'string' ? { mode: given } : given ? { ...given } : { mode: SHOTS[name.startsWith('text=') ? 'text' : name] ?? 'audience' };
  if (!SHOT_MODES.includes(s.mode)) throw new Error(`'${name}': no shot '${s.mode}' (${SHOT_MODES.join(', ')})`);
  return s;
}

/** A program: [{name, seconds, slots, shot}] from `name[@shot][:seconds],...` or a JSON file. */
export function program(spec, n, s) {
  let list;
  if (spec.endsWith('.json')) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(spec), 'utf8'));
    if (!Array.isArray(raw) || !raw.length) throw new Error(`${spec}: a program is a list of formations`);
    list = raw.map((f, k) => ({
      name: String(f.name ?? f.shape ?? (f.text !== undefined ? f.text : `formation ${k + 1}`)),
      seconds: f.seconds === undefined ? null : Number(f.seconds),
      slots: slotsOf(f, k, n, s),
      shot: shotOf(f.shot, f.shape ?? (f.text !== undefined ? 'text' : '')),
      shape: f.shape ?? (f.text !== undefined ? 'text' : 'custom'),
    }));
  } else {
    list = spec.split(',').map((part) => {
      const at = part.lastIndexOf(':');
      const head = at > 0 ? part.slice(0, at) : part;
      const seconds = at > 0 ? Number(part.slice(at + 1)) : null;
      const [name, shotName] = head.split('@');
      const slots = name === 'land' ? shape('pad', n, s) : shape(name, n, s);
      return { name: name.startsWith('text=') ? name.slice(5) : name, seconds, slots, shot: shotOf(shotName, name), shape: name.startsWith('text=') ? 'text' : name };
    });
  }
  for (const f of list) if (f.seconds !== null && (!Number.isFinite(f.seconds) || f.seconds <= 0)) throw new Error(`'${f.name}': seconds must be a positive number`);
  planShow(SHAPES.pad(n, s), list).forEach(({ slots, transit }, k) => {
    const f = list[k];
    f.slots = slots;
    f.transit = transit;
    const least = Math.ceil(transit + 1);
    if (f.seconds === null) f.seconds = Math.ceil(transit + SEEN);
    else if (f.seconds < least) f.seconds = least; // the next flight starts where this one ends
  });
  return list;
}

/**
 * The network file: control, world, and n drones, as `http` neurons on the
 * radio host (`as` 'http', the default) or as one shared `serve` program
 * (`as` 'serve': drone.neuron.json, SPEC 2.10; its path is made relative to
 * `dir`, the folder the network file is written to).
 */
export function network({ drones, port, frames, tick, as = 'http', dir = '.' }) {
  // The drones' neuron ids, as the engine names the copies of `d`.
  const ids = Array.from({ length: drones }, (_, i) => `d-${i}`);
  return {
    ids,
    file: {
      version: as === 'serve' ? '0.15' : '0.14',
      name: 'swarm',
      description: `${drones} drones flying a program of formations. The world keeps where every drone is; each drone decides its own move.`,
      neurons: [
        { id: 'control', description: "The ground station: the show's formations and the clock's ticks.", source: true },
        {
          id: 'world',
          description: 'Where every drone is, and which slot each is flying to. Each tick it tells every drone the lot; each drone reports back where it got to.',
          serve: ['node', path.join(HERE, 'neurons', 'world.mjs'), String(drones), frames],
          // A tick's reports come back as one call (agent-neuron v0.13,
          // decision 0031): when every drone has answered, or a tick on.
          gather: true,
          within: tick,
          maxHops: 4,
          may: { read: [HERE], write: [path.dirname(frames)] },
        },
        {
          id: 'camera',
          description: "The camera drone: flies the formation's shot (from the audience, the side, above, orbiting, following a drone, a fly-by) and reports where it is and what it looks at.",
          http: `http://127.0.0.1:${port}/camera`,
          timeout: 5000,
          maxHops: 4,
        },
        // n drones, d-0 ... d-<n-1>; {i} is each one's number.
        as === 'serve'
          ? { id: 'd', neuron: path.relative(dir, path.join(HERE, 'neurons', 'drone.neuron.json')), count: drones, maxHops: 4 }
          : {
              id: 'd',
              description: 'A drone: flies its planned line to its slot and turns to its heading, keeps clear of drones nearer than 2 m, and reports where it got to and how it is turned.',
              count: drones,
              http: `http://127.0.0.1:${port}/d/{i}`,
              timeout: 5000,
              maxHops: 4,
            },
      ],
      links: [
        { from: 'control', to: 'world' },
        { from: 'world', to: 'camera' },
        { from: 'camera', to: 'world' },
        { from: 'world', to: 'd', group: true },
        { from: 'd', to: 'world', group: true },
      ],
    },
  };
}

/** The inputs: the pad, each formation at its start, and a tick every `tick` ms. */
export function inputs(show, { drones, spacing, tick }) {
  const lines = [{ at: 0, source: 'control', payload: { start: SHAPES.pad(drones, spacing) } }];
  let at = tick;
  for (const f of show) {
    lines.push({ at, source: 'control', payload: { formation: f.name, shape: f.shape, slots: f.slots, transit: f.transit, shot: { ...f.shot, seconds: f.seconds } } });
    at += f.seconds * 1000;
  }
  for (let t = 1, ms = tick; ms <= at; t++, ms += tick) lines.push({ at: ms, source: 'control', payload: { t, dt: tick / 1000 } });
  return lines.sort((a, b) => a.at - b.at);
}

/** Per formation: seconds to 90% settled, the error at its end, the closest pass, pairs nearer than 1 m. */
export function summarize(frames, show, { drones, tick }, dropped = 0) {
  const rows = show.map((f) => {
    const fs_ = frames.filter((fr) => fr.formation === f.name);
    const first = fs_[0];
    const settled = fs_.find((fr) => fr.settled >= 0.9);
    const last = fs_.at(-1);
    return {
      formation: f.name,
      seconds: f.seconds,
      settledIn: settled && first ? (settled.t - first.t) * (tick / 1000) : null,
      endErr: last?.err ?? null,
      endSettled: last?.settled ?? null,
      minSep: fs_.reduce((m, fr) => (fr.minSep !== null && fr.minSep < m ? fr.minSep : m), Infinity),
      closeFrames: fs_.filter((fr) => fr.close > 0).length,
    };
  });
  // Reports per tick: a full tick is every drone answering before the next.
  // A late report answers an older tick, or came after its tick's gather
  // closed (the engine dropped it, reason `late`: `dropped`); a lost one
  // never came.
  const reported = frames.slice(1).map((fr) => fr.reports / drones);
  const got = frames.slice(1).reduce((a, fr) => a + fr.reports + (fr.late ?? 0), 0) + dropped;
  const want = drones * Math.max(0, frames.length - 1);
  const late = frames.length > 1 ? (frames.at(-1).ms - frames[0].ms) / ((frames.at(-1).t - frames[0].t) * tick) : 1;
  return {
    rows,
    ticks: frames.length,
    meanReported: reported.length ? reported.reduce((a, b) => a + b, 0) / reported.length : 0,
    worstReported: reported.length ? Math.min(...reported) : 0,
    lateReports: want ? (frames.reduce((a, fr) => a + (fr.late ?? 0), 0) + dropped) / want : 0,
    lostReports: Math.max(0, want - got),
    pace: late,
  };
}

/** The ranges of drones a peer each holds, as placement keys: `d-0..d-249`, or `d-7` for one. */
export function placement(drones, peers) {
  const out = {};
  for (let k = 0; k < peers; k++) {
    const a = Math.floor((k * drones) / peers);
    const b = Math.floor(((k + 1) * drones) / peers) - 1;
    out[a === b ? `d-${a}` : `d-${a}..d-${b}`] = `p${k}`;
  }
  return out;
}

/** What the viewer keeps of a frame line. */
const frameOf = (f) => ({ t: f.t, formation: f.formation, settled: f.settled, minSep: f.minSep, reports: f.reports, pos: f.pos, ...(f.col && { col: f.col }), ...(f.cam && { cam: f.cam }) });

/** runs/swarm/player.html: the frames and the 3D viewer, one file. */
function player(frames, out, { drones, tick, title }) {
  fs.writeFileSync(out, inline({ n: drones, tick, frames: frames.map(frameOf) }, title));
}

/** The viewer's page around a run (all its frames, or none yet and `live`); `scripts` is what follows the markup. */
export function page(scripts, title) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
html,body{margin:0;height:100%;background:#05070d;color:#cfd6e4;font:13px system-ui,sans-serif;overflow:hidden}
#c{position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent}
#hud{position:absolute;left:16px;top:12px;pointer-events:none}
#name{font-size:22px;font-weight:600;letter-spacing:.04em;color:#fff}
#info{opacity:.75;margin-top:4px;font-variant-numeric:tabular-nums}
#info span{display:inline-block;margin-right:1.2em}
#chase{color:#fff;margin-top:4px}
#views{display:contents}
#more{display:none}
#follow.on{border-color:#7fd1ff;background:#1d3a5c;color:#fff}
#bar{position:absolute;left:0;right:0;bottom:0;padding:10px 16px 12px;background:linear-gradient(transparent,rgba(0,0,0,.65))}
#row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#seek{flex:1;min-width:160px}
#bands{position:relative;height:18px;margin-top:6px}
.band{position:absolute;top:0;height:16px;border-left:1px solid rgba(255,255,255,.35);padding-left:4px;font-size:11px;opacity:.75;overflow:hidden;white-space:nowrap;cursor:pointer}
button,select{background:#1c2230;color:inherit;border:1px solid #333c4f;border-radius:5px;padding:4px 10px;font:inherit}
label{opacity:.8}
#direct{position:absolute;right:16px;top:12px;display:none;flex-direction:column;gap:6px;align-items:stretch;width:150px}
#direct button{text-align:left}
#direct button.on{border-color:#7fd1ff;background:#1d3a5c;color:#fff}
#direct input{background:#1c2230;color:inherit;border:1px solid #333c4f;border-radius:5px;padding:4px 8px;font:inherit}
#direct .end{margin-top:10px;border-color:#7a3340}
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
#live{display:none}
#bands{display:none}
#more{display:block}
#views{display:none;position:absolute;left:8px;right:8px;bottom:100%;margin-bottom:4px;padding:6px;gap:6px;grid-template-columns:repeat(3,1fr);background:rgba(16,23,38,.94);border:1px solid #333c4f;border-radius:8px}
#bar.open #views{display:grid}
#views label{grid-column:1/-1;display:flex;gap:8px;align-items:center;min-height:40px}
#views label input{flex:1;height:40px;min-width:0}
#follow{position:fixed;right:8px;top:8px}
}
</style></head><body>
<canvas id="c"></canvas>
<div id="hud"><div id="name"></div><div id="info"></div><div id="chase"></div></div>
<div id="direct"></div>
<div id="bar"><div id="row">
<button id="play">pause</button><button id="live">live</button><input id="seek" type="range" min="0" value="0">
<select id="speed"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="2">2x</option><option value="4">4x</option></select>
<button id="more" aria-label="camera views">views</button>
<span id="views"><button id="v-camera">camera</button><button id="v-audience">audience</button><button id="v-side">side</button><button id="v-top">top</button><button id="v-orbit">orbit</button><button id="v-fit">fit</button>
<label>drone size <input id="size" type="range" min="1" max="12" step="0.5" value="4"></label></span>
<button id="follow" aria-pressed="false" style="display:none">follow</button>
</div><div id="bands"></div></div>
${scripts}
</body></html>`;
  return html;
}

/** The page with the run inline (player.html, the live page). */
function inline(run, title) {
  const viewer = fs.readFileSync(path.join(HERE, 'viewer.js'), 'utf8');
  return page(`<script>const RUN=${JSON.stringify(run)};</script>\n<script>${viewer.replace(/<\/script/gi, '<\\/script')}</script>`, title);
}

/**
 * The live page (--live): the viewer at http://127.0.0.1:<port>/, and at
 * /frames each frame as the world writes it (server-sent events: the frames
 * so far, then each new one, then an `end` event when the run is over).
 */
function startLive({ frames, drones, tick, expected, title, direct }) {
  const clients = new Set();
  let sent = 0; // bytes of frames.jsonl read
  let carry = '';
  const lines = [];
  const pump = () => {
    let fd;
    try {
      fd = fs.openSync(frames, 'r');
    } catch {
      return; // the world has not opened it yet
    }
    try {
      const size = fs.fstatSync(fd).size;
      if (size <= sent) return;
      const buf = Buffer.alloc(size - sent);
      fs.readSync(fd, buf, 0, buf.length, sent);
      sent = size;
      const parts = (carry + buf.toString('utf8')).split('\n');
      carry = parts.pop();
      for (const l of parts.filter(Boolean)) {
        const data = `data: ${JSON.stringify(frameOf(JSON.parse(l)))}\n\n`;
        lines.push(data);
        for (const c of clients) c.write(data);
      }
    } finally {
      fs.closeSync(fd);
    }
  };
  const timer = setInterval(pump, 100);
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(inline({ n: drones, tick, frames: [], live: true, expected, ...(direct && { direct: direct.menu }) }, title));
    } else if (direct && req.method === 'POST' && (req.url === '/formation' || req.url === '/end')) {
      const body = [];
      req.on('data', (c) => body.push(c));
      req.on('end', () => {
        try {
          const ask = req.url === '/end' ? null : JSON.parse(Buffer.concat(body).toString('utf8') || '{}');
          const said = ask ? direct.formation(ask) : direct.end();
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, ...said }));
        } catch (e) {
          res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
    } else if (req.url === '/frames') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      for (const d of lines) res.write(d);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else res.writeHead(404).end();
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        end: () => {
          pump();
          clearInterval(timer);
          for (const c of clients) c.end('event: end\ndata: {}\n\n');
          server.closeAllConnections();
          server.close();
        },
      }),
    ),
  );
}

/** The formations a directed show offers, in the page's order. */
export const MENU = ['wall', 'sphere', 'helix', 'wave', 'ring', 'chevron', 'text', 'land'];

/**
 * How agent-neuron-viz (attach mode) should draw a run: as a swarm about the
 * world, each drone coloured by the shape it reports flying (cluster: false,
 * since they all fly the same one), one drone in `sample` of a big run's
 * traffic sent to the page; and beside it, this demo's live page.
 */
export const vizHint = (drones) => ({ hub: 'world', key: 'shape', keys: [...MENU, 'custom'], cluster: false, sample: Math.max(1, Math.ceil(drones / 100)), follow: 'agent', noun: 'drone' });

/**
 * A directed show (--direct): the engine runs live, the ticks are sent from
 * here on a clock, and each formation picked on the page is sent the moment
 * it is picked. The world plans it from where the drones are then. The run
 * ends from the page, on Ctrl-C, or after `--minutes`.
 */
async function directed(o, { dir, frames, netFile, peers, say }) {
  const show = []; // [{name, at}] as picked; seconds filled in at the end
  let ended = false;
  let run;
  let clock;
  const end = () => {
    if (ended) return { ended: true };
    ended = true;
    clearInterval(clock);
    clearTimeout(limit);
    process.off('SIGINT', end);
    run.endInputs();
    say('the show is over: landing the run ...');
    return { ended: true };
  };
  const formation = (ask) => {
    if (ended) throw new Error('the show is over');
    const name = ask.text !== undefined ? `text=${String(ask.text).slice(0, 40)}` : String(ask.name ?? '');
    if (ask.text === undefined && !MENU.includes(name)) throw new Error(`no formation '${name}' (${MENU.join(', ')}, or text)`);
    const slots = name === 'land' ? shape('pad', o.drones, o.spacing) : shape(name, o.drones, o.spacing);
    const label = name.startsWith('text=') ? name.slice(5) : name;
    const shot = shotOf(ask.shot, name);
    run.send({ source: 'control', payload: { formation: label, shape: name.startsWith('text=') ? 'text' : name, slots, shot } });
    show.push({ name: label, at: Date.now() });
    say(`  ${label}`);
    return { formation: label };
  };
  const live = await startLive({ frames, drones: o.drones, tick: o.tick, expected: null, title: `swarm: ${o.drones} drones (directed)`, direct: { menu: MENU, formation, end } });
  run = startRun({ name: 'swarm', title: `swarm: ${o.drones} drones (directed)`, dir, tally: path.join(dir, 'tally.jsonl'), tallyEvery: o.tallyEvery, network: netFile, tail: false, swarm: vizHint(o.drones), view: live.url, peers });
  run.send({ source: 'control', payload: { start: SHAPES.pad(o.drones, o.spacing) } });
  let t = 0;
  clock = setInterval(() => run.send({ source: 'control', payload: { t: ++t, dt: o.tick / 1000 } }), o.tick);
  const limit = setTimeout(end, o.minutes * 60000);
  process.on('SIGINT', end);
  run.done.then(() => {
    clearInterval(clock);
    clearTimeout(limit);
    process.off('SIGINT', end);
  });
  say(`swarm: ${o.drones} drones on the pad, a tick every ${o.tick} ms; direct them at ${live.url} (Ctrl-C or "end" to finish, ${o.minutes} minutes at most)`);
  // Seconds per formation, once the run is over.
  const exited = run.done;
  run.done = exited.then((r) => {
    const stop = Date.now();
    show.forEach((f, k) => (f.seconds = Math.round(((show[k + 1]?.at ?? stop) - f.at) / 1000)));
    return r;
  });
  return { run, live, show };
}

/** Print what an export wrote. */
function exported(r, say) {
  say(`exported ${r.dir}`);
  for (const [f, b] of Object.entries(r.sizes)) say(`  ${f.padEnd(16)}${(b / 1024).toFixed(1).padStart(9)} KB`);
  return r;
}

export async function main({ say = console.log, flags = [] } = {}) {
  const x = { fps: Number(flag(flags, 'export-fps', 10)), sample: flag(flags, 'export-sample', undefined), say };
  if (flags.includes('--export-refresh')) return { code: 0, export: exported(refreshExport(flag(flags, 'export-refresh')), say) };
  if (flags.includes('--export-only')) return { code: 0, export: exported(await exportRun(flag(flags, 'export-only'), x), say) };
  const o = {
    drones: Number(flag(flags, 'drones', 50)),
    tick: Number(flag(flags, 'tick', 200)),
    spacing: Number(flag(flags, 'spacing', 4)),
    program: flag(flags, 'program', DEFAULT_PROGRAM),
    direct: flags.includes('--direct'),
    minutes: Number(flag(flags, 'minutes', 15)),
    tallyEvery: Number(flag(flags, 'tally-every', 1000)),
    as: flag(flags, 'drones-as', 'http'),
    peers: Number(flag(flags, 'peers', 0)),
  };
  if (!['http', 'serve'].includes(o.as)) throw new Error(`--drones-as is http or serve, not '${o.as}'`);
  if (!Number.isInteger(o.peers) || o.peers < 0) throw new Error('--peers is a whole number of peers (0: none)');
  if (o.peers && o.as !== 'serve') throw new Error('--peers needs --drones-as serve: an http drone is a URL, not something an engine can place on a peer');
  if (o.peers > o.drones) throw new Error(`--peers ${o.peers} is more than the ${o.drones} drones`);
  const dir = runDir('swarm');
  const frames = path.join(dir, 'frames.jsonl');
  const host = await startHost();
  // The peers: engine workers on loopback that the run places the drones on.
  // They are children of this process, in groups of their own, so they are
  // stopped here on every way out (the end, a failure, Ctrl-C).
  const workers = [];
  const stopWorkers = () => workers.forEach((w) => w.kill());
  const onSignal = (sig) => () => {
    stopWorkers();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  const [onInt, onTerm] = [onSignal('SIGINT'), onSignal('SIGTERM')];
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  process.on('exit', stopWorkers);
  try {
    const { file } = network({ drones: o.drones, port: host.port, frames, tick: o.tick, as: o.as, dir });
    const netFile = path.join(dir, 'swarm.network.json');
    fs.writeFileSync(netFile, JSON.stringify(file, null, 2));
    let peersFile;
    if (o.peers) {
      const token = randomBytes(16).toString('hex');
      const engine = ensureEngine();
      // A placed neuron's working directory crosses as the way from the network file's folder, followed from the peer's
      // own: so a peer starts in the run's folder, beside the network file (decision 0013).
      for (let k = 0; k < o.peers; k++) workers.push(await startPeer({ engine, name: `p${k}`, cwd: dir, args: ['--serve'], token, log: path.join(dir, `peer-p${k}.log`) }));
      peersFile = writePeers(path.join(dir, 'peers.json'), {
        self: 'swarm',
        peers: workers.map((w) => ({ name: w.name, address: `127.0.0.1:${w.port}`, token })),
        placement: placement(o.drones, o.peers),
      });
      say(`swarm: the drones on ${o.peers} peers (${workers.map((w) => `${w.name} :${w.port}`).join(', ')})`);
    }
    let run;
    let live = null;
    let show;
    const started = Date.now();
    if (o.direct) {
      // Directed: a live run (the engine reads inputs as they come), the
      // clock's ticks sent from here, and a formation each time you pick one.
      ({ run, live, show } = await directed(o, { dir, frames, netFile, peers: peersFile, say }));
    } else {
      show = program(o.program, o.drones, o.spacing);
      const inFile = path.join(dir, 'inputs.jsonl');
      fs.writeFileSync(inFile, inputs(show, o).map((l) => JSON.stringify(l)).join('\n') + '\n');
      const total = show.reduce((a, f) => a + f.seconds, 0);
      say(`swarm: ${o.drones} drones, ${show.map((f) => `${f.name} ${f.seconds}s`).join(', ')}; a tick every ${o.tick} ms (${total}s) ...`);
      live = flags.includes('--live')
        ? await startLive({ frames, drones: o.drones, tick: o.tick, expected: Math.round((total * 1000) / o.tick), title: `swarm: ${o.drones} drones (live)` })
        : null;
      if (live) say(`watch it live: ${live.url}`);
      run = startRun({ name: 'swarm', title: `swarm: ${o.drones} drones`, dir, tally: path.join(dir, 'tally.jsonl'), tallyEvery: o.tallyEvery, network: netFile, inputs: inFile, tail: false, swarm: vizHint(o.drones), peers: peersFile, ...(live && { view: live.url }) });
    }
    const { code } = await run.done;
    live?.end();
    if (!fs.existsSync(frames)) throw new Error(`the engine ended (${code}) before the world wrote a frame: ${fs.readFileSync(run.files.stderr, 'utf8').trim().split('\n').slice(0, 3).join(' | ')}`);
    const seconds = (Date.now() - started) / 1000;
    const fr = fs
      .readFileSync(frames, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    // Calls that failed (timeouts, refused connections), and drone reports the
    // world's gather dropped as `late`, read off the live stream. Line by line:
    // at a thousand drones the stream can pass a string's limit.
    const failed = {};
    let dropped = 0;
    let worldCalls = 0; // the world's quiet answers: one a tick, gathered, not one a drone
    let droneCalls = 0; // the drones' answers, whatever kind they are
    for await (const l of readline.createInterface({ input: fs.createReadStream(run.files.stream) })) {
      if (l.startsWith('{"type":"quiet"') && l.includes('"from":"world"')) {
        worldCalls += 1;
      } else if (l.startsWith('{"type":"answer"') && l.includes('"from":"d-')) {
        droneCalls += 1;
      } else if (l.includes('"error"')) {
        const e = JSON.parse(l);
        if (e.type === 'error') failed[e.code] = (failed[e.code] ?? 0) + 1;
      } else if (l.includes('"late"')) {
        const e = JSON.parse(l);
        if (e.type === 'drop' && e.reason === 'late' && e.from !== 'camera') dropped += 1;
      }
    }
    const s = summarize(fr, show, o, dropped);
    const failures = Object.values(failed).reduce((a, b) => a + b, 0);
    const html = path.join(dir, 'player.html');
    const args = flags.filter((f, i) => !/^--export/.test(f) && !/^--export/.test(flags[i - 1] ?? ''));
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ drones: o.drones, tick: o.tick, title: `swarm: ${o.drones} drones`, program: o.direct ? 'directed' : o.program, args, show: show.map((f) => ({ name: f.name, seconds: f.seconds })), dropped }));
    player(fr, html, { drones: o.drones, tick: o.tick, title: `swarm: ${o.drones} drones` });

    say('');
    say(`${'formation'.padEnd(12)}${'held'.padStart(7)}${'90% in'.padStart(9)}${'at end'.padStart(9)}${'closest'.padStart(10)}${'<1 m'.padStart(7)}`);
    for (const r of s.rows)
      say(
        `${r.formation.slice(0, 11).padEnd(12)}${`${r.seconds}s`.padStart(7)}${(r.settledIn === null ? 'never' : `${r.settledIn.toFixed(1)}s`).padStart(9)}${`${Math.round((r.endSettled ?? 0) * 100)}%`.padStart(9)}${(Number.isFinite(r.minSep) ? `${r.minSep.toFixed(2)} m` : '>2 m').padStart(10)}${String(r.closeFrames).padStart(7)}`,
      );
    say('');
    say(`ticks ${s.ticks}; drone reports on time ${(s.meanReported * 100).toFixed(1)}% on average, ${Math.round(s.worstReported * 100)}% at worst, ${(s.lateReports * 100).toFixed(1)}% a tick or more late, ${s.lostReports} lost; the clock ran at ${s.pace.toFixed(2)}x its schedule`);
    const calls = o.as === 'http' ? host.stats.calls : droneCalls; // an http drone's call is the radio's to count; a served one is seen in the stream
    const streamBytes = fs.statSync(run.files.stream).size;
    say(`${calls} drone calls${o.as === 'http' ? ` on ${host.stats.connections} connections` : ` to ${o.peers ? `${o.peers} peers` : 'one shared serve process'}`} in ${seconds.toFixed(1)}s; ${failures ? `${failures} calls failed (${Object.entries(failed).map(([k, v]) => `${k} ${v}`).join(', ')})` : 'no call failed'}; the run drawn: ${html}`);
    say('(90% in: seconds until nine drones in ten were within 1 m of their slot; <1 m: frames with two drones nearer than 1 m)');
    const exp = flags.includes('--export') ? exported(await exportRun(flag(flags, 'export'), x), say) : null;
    return { code, export: exp, seconds, options: o, calls, connections: host.stats.connections, streamBytes, workers: workers.map((w) => ({ name: w.name, pid: w.child.pid, port: w.port })), failed, failures, worldCalls, ...s, frames: fr, files: { html, frames, network: netFile } };
  } finally {
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    stopWorkers();
    await Promise.all(workers.map((w) => w.done));
    await host.close();
  }
}
