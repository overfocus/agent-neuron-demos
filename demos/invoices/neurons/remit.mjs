// The vendor's remittance advice: only for a payment that was forwarded.
import { remitLine } from '../rules.mjs';
import { answer, input } from './io.mjs';
answer(remitLine(await input()));
