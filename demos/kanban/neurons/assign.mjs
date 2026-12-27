// Gives a card to a worker without naming one: with no `to`, the network's ground draws the worker (SPEC 4.5).
// A stopped card goes to all of them, under the same key: whoever had it is cut, and the message itself asks for nothing.
import { serve } from './serve.mjs';

serve(({ payload }, reply) => reply({ payload, replaces: payload.card.id, ...(payload.stopped && { to: ['dev'] }) }));
