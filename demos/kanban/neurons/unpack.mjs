// The tracker's list, as one item per issue (`each`): the board gets a signal for every card.
import fs from 'node:fs';

const { result } = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify(result.issues.map((add) => ({ add }))));
