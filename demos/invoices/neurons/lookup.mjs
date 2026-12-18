// Reconciling an unknown: read the ledger by the idempotency key and say what happened.
import { answer, input, invoice, keyOf, money, paid } from './io.mjs';
const { id } = await input();
const inv = invoice(id);
const p = paid().find((x) => x.key === keyOf(inv));
answer(p ? `${id} WAS paid (${money(p.amount)}, invoice ${inv.number}): the crash came after the money moved. Do not pay again.` : `${id} was not paid: safe to pay.`);
