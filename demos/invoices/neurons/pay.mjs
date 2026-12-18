// Paying an invoice: an effect. The idempotency key is the vendor's own invoice number, claimed before anything is
// sent: a duplicate (the same invoice resent under a new id) finds the claim and returns the first payment's result.
// INV-108's connection drops after the money moved (exit 1 after the ledger write): the engine cannot know whether
// it was paid, and records unknown.
import fs from 'node:fs';
import { answer, input, invoice, keyOf, ledger, money, paid, sleep } from './io.mjs';
const v = await input();
let id;
if (typeof v === 'object') id = v.id;
else if (/^pay \S+$/.test(String(v).trim())) id = String(v).trim().split(' ')[1];
else process.exit(0); // "hold INV-x": nothing to pay
const inv = invoice(id);
const key = keyOf(inv);
try {
  fs.closeSync(fs.openSync(`${process.env.DEMO_DIR}/claim-${key.replace(/[^a-z0-9-]/gi, '_')}`, 'wx'));
} catch {
  for (let i = 0; i < 100; i++) {
    const first = paid().find((p) => p.key === key);
    if (first) {
      answer(`${id}: already paid as ${first.id} (${money(first.amount)}, invoice ${inv.number}): no second payment`);
      process.exit(0);
    }
    await sleep(100);
  }
  process.stderr.write(`${key} was claimed but never reached the ledger\n`);
  process.exit(1);
}
await sleep(400);
fs.appendFileSync(ledger(), `${JSON.stringify({ id, key, vendor: inv.vendor, amount: inv.amount, t: Date.now() })}\n`);
if (inv.crash) {
  process.stderr.write('connection to the bank dropped after the payment was sent\n');
  process.exit(1);
}
answer(`${id}: paid ${money(inv.amount)} for invoice ${inv.number}`);
