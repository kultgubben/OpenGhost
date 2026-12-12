'use strict';
// A small MCP server over its input and output, for tests/mcp.cjs: two tools, one of which fails, one that never
// answers, and a ping of its own to see that the app answers it. MCP_DIE makes it stop right away.
if (process.env.MCP_DIE) { console.error('no token given'); process.exit(3); }
const say = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const TOOLS = [
 { name: 'echo', title: 'Echo', description: 'Says the text back.', inputSchema: { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
 { name: 'env', description: 'Says what MCP_TOKEN holds.', inputSchema: { type: 'object' } },
 { name: 'fail', description: 'Always fails.' },
 { name: 'hang', description: 'Never answers.' },
 { name: 'pinged', description: 'Whether the app answered a ping.' },
];
let pong = false, cancelled = 0;
console.log('a line that is not a message');
let rest = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
 rest += chunk;
 for (let at; (at = rest.indexOf('\n')) >= 0;) {
  const line = rest.slice(0, at);
  rest = rest.slice(at + 1);
  if (line.trim()) take(JSON.parse(line));
 }
});
process.stdin.on('end', () => process.exit(0));

function take(message) {
 const { id, method, params } = message;
 if (id === 'p1' && message.result) { pong = true; return; }
 if (method === 'notifications/cancelled') { cancelled++; return; }
 if (method === 'initialize') {
  say({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } } });
  say({ jsonrpc: '2.0', id: 'p1', method: 'ping' });
 } else if (method === 'tools/list') {
  // Two pages, to see that the app asks for the second.
  if (!params?.cursor) say({ jsonrpc: '2.0', id, result: { tools: TOOLS.slice(0, 2), nextCursor: 'more' } });
  else say({ jsonrpc: '2.0', id, result: { tools: TOOLS.slice(2) } });
 } else if (method === 'tools/call') {
  const { name, arguments: args } = params;
  if (name === 'echo') say({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `echo: ${args.text}` }, { type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', mimeType: 'image/png' }] } });
  else if (name === 'env') say({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `${process.env.MCP_TOKEN || ''}|${process.argv.slice(2).join(',')}` }] } });
  else if (name === 'fail') say({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'the issue was not found' }] } });
  else if (name === 'pinged') say({ jsonrpc: '2.0', id, result: { structuredContent: { pong, cancelled } } });
  else if (name !== 'hang') say({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } });
 } else if (id !== undefined) say({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
}
