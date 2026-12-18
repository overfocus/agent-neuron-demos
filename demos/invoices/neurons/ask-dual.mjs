// Over the dual limit: one ask that goes to the controller and to the CFO, each on their own item. Below it: quiet.
import { answer, data, input, money } from './io.mjs';
const m = await input();
const { dualLimit } = data();
if (m.amount <= dualLimit) process.exit(0);
answer({
  title: `${m.id}: ${money(m.amount)} to ${m.vendorName}: approve?`,
  answerable_by: ['controller', 'cfo'],
  notes: [
    `${m.vendorName} invoice ${m.number}, to ${m.bank}`,
    ...(m.flags.length ? m.flags.map((f) => `FLAG: ${f}`) : ['matched to the order and the goods receipt']),
    `over ${money(dualLimit)}: the controller and the CFO must both approve; one Deny pays nothing`,
  ],
  options: [
    { id: 'approve', label: 'Approve', text: `approve ${m.id}` },
    { id: 'deny', label: 'Deny', text: `deny ${m.id}` },
  ],
});
