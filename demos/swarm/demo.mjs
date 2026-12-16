// The drone swarm: n drones flying a program of formations, on the engine.
//
//   npm run demo swarm                                   50 drones, the built-in program
//   npm run demo swarm -- --drones 1000 --program grid:30,text:30
//                                                        the scale the question was about
//   npm run demo swarm -- --program grid:10,text:12,disc:10
//   npm run demo swarm -- --program my-show.json         formations of your own (below)
//
// The network: a `control` source (the ground station's clock and its show), a
// `world` serve neuron (where every drone is: the shared spatial state the
// engine does not have), and n drones, each an `http` neuron of its own on one
// radio host (drone.mjs). Each tick the world's answer goes to every drone;
// each drone answers where it flew to, back to the world.
//
// A program is a list of formations, each held for some seconds: `name:seconds`
// for the built-in shapes (grid, disc, ring, v, text), or a JSON file of
// `[{ "name": "...", "seconds": 10, "points": [[x, y], ...] }]` (metres; a
// formation with fewer points than drones leaves the rest where they are).
//
// It writes runs/swarm/player.html, the run drawn frame by frame, and prints
// per formation how long the swarm took to settle and how close drones came.
// The positions are invented; nothing here is a real place.
//
// What it found (2026-12-16, an 8-core laptop, the release engine): 50 drones at
// 5 ticks a second (250 drone calls a second) keep up, every drone reporting
// every tick. 200 drones (1000 calls a second) do not: the engine's http client
// opens a thread and a new TCP connection per call (`Connection: close`), the
// machine runs out of local ports, and a third of the calls time out; 1000
// drones fall to 14% reporting and the clock runs at 2.8x its schedule. The
// trace also copies the world's 1000-id `to` into every call's error event.
//
// agent-neuron decision 0030 step 1 (the client keeps its connections) fixed
// it: 1000 drones, every drone reporting every tick, the clock at 1.00x, no
// call failed, 121,000 calls on 156 connections. Build the engine from
// agent-neuron at or after that change to fly a thousand.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { runDir } from '../../lib/engine.mjs';
import { startRun } from '../../lib/run.mjs';
import { startHost } from './neurons/drone.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const meta = {
  name: 'swarm',
  title: 'The drone swarm: n drones flying a program of formations',
  about: 'A thousand drones as http neurons, a world neuron for where they are, and a program of formations; how long each takes to settle, how close drones come, and whether the engine keeps up with the tick.',
  variants: ['--drones <n>', '--program <name:seconds,...|file.json>', '--tick <ms>', '--spacing <m>'],
};

const flag = (flags, name, d) => {
  const i = flags.indexOf(`--${name}`);
  return i >= 0 && flags[i + 1] !== undefined ? flags[i + 1] : d;
};

// Letters for the text formation, 5 wide and 7 high.
const GLYPHS = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
};

