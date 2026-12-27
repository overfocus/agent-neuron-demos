// The board: the neuron that owns the cards (its rules are in ../board.mjs).
//
//   node neurons/board.mjs --doing 3
//
// The cards are kept in the file KANBAN_BOARD names, so a board can be closed and opened again.
import fs from 'node:fs';
import { createBoard } from '../board.mjs';
import { serve } from './serve.mjs';

const FILE = process.env.KANBAN_BOARD;
const state = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { next: 1, cards: {} };
const save = () => { fs.writeFileSync(`${FILE}.new`, JSON.stringify(state, null, 2)); fs.renameSync(`${FILE}.new`, FILE); };

const board = createBoard({ doing: Number(process.argv[process.argv.indexOf('--doing') + 1]), state, now: Date.now });
serve(({ payload }, reply) => { board(payload, reply); save(); }, { maxInflight: 100_000 });
save();
