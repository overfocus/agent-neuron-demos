// Copy the engine built as WebAssembly (agent-neuron's page host, decision 0033) into demos/city/engine/, with the
// commit it was built from in engine/ENGINE. Build it first, in agent-neuron: npm run engine:page.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AGENT_NEURON } from '../lib/engine.mjs';

const dest = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../demos/city/engine');
const wasm = path.join(AGENT_NEURON, 'rust-engine/web/target/wasm32-unknown-unknown/release/agent_neuron_page.wasm');
if (!fs.existsSync(wasm)) throw new Error(`no ${wasm}: in agent-neuron, run npm run engine:page`);
const git = (...a) => execFileSync('git', ['-C', AGENT_NEURON, ...a], { encoding: 'utf8' }).trim();
const dirty = git('status', '--porcelain', '--', 'rust-engine') ? ' (with uncommitted changes)' : '';
fs.copyFileSync(wasm, path.join(dest, 'neuron.wasm'));
fs.copyFileSync(path.join(AGENT_NEURON, 'rust-engine/web/page.mjs'), path.join(dest, 'page.mjs'));
fs.writeFileSync(path.join(dest, 'ENGINE'), `agent-neuron ${git('rev-parse', '--short', 'HEAD')}${dirty}, ${git('log', '-1', '--format=%cs')}: rust-engine/web (the page host), built with npm run engine:page\n`);
console.log(`demos/city/engine: neuron.wasm (${fs.statSync(wasm).size.toLocaleString('en-US')} bytes) and page.mjs from agent-neuron ${git('rev-parse', '--short', 'HEAD')}${dirty}`);
