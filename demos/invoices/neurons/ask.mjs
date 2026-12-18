// The controller's ask: over the auto limit, or flagged, and at most the dual limit. Anything else: quiet.
import { answer, data, input, money } from './io.mjs';
const m = await input();
const { autoLimit, dualLimit } = data();
if (m.amount > dualLimit || (m.amount <= autoLimit && m.flags.length === 0)) process.exit(0);
answer({
  title: `${m.id}: pay ${money(m.amount)} to ${m.vendorName}?`,
  answerable_by: 'controller',
  notes: [
    `${m.vendorName} invoice ${m.number}, to ${m.bank}`,
    ...(m.flags.length ? m.flags.map((f) => `FLAG: ${f}`) : ['matched to the order and the goods receipt']),
    m.amount > autoLimit ? `over the ${money(autoLimit)} auto limit, so the controller decides` : 'flagged, so a person decides',
  ],
  options: [
    { id: 'pay', label: `Pay ${money(m.amount)}`, text: `pay ${m.id}` },
    { id: 'hold', label: 'Hold', text: `hold ${m.id}` },
  ],
});
