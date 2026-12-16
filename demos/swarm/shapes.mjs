// Formations for the drone swarm, in 3D: where each drone goes, which way it
// faces, and the colour of its light.
//
// Axes: x to the audience's right, y away from the audience, z up (metres).
// The audience stands on the ground at negative y, looking along +y. A yaw is
// the heading in radians from +x, counter-clockwise seen from above: -PI/2
// faces the audience.
//
// A formation is `[{ p: [x, y, z], yaw, color: [r, g, b] }, ...]`, one slot a
// drone. Built-in shapes take the drone count and a spacing (metres between
// neighbours, about); a program file can give its own slots (demo.mjs).

export const FACE_AUDIENCE = -Math.PI / 2;
const ALT = 25; // the lowest a show formation flies, metres

// 5x7 letters: each row a string of five, '1' lit.
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '@': ['01110', '10001', '10111', '10101', '10111', '10000', '01110'],
  '♥': ['00000', '01010', '11111', '11111', '01110', '00100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/** A colour from a hue (0..1), full and bright, as [r, g, b] 0..255. */
export function hue(h, s = 0.85, v = 1) {
  const i = Math.floor(((h % 1) + 1) % 1 * 6);
  const f = ((h % 1) + 1) % 1 * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/** "#rrggbb" or [r, g, b] to [r, g, b]. */
export function color(c) {
  if (Array.isArray(c)) return c.map((v) => Math.max(0, Math.min(255, Math.round(v))));
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c));
  if (!m) throw new Error(`a colour is "#rrggbb" or [r, g, b], not ${JSON.stringify(c)}`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** n slots spread evenly over `pts` (when there are more points than drones). */
function spread(pts, n) {
  if (pts.length <= n) return pts;
  return Array.from({ length: n }, (_, i) => pts[Math.floor((i * pts.length) / n)]);
}

const slot = (x, y, z, yaw, c) => ({ p: [x, y, z], yaw, color: c });

/** Text standing in the x-z plane, facing the audience. */
export function text(words, n, s, opts = {}) {
  const unknown = [...new Set([...String(words).toUpperCase()].filter((c) => !FONT[c]))];
  if (unknown.length) throw new Error(`the font has no ${unknown.map((c) => JSON.stringify(c)).join(', ')} (A-Z, 0-9, space and . , : / ? & ' @ - ! ♥)`);
  const chars = [...String(words).toUpperCase()].map((c) => FONT[c]);
  const cells = [];
  chars.forEach((g, k) => g.forEach((row, r) => [...row].forEach((on, c) => on === '1' && cells.push([k * 6 + c, 6 - r]))));
  if (!cells.length) throw new Error(`no letters to fly in ${JSON.stringify(words)}`);
  // Each lit cell a square of per x per drones, as large as the drones allow,
  // so every letter is whole; drones left over wait dark behind the letters.
  let per = 1;
  while (cells.length * (per + 1) * (per + 1) <= n) per += 1;
  const cs = per * s;
  const width = (chars.length * 6 - 1) * cs;
  const pts = [];
  for (const [cx, cz] of cells)
    for (let a = 0; a < per; a++)
      for (let b = 0; b < per; b++) {
        const x = cx * cs + a * s - width / 2;
        const z = ALT + cz * cs + b * s;
        pts.push(slot(x, 0, z, FACE_AUDIENCE, opts.color ? color(opts.color) : hue(0.55 + (x / width) * 0.35)));
      }
  const spare = n - pts.length;
  const row = Math.max(1, Math.ceil(Math.sqrt(spare * 3)));
  for (let k = 0; k < spare; k++)
    pts.push(slot(((k % row) - (row - 1) / 2) * s, 6 * s + Math.floor(k / row) * s, ALT, FACE_AUDIENCE, [0, 0, 0]));
  return spread(pts, n);
}

/** The built-in shapes. */
export const SHAPES = {
  /** On the ground in rows, behind the show, facing the audience. */
  pad(n, s) {
    const side = Math.ceil(Math.sqrt(n));
    return Array.from({ length: n }, (_, i) =>
      slot(((i % side) - (side - 1) / 2) * s, 40 + Math.floor(i / side) * s, 0, FACE_AUDIENCE, [255, 255, 255]),
    );
  },
  /** A wall facing the audience, coloured by height. */
  wall(n, s) {
    const side = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / side);
    return Array.from({ length: n }, (_, i) => {
      const r = Math.floor(i / side);
      return slot(((i % side) - (side - 1) / 2) * s, 0, ALT + r * s, FACE_AUDIENCE, hue(0.6 - (r / rows) * 0.6));
    });
  },
  /** A sphere, every drone facing out from its middle. */
  sphere(n, s) {
    // A sphere's area is 4 pi r^2; give each drone about s^2 of it.
    const r = Math.max(s * 2, Math.sqrt((n * s * s) / (4 * Math.PI)));
    const g = Math.PI * (3 - Math.sqrt(5));
    return Array.from({ length: n }, (_, i) => {
      const z = 1 - (2 * (i + 0.5)) / n;
      const ring = Math.sqrt(1 - z * z);
      const a = i * g;
      return slot(r * ring * Math.cos(a), r * ring * Math.sin(a), ALT + r + r * z, a, hue(0.5 + z * 0.25));
    });
  },
  /** Two strands turning about one axis, each drone facing along its strand. */
  helix(n, s) {
    const per = Math.ceil(n / 2);
    const r = Math.max(s * 3, Math.sqrt(n) * s * 0.6);
    const step = (s * 0.9) / r; // radians between neighbours on a strand
    const rise = (2 * r) / per; // the strands climb twice the radius
    return Array.from({ length: n }, (_, i) => {
      const strand = i % 2;
      const k = Math.floor(i / 2);
      const a = k * step + strand * Math.PI;
      return slot(r * Math.cos(a), r * Math.sin(a), ALT + k * rise, a + Math.PI / 2, strand ? hue(0.95) : hue(0.55));
    });
  },
  /** A sheet in a standing wave, coloured by its height. */
  wave(n, s) {
    const side = Math.ceil(Math.sqrt(n));
    const amp = side * s * 0.12;
    return Array.from({ length: n }, (_, i) => {
      const u = (i % side) / (side - 1 || 1);
      const v = Math.floor(i / side) / (side - 1 || 1);
      const h = Math.sin(u * 2 * Math.PI) * Math.cos(v * Math.PI);
      return slot((u - 0.5) * side * s, (v - 0.5) * side * s, ALT + amp + h * amp, FACE_AUDIENCE, hue(0.62 - h * 0.18));
    });
  },
  /** A ring standing up, every drone facing along it. */
  ring(n, s) {
    const r = Math.max(s * 4, Math.sqrt(n) * s * 0.8);
    const rings = Math.max(1, Math.ceil((n * s) / (2 * Math.PI * r)));
    return Array.from({ length: n }, (_, i) => {
      const k = i % rings;
      const a = (Math.floor(i / rings) / Math.ceil(n / rings)) * 2 * Math.PI;
      const rr = r + k * s;
      return slot(rr * Math.cos(a), 0, ALT + r + rings * s + rr * Math.sin(a), FACE_AUDIENCE, hue(a / (2 * Math.PI)));
    });
  },
  /** A flock's chevron, high, every drone heading the same way (+x). */
  chevron(n, s) {
    return Array.from({ length: n }, (_, i) => {
      // Arms of 40 a side, stacked in layers when there are more drones.
      const per = 81;
      const layer = Math.floor(i / per);
      const j = i % per;
      const k = Math.ceil(j / 2);
      const side = j % 2 ? 1 : -1;
      return slot(-k * s * 0.8 + 16 * s, side * k * s * 0.6, ALT + 10 + layer * s, 0, hue(0.08 + k / 160));
    });
  },
  /** The text "AN", standing, facing the audience. */
  text(n, s) {
    return text('AN', n, s);
  },
};

/** A built-in shape by name, or `text=WORDS`. */
export function shape(name, n, s) {
  if (name.startsWith('text=')) return text(name.slice(5), n, s);
  const f = SHAPES[name];
  if (!f) throw new Error(`no built-in formation '${name}' (${Object.keys(SHAPES).join(', ')}, text=WORDS)`);
  return f(n, s).slice(0, n);
}
