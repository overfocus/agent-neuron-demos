// Dual control (threshold 2): the controller's and the CFO's answers arrive together. Both approved: pay. Anything
// else: quiet, and nothing is paid.
import { dual } from '../rules.mjs';
import { answer, input } from './io.mjs';
const { inputs = [] } = await input();
const a = dual(inputs);
if (a !== undefined) answer(a);
else process.stderr.write(`${String(inputs[0] ?? '').split(' ')[1]}: not paid (${inputs.map((w) => String(w).split(' ')[0]).join(', ')})\n`);
