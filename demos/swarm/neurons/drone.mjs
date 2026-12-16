// One drone's flight program, and the radio host that serves every drone.
//
// Every drone is an `http` neuron of its own (`http://127.0.0.1:<port>/d/<i>`):
// a thousand node processes would not fit in a laptop's memory, and a real
// drone is a device the ground station reaches over a radio, not a process it
// starts. The host is that radio: one server, one route per drone. What a
// drone decides it decides alone, from the world's view and its own index;
// nothing is shared between drones but what the world told them all.
//
// The program (`step`): fly toward my slot, slowing as I arrive, and push away
// from any drone nearer than SEP metres. Answer where I got to after dt.
import http from 'node:http';

export const VMAX = 10; // m/s
export const SEP = 3; // m: closer than this, a drone pushes away
const PUSH = 14; // m/s at contact: stronger than VMAX, so keeping clear wins over arriving

const decode = (s) => {
  const b = Buffer.from(s, 'base64');
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};

/** One drone's move: from the world's view, where drone i is after dt seconds. */
export function step(i, view, pos, tgt) {
  const dt = view.dt;
  const n = pos.length / 2;
  const x = pos[2 * i];
  const y = pos[2 * i + 1];
  let dx = tgt[2 * i] - x;
  let dy = tgt[2 * i + 1] - y;
  const dist = Math.hypot(dx, dy);
  const speed = Math.min(VMAX, dist * 1.2);
  let vx = dist > 1e-6 ? (dx / dist) * speed : 0;
  let vy = dist > 1e-6 ? (dy / dist) * speed : 0;
  for (let j = 0; j < n; j++) {
    if (j === i) continue;
    dx = x - pos[2 * j];
    dy = y - pos[2 * j + 1];
    if (Math.abs(dx) > SEP || Math.abs(dy) > SEP) continue;
    const d = Math.hypot(dx, dy);
    if (d >= SEP) continue;
    // Two drones at the same point part along their index, so they do not stay stuck.
    const ux = d > 1e-6 ? dx / d : Math.cos(i - j);
    const uy = d > 1e-6 ? dy / d : Math.sin(i - j);
    const k = PUSH * (1 - d / SEP);
    vx += ux * k;
    vy += uy * k;
  }
  const v = Math.hypot(vx, vy);
  if (v > VMAX) {
    vx = (vx / v) * VMAX;
    vy = (vy / v) * VMAX;
  }
  return { i, t: view.t, x: x + vx * dt, y: y + vy * dt };
}

/** The radio: one server for every drone. Resolves to { port, close, calls }. */
export function startHost() {
  // Every drone is sent the same view on a tick; decode it once per tick.
  let cached = { t: -1 };
  const stats = { calls: 0, connections: 0 };
  const server = http.createServer((req, res) => {
    const m = /^\/d\/(\d+)$/.exec(req.url ?? '');
    if (req.method !== 'POST' || !m) {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      stats.calls += 1;
      const view = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (cached.t !== view.t) cached = { t: view.t, pos: decode(view.pos), tgt: decode(view.tgt) };
      const out = JSON.stringify(step(Number(m[1]), view, cached.pos, cached.tgt));
      res.writeHead(200, { 'content-type': 'application/json' }).end(out);
    });
  });
  server.on('connection', () => (stats.connections += 1));
  server.keepAliveTimeout = 30000;
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: server.address().port, stats, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) }),
    );
  });
}
