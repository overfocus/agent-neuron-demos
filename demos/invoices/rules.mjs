// The invoices agents' logic as plain functions, shared by the neurons (neurons/*.mjs, run as processes by the
// engine) and the live page (live/, where the engine runs as WebAssembly and asks the page's programs). Each takes
// what its neuron reads (its input and the data) and returns its answer, or undefined for quiet.

export const money = (n) => n.toLocaleString('en-US');

/** The idempotency key: the vendor's own invoice number, so a resent invoice under a new id of ours is the same payment. */
export const keyOf = (inv) => `${inv.vendor}:${inv.number}`;

/** The match agent: the invoice against its order, its goods receipt and the vendor's bank record. */
export function match(id, d) {
  const inv = d.invoices.find((x) => x.id === id);
  const v = d.vendors[inv.vendor];
  const flags = [];
  if (inv.amount !== inv.po) flags.push(`${inv.amount - inv.po > 0 ? 'over' : 'under'} the order by ${money(Math.abs(inv.amount - inv.po))} (order ${money(inv.po)})`);
  if (!inv.received) flags.push('no goods receipt yet');
  if (v.bankChangedDaysAgo !== undefined && v.bankChangedDaysAgo < 30)
    flags.push(`bank details changed ${v.bankChangedDaysAgo === 1 ? 'yesterday' : `${v.bankChangedDaysAgo} days ago`} (was ${v.bankBefore}, now ${v.bank})`);
  return { id, vendor: inv.vendor, vendorName: v.name, number: inv.number, amount: inv.amount, bank: v.bank, flags };
}

/** Clean and at most the auto limit: on to pay. */
export const auto = (m, d) => (m.amount <= d.autoLimit && m.flags.length === 0 ? m : undefined);

const facts = (m) => [
  `${m.vendorName} invoice ${m.number}, to ${m.bank}`,
  ...(m.flags.length ? m.flags.map((f) => `FLAG: ${f}`) : ['matched to the order and the goods receipt']),
];

/** The controller's ask: over the auto limit or flagged, and at most the dual limit. */
export function ask(m, d) {
  if (m.amount > d.dualLimit || (m.amount <= d.autoLimit && m.flags.length === 0)) return undefined;
  return {
    id: m.id,
    title: `${m.id}: pay ${money(m.amount)} to ${m.vendorName}?`,
    answerable_by: 'controller',
    notes: [...facts(m), m.amount > d.autoLimit ? `over the ${money(d.autoLimit)} auto limit, so the controller decides` : 'flagged, so a person decides'],
    options: [
      { id: 'pay', label: `Pay ${money(m.amount)}`, text: `pay ${m.id}` },
      { id: 'hold', label: 'Hold', text: `hold ${m.id}` },
    ],
  };
}

/** Over the dual limit: one ask, to the controller and the CFO each. */
export function askDual(m, d) {
  if (m.amount <= d.dualLimit) return undefined;
  return {
    id: m.id,
    title: `${m.id}: ${money(m.amount)} to ${m.vendorName}: approve?`,
    answerable_by: ['controller', 'cfo'],
    notes: [...facts(m), `over ${money(d.dualLimit)}: the controller and the CFO must both approve; one Deny pays nothing`],
    options: [
      { id: 'approve', label: 'Approve', text: `approve ${m.id}` },
      { id: 'deny', label: 'Deny', text: `deny ${m.id}` },
    ],
  };
}

/** Dual control (threshold 2): both answers together. Both approved: pay. Anything else: quiet. */
export function dual(inputs) {
  const words = inputs.map((v) => String(v).trim().split(' '));
  const id = words[0]?.[1];
  return words.length === 2 && words.every(([w, i]) => w === 'approve' && i === id) ? `pay ${id}` : undefined;
}

/** What pay is asked to pay: an invoice id, or undefined for "hold INV-x" and the like. */
export function toPay(v) {
  if (v && typeof v === 'object') return v.id;
  const s = String(v).trim();
  return /^pay \S+$/.test(s) ? s.split(' ')[1] : undefined;
}

export const paidLine = (inv) => `${inv.id}: paid ${money(inv.amount)} for invoice ${inv.number}`;
export const alreadyLine = (id, first, inv) => `${id}: already paid as ${first.id} (${money(first.amount)}, invoice ${inv.number}): no second payment`;
export const remitLine = (v) => `remittance sent: ${String(v)}`;
export function lookupLine(id, inv, ledger) {
  const p = ledger.find((x) => x.key === keyOf(inv));
  return p
    ? `${id} WAS paid (${money(p.amount)}, invoice ${inv.number}): the crash came after the money moved. Do not pay again.`
    : `${id} was not paid: safe to pay.`;
}
