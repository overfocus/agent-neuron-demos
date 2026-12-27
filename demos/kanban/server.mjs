// The board's page, on this computer only, and the pretend place cards are shipped to.
//
// The page can add cards and press people's buttons, so every request needs the token in the page's address, and a
// request that names another host is refused: another site open in the same browser can do neither.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

const PAGE = new URL('board.html', import.meta.url);

export async function serveBoard({ port = 0 } = {}) {
  const token = randomBytes(16).toString('hex');
  const live = []; // what went live: a card's id, in order
  const lostOnce = new Set();
  let board = null, watchers = new Set(), last = '';

  const read = (req) => new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 100_000) { reject(new Error('too long')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

  /** Ship a card. The place knows a card by its id, so shipping it twice puts it live once. */
  async function deploy(req, res) {
    const { card } = await read(req);
    await new Promise((r) => setTimeout(r, 800 * (board?.pace ?? 1)));
    if (!live.includes(card.id)) live.push(card.id);
    if (card.script?.drops && !lostOnce.has(card.id)) { lostOnce.add(card.id); return res.destroy(); } // it is live, and nobody hears
    return json(res, 200, { did: 'live', card });
  }

  async function act(res, p) {
    const known = board.cards()[p.id];
    if (p.do === 'add') board.add({ title: p.title, size: p.size, priority: p.priority, items: p.items });
    else if (p.do === 'import') board.importIssues();
    else if (!known) return json(res, 404, { ok: false, why: 'no such card' });
    else if (p.do === 'edit') board.edit(p.id, { title: p.title, size: p.size, priority: p.priority, items: p.items });
    else if (p.do === 'choose') return json(res, 200, await board.choose(p.as, p.id, p.option));
    else if (['ready', 'back', 'cancel', 'priority'].includes(p.do)) board.move(p.id, p.do, p.priority);
    else return json(res, 400, { ok: false, why: 'no such move' });
    return json(res, 200, { ok: true });
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const here = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== here || url.searchParams.get('t') !== token) return json(res, 403, { ok: false, why: 'open the address the terminal printed' });
    const failed = (e) => { if (!res.headersSent) json(res, 400, { ok: false, why: e.message }); };
    if (req.method === 'POST' && url.pathname === '/deploy') return deploy(req, res).catch(failed);
    if (req.method === 'POST' && url.pathname === '/do' && board) return read(req).then((p) => act(res, p)).catch(failed);
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' http://localhost:* http://127.0.0.1:*" });
      return res.end(fs.readFileSync(PAGE));
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      watchers.add(res);
      req.on('close', () => watchers.delete(res));
      if (last) res.write(`data: ${last}\n\n`);
      return undefined;
    }
    return json(res, 404, { ok: false, why: 'no such page' });
  });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const at = (p) => `http://127.0.0.1:${server.address().port}${p}?t=${token}`;
  let timer;
  return {
    url: at('/'), deploy: at('/deploy'), live,
    show(b, pace) {
      board = Object.assign(b, { pace });
      timer = setInterval(() => {
        const now = JSON.stringify({ ...b.view(), over: Boolean(b.run.exited) });
        if (now === last) return;
        last = now;
        for (const w of watchers) w.write(`data: ${last}\n\n`);
      }, 120);
    },
    close() { clearInterval(timer); server.closeAllConnections(); server.close(); },
  };
}
