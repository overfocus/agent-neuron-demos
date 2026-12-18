// The controller's ask: over the auto limit, or flagged, and at most the dual limit. Anything else: quiet.
import { ask } from '../rules.mjs';
import { answer, data, input } from './io.mjs';
const a = ask(await input(), data());
if (a !== undefined) answer(a);
