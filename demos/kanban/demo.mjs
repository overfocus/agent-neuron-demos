// The board: a kanban board that is a network. Cards move because work was done, or because somebody said yes.
//
//   npm run demo kanban                         opens the board's page (its address is printed; --open opens it)
//   npm run demo kanban -- --board my.json      keep the cards in that file, and carry on with them next time
//   npm run demo kanban -- --empty              start with no cards
//   npm run demo kanban -- --headless           an invented team works through the week
//
// kanban.network.json is the board; session.mjs opens it and watches it; server.mjs and board.html are the page.
import fs from 'node:fs';
import { openUrl } from '../../lib/narrate.mjs';
import { openBoard, meta } from './session.mjs';
import { serveBoard } from './server.mjs';
import { WEEK } from './week.mjs';

export { meta };

export async function start({ name, board, pace = 1, port, empty = false, cards = WEEK, onLine, onLog } = {}) {
  const page = await serveBoard({ port });
  const kept = board && fs.existsSync(board);
  const b = openBoard({ name, board, pace, deploy: page.deploy, view: page.url, onLine, onLog });
  page.show(b, pace);
  await b.ready;
  if (!empty && !kept) for (const c of cards) b.add(c);
  return { board: b, page, close: async () => { await b.close(); page.close(); } };
}

export async function until(ok, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) { const v = ok(); if (v) return v; }
  return null;
}

/** The invented team: everything is made ready, Sam ships what is passed, and one card is rewritten while it is in work. */
export async function week({ board, page }, say = () => {}) {
  const at = (id) => board.cards()[id], in_ = (id, col) => until(() => at(id)?.column === col, 60_000);
  await until(() => Object.keys(board.cards()).length === WEEK.length);
  board.importIssues();
  await until(() => Object.keys(board.cards()).length === WEEK.length + 3);
  for (const id of Object.keys(board.cards())) board.move(id, 'ready');
  await in_('c2', 'Doing');
  board.edit('c2', { title: 'Order a cake online, or by phone' });
  say('(c2 is rewritten while somebody works on it)');
  await in_('c1', 'Approve');
  say('(Ada tries to ship c1, which is not hers to ship)');
  await board.choose('ada', 'c1', 'ship');
  const over = () => Object.values(board.cards()).every((c) => ['Done', 'Cancelled'].includes(c.column));
  for (const end = Date.now() + 120_000; !over() && Date.now() < end; await new Promise((r) => setTimeout(r, 60))) {
    for (const c of Object.values(board.cards())) {
      if (c.column === 'Approve') await board.choose('sam', c.id, 'ship');
      if (c.column === 'Blocked') await board.choose('ada', c.id, page.live.includes(c.id) ? 'shipped' : 'cancel');
    }
  }
  return over();
}

export async function main({ headless = false, say = console.log, flags = [] } = {}) {
  const flag = (n) => { const i = flags.indexOf(`--${n}`); return i < 0 ? undefined : flags[i + 1]; };
  const pace = headless ? 0.15 : 1;
  const open = await start({ board: flag('board'), pace, empty: flags.includes('--empty'), onLine: (l) => say(`${(l.card ?? '').padEnd(4)}${l.feature.padEnd(10)}${l.text}`), onLog: headless ? undefined : say });
  const { board, page } = open;
  let code = 0;
  if (headless) {
    code = (await week(open, say)) ? 0 : 1;
  } else {
    say(`\nThe board: ${page.url}\n\nDrag a card from Backlog to Ready to start it. Ctrl-C closes the board.\n`);
    if (process.env.DEMO_OPEN) openUrl(page.url);
    process.once('SIGINT', () => board.run.stop());
    await board.run.done;
  }
  const cards = board.cards();
  await open.close();
  say('');
  for (const c of Object.values(cards)) say(`${c.id.padEnd(4)}${c.column.padEnd(10)}${c.title}${c.rounds ? ` (sent back ${c.rounds} time${c.rounds > 1 ? 's' : ''})` : ''}`);
  return { code, cards, board, live: page.live };
}
