// Gives a card to a worker without naming one: with no `to`, the network's ground draws the worker (SPEC 4.5).
import { assign } from '../programs.mjs';
import { serve } from './serve.mjs';

serve(({ payload }, reply) => reply(assign(payload).reply));
