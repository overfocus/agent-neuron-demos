// The tracker's list, as one item per issue (`each`): the board gets a signal for every card.
import fs from 'node:fs';
import { unpack } from '../programs.mjs';

console.log(JSON.stringify(unpack(JSON.parse(fs.readFileSync(0, 'utf8')))));
