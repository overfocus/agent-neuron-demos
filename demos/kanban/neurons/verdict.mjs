// Two reviewers agree: `node neurons/verdict.mjs pass|fail`.
import fs from 'node:fs';
import { verdict } from '../programs.mjs';

console.log(JSON.stringify(verdict(process.argv[2], JSON.parse(fs.readFileSync(0, 'utf8')).inputs)));
