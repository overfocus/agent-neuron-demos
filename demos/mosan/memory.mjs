// A state-action memory after MOSAN (Sagnelli et al., Mach. Learn.: Sci. Technol.
// 7 055009, 2026): each action tried in a state keeps a vector of what it did, one
// number per objective, and a Q-vector of the same length. A lens (weights)
// turns the Q-vector into one number when it is time to choose.
//
// What is kept from the paper: the vector update, element by element, with its
// alpha and gamma, and the weighted lens. What is not: states are three levels of
// the score instead of anchors matched by distance; there is no language model;
// and Q is kept per (state, action), not per (state, action, next state) as the
// published code does, where a bad result makes an edge of its own and never
// lowers the good one.
import { ACTIONS, roll, START } from './world.mjs';

export const ALPHA = 0.1;
export const GAMMA = 0.9;
export const EXPLORE = 0.15;
/** The objectives, in order: share of the error removed, minutes spent. */
export const LENS = [1, -0.005];
const NAMES = Object.keys(ACTIONS);

const level = (score) => (score < 0.75 ? 0 : score < 0.9 ? 1 : 2);
export const worth = (v) => v.reduce((sum, x, d) => sum + x * LENS[d], 0);

/**
 * @param {object} o
 * @param {number} o.seed
 * @param {'mosan'|'mean'} [o.rule]  the paper's update, or a plain running mean (a check that the finding is not the rule's)
 * @param {number} [o.patience]      ms after which a try nobody heard from is taken for a failure (0: never)
 */
export function createMemory({ seed, rule = 'mosan', patience = 0 }) {
  const cells = new Map(); // "<level>|<action>" -> {sent, n, q}
  const sent = {}; // tries per action, for the world's n
  const open = new Map(); // trial -> {state, action, at}
  let score = START;
  let givenUp = 0;
  let givenUpWrongly = 0;
  const cell = (s, a) => {
    const key = `${s}|${a}`;
    if (!cells.has(key)) cells.set(key, { sent: 0, n: 0, q: null });
    return cells.get(key);
  };
  const value = (s) => {
    const qs = NAMES.map((a) => cell(s, a).q).filter(Boolean);
    return LENS.map((_, d) => (qs.length ? Math.max(...qs.map((q) => q[d])) : 0));
  };
  function learn(state, action, reward) {
    const c = cell(state, action);
    c.n += 1;
    if (!c.q) c.q = [...reward];
    else if (rule === 'mean') c.q = c.q.map((q, d) => q + (reward[d] - q) / c.n);
    else {
      const next = value(level(score));
      c.q = c.q.map((q, d) => (1 - ALPHA) * q + ALPHA * (reward[d] + GAMMA * next[d]));
    }
  }
  return {
    /** Choose the next try. An action not yet sent in this state goes first. */
    choose(trial, now) {
      if (patience) {
        for (const [id, o] of open) {
          if (now - o.at < patience) continue;
          open.delete(id);
          givenUp += 1;
          // It cannot know how the try ended or what it cost: it charges the action's own price.
          learn(o.state, o.action, [0, ACTIONS[o.action].minutes]);
        }
      }
      const state = level(score);
      const fresh = NAMES.filter((a) => cell(state, a).sent === 0);
      const known = NAMES.filter((a) => cell(state, a).q);
      let action;
      if (fresh.length) action = fresh[Math.floor(roll(`${seed}|${trial}|fresh`) * fresh.length)];
      else if (!known.length || roll(`${seed}|${trial}|explore`) < EXPLORE) action = NAMES[Math.floor(roll(`${seed}|${trial}|any`) * NAMES.length)];
      else action = known.reduce((best, a) => (worth(cell(state, a).q) > worth(cell(state, best).q) ? a : best));
      cell(state, action).sent += 1;
      sent[action] = (sent[action] ?? 0) + 1;
      open.set(trial, { state, action, at: now });
      return { trial, action, n: sent[action] };
    },
    /** A try reported back: {trial, action, end, gain, minutes}. */
    hear(r) {
      const o = open.get(r.trial);
      score += (1 - score) * r.gain;
      if (!o) {
        givenUpWrongly += 1; // taken for dead, and it was only slow
        return;
      }
      open.delete(r.trial);
      learn(o.state, o.action, [r.gain, r.minutes]);
    },
    get score() {
      return score;
    },
    get givenUp() {
      return givenUp;
    },
    get givenUpWrongly() {
      return givenUpWrongly;
    },
  };
}
