// A check agent (canned; argv[2] says which): reads the customer's activity and says whether it flags it, and why.
// Each always answers, flag or not: the case waits for all three.
import { answer, data, input, money, sleep } from './io.mjs';
const which = process.argv[2];
const a = await input();
const d = data();
const cust = d.customers[a.customer];
const txns = a.txns.map((id) => [id, d.transactions[id]]);
let note = null;
if (which === 'sanctions') {
  const m = txns.find(([, t]) => (t.to?.listScore ?? 0) >= 0.8);
  if (m) note = `${m[1].to.name}: a ${m[1].to.listScore} name match to a listed entity`;
} else if (which === 'velocity') {
  const s = txns.find(([, t]) => t.eachUnder && t.count >= 3);
  const out = txns.filter(([, t]) => /out/.test(t.kind)).reduce((n, [, t]) => n + t.amount, 0);
  if (s) note = `${s[1].count} cash deposits each just under ${money(s[1].eachUnder)} in ${s[1].days} days`;
  else if (out > 5 * cust.monthlyOut) note = `${money(out)} out, over five times a normal month (${money(cust.monthlyOut)})`;
} else if (which === 'counterparty') {
  const r = txns.find(([, t]) => t.to?.new && /high-risk/.test(t.to.country));
  const many = txns.find(([, t]) => t.to?.new && (t.count ?? 1) >= 50);
  if (r) note = `a new beneficiary, ${r[1].to.name}, in a high-risk country`;
  else if (many) note = `${many[1].count} new payees at once`;
}
await sleep({ sanctions: 200, velocity: 350, counterparty: 500 }[which]); // they finish at different times; the case waits for the last
answer({ customer: a.customer, txns: a.txns, check: which, hit: note !== null, note: note ?? 'nothing unusual' });
