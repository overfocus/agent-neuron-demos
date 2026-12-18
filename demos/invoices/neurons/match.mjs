// The match agent (canned): the invoice against its purchase order and goods receipt (the three-way match) and
// against the vendor master's bank record. It proposes the payment, with a flag for anything a person must see.
// The logic is ../rules.mjs, shared with the live page.
import { match } from '../rules.mjs';
import { answer, data, input, sleep } from './io.mjs';
const { id } = await input();
const m = match(id, data());
await sleep(250);
answer(m);
