// An issue tracker as a small MCP server on stdio, with one tool. Its issues are made up. A real tracker's MCP server
// can take its place in the network file, if its tool answers `{issues: [{title, size, priority, items}]}`.
import readline from 'node:readline';

const ISSUES = [
  { title: 'Bread of the week', size: 'S', priority: 2, items: ['Shows this week', 'Changes on Monday'] },
  { title: 'Map to the shop', size: 'S', priority: 1, items: ['Opens in a map app', 'Has the address as text'] },
  { title: 'Order by phone button', size: 'S', priority: 3, items: ['Dials on a phone', 'Shows the number elsewhere'] },
];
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
