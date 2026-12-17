// The ant city: a colony a visitor can feed, run by the agent-neuron engine itself (the page host, agent-neuron
// decision 0033: the engine as WebAssembly, its programs these functions). The same module runs in Node (demo.mjs,
// the tests) and in a web page (player.js).
//
// Who decides what. Every decision is a neuron's, from what that neuron has heard; every route an ant takes is the
// engine's draw on its ground (SPEC 4.5). The world is the page's: where food lies, how far a walk is, how long it
// takes. Nobody gives an order: the queen turns food into ants and, when her city is rich, sends a daughter; she never
// tells an ant what to do.
//
//   clock   a tick every 500 ms to every ant, and to every nest
//   world   what lands on the ground (a visitor's food, a wild patch): every trail hears it, and the trails that lead
//           to it give off its smell (a deposit on their place)
//   a       the ants, one counted entry (a-0 ... a-239), a serve each: an egg until its queen names it. On a tick an
//           ant that is home weighs what its nest last drummed (hunger, and the need to build) against its own two
//           thresholds, from its number, and goes out to forage (it names out-<c>) or to build (dig-<c>), or stays.
//   out-c   the way out of city c: answers at once and names no `to`, so the engine's draw picks the trail: the
//           strongest scent, or now and then another (the base mass): how scouts find new food.
//   t-c-k   the trail from city c to patch k: holds the ant for its walk there and back, takes a crumb, and on the way
//           home lays scent on its own place (more for a shorter walk); an empty patch lays a dead trail.
//   dig-c   the building ground of city c: the draw picks the site, by its cement scent.
//   s-c-j   site j of city c: each pellet an ant brings raises it and lays cement scent, so work draws more work;
//           finished, it is a chamber (a nursery: room for more ants; a granary: room for more food; a gallery).
//   nest-c  city c's store: deliveries in, the ants' food out, and once a second the colony's drum to every ant and
//           the queen: how hungry, how much building is wanted.
//   q-c     city c's queen: lays an egg when the drum says there is food and room; when her city is rich, sends a
//           daughter (q-0 to q-1 and q-2, q-1 to q-3), who flies to good food and founds the next city. The ants of
//           the old city choose by their own number whether to go with her.

export const CITIES = 4;
export const PATCHES = 12;
export const SITES = 8;
export const ANTS = 240;
export const TICK = 500;
/** The first brood of city 0, hatched before the clock starts. */
export const FIRST = 20;
/** Pellets a chamber takes. */
export const NEED = 26;
/** What a site becomes, by its number. */
export const KIND = ['nursery', 'granary', 'nursery', 'gallery', 'nursery', 'granary', 'nursery', 'gallery'];
/** Who founds which city: q-0 founds city 1 and then 2, q-1 founds city 3. */
export const DAUGHTERS = { 0: [1, 2], 1: [3], 2: [], 3: [] };

const ids = (stem, n) => Array.from({ length: n }, (_, i) => `${stem}-${i}`);
export const ANT_IDS = ids('a', ANTS);
const range = (n) => Array.from({ length: n }, (_, i) => i);

