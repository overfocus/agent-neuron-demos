import fs from 'node:fs';
export async function input() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  return JSON.parse(raw);
}
export const answer = (v) => process.stdout.write(JSON.stringify(v));
export const data = () => JSON.parse(fs.readFileSync(process.env.AML_DATA, 'utf8'));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const money = (n) => n.toLocaleString('en-US');
/** One line about a transaction, for a case. */
export function line(id, t) {
  const to = t.to ? ` to ${t.to.name} (${t.to.country}${t.to.new ? ', new' : ''})` : '';
  const n = t.count ? ` x${t.count}` : '';
  return `${id}: ${t.kind}${n}, ${money(t.amount)}${to}${t.eachUnder ? `, each under ${money(t.eachUnder)}, over ${t.days} days` : ''}`;
}
