// Checks one item, scripted.
import { check } from '../programs.mjs';
import { later, serve } from './serve.mjs';

serve(({ payload }, reply) => later(check(payload), reply), { maxInflight: 24 });
