// Reconciling an unknown: read the ledger by the idempotency key and say what happened.
import { lookupLine } from '../rules.mjs';
import { answer, input, invoice, paid } from './io.mjs';
const { id } = await input();
answer(lookupLine(id, invoice(id), paid()));
