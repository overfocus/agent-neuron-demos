// Dual control (threshold 2): the controller's and the CFO's answers arrive together. Both approved: pay. Anything
// else: quiet, and nothing is paid.
import { answer, input } from './io.mjs';
const { inputs = [] } = await input();
const words = inputs.map((v) => String(v).trim().split(' '));
const id = words[0]?.[1];
if (words.length === 2 && words.every(([w, i]) => w === 'approve' && i === id)) answer(`pay ${id}`);
else process.stderr.write(`${id}: not paid (${words.map((w) => w[0]).join(', ')})\n`);
