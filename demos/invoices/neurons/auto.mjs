// Clean and at most the auto limit: pay without a person. Anything else: quiet.
import { answer, data, input } from './io.mjs';
const m = await input();
if (m.amount <= data().autoLimit && m.flags.length === 0) answer(m);