/** The network file: about 350 neurons, the ants one counted entry. */
export function network({ seed = 7 } = {}) {
  const neurons = [
    { id: 'clock', description: `A tick every ${TICK} ms: each ant's moment to decide, each nest's to eat and drum.`, source: true },
    { id: 'world', description: 'What lands on the ground: food a visitor puts down, or a wild patch. Every trail hears it.', source: true },
    {
      id: 'a',
      description: 'An ant: an egg until its queen names it. Home, it weighs the drum of its nest against its own thresholds and goes to forage, to build, or stays.',
      serve: ['ant'],
      count: ANTS,
      maxHops: 12,
    },
  ];
  const links = [{ from: 'clock', to: 'a', group: true }];
  for (const c of range(CITIES)) {
    neurons.push(
      { id: `out-${c}`, description: `The way out of city ${c}: the engine's draw picks the trail.`, serve: ['out'] },
      { id: `dig-${c}`, description: `The building ground of city ${c}: the draw picks the site.`, serve: ['dig'] },
      { id: `nest-${c}`, description: `City ${c}'s store, and its drum: how hungry, how much to build.`, serve: ['nest'] },
      { id: `q-${c}`, description: `City ${c}'s queen: an egg when there is food and room; a daughter when the city is rich.`, serve: ['queen'], maxHops: 12 },
    );
    links.push(
      { from: 'a', to: `out-${c}`, group: true },
      { from: 'a', to: `dig-${c}`, group: true },
      { from: 'a', to: `nest-${c}`, group: true },
      { from: 'clock', to: `nest-${c}` },
      { from: `nest-${c}`, to: 'a', group: true },
      { from: `nest-${c}`, to: `q-${c}` },
      { from: `q-${c}`, to: 'a', group: true },
      { from: `q-${c}`, to: `nest-${c}` },
    );
    for (const d of DAUGHTERS[c]) links.push({ from: `q-${c}`, to: `q-${d}` }, { from: `q-${c}`, to: `nest-${d}` });
    for (const k of range(PATCHES)) {
      neurons.push({ id: `t-${c}-${k}`, description: `The trail from city ${c} to patch ${k}: holds the walk, lays the scent.`, serve: ['trail'], timeout: 20000 });
      links.push({ from: 'world', to: `t-${c}-${k}` }, { from: `out-${c}`, to: `t-${c}-${k}` }, { from: `t-${c}-${k}`, to: `nest-${c}` });
    }
    for (const j of range(SITES)) {
      neurons.push({ id: `s-${c}-${j}`, description: `Site ${j} of city ${c}: a ${KIND[j]} when it is built.`, serve: ['site'], timeout: 20000 });
      links.push({ from: `dig-${c}`, to: `s-${c}-${j}` }, { from: `s-${c}-${j}`, to: `nest-${c}` });
    }
  }
  return {
    version: '0.14',
    name: 'ant-city',
    description:
      'An ant colony that builds cities, fed by whoever is watching. No neuron assigns work: each ant decides by its own thresholds against its nest\'s drum, and the engine\'s ground routes every trip (scent laid by trails and sites, evaporating).',
    // Any reply may deposit (no `by`): a trail on its way home, a site for each pellet, a trail giving off a
    // patch's smell. Power 1 keeps a new smell findable beside a strong trail.
    ground: { deposit: { on: 'place', add: 'add' }, evaporate: 0.06, select: true, base: 0.6, power: 1, seed },
    neurons,
    links,
  };
}

/** A small seeded generator (mulberry32): the same seed, the same colony. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const frac = (x) => x - Math.floor(x);
/** An ant's threshold to forage and to build, from its number: eager (1.5) to reluctant (10), the two unrelated. */
export const thetaForage = (i) => 1.5 + 8.5 * frac(i * 0.6180339887);
export const thetaBuild = (i) => 1.5 + 8.5 * frac(i * 0.7548776662 + 0.31);
/** Whether ant i goes with a daughter queen: a share of the city, by number (the restless ones). */
export const restless = (i) => frac(i * 0.5698402910 + 0.17) < 0.4;
const chance = (s, theta) => (s * s) / (s * s + theta * theta);

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
/** Where site j of a city is: a ring about its nest. */
export const siteAt = (city, j) => {
  const a = (j / SITES) * 2 * Math.PI + 0.4;
  const r = 190 + 70 * (j % 2);
  return { x: city.x + r * Math.cos(a), y: city.y + r * Math.sin(a) };
};
/** How far a scout walks when its trail leads to no food: out and back. */
const SCOUT = 520;

/**
 * The colony: the programs the engine asks (`programs`), the world they act in (`world`), and what the page does
 * to the world (`drop`, `wild`). `story(t, text)` hears each moment worth telling.
 */
