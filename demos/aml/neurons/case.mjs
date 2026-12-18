// The case (threshold 3): all three checks' results arrive together. It counts the flags; open and clear decide.
import { answer, input } from './io.mjs';
const { inputs = [] } = await input();
const results = inputs.map((r) => ({ check: r.check, hit: r.hit, note: r.note }));
answer({ customer: inputs[0].customer, txns: inputs[0].txns, results, hits: results.filter((r) => r.hit).length });
