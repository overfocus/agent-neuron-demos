// Reading a vault's journal (agent-neuron SPEC 4.5.1 and 4.5.2): a place's last `ground` line, aged to a
// moment by 4.5's formula with the house's `evaporate`. The vault program reads it to rank; the demo reads it
// to say what each note's salience was. Nothing is computed that the file does not hold.
import fs from 'node:fs';

/** `{evaporate, places: {place: {v, at, value}}}` as of `now` (wall ms); a missing file holds nothing. */
export function readJournal(file, now = Date.now()) {
  let evaporate = 0;
  const places = {};
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : []) {
    let l;
    try {
      l = JSON.parse(line);
    } catch {
      continue; // blank, or the torn last line of a killed engine
    }
    if (l.k === 'house') evaporate = l.evaporate;
    if (l.k === 'ground') places[l.place] = { v: l.v, at: l.at };
  }
  for (const p of Object.values(places)) p.value = p.v * Math.exp((-evaporate * Math.max(0, now - p.at)) / 1000);
  return { evaporate, places };
}