export function colony({ seed = 7, story = () => {} } = {}) {
  const random = rng(seed);
  const world = {
    cities: range(CITIES).map((c) => ({ c, x: 0, y: 0, founded: c === 0, at: c === 0 ? 0 : null })),
    patches: range(PATCHES).map(() => null),
    /** Pellets laid at each site, [city][site]; a site at NEED is built. */
    sites: range(CITIES).map(() => range(SITES).map(() => 0)),
    built: range(CITIES).map(() => range(SITES).map(() => null)),
    /** An ant's walk, as its program said it: {ant, kind, city, to: {x, y}, leave, arrive, home, carry, patch?, site?, from?} */
    walk: [], // each ant's latest walk (the player draws it); older ones are let go
    walks: 0, // how many walks there have been
    eggs: FIRST,
    deliveries: 0,
    pellets: 0,
    hatched: FIRST,
    /** The nests' last drums, for the page to show. */
    drums: range(CITIES).map(() => null),
  };
  // Each ant's own state: what only it knows.
  const ants = ANT_IDS.map((_, i) => ({ hatched: i < FIRST, home: i < FIRST ? 0 : -1, busy: 0, hunger: 6, build: 2, heard: false }));
  // Each nest's and each queen's own state.
  const nests = range(CITIES).map((c) => ({ store: c === 0 ? 30 : 0, food: 60, room: 26, pop: c === 0 ? FIRST : 0, chambers: 0, drummed: -1e9, recent: new Map(), hungrySince: null }));
  const queens = range(CITIES).map((c) => ({ founded: c === 0, laid: -1e9, sent: [] }));
  const told = new Set();
  const walked = (w) => {
    world.walk[w.ant] = w;
    world.walks += 1;
  };
  const once = (key, t, text) => {
    if (told.has(key)) return;
    told.add(key);
    story(t, text);
  };

  const quiet = (after = 0) => ({ after, reply: { quiet: true } });
  const answer = (payload, to, after = 0) => ({ after, reply: { answer: payload, ...(to ? { to } : {}) } });
  const num = (prog) => Number(prog.slice(prog.lastIndexOf('-') + 1));
  const twoNums = (prog) => prog.split('-').slice(1).map(Number);

  // ---- the programs, by kind ----
  function ant(i, p, t) {
    const me = ants[i];
    if (p.hatch !== undefined) {
      if (p.hatch === `a-${i}`) Object.assign(me, { hatched: true, home: p.city, hunger: 6, build: 2 });
      return quiet();
    }
    if (!me.hatched) return quiet();
    if (p.drum !== undefined) {
      if (p.drum === me.home) Object.assign(me, { hunger: p.hunger, build: p.build, heard: true });
      return quiet();
    }
    if (p.found !== undefined) {
      // A daughter queen of my city: the restless go with her, if they are home.
      if (p.from !== me.home || t < me.busy || !restless(i)) return quiet();
      const from = world.cities[me.home];
      const to = world.cities[p.found];
      const walk = Math.round(dist(from, to));
      walked({ ant: i, kind: 'move', city: p.found, from: me.home, to: { x: to.x, y: to.y }, leave: t, arrive: t + walk, home: t + walk, carry: false });
      me.busy = t + walk;
      const left = me.home;
      me.home = p.found;
      return answer({ joined: `a-${i}`, city: p.found, left }, [`nest-${p.found}`, `nest-${left}`]);
    }
    if (p.tick === undefined || t < me.busy) return quiet();
    // Home: forage, build, or stay, by its own thresholds against what its nest last drummed.
    const f = chance(me.hunger, thetaForage(i));
    const b = chance(me.build, thetaBuild(i));
    const r = random();
    if (r < f * 0.45) {
      me.busy = t + 6000; // until its trail says how long the walk is
      return answer({ ant: `a-${i}`, city: me.home, heard: { hunger: me.hunger, build: me.build } }, [`out-${me.home}`]);
    }
    if (r < f * 0.45 + b * 0.25) {
      me.busy = t + 6000;
      return answer({ ant: `a-${i}`, city: me.home, heard: { hunger: me.hunger, build: me.build } }, [`dig-${me.home}`]);
    }
    return quiet();
  }

  function trail(c, k, p, t) {
    const city = world.cities[c];
    const patch = world.patches[k];
    if (p.patch !== undefined) {
      // The world says food landed: a trail that leads to it gives off its smell, the stronger the nearer.
      if (p.patch !== k || !city.founded || !patch) return quiet();
      const smell = Math.max(0.8, 7 * (1 - dist(city, patch) / 2600));
      return answer({ place: `t-${c}-${k}`, add: Math.round(smell * 100) / 100, smell: k }, []);
    }
    const i = num(p.ant ?? 'a-0');
    const me = ants[i];
    if (!patch) {
      // No food at the end of this trail: the ant scouts a little way and comes back with nothing.
      const a = random() * 2 * Math.PI;
      const to = { x: city.x + SCOUT * Math.cos(a), y: city.y + SCOUT * Math.sin(a) };
      walked({ ant: i, kind: 'scout', city: c, to, leave: t, arrive: t + SCOUT, home: t + 2 * SCOUT, carry: false, patch: k });
      me.busy = t + 2 * SCOUT;
      return quiet(2 * SCOUT);
    }
    const d = Math.round(dist(city, patch));
    const took = patch.stock > 0;
    if (took) patch.stock -= 1;
    if (patch.stock <= 0 && !patch.empty) {
      patch.empty = t + d;
      once(`empty-${k}-${patch.n}`, t + d, `${patch.wild ? 'A wild patch' : 'Your food'} is gone: the ants took all of it.`);
    }
    const home = t + 2 * d + 250;
    walked({ ant: i, kind: 'forage', city: c, to: { x: patch.x, y: patch.y }, leave: t, arrive: t + d, home, carry: took, patch: k });
    me.busy = home;
    if (took && !patch.wild && !patch.found) {
      patch.found = t + d;
      once(`found-${k}-${patch.n}`, t + d, `a-${i} found the food you put down, ${(d / 1000).toFixed(1)} s from city ${c}.`);
    }
    // Home: scent on the way back (more for a shorter walk). The first ant to find the patch empty marks the trail
    // dead, once: the mark evaporates like the scent, so in half a minute the trail is worth scouting again.
    const dead = !took && patch.marked !== patch.n;
    if (dead) patch.marked = patch.n;
    const add = took ? Math.round((2 + 1400 / Math.max(300, d)) * 100) / 100 : dead ? -3 : 0;
    return answer({ ant: `a-${i}`, city: c, patch: k, food: took ? 1 : 0, place: `t-${c}-${k}`, add }, [`nest-${c}`], home - t);
  }

  function site(c, j, p, t) {
    const city = world.cities[c];
    const at = siteAt(city, j);
    const i = num(p.ant ?? 'a-0');
    const d = Math.round(dist(city, at));
    const home = t + 2 * d + 400;
    const done = world.sites[c][j] >= NEED;
    walked({ ant: i, kind: 'build', city: c, to: at, leave: t, arrive: t + d, home, carry: !done, site: j });
    ants[i].busy = home;
    if (done) return quiet(home - t);
    const n = (world.sites[c][j] += 1);
    world.pellets += 1;
    if (n >= NEED) {
      world.built[c][j] = home;
      // Finished: the cement scent is taken away, so the work moves to another site.
      return answer({ ant: `a-${i}`, city: c, site: j, built: KIND[j], place: `s-${c}-${j}`, add: -30 }, [`nest-${c}`], home - t);
    }
    return answer({ ant: `a-${i}`, city: c, site: j, pellet: n, place: `s-${c}-${j}`, add: 1.6 }, [`nest-${c}`], home - t);
  }

  function nest(c, p, t) {
    const n = nests[c];
    if (!world.cities[c].founded) {
      if (p.dowry !== undefined && p.daughter === undefined) n.store += p.dowry;
      return quiet();
    }
    if (p.food !== undefined) {
      if (p.food) {
        n.store = Math.min(n.food, n.store + 1);
        world.deliveries += 1;
        n.recent.set(p.patch, (n.recent.get(p.patch) ?? 0) + 1);
      }
      return quiet();
    }
    if (p.built !== undefined) {
      n.chambers += 1;
      if (p.built === 'nursery') n.room += 14;
      if (p.built === 'granary') n.food += 40;
      const nth = n.chambers;
      story(t, `City ${c} finished a ${p.built}${nth === 1 ? ', its first chamber' : ''}: ${p.built === 'nursery' ? `room for ${n.room} ants` : p.built === 'granary' ? `room for ${n.food} food` : 'a gallery'}.`);
      return quiet();
    }
    if (p.pellet !== undefined) return quiet();
    if (p.hatch !== undefined) {
      n.pop += 1;
      n.store = Math.max(0, n.store - p.cost);
      return quiet();
    }
    if (p.joined !== undefined) {
      if (p.city === c) n.pop += 1;
      if (p.left === c) n.pop = Math.max(0, n.pop - 1);
      return quiet();
    }
    if (p.daughter !== undefined) {
      // My queen sent a daughter: her dowry leaves my store.
      n.store = Math.max(0, n.store - p.dowry);
      return quiet();
    }
    if (p.found !== undefined) {
      n.store += p.dowry;
      return quiet();
    }
    if (p.tick === undefined) return quiet();
    // The ants eat, a little each tick.
    n.store = Math.max(0, n.store - n.pop * 0.0035 * (TICK / 500) * 3);
    if (n.store <= 0) n.hungrySince ??= t;
    else n.hungrySince = null;
    if (n.hungrySince !== null && t - n.hungrySince > 8000) once(`starving-${c}-${Math.floor(t / 60000)}`, t, `City ${c} has run out of food. Tap the ground near it to feed it.`);
    if (t - n.drummed < 1000) return quiet();
    n.drummed = t;
    // The drum: how hungry the store is, and how much building is wanted (crowding, a full larder).
    const hunger = Math.round(10 * Math.max(0, Math.min(1, 1 - n.store / (n.food * 0.85))) * 10) / 10;
    const crowd = (n.pop + 3) / n.room;
    const open = world.sites[c].filter((x) => x < NEED).length;
    const build = open === 0 ? 0 : Math.round(Math.max(0.4, Math.min(10, crowd > 0.8 ? 3 + 14 * (crowd - 0.8) : n.store > n.food * 0.75 ? 3 : 0.4)) * 10) / 10;
    // The patch most delivered from lately, for the queen's daughter.
    let best = null;
    for (const [k, m] of n.recent) if (world.patches[k] && world.patches[k].stock > 0 && (best === null || m > n.recent.get(best))) best = k;
    for (const [k, m] of n.recent) n.recent.set(k, m * 0.9);
    const drum = { drum: c, hunger, build, store: Math.round(n.store), food: n.food, pop: n.pop, room: n.room, chambers: n.chambers, best };
    world.drums[c] = { t, ...drum };
    return answer(drum, [...ANT_IDS, `q-${c}`]);
  }

  function queen(c, p, t) {
    const q = queens[c];
    if (p.daughter !== undefined) {
      // I am the daughter: I fly to the spot my mother chose, and found the city there.
      if (p.daughter !== c || q.founded) return quiet();
      q.founded = true;
      const city = world.cities[c];
      Object.assign(city, { x: p.x, y: p.y, founded: true, at: t + 2500 });
      story(t + 2500, `A daughter of city ${p.from}'s queen founded city ${c}. Some of the ants go with her.`);
      return answer({ found: c, from: p.from, x: p.x, y: p.y, dowry: p.dowry }, [...ANT_IDS, `nest-${c}`], 2500);
    }
    if (p.drum !== c || !q.founded) return quiet();
    // A daughter, when the city is rich: many ants, chambers built, a full store, and good food to go to.
    const next = DAUGHTERS[c].find((d) => !q.sent.includes(d));
    if (next !== undefined && p.pop >= 56 + 12 * q.sent.length && p.chambers >= 4 + q.sent.length && p.store >= p.food * 0.5 && p.best !== null) {
      const spot = daughterSpot(c, p.best);
      if (spot) {
        q.sent.push(next);
        return answer({ daughter: next, from: c, x: spot.x, y: spot.y, dowry: 18 }, [`q-${next}`, `nest-${c}`, `nest-${next}`]);
      }
    }
    // An egg: when there is food to spare and room for one more.
    if (p.store >= 6 && p.pop < p.room && t - q.laid >= 900 && world.eggs < ANTS) {
      q.laid = t;
      const id = `a-${world.eggs}`;
      world.eggs += 1;
      world.hatched += 1;
      if (world.hatched === 40) once('forty', t, `${world.hatched} ants now: the queens turn food into ants.`);
      return answer({ hatch: id, city: c, cost: 3 }, [id, `nest-${c}`]);
    }
    return quiet();
  }

  /** Where a daughter settles: past the patch her city feeds on most, away from every city, on the map. */
  function daughterSpot(c, k) {
    const mother = world.cities[c];
    const patch = world.patches[k];
    if (!patch) return null;
    for (let tries = 0; tries < 24; tries++) {
      const a = Math.atan2(patch.y - mother.y, patch.x - mother.x) + (tries % 2 ? 1 : -1) * 0.25 * Math.ceil(tries / 2);
      const r = Math.max(1300, dist(mother, patch) + 500);
      const spot = { x: Math.round(mother.x + r * Math.cos(a)), y: Math.round(mother.y + r * Math.sin(a)) };
      const clear = world.cities.every((o) => !o.founded || dist(o, spot) > 1100);
      if (clear && Math.hypot(spot.x, spot.y) < MAP_R - 400) return spot;
    }
    return null;
  }

  const programs = {
    start: () => ({ maxInflight: 1000 }),
    call(prog, input, t) {
      const p = input && typeof input === 'object' ? input : {};
      if (prog.startsWith('a-')) return ant(num(prog), p, t);
      if (prog.startsWith('out-') || prog.startsWith('dig-')) return answer(p); // no `to`: the engine's draw
      if (prog.startsWith('t-')) return trail(...twoNums(prog), p, t);
      if (prog.startsWith('s-')) return site(...twoNums(prog), p, t);
      if (prog.startsWith('nest-')) return nest(num(prog), p, t);
      if (prog.startsWith('q-')) return queen(num(prog), p, t);
      return quiet();
    },
  };

  let patchN = 0;
  /**
   * Food lands at (x, y): the first free patch, or the oldest empty one. Returns the injection to make (into
   * `world`), or null when every patch has food on it.
   */
  function drop(x, y, t, { stock = 50, wild = false } = {}) {
    let k = world.patches.findIndex((p) => p === null);
    if (k < 0) {
      const empties = world.patches.map((p, i) => [p, i]).filter(([p]) => p.stock <= 0).sort((a, b) => a[0].empty - b[0].empty);
      if (!empties.length) return null;
      k = empties[0][1];
    }
    patchN += 1;
    world.patches[k] = { k, n: patchN, x: Math.round(x), y: Math.round(y), stock, max: stock, wild, at: t, empty: 0, found: 0 };
    return { source: 'world', payload: { patch: k, x: Math.round(x), y: Math.round(y), stock } };
  }

  /** A wild patch, when the founded cities have little food in reach: somewhere 600 to 1500 from one of them. */
  function wild(t) {
    const left = world.patches.reduce((n, p) => n + (p && p.stock > 0 ? p.stock : 0), 0);
    const founded = world.cities.filter((c) => c.founded);
    if (left > 30 * founded.length) return null;
    const city = founded[Math.floor(random() * founded.length)];
    const a = random() * 2 * Math.PI;
    const r = 600 + random() * 900;
    const x = city.x + r * Math.cos(a);
    const y = city.y + r * Math.sin(a);
    if (Math.hypot(x, y) > MAP_R - 200) return null;
    return drop(x, y, t, { stock: 35, wild: true });
  }

  return { programs, world, ants, nests, queens, drop, wild };
}

/** The map's radius: food and cities stay inside it. */
export const MAP_R = 3600;

/** The first food: three wild patches about city 0, from the seed. */
export function firstFood(col, seed = 7) {
  const r = rng(seed + 1);
  const out = [];
  for (let n = 0; n < 3; n++) {
    const a = (n / 3) * 2 * Math.PI + r() * 1.2;
    const d = 500 + r() * 700;
    out.push(col.drop(d * Math.cos(a), d * Math.sin(a), 0, { stock: 40, wild: true }));
  }
  return out;
}
