// Over the dual limit: one ask that goes to the controller and to the CFO, each on their own item. Below it: quiet.
import { askDual } from '../rules.mjs';
import { answer, data, input } from './io.mjs';
const a = askDual(await input(), data());
if (a !== undefined) answer(a);
