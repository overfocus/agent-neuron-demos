// An issue tracker as a small MCP server on stdio, with one tool. Its issues are made up. A real tracker's MCP server
// can take its place in the network file, if its tool answers `{issues: [{title, size, priority, items}]}`.
import readline from 'node:readline';
import { ISSUES } from '../programs.mjs';

const answers = {
  initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tracker', version: '0' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: [{ name: 'list_issues', description: 'The open issues.', inputSchema: { type: 'object', properties: {} } }] }),
  'tools/call': () => ({ content: [{ type: 'text', text: `${ISSUES.length} issues` }], structuredContent: { issues: ISSUES } }),
};
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return; // a notification
  if (!answers[m.method]) return send({ id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
  send({ id: m.id, result: answers[m.method](m.params ?? {}) });
}).on('close', () => process.exit(0));
