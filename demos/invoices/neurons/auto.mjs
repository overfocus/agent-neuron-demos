// Clean and at most the auto limit: pay without a person. Anything else: quiet.
import { auto } from '../rules.mjs';
import { answer, data, input } from './io.mjs';
const a = auto(await input(), data());
if (a !== undefined) answer(a);
