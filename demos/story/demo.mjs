// The story: a choose-your-own-adventure, built a step at a time. Three writers each send a way on, and you pick one.
//
//   npm run demo story                          step 6: the whole game for one reader, on the desk
//   npm run demo story -- --step 3              any step, 1 to 8
//   npm run demo story -- --step 7              real models, through Claude Code: this one costs money
//   npm run demo story -- --book my-story.json  keep the book there, and carry on with it next time
//   npm run demo story -- --step 4 --network demos/story/steps/mine.network.json   your own file in a step's place
//   npm run demo story -- --headless            invented readers, who also go back while a question is open
//
// Every step runs the same two programs (story.mjs, writer.mjs): only the network file changes. While step 6 or 8 runs,
// type a passage's id (n3) to go there, `map` for the tree, `end` to stop.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { answer, nextItem } from '../../lib/desk.mjs';
import { ensureEngine, runDir } from '../../lib/engine.mjs';
import { deskLine, openUrl, printTable } from '../../lib/narrate.mjs';
import { startRun } from '../../lib/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STEPS = Object.fromEntries(fs.readdirSync(path.join(HERE, 'steps')).map((f) => [parseInt(f, 10), path.join(HERE, 'steps', f)]));

export const meta = {
  name: 'story',
  title: 'The story: three writers offer a way on, and you choose',
  about: 'A choose-your-own-adventure whose writers are MCP servers. Go back to any choice: the book is a tree and keeps every branch.',
  variants: ['--step <1-8>', '--book <file>'],
};

/** The book as a tree, one line a passage, with a mark at the page you are on. */
export function tree(book, id = 'n0', deep = 0) {
  const p = book.passages[id];
  const line = `${'  '.repeat(deep)}${id === book.at ? '>' : ' '} ${id} ${p.by}: ${p.label}`;
  return [line, ...Object.values(book.passages).filter((c) => c.after === id).flatMap((c) => tree(book, c.id, deep + 1))];
}

/** A step, started. `network` runs another file in its place (the tests break one on purpose). */
export function open({ step = 6, book, network = STEPS[step], name = `story-${step}`, say = () => {}, onEvent } = {}) {
  if (!network) throw new Error(`no step ${step}: there are ${Object.keys(STEPS).join(', ')}`);
  const dir = runDir(name);
  const file = path.resolve(book ?? path.join(dir, 'book.json'));
  if (Number(step) === 1 && !fs.existsSync(file)) fs.copyFileSync(path.join(HERE, 'two-doors.json'), file);
  const group = Number(step) === 8;
  const run = startRun({
    name, title: meta.title, dir, network,
    ...(group && { grants: path.join(HERE, 'readers.grants.json'), peopleCount: 3 }),
    // The network files say `neuron-engine mcp-neuron`: the engine in use is the one that is found.
    env: { STORY_BOOK: file, PATH: `${path.dirname(ensureEngine())}${path.delimiter}${process.env.PATH}` },
    onDesk: (kind, a) => say(deskLine(run, kind, a)),
    onLog: (line) => say(line),
    onEvent: (e) => {
      if (e.type === 'error' && e.code === 'budget' && !run.spent) {
        run.spent = true;
        say('The budget is spent: no writer can be asked again until you type a passage (n3), which begins a new count.');
      }
      onEvent?.(e);
    },
  });
  run.book = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  run.file = file;
  run.goto = (id) => run.send({ source: 'goto', payload: id });
  run.send({ source: 'start', payload: 'start' });
  return run;
}

export async function main({ headless = false, say = console.log, flags = [] } = {}) {
  const flag = (n) => { const i = flags.indexOf(`--${n}`); return i < 0 ? undefined : flags[i + 1]; };
  const step = Number(flag('step') ?? 6);
  const run = open({ step, book: flag('book'), network: flag('network') && path.resolve(flag('network')), say });
  const typed = step >= 6;
  if (!typed) run.endInputs();
  await run.desk;
  if (step === 8) printTable(run, say);
  else {
    say(`\nRead it here: ${run.owner?.url}\n`);
    if (process.env.DEMO_OPEN && run.owner) openUrl(run.owner.url);
  }
  if (headless) await play(run, step, say);
  else if (typed) {
    say('Type a passage (n3) to go to it, `map` for the tree, `end` to stop.');
    const keys = readline.createInterface({ input: process.stdin });
    keys.on('line', (l) => {
      const word = l.trim();
      if (word === 'map') say(tree(run.book()).join('\n'));
      else if (word === 'end') run.stop();
      else if (run.book().passages[word]) run.goto(word);
      else if (word) say(`no passage ${word}`);
    });
    run.done.then(() => keys.close());
  }
  await run.done;
  const book = run.book();
  say(`\nThe book, every branch of it (${path.relative(process.cwd(), run.file)}):\n${tree(book).join('\n')}`);
  return { code: 0, book, run };
}

/** An invented reader: three pages on, then back to the start while the third question is still open, and another way. */
async function play(run, step, say) {
  const seats = step === 8 ? Object.values(run.people).map((p) => p.seat) : [run.owner];
  const choose = async (pick) => {
    const items = await Promise.all(seats.map((s) => nextItem(s, (i) => !done.has(i.id), 130_000)));
    items.forEach((i) => i && done.add(i.id));
    if (items.some((i) => !i)) return null;
    await Promise.all(items.map((it, k) => {
      const o = it.payload.options, option = o[Math.min(pick(k), o.length - 1)].id;
      return answer(seats[k], { item: it.id, kind: 'choose', option });
    }));
    return items;
  };
  const done = new Set();
  if (step === 7) {
    // Twelve calls: three pages asked for, then back to the first page (which costs nothing) and one page down another way.
    for (const k of [0, 1]) await choose(() => k);
    const open = await nextItem(seats[0], (i) => !done.has(i.id), 130_000);
    done.add(open.id);
    say('(back to the first page, with a question still open)');
    run.goto('n0');
    await choose(() => 2);
    const last = await nextItem(seats[0], (i) => !done.has(i.id), 130_000);
    if (last) await answer(seats[0], { item: last.id, kind: 'no' });
    return run.endInputs();
  }
  await choose(() => 0);
  if (step >= 4) await choose((k) => (k === 2 ? 0 : 1));
  if (step >= 6) {
    const open = await nextItem(seats[0], (i) => !done.has(i.id));
    say('(back to the first page, with a question still open)');
    run.goto('n0');
    await nextItem(seats[0], (i) => i.id !== open.id && !done.has(i.id));
    const late = await answer(seats[0], { item: open.id, kind: 'choose', option: open.payload.options[0].id });
    say(`(an answer to the old question: ${late.status} ${late.json?.error ?? ''})`);
    await choose(() => 2);
    run.endInputs();
  }
  if (step >= 4) for (const s of seats) {
    const it = await nextItem(s, (i) => !done.has(i.id));
    if (it) await answer(s, { item: it.id, kind: 'no' });
  }
}
