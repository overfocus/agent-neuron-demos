// A writer: a small MCP server on stdio with one tool, `continue`. It is given the story so far and answers the next
// passage and a short label for it. This one is scripted: it reads its passages from its personality's file.
//
//   node writer.mjs --as noir [--slow <ms>] [--hang-after <n>]
//
// Any MCP server with this tool can take its place in the network file. It is what an `mcp-neuron` calls.
import fs from 'node:fs';
import readline from 'node:readline';

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? dflt : process.argv[i + 1]; };
const { about, passages } = JSON.parse(fs.readFileSync(new URL(`personalities/${arg('as')}.json`, import.meta.url), 'utf8'));
const slow = Number(arg('slow', 0)), hangAfter = Number(arg('hang-after', Infinity));

/** The next passage: the first of this writer's that the story does not have, from a place the last passage picks. */
function next(story) {
  const from = [...story.at(-1)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % passages.length;
  const turned = [...passages.slice(from), ...passages.slice(0, from)];
  return turned.find((p) => !story.includes(p.text)) ?? turned[0];
}

const TOOL = {
  name: 'continue',
  description: `Continue the story with one short passage. ${about}`,
  inputSchema: { type: 'object', properties: { story: { type: 'array', items: { type: 'string' } } }, required: ['story'] },
};
let calls = 0;
const answers = {
  initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: arg('as'), version: '0' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: [TOOL] }),
  'tools/call': async (p) => {
    calls += 1;
    if (calls > hangAfter) return new Promise(() => {}); // it never answers: what a stuck model looks like
    await new Promise((r) => setTimeout(r, slow));
    const passage = next(p.arguments.story);
    return { content: [{ type: 'text', text: passage.text }], structuredContent: passage };
  },
};
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return; // a notification
  if (!answers[m.method]) return send({ id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
  send({ id: m.id, result: await answers[m.method](m.params ?? {}) });
}).on('close', () => process.exit(0));
