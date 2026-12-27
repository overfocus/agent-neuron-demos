// The same writer, with a real model behind it: Claude, through Claude Code as you are signed in. It has the same one
// tool as writer.mjs, so it takes its place by changing one entry in the network file. Every call costs money.
//
//   node claude-writer.mjs --as noir --model haiku
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const arg = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1];
const { about, job } = JSON.parse(fs.readFileSync(new URL(`personalities/${arg('as')}.json`, import.meta.url), 'utf8'));
const SYSTEM = `You are one of several writers of a choose-your-own-adventure. ${about}
You are given the story so far, a passage to a line. Write what happens next: one passage of 25 to 50 words, in the second person and the present tense. It must follow from the last passage, keep to what the story has already said, and end where the reader would want to know more. Offer no choices yourself. The other writers answer at the same moment and you cannot see them, so each of you has a job of your own. Yours: ${job} If the last passage asks the reader to do something, the others will think of doing just that: find your own way on from it. The label is the action that leads into your passage, 2 to 6 words, as a reader would choose it.`;
const PASSAGE = { type: 'object', properties: { label: { type: 'string' }, text: { type: 'string' } }, required: ['label', 'text'], additionalProperties: false };
// An empty folder, no tools, none of your settings: the model sees the story and nothing of yours.
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'story-'));

const running = new Map(); // request id -> its process, so that going back stops the model too
function write(id, story) {
  return new Promise((done, fail) => {
    const child = spawn('claude', ['-p', '--model', arg('model'), '--system-prompt', SYSTEM, '--json-schema', JSON.stringify(PASSAGE), '--output-format', 'json', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--safe-mode', '--no-session-persistence'], { cwd });
    running.set(id, child);
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', fail);
    child.on('close', () => {
      running.delete(id);
      try {
        const r = JSON.parse(out);
        if (r.is_error || !r.structured_output) throw new Error(String(r.result ?? r.subtype).slice(0, 300));
        done({ ...r.structured_output, usd: r.total_cost_usd, model: arg('model') });
      } catch (e) {
        fail(new Error(`claude: ${e.message} ${err.slice(0, 300)}`));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(story.join('\n'));
  });
}

const TOOL = { name: 'continue', description: `Continue the story with one short passage. ${about}`, inputSchema: { type: 'object', properties: { story: { type: 'array', items: { type: 'string' } } }, required: ['story'] } };
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'notifications/cancelled') return running.get(params.requestId)?.kill();
  if (id === undefined) return; // another notification
  if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: arg('as'), version: '0' } } });
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: [TOOL] } });
  if (method !== 'tools/call') return send({ id, error: { code: -32601, message: `no method ${method}` } });
  try {
    const passage = await write(id, params.arguments.story);
    send({ id, result: { content: [{ type: 'text', text: passage.text }], structuredContent: passage } });
  } catch (e) {
    send({ id, result: { isError: true, content: [{ type: 'text', text: e.message }] } });
  }
}).on('close', () => {
  for (const child of running.values()) child.kill();
  fs.rmSync(cwd, { recursive: true, force: true });
  process.exit(0);
});