/** The built-in shapes: n points about the origin, s metres apart or more. */
export function shape(name, n, s) {
  const pts = [];
  if (name === 'pad' || name === 'grid') {
    const side = Math.ceil(Math.sqrt(n));
    const off = name === 'pad' ? [0, -side * s * 1.5] : [0, 0];
    for (let i = 0; i < n; i++) pts.push([((i % side) - (side - 1) / 2) * s + off[0], (Math.floor(i / side) - (side - 1) / 2) * s + off[1]]);
  } else if (name === 'disc') {
    // A sunflower: even spacing all the way out.
    const g = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const r = s * 0.56 * Math.sqrt(i + 0.5) * 1.8;
      pts.push([r * Math.cos(i * g), r * Math.sin(i * g)]);
    }
  } else if (name === 'ring') {
    // Rings from a hollow middle outward, each as full as its circumference allows.
    let r = Math.max(s * 4, Math.sqrt(n) * s * 0.9);
    while (pts.length < n) {
      const k = Math.min(n - pts.length, Math.floor((2 * Math.PI * r) / s));
      for (let i = 0; i < k; i++) pts.push([r * Math.cos((2 * Math.PI * i) / k), r * Math.sin((2 * Math.PI * i) / k)]);
      r += s;
    }
  } else if (name === 'v') {
    const rows = Math.ceil(n / 2);
    // One drone at the point, then a pair on each row behind it.
    for (let i = 0; i < n; i++) {
      const k = Math.ceil(i / 2);
      const side = i % 2 ? 1 : -1;
      pts.push([side * k * s * 0.8, -k * s * 0.6 + (rows * s * 0.6) / 2]);
    }
  } else if (name === 'text') {
    const word = 'AN';
    const cells = [];
    [...word].forEach((ch, w) =>
      GLYPHS[ch].forEach((row, y) => [...row].forEach((c, x) => c === '1' && cells.push([w * 6 + x, 6 - y]))),
    );
    // Each lit cell is a square of drones; its side grows until every drone has a place.
    let per = 1;
    while (cells.length * per * per < n) per += 1;
    const cs = per * s;
    const w = (word.length * 6 - 1) * cs;
    for (const [cx, cy] of cells)
      for (let a = 0; a < per; a++) for (let b = 0; b < per; b++) pts.push([cx * cs + a * s - w / 2, cy * cs + b * s - 3.5 * cs]);
    // Fewer drones than places: spread them over the places, not the first letter.
    if (pts.length > n) return Array.from({ length: n }, (_, i) => pts[Math.floor((i * pts.length) / n)]);
  } else {
    throw new Error(`no built-in formation '${name}' (grid, disc, ring, v, text)`);
  }
  return pts.slice(0, n);
}

/** A program: [{name, seconds, points}] from `name:seconds,...` or a JSON file. */
export function program(spec, n, s) {
  if (spec.endsWith('.json')) {
    const list = JSON.parse(fs.readFileSync(path.resolve(spec), 'utf8'));
    return list.map((f, k) => {
      if (!Array.isArray(f.points) || typeof f.seconds !== 'number') throw new Error(`formation ${k} needs points and seconds`);
      return { name: f.name ?? `formation ${k + 1}`, seconds: f.seconds, points: f.points };
    });
  }
  return spec.split(',').map((part) => {
    const [name, sec] = part.split(':');
    return { name, seconds: Number(sec ?? 10), points: shape(name, n, s) };
  });
}

/** The network file: control, world, and n drones on the radio host. */
export function network({ drones, port, frames }) {
  const ids = Array.from({ length: drones }, (_, i) => `d${String(i).padStart(String(drones - 1).length, '0')}`);
  return {
    ids,
    file: {
      version: 0,
      name: 'swarm',
      description: `${drones} drones flying a program of formations. The world keeps where every drone is; each drone decides its own move.`,
      neurons: [
        { id: 'control', description: "The ground station: the show's formations and the clock's ticks.", source: true },
        {
          id: 'world',
          description: 'Where every drone is, and which slot each is flying to. Each tick it tells every drone the lot; each drone reports back where it got to.',
          serve: ['node', path.join(HERE, 'neurons', 'world.mjs'), String(drones), frames],
          maxHops: 4,
          may: { read: [HERE], write: [path.dirname(frames)] },
        },
        ...ids.map((id, i) => ({
          id,
          description: 'A drone: flies toward its slot, keeps clear of drones nearer than 3 m, and reports where it got to.',
          http: `http://127.0.0.1:${port}/d/${i}`,
          timeout: 5000,
          maxHops: 4,
        })),
      ],
      links: [{ from: 'control', to: 'world' }, ...ids.flatMap((id) => [{ from: 'world', to: id }, { from: id, to: 'world' }])],
    },
  };
}

