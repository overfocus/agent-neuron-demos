// Two flags or more: the analyst's case, with every check's note and every transaction. Fewer: quiet.
import { answer, data, input, line } from './io.mjs';
const c = await input();
if (c.hits < 2) process.exit(0);
const d = data();
answer({
  title: `${c.customer} (${d.customers[c.customer].business}): ${c.hits} of 3 checks flag it`,
  answerable_by: 'analyst',
  notes: [
    ...c.results.map((r) => `${r.hit ? 'FLAG' : 'ok'} ${r.check}: ${r.note}`),
    ...c.txns.map((id) => line(id, d.transactions[id])),
    'Filing is sent to the regulator and cannot be taken back. Newer activity for this customer replaces this case.',
  ],
  options: [
    { id: 'file', label: 'File a report', text: `file ${c.customer} (${c.txns.join(', ')})` },
    { id: 'close', label: 'Close: explained', text: `close ${c.customer}` },
  ],
});
