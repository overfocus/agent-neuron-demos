// Draws the live accounts payable session (session.mjs) and takes the visitor's answers: the clock, the network's
// graph lit by the engine's own events, the invoices, the desk, the composer and the engine's trace.
import { openSession } from './session.mjs';

const q = new URLSearchParams(location.search);
const held = q.get('held') === '1';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const money = (n) => n.toLocaleString('en-US');

let shownOn = !held; // a page that holds this one says 'play' when its frame comes into view
addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  if (e.data === 'play') shownOn = true;
  if (e.data === 'pause') shownOn = false;
});
const running = () => shownOn && !document.hidden;

// The graph: where each neuron is drawn, and what kind it is.
const AT = {
  invoices: [150, 22, 'source'],
  match: [150, 76, 'agent'],
  auto: [42, 136, 'agent'],
  ask: [150, 136, 'agent'],
  'ask-dual': [258, 136, 'agent'],
  controller: [112, 204, 'person'],
  'dual-controller': [204, 204, 'person'],
  cfo: [276, 204, 'person'],
  dual: [246, 262, 'agent'],
  pay: [100, 300, 'effect'],
  remit: [100, 360, 'agent'],
  reconcile: [222, 330, 'source'],
  lookup: [222, 384, 'agent'],
};
const LABEL = { controller: 'Ada', 'dual-controller': 'Ada', cfo: 'Lin' };
/** The graph's label for a person's neuron: who, then which neuron. */
const GRAPH_LABEL = { controller: ['Ada', 'controller'], 'dual-controller': ['Ada', 'dual-controller'], cfo: ['Lin', 'cfo'] };
const COLOR = { source: 'var(--green)', agent: 'var(--cyan)', person: 'var(--pink)', effect: 'var(--amber)' };
const STATE_WORD = { matching: 'matching', routing: 'routing', waiting: 'waiting', paying: 'paying', paid: 'paid', held: 'held', denied: 'denied', duplicate: 'blocked: duplicate', unknown: 'unknown', 'timed out': 'timed out' };

let s = null;
let network = null;
let data = null;
let grants = null;
let wasm = null;
let me = 'ada';
let t = 0;
let last = performance.now();
let seen = 0; // events already drawn as pulses
const pulses = []; // {from, to, at}
const refusals = new Map(); // `${neuron}:${id}` -> the desk's words
const whys = new Map(); // what the visitor typed as their reason, kept across redraws
let drawnIds = new Set();

function drawGraph() {
  const g = $('graph');
  const lines = network.links
    .map((l) => {
      const [x1, y1] = AT[l.from];
      const [x2, y2] = AT[l.to];
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#24322a" stroke-width="1.5"/>`;
    })
    .join('');
  const nodes = network.neurons
    .map((n) => {
      const [x, y, kind] = AT[n.id];
      const c = COLOR[kind];
      const shape =
        kind === 'person'
          ? `<circle cx="${x}" cy="${y - 4}" r="5" fill="none" stroke="${c}" stroke-width="2"/><path d="M${x - 9} ${y + 10} q9 -12 18 0" fill="none" stroke="${c}" stroke-width="2"/>`
          : kind === 'effect'
            ? `<rect x="${x - 11}" y="${y - 11}" width="22" height="22" rx="4" fill="#0e1210" stroke="${c}" stroke-width="2"/><text x="${x}" y="${y + 4}" text-anchor="middle" style="fill:${c};font-weight:700">$</text>`
            : `<circle cx="${x}" cy="${y}" r="10" fill="#0e1210" stroke="${c}" stroke-width="2"/>`;
      const [who, sub] = GRAPH_LABEL[n.id] ?? [n.id, null];
      const ly = kind === 'person' ? y + 24 : y + 23;
      const text = sub
        ? `<text x="${x}" y="${ly}" text-anchor="middle" style="fill:var(--ink)">${esc(who)}</text><text x="${x}" y="${ly + 12}" text-anchor="middle" style="font-size:9px">${esc(sub)}</text>`
        : `<text x="${x}" y="${ly}" text-anchor="middle">${esc(who)}</text>`;
      return `<g data-n="${n.id}"><circle class="glow" cx="${x}" cy="${y}" r="15" fill="${c}" opacity="0"/>${shape}${text}<text class="badge" x="${x + 13}" y="${y - 9}" style="fill:var(--pink);font-weight:700"></text></g>`;
    })
    .join('');
  g.innerHTML = `<g>${lines}</g><g id="pulses"></g>${nodes}`;
}

function drawPulses(now) {
  const box = $('pulses');
  if (!box) return;
  let html = '';
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    const k = (now - p.at) / 450;
    if (k >= 1) {
      pulses.splice(i, 1);
      continue;
    }
    const [x1, y1] = AT[p.from];
    const [x2, y2] = AT[p.to];
    const x = x1 + (x2 - x1) * k;
    const y = y1 + (y2 - y1) * k;
    html += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${p.color}" opacity="${(1 - k * 0.4).toFixed(2)}"/>`;
  }
  box.innerHTML = html;
}