/** The inputs: the pad, each formation at its start, and a tick every `tick` ms. */
export function inputs(show, { drones, spacing, tick }) {
  const lines = [{ at: 0, source: 'control', payload: { start: shape('pad', drones, spacing) } }];
  let at = tick;
  for (const f of show) {
    lines.push({ at, source: 'control', payload: { formation: f.name, points: f.points } });
    at += f.seconds * 1000;
  }
  for (let t = 1, ms = tick; ms <= at; t++, ms += tick) lines.push({ at: ms, source: 'control', payload: { t, dt: tick / 1000 } });
  return lines.sort((a, b) => a.at - b.at);
}

/** Per formation: seconds to 90% settled, the error at its end, the closest pass, pairs nearer than 1 m. */
export function summarize(frames, show, { drones, tick }) {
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
  const reported = frames.slice(1).map((fr) => fr.reports / drones);
  const late = frames.length > 1 ? (frames.at(-1).ms - frames[0].ms) / ((frames.at(-1).t - frames[0].t) * tick) : 1;
  return {
    rows,
    ticks: frames.length,
    meanReported: reported.length ? reported.reduce((a, b) => a + b, 0) / reported.length : 0,
    worstReported: reported.length ? Math.min(...reported) : 0,
    pace: late,
  };
}

