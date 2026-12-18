// The vendor's remittance advice: only for a payment that was forwarded.
import { answer, input } from './io.mjs';
answer(`remittance sent: ${String(await input())}`);