function glow(id, color) {
  const el = document.querySelector(`#graph g[data-n="${id}"] .glow`);
  if (!el) return;
  el.setAttribute('fill', color);
  el.animate([{ opacity: 0.5 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
}

/** New events since the last frame: a pulse along each signal's links, a glow on each answer. */
function takeEvents() {
  const ev = s.events();
  if (seen > ev.length) seen = 0;
  const now = performance.now();
  for (; seen < ev.length; seen++) {
    const e = ev[seen];
    if (e.type === 'signal') for (const to of e.to) if (AT[to] && AT[e.from]) pulses.push({ from: e.from, to, at: now, color: e.from === 'pay' ? 'var(--amber)' : 'var(--green)' });
    if (e.type === 'answer' && AT[e.from]) glow(e.from, 'var(--green)');
    if (e.type === 'unknown') glow(e.neuron, 'var(--red)');
  }
}

function traceLine(e) {
  const at = (e.t / 1000).toFixed(2);
  if (e.type === 'signal') return `${at} ${e.from} → ${e.to.join(', ')}`;
  if (e.type === 'answer') return `${at} ${e.from} answered`;
  if (e.type === 'quiet') return `${at} ${e.from} quiet`;
  if (e.type === 'unknown') return `${at} ${e.neuron} UNKNOWN (an effect)`;
  if (e.type === 'error') return `${at} ${e.from ?? e.neuron} error`;
  if (e.type === 'finished') return `${at} trace ${e.trace} ${e.status}`;
  return `${at} ${e.type}`;
}

/** Replace a panel's HTML only when it changed, so a button is not swapped out from under a click. */
function setHTML(el, html) {
  if (el._html === html) return;
  el.innerHTML = html;
  el._html = html;
}

function render() {
  const v = s.view();
  $('clock').textContent = `${(t / 1000).toFixed(1)} s`;
  $('live').classList.toggle('paused', !running());
  $('liveword').textContent = running() ? 'Live' : 'Paused';
  const ev = s.events();
  $('ev').textContent = money(ev.length);
  $('paid').textContent = money(v.ledger.reduce((a, p) => a + p.amount, 0));
  setHTML($('trace'), ev
    .slice(-6)
    .reverse()
    .map((e) => `<span class="e${e.type === 'unknown' ? ' u' : ''}">${esc(traceLine(e))}</span>`)
    .join(''));

  // the people's open items on the graph
  for (const n of ['controller', 'dual-controller', 'cfo']) {
    const b = document.querySelector(`#graph g[data-n="${n}"] .badge`);
    const k = v.desk.filter((i) => i.neuron === n).length;
    if (b) b.textContent = k ? String(k) : '';
  }

  $('count').textContent = v.invoices.length ? `${v.invoices.length}` : '';
  const ids = new Set(v.invoices.map((r) => r.id));
  setHTML(
    $('invoices'),
    v.invoices
      .slice()
      .reverse()
      .map((r) => {
        const cls = `s-${r.state.split(' ')[0]}`;
        const waiting = r.state === 'waiting' && r.waiting.length ? `waiting for ${[...new Set(r.waiting.map((n) => LABEL[n]))].join(' and ')}` : STATE_WORD[r.state];
        const lk = v.lookups.filter((l) => l.id === r.id);
        return `<div class="inv${drawnIds.has(r.id) ? '' : ' fresh'}">
          <div class="top"><span class="id">${r.id}</span><span class="vendor">${esc(r.vendor)} · ${esc(r.number)}${r.resent ? ' · sent again' : ''}</span><span class="amt">${money(r.amount)}</span></div>
          <div style="margin-top:4px"><span class="chip ${cls}">${esc(waiting)}</span>${r.route ? ` <span style="color:var(--soft);font-size:12px">${r.route === 'auto' ? 'clean, under 1,000: no person needed' : r.route === 'dual' ? 'over 25,000: two must approve' : 'the controller decides'}</span>` : ''}</div>
          ${r.flags.map((f) => `<div class="flag">⚑ ${esc(f)}</div>`).join('')}
          ${r.result ? `<div class="result">${esc(r.result)}</div>` : ''}
          ${lk.map((l) => `<div class="lookup">${l.result ? esc(l.result) : 'asking the ledger…'}</div>`).join('')}
          <div class="acts">${r.state === 'unknown' && !lk.length ? `<button type="button" data-reconcile="${r.id}">Reconcile from the ledger</button>` : ''}${r.state === 'paid' ? `<button type="button" data-resend="${r.id}">Send it again</button>` : ''}</div>
        </div>`;
      })
      .join('') || '<div class="empty">The first invoice arrives in a moment.</div>',
  );
  drawnIds = ids;

  $('open').textContent = v.desk.length ? `${v.desk.length} open` : '';
  for (const b of document.querySelectorAll('[data-who]')) b.setAttribute('aria-pressed', String(b.dataset.who === me));
  const focus = document.activeElement?.dataset?.why;
  const items = v.desk
    .slice()
    .sort((a, b) => a.at - b.at)
    .map((i) => {
      const k = `${i.neuron}:${i.id}`;
      const no = refusals.get(k);
      return `<div class="item">
        <div class="for">FOR ${esc(i.who.join(', ').toUpperCase())} · ${esc(i.neuron)}</div>
        <div class="t">${esc(i.title)}</div>
        <ul>${i.notes.map((n) => `<li${n.startsWith('FLAG') ? ' class="f"' : ''}>${esc(n)}</li>`).join('')}</ul>
        <input data-why="${k}" placeholder="Why (kept on the record)" value="${esc(whys.get(k) ?? '')}" aria-label="Your reason for ${esc(i.id)}">
        <div class="opts">${i.options.map((o) => `<button type="button" class="${['pay', 'approve'].includes(o.id) ? 'yes' : ''}" data-answer="${k}" data-opt="${o.id}">${esc(o.label)}</button>`).join('')}</div>
        ${no ? `<div class="no">${esc(no)}</div>` : ''}
      </div>`;
    })
    .join('');
  const tips = `<ul class="try"><li>Pay INV-102 as Ada, then try one of Ada's items as Lin.</li><li>INV-103 needs both: approve it as Ada and as Lin.</li><li>Deny INV-104 as Lin: one No pays nothing.</li><li>Watch INV-106 arrive: it is INV-101 sent again.</li></ul>`;
  setHTML($('desk'), (t < 60_000 ? tips : '') + (items || '<div class="empty">Nothing waits for a person.</div>'));
  if (focus) {
    const el = document.querySelector(`[data-why="${CSS.escape(focus)}"]`);
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }
}

function composer() {
  const vendors = s.vendors();
  const opts = Object.entries(vendors)
    .map(([id, v]) => `<option value="${id}">${esc(v.name)}${v.bankChangedDaysAgo !== undefined ? ' (bank changed)' : ''}</option>`)
    .join('');
  for (const box of document.querySelectorAll('[data-compose]')) {
    box.innerHTML = `<div style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--soft);font-weight:650">Send an invoice</div>
      <div class="row"><select aria-label="Vendor" data-v>${opts}</select></div>
      <div class="row"><input type="number" min="1" step="1" value="800" aria-label="Amount" data-a><label><input type="checkbox" checked data-m> matches its order</label><span style="flex:1"></span><button type="button" class="send" data-send>Send</button></div>`;
  }
}

let renderDue = 0;
function frame(now) {
  const dt = Math.min(now - last, 250);
  last = now;
  if (s && running()) {
    t += dt;
    s.advance(Math.floor(t));
    takeEvents();
    if (now >= renderDue) {
      render();
      renderDue = now + 120;
    }
  }
  const on = running();
  if ($('live').classList.contains('paused') === on) {
    $('live').classList.toggle('paused', !on);
    $('liveword').textContent = on ? 'Live' : 'Paused';
  }
  drawPulses(now);
  requestAnimationFrame(frame);
}

async function start() {
  s = await openSession({ wasm, network, data, grants });
  t = 0;
  seen = 0;
  pulses.length = 0;
  refusals.clear();
  whys.clear();
  drawnIds = new Set();
  composer();
  render();
}

document.addEventListener('input', (e) => {
  if (e.target.dataset?.why) whys.set(e.target.dataset.why, e.target.value);
});
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || !s) return;
  if (b.dataset.who) {
    me = b.dataset.who;
    refusals.clear();
  } else if (b.dataset.answer) {
    const [neuron, id] = b.dataset.answer.split(':');
    const r = await s.answer(me, neuron, id, b.dataset.opt, whys.get(b.dataset.answer) ?? '');
    if (r.ok) refusals.delete(b.dataset.answer);
    else refusals.set(b.dataset.answer, `${r.status}: ${r.error}`);
    seen = Math.min(seen, s.events().length);
  } else if (b.dataset.send !== undefined) {
    const box = b.closest('[data-compose]');
    s.send({ vendor: box.querySelector('[data-v]').value, amount: box.querySelector('[data-a]').value, matches: box.querySelector('[data-m]').checked });
  } else if (b.dataset.resend) s.resend(b.dataset.resend);
  else if (b.dataset.reconcile) s.reconcile(b.dataset.reconcile);
  else if (b.id === 'restart') await start();
  render();
});

try {
  const get = (f) => fetch(new URL(f, import.meta.url)).then((r) => (r.ok ? r : Promise.reject(new Error(`${f}: ${r.status}`))));
  [network, data, grants, wasm] = await Promise.all([
    get('../invoices.network.json').then((r) => r.json()),
    get('../invoices.data.json').then((r) => r.json()),
    get('../invoices.grants.json').then((r) => r.json()),
    get('../engine/neuron.wasm').then((r) => WebAssembly.compileStreaming(r)),
  ]);
  drawGraph();
  await start();
  requestAnimationFrame(frame);
} catch (e) {
  document.querySelector('main').innerHTML = `<div class="err">The engine did not start: ${esc(e.message ?? e)}</div>`;
}
