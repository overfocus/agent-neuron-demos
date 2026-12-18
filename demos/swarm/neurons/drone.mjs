// One drone's flight program, and the radio host that serves every drone.
//
// Every drone is an `http` neuron of its own (`http://127.0.0.1:<port>/d/<i>`):
// a thousand node processes would not fit in a laptop's memory, and a real
// drone is a device the ground station reaches over a radio, not a process it
// starts. The host is that radio: one server, one route per drone, and
// `/camera` for the camera drone (camera.mjs). What a
// drone decides it decides alone, from the world's view and what it remembers
// of itself (its velocity); nothing is shared between drones but what the
// world told them all.
//
// The program (`step`), in 3D (x right, y away from the audience, z up):
// - fly the planned line (plan.mjs) from where I was when the formation began
//   to my slot, on the eased profile every drone flies in the same `transit`
//   seconds, so all of us leave and arrive together; hold my slot after;
//   at most VMAX across and VZ up or down, and change speed at most ACC a second;
// - push away from any drone nearer than SEP metres;
// - turn toward my slot's heading at most YAW_RATE a second;
// - tilt as a quadcopter does: into the way it is speeding up, and into the
//   wind of its own speed, at most TILT. Pitch is nose up, roll right wing
//   down, both in radians.
// It answers where it got to after dt, and how it is turned.
import http from 'node:http';
import { cameraStep } from './camera.mjs';
import { step } from './flight.mjs';

export { ACC, SEP, step, VMAX, VZ } from './flight.mjs';


const decode = (s) => {
  const b = Buffer.from(s, 'base64');
  return new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};
/**
 * What answers a drone's (or the camera's) view: `answer(who, view)` is a
 * drone's number or 'camera', and keeps what each one remembers of itself.
 * Every drone is sent the same view on a tick; it is decoded once per tick.
 * The radio below and the shared serve program (drone-serve.mjs) both use it,
 * so a drone flies the same either way.
 */
export function stepper() {
  let cached = { t: -1 };
  const memory = new Map();
  return (who, view) => {
    if (cached.t !== view.t) cached = { t: view.t, pos: decode(view.pos), tgt: decode(view.tgt), from: view.from ? decode(view.from) : null };
    const me = memory.get(who) ?? memory.set(who, {}).get(who);
    return who === 'camera' ? cameraStep(view, cached.pos, me) : step(who, view, cached.pos, cached.tgt, me, cached.from);
  };
}

/** The radio: one server for every drone. Resolves to { port, close, stats }. */
export function startHost() {
  const answer = stepper();
  const stats = { calls: 0, connections: 0 };
  const server = http.createServer((req, res) => {
    const m = /^\/(?:d\/(\d+)|(camera))$/.exec(req.url ?? '');
    if (req.method !== 'POST' || !m) {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      stats.calls += 1;
      const view = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const out = JSON.stringify(answer(m[2] ? 'camera' : Number(m[1]), view));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out) }).end(out);
    });
  });
  server.on('connection', () => (stats.connections += 1));
  server.keepAliveTimeout = 30000;
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        stats,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections();
            server.close(r);
          }),
      }),
    );
  });
}
