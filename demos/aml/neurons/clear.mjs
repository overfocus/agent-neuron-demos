// Fewer than two flags: cleared, and the record kept (what each check said). Two or more: quiet.
import fs from 'node:fs';
import { answer, input } from './io.mjs';
const c = await input();
if (c.hits >= 2) process.exit(0);
const why = c.results.map((r) => `${r.check}: ${r.hit ? 'FLAG ' : ''}${r.note}`).join('; ');
fs.appendFileSync(`${process.env.DEMO_DIR}/cleared.jsonl`, `${JSON.stringify({ customer: c.customer, txns: c.txns, hits: c.hits, why })}\n`);
answer(`cleared ${c.customer} (${c.hits} of 3): ${why}`);
