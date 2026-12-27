// The checks of one card: sends every item out, and is called once more when they have all ended (`gather`, SPEC 5.5).
import { split } from '../programs.mjs';
import { serve } from './serve.mjs';

serve(({ payload, inputs }, reply) => reply(split(payload, inputs).reply));
