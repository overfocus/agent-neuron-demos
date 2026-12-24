// The made-up world of the mosan demo: six things a search can try, and how each
// try ends. Nothing here is measured from a real model.
//
// The n-th try of an action ends the same way whoever tries it and whenever, so
// two memories that differ only in what they are told are compared on one world.

/** gain: the share of the remaining error a good try removes. minutes: its invented price. */
export const ACTIONS = {
  tune: { gain: 0.04, minutes: 2, fails: 0, hangs: 0 },
  regularise: { gain: 0.06, minutes: 3, fails: 0, hangs: 0 },
  augment: { gain: 0.07, minutes: 4, fails: 0.05, hangs: 0 },
  deeper: { gain: 0.12, minutes: 6, fails: 0.15, hangs: 0.2 },
  ensemble: { gain: 0.16, minutes: 8, fails: 0.3, hangs: 0.5 },
  giant: { gain: 0.3, minutes: 10, fails: 0.8, hangs: 0.5 },
};
/** What a hung try costs: it holds its machine until the time limit. */
export const HUNG_MINUTES = 12;
/** What a crashed try costs: it dies early. */
export const CRASH_MINUTES = 1;
export const START = 0.5;

/** FNV-1a of a string with a final mix, as a number in [0, 1). */
export function roll(text) {
  let h = 0x811c9dc5;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How the n-th try of an action ends: {end: 'ok'|'crash'|'hang', gain, minutes}. */
export function outcome(seed, action, n, failScale = 1) {
  const a = ACTIONS[action];
  if (roll(`${seed}|${action}|${n}|fails`) < Math.min(1, a.fails * failScale)) {
    const hang = roll(`${seed}|${action}|${n}|hangs`) < a.hangs;
    return { end: hang ? 'hang' : 'crash', gain: 0, minutes: hang ? HUNG_MINUTES : CRASH_MINUTES };
  }
  const gain = a.gain * (0.6 + 0.8 * roll(`${seed}|${action}|${n}|gain`));
  return { end: 'ok', gain, minutes: a.minutes };
}
