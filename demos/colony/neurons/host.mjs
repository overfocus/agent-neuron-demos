// The colony's radio: ONE http server for every ant and every food, as the
// swarm's host is for its drones (the ants are one counted entry `a` whose URL
// ends in {i}; the foods are an http neuron each). Nothing is shared between
// ants but what the nest drums to all of them and the hunger it writes to
// env.json; what an ant decides it decides alone, from its own number.
//
// An ant, on each tick of the clock or each drum of the nest (a payload that
// names a food), if it is not out on a trip: forages with probability
// s^2 / (s^2 + theta^2), s the colony's hunger, theta its own threshold from
// its number (2 for the first ant up to 14 for the last). It answers the food
// it last heard drummed, or a live Math.random pick before any drum, and names
// NO `to`: an http answer has no envelope, so the engine's ground routes the
// message along one of the ant's food links by max(0, base + ground[to])^power.
// That is usually the strong trail's food; through the base mass it is now
// and then another. A recruit is an idle ant that rolls on the nest's drum.
//
// A food is where the walk happens. It holds the call for the ant's walk out
// (the food's distance in ms), takes a unit (or finds it empty), holds it for
// the walk home, and answers then: so the delivery reaches the nest when the
// ant does, and the trace says when an ant set out (its message), and when it
// came home (the food's answer). The ant is out, and ignores every tick and
// drum, until the food answers: the busy state is this process's own.
import http from 'node:http';
import { readEnvCached } from './env.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAILSAFE = 6000; // ms: an ant whose food never answered is free again after this

/** An ant's response threshold from its number: eager (2) to reluctant (14). */
export const thetaOf = (i, ants) => (ants === 1 ? 6 : 2 + (12 * i) / (ants - 1));

/** The chance an idle ant forages at hunger s: a response threshold (Bonabeau et al.). */
export const chance = (s, theta) => (s * s) / (s * s + theta * theta);

/**
 * `foods`: [{id, distance (ms), stock, appears (ms after the first tick)}].
 * Resolves to { port, close, stats }.
 */
export function startHost({ ants, foods }) {
  const dist = Object.fromEntries(foods.map((f) => [f.id, f.distance]));
  const stock = Object.fromEntries(foods.map((f) => [f.id, f.stock]));
  const appears = Object.fromEntries(foods.map((f) => [f.id, f.appears]));
  const names = foods.map((f) => f.id);
  const rumour = new Array(ants).fill(null); // the food each ant last heard drummed
  const outUntil = new Float64Array(ants); // wall ms: out on a trip until the food answers (or this)
  let first = null; // wall ms of the first tick: the run's t 0, for when the foods appear
  const stats = { calls: 0, connections: 0 };

  const ant = (i, p) => {
    const now = Date.now();
    if (p && 'tick' in p) first ??= now;
    if (now < outUntil[i]) return null;
    const recruit = p && typeof p.food === 'string' && !('tick' in p);
    if (recruit) {
      if (!(p.food in dist)) return null;
      rumour[i] = p.food;
    }
    const s = readEnvCached(now).hunger;
    if (Math.random() >= chance(s, thetaOf(i, ants))) return null;
    const food = rumour[i] ?? names[Math.floor(Math.random() * names.length)];
    outUntil[i] = now + FAILSAFE + 2 * dist[food];
    return { ant: `a-${i}`, food, trip: dist[food] };
  };

  const food = async (id, p) => {
    const i = Number(/^a-(\d+)$/.exec(p?.ant ?? '')?.[1]);
    const free = () => {
      if (i < ants) outUntil[i] = 0;
    };
    if (first === null || Date.now() < first + appears[id]) return free(), null; // not there yet: quiet, the ant is back
    await sleep(dist[id]); // the walk out
    const emptied = stock[id] <= 0;
    if (!emptied) stock[id] -= 1;
    const left = stock[id];
    await sleep(dist[id]); // the walk home, carrying the crumb
    free();
    return { food: id, ant: p.ant, trip: dist[id], left, ...(emptied ? { emptied: true } : {}) };
  };

  const server = http.createServer((req, res) => {
    const m = /^\/(?:a\/(\d+)|f\/([\w-]+))$/.exec(req.url ?? '');
    if (req.method !== 'POST' || !m) return void res.writeHead(404).end();
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      stats.calls += 1;
      let out = null;
      try {
        const p = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        out = m[1] !== undefined ? (Number(m[1]) < ants ? ant(Number(m[1]), p) : null) : m[2] in dist ? await food(m[2], p) : null;
      } catch {
        out = null;
      }
      if (out === null) return void res.writeHead(204).end();
      const body = JSON.stringify(out);
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }).end(body);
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