function player(frames, out, { drones, title }) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;background:#0b0e14;color:#cfd6e4;font:13px system-ui,sans-serif}#bar{display:flex;gap:12px;align-items:center;padding:8px 12px}input[type=range]{flex:1}canvas{display:block;width:100vw;height:calc(100vh - 40px)}button{background:#1c2230;color:inherit;border:1px solid #333c4f;border-radius:4px;padding:3px 10px}</style></head>
<body><div id="bar"><button id="pp">pause</button><input id="sl" type="range" min="0" value="0"><span id="info"></span></div><canvas id="c"></canvas>
<script>
const F=${JSON.stringify(frames.map((f) => ({ t: f.t, formation: f.formation, settled: f.settled, minSep: f.minSep, reports: f.reports, pos: f.pos })))};
const N=${drones};
const dec=s=>{const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new Float32Array(u.buffer)};
const P=F.map(f=>dec(f.pos));
let lo=[1e9,1e9],hi=[-1e9,-1e9];for(const p of P)for(let i=0;i<p.length;i+=2){lo[0]=Math.min(lo[0],p[i]);lo[1]=Math.min(lo[1],p[i+1]);hi[0]=Math.max(hi[0],p[i]);hi[1]=Math.max(hi[1],p[i+1])}
const c=document.getElementById('c'),x=c.getContext('2d'),sl=document.getElementById('sl'),info=document.getElementById('info'),pp=document.getElementById('pp');
sl.max=F.length-1;let k=0,play=true;pp.onclick=()=>{play=!play;pp.textContent=play?'pause':'play'};sl.oninput=()=>{k=+sl.value;draw()};
function draw(){const w=c.width=c.clientWidth*devicePixelRatio,h=c.height=c.clientHeight*devicePixelRatio;x.fillStyle='#0b0e14';x.fillRect(0,0,w,h);
const sc=Math.min(w/(hi[0]-lo[0]+20),h/(hi[1]-lo[1]+20)),ox=w/2-sc*(lo[0]+hi[0])/2,oy=h/2+sc*(lo[1]+hi[1])/2,p=P[k],r=Math.max(1.5,sc*0.6);
x.fillStyle='#7cc4ff';for(let i=0;i<p.length;i+=2){x.beginPath();x.arc(ox+p[i]*sc,oy-p[i+1]*sc,r,0,6.283);x.fill()}
const f=F[k];info.textContent=f.formation+'  tick '+f.t+'  settled '+Math.round(f.settled*100)+'%  closest '+(f.minSep==null?'-':f.minSep.toFixed(2)+' m')+'  reports '+f.reports+'/'+N;sl.value=k}
setInterval(()=>{if(play){k=(k+1)%F.length;draw()}},${Math.max(16, Math.round(1000 / 30))});addEventListener('resize',draw);draw();
</script></body></html>`;
  fs.writeFileSync(out, html);
}

export async function main({ say = console.log, flags = [] } = {}) {
  const o = {
    drones: Number(flag(flags, 'drones', 50)),
    tick: Number(flag(flags, 'tick', 200)),
    spacing: Number(flag(flags, 'spacing', 4)),
    program: flag(flags, 'program', 'grid:10,disc:10,ring:10,v:10,text:12'),
  };
  const show = program(o.program, o.drones, o.spacing);
  const dir = runDir('swarm');
  const frames = path.join(dir, 'frames.jsonl');
  const host = await startHost();
  try {
    const { file } = network({ drones: o.drones, port: host.port, frames });
    const netFile = path.join(dir, 'swarm.network.json');
    fs.writeFileSync(netFile, JSON.stringify(file, null, 2));
    const inFile = path.join(dir, 'inputs.jsonl');
    fs.writeFileSync(inFile, inputs(show, o).map((l) => JSON.stringify(l)).join('\n') + '\n');
    const total = show.reduce((a, f) => a + f.seconds, 0);
    say(`swarm: ${o.drones} drones, ${show.map((f) => `${f.name} ${f.seconds}s`).join(', ')}; a tick every ${o.tick} ms (${total}s) ...`);
    const started = Date.now();
    const run = startRun({ name: 'swarm', title: `swarm: ${o.drones} drones`, dir, network: netFile, inputs: inFile });
    const { code } = await run.done;
    const seconds = (Date.now() - started) / 1000;
    const fr = fs
      .readFileSync(frames, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const s = summarize(fr, show, o);
    // Calls that failed (timeouts, refused connections), read off the live stream.
    // Line by line: at a thousand drones the stream can pass a string's limit.
    const failed = {};
    for await (const l of readline.createInterface({ input: fs.createReadStream(run.files.stream) })) {
      if (!l.includes('"error"')) continue;
      const e = JSON.parse(l);
      if (e.type === 'error') failed[e.code] = (failed[e.code] ?? 0) + 1;
    }
    const failures = Object.values(failed).reduce((a, b) => a + b, 0);
    const html = path.join(dir, 'player.html');
    player(fr, html, { drones: o.drones, title: `swarm: ${o.drones} drones` });

    say('');
    say(`${'formation'.padEnd(12)}${'held'.padStart(7)}${'90% in'.padStart(9)}${'at end'.padStart(9)}${'closest'.padStart(10)}${'<1 m'.padStart(7)}`);
    for (const r of s.rows)
      say(
        `${r.formation.padEnd(12)}${`${r.seconds}s`.padStart(7)}${(r.settledIn === null ? 'never' : `${r.settledIn.toFixed(1)}s`).padStart(9)}${`${Math.round((r.endSettled ?? 0) * 100)}%`.padStart(9)}${(Number.isFinite(r.minSep) ? `${r.minSep.toFixed(2)} m` : '>2 m').padStart(10)}${String(r.closeFrames).padStart(7)}`,
      );
    say('');
    say(`ticks ${s.ticks}; drone reports per tick ${Math.round(s.meanReported * 100)}% on average, ${Math.round(s.worstReported * 100)}% at worst; the clock ran at ${s.pace.toFixed(2)}x its schedule`);
    say(`${host.stats.calls} drone calls on ${host.stats.connections} connections in ${seconds.toFixed(1)}s; ${failures ? `${failures} calls failed (${Object.entries(failed).map(([k, v]) => `${k} ${v}`).join(', ')})` : 'no call failed'}; the run drawn: ${html}`);
    say('(90% in: seconds until nine drones in ten were within 1 m of their slot; <1 m: frames with two drones nearer than 1 m)');
    return { code, seconds, options: o, calls: host.stats.calls, connections: host.stats.connections, failed, failures, ...s, files: { html, frames, network: netFile } };
  } finally {
    await host.close();
  }
}
