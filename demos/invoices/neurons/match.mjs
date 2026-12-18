// The match agent (canned): the invoice against its purchase order and goods receipt (the three-way match) and
// against the vendor master's bank record. It proposes the payment, with a flag for anything a person must see.
import { answer, data, input, sleep } from './io.mjs';
const { id } = await input();
const d = data();
const inv = d.invoices.find((x) => x.id === id);
const v = d.vendors[inv.vendor];
const flags = [];
if (inv.amount !== inv.po) flags.push(`${inv.amount - inv.po > 0 ? 'over' : 'under'} the order by ${Math.abs(inv.amount - inv.po)} (order ${inv.po})`);
if (!inv.received) flags.push('no goods receipt yet');
if (v.bankChangedDaysAgo !== undefined && v.bankChangedDaysAgo < 30) flags.push(`bank details changed ${v.bankChangedDaysAgo === 1 ? 'yesterday' : `${v.bankChangedDaysAgo} days ago`} (was ${v.bankBefore}, now ${v.bank})`);
await sleep(250);
answer({ id, vendor: inv.vendor, vendorName: v.name, number: inv.number, amount: inv.amount, bank: v.bank, flags });
