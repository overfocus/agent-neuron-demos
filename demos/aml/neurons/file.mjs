// Files the suspicious activity report: an effect (never cut; a crash would be unknown). "close ..." files nothing.
import fs from 'node:fs';
import { answer, input, sleep } from './io.mjs';
const t = String(await input()).trim();
if (!t.startsWith('file ')) process.exit(0);
await sleep(300);
fs.appendFileSync(`${process.env.DEMO_DIR}/reports.log`, `${t.slice(5)}\n`);
answer(`report filed: ${t.slice(5)}`);
