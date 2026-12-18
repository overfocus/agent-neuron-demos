import fs from 'node:fs';
export async function input() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  return JSON.parse(raw);
}
export const answer = (v) => process.stdout.write(JSON.stringify(v));
export const data = () => JSON.parse(fs.readFileSync(process.env.INVOICE_DATA, 'utf8'));
export const invoice = (id) => data().invoices.find((x) => x.id === id);
/** The idempotency key: the vendor's own invoice number, so a resent invoice under a new id of ours is the same payment. */
export const keyOf = (inv) => `${inv.vendor}:${inv.number}`;
export const ledger = () => `${process.env.DEMO_DIR}/paid.jsonl`;
export const paid = () => (fs.existsSync(ledger()) ? fs.readFileSync(ledger(), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const money = (n) => n.toLocaleString('en-US');
