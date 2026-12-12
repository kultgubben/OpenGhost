'use strict';
// MCP servers (desktop/mcp.js, mcp.js, agent-tools.js): what the user may type to add one, the agent's names for a
// server's tools, a real server started over its input and output, one over HTTP answering plainly and as a stream of
// events, servers that fail, and how the agent's tools ask before a server's tool is used.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.join(__dirname, '..');
const Mcp = require(path.join(root, 'desktop', 'mcp.js'));
const results = [];
const check = (name, actual, expected) => results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const SERVER = path.join(__dirname, 'mcp-server.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const pick = (server, keys) => Object.fromEntries(keys.map(key => [key, server?.[key]]));

// What may be typed or pasted.
check('A command line is split as a shell splits it', Mcp.words('npx -y "@scope/server name" \'a b\' c\\ d ""'), ['npx', '-y', '@scope/server name', 'a b', 'c d', '']);
check('A command becomes a server named after its package', pick(Mcp.parse('npx -y @modelcontextprotocol/server-filesystem /tmp/x')[0], ['name', 'kind', 'command', 'args']),
 { name: 'filesystem', kind: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp/x'] });
check('An address becomes a server named after its site', pick(Mcp.parse('https://mcp.linear.app/mcp')[0], ['name', 'kind', 'url']), { name: 'linear', kind: 'http', url: 'https://mcp.linear.app/mcp' });
check('The JSON of other apps is read whole', Mcp.parse(JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['x'], env: { TOKEN: 'abc', N: 5 } }, web: { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer t' } }, off: { command: 'y', disabled: true } } }))
 .map(server => [server.name, server.kind, server.on, server.env || server.headers]), [['files', 'stdio', true, { TOKEN: 'abc', N: '5' }], ['web', 'http', true, { Authorization: 'Bearer t' }], ['off', 'stdio', false, {}]]);
check('One entry alone is read too', Mcp.parse('{"command":"uvx","args":["mcp-server-git"]}').map(server => [server.name, server.command]), [['git', 'uvx']]);
check('Nonsense makes no server', [Mcp.parse(''), Mcp.parse('{not json'), Mcp.parse('{"mcpServers":{"a":{}}}'), Mcp.parse('ftp://example.com')[0]?.kind], [[], [], [], 'stdio']);
check('Only http and https addresses are taken', Mcp.clean({ url: 'file:///etc/passwd' }), null);
check('Environment lines are read by name', Mcp.lines('TOKEN=a=b\nAuthorization: Bearer x\n\nbad line\n =no'), { TOKEN: 'a=b', Authorization: 'Bearer x' });

// The agent's names.
const taken = new Set();
check('A tool is named after its server', Mcp.toolName('linear', 'create issue!', taken), 'mcp__linear__create_issue');
check('The same name twice is told apart', Mcp.toolName('linear', 'create_issue', taken), 'mcp__linear__create_issue_2');
check('A name is never longer than models take', Mcp.toolName('server', 'x'.repeat(200)).length, 64);
check('A schema is always an object, without its dialect', [Mcp.schema({ $schema: 'x', type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }), Mcp.schema(null), Mcp.schema({ type: 'string' })],
 [{ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, { type: 'object', properties: {} }, { type: 'object', properties: {} }]);

// Answers.
check('Text is joined and pictures are named', Mcp.answer({ content: [{ type: 'text', text: 'a' }, { type: 'image', mimeType: 'image/png', data: 'x' }, { type: 'resource', resource: { uri: 'f', text: 'b' } }, { type: 'resource_link', name: 'n', uri: 'u' }] }), 'a\n[image: image/png, not shown]\nb\n[n: u]');
check('A failure says it is one', [Mcp.answer({ isError: true, content: [{ type: 'text', text: 'nope' }] }), Mcp.answer({ isError: true, content: [{ type: 'text', text: 'Error: nope' }] }), Mcp.answer({ isError: true })], ['Error: nope', 'Error: nope', 'Error: The tool failed and said nothing.']);
check('Nothing returned is said plainly, and structured content is shown', [Mcp.answer({}), Mcp.answer({ structuredContent: { a: 1 } })], ['Done. The tool returned nothing.', '{\n "a": 1\n}']);
check('A long answer is cut', Mcp.answer({ content: [{ type: 'text', text: 'x'.repeat(Mcp.LIMITS.text + 50) }] }).endsWith('[… 50 characters omitted …]'), true);

// An HTTP server as the app's fetch sees it: a session after the greeting, a plain answer or a stream of events.
function online({ stream = false, status = 200 } = {}) {
 const seen = [];
 const fetch = async (url, init) => {
  const headers = init.headers, message = init.body ? JSON.parse(init.body) : null;
  seen.push({ method: init.method, session: headers['Mcp-Session-Id'] || '', version: headers['MCP-Protocol-Version'] || '', auth: headers.Authorization || '', rpc: message?.method || '' });
  if (init.method === 'DELETE') return new Response(null, { status: 200 });
  if (status !== 200) return new Response('no', { status });
  if (message.id === undefined) return new Response(null, { status: 202 });
  let result;
  if (message.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'web', version: '1' } };
  else if (message.method === 'tools/list') result = { tools: [{ name: 'search', description: 'Finds things.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }] };
  else result = { content: [{ type: 'text', text: `found ${message.params.arguments.q}` }] };
  const answer = { jsonrpc: '2.0', id: message.id, result };
  const extra = message.method === 'initialize' ? { 'mcp-session-id': 'sess-1' } : {};
  if (!stream) return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json', ...extra } });
  // In pieces that break a line in two, with a notice before the answer.
  const text = `event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\r\n\r\n: a comment\n\nevent: message\ndata: ${JSON.stringify(answer)}\n\n`;
  const half = Math.floor(text.length / 2);
  const body = new ReadableStream({ start(control) { control.enqueue(new TextEncoder().encode(text.slice(0, half))); control.enqueue(new TextEncoder().encode(text.slice(half))); control.close(); } });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', ...extra } });
 };
 return { fetch, seen };
}

function host(kept, fetch = null) {
 const at = { kept, written: null, views: 0 };
 at.host = { read: () => at.kept, write: list => { at.written = plain(list); }, spawn, fetch, env: async () => ({ ...process.env, MCP_DIE: '' }), changed: () => { at.views++; } };
 return at;
}
const stateOf = core => core.view().map(server => [server.name, server.state, server.tools.map(tool => tool.name)]);

(async () => {
 // A real server, started here.
 const local = host([{ name: 'test', command: process.execPath, args: [SERVER, 'one', 'two'], env: { MCP_TOKEN: 'secret' } }, { name: 'asleep', command: process.execPath, args: [SERVER], on: false }]);
 const core = Mcp.create(local.host);
 await core.load();
 check('A server that is on starts and brings its tools, page after page', stateOf(core), [['test', 'ready', ['mcp__test__echo', 'mcp__test__env', 'mcp__test__fail', 'mcp__test__hang', 'mcp__test__pinged']], ['asleep', 'off', []]]);
 check('A tool is described with its title and a clean schema', pick(core.view()[0].tools[0], ['tool', 'title', 'description', 'parameters']), { tool: 'echo', title: 'Echo', description: 'Says the text back.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } });
 check('A tool answers', await core.call('c1', 'mcp__test__echo', { text: 'hi' }), 'echo: hi\n[image: image/png, not shown]');
 check('The server is given its arguments and its environment', await core.call('c2', 'mcp__test__env', {}), 'secret|one,two');
 check('A tool that fails says so to the agent', await core.call('c3', 'mcp__test__fail', {}), 'Error: the issue was not found');
 check('A tool that does not exist is an error, not a crash', await core.call('c4', 'mcp__test__nothing', {}), 'Error: this MCP tool is not available now. Its server is off or was removed.');
 const hanging = core.call('c5', 'mcp__test__hang', {});
 setTimeout(() => core.cancel('c5'), 50);
 check('A call can be stopped', await hanging, 'Error: Stopped');
 check('The server’s own ping was answered, and it was told of the stop', await core.call('c6', 'mcp__test__pinged', {}), '{\n "pong": true,\n "cancelled": 1\n}');

 // Changes from the settings page.
 check('Switching a server off takes its tools away', [core.update(core.view()[0].id, { on: false }), stateOf(core)[0]], [true, ['test', 'off', []]]);
 check('The list is kept as it changes', local.written.map(server => [server.name, server.on, server.env]), [['test', false, { MCP_TOKEN: 'secret' }], ['asleep', false, {}]]);
 check('A tool of a server that is off is not run', await core.call('c7', 'mcp__test__echo', { text: 'x' }), 'Error: this MCP tool is not available now. Its server is off or was removed.');
 core.update(core.view()[0].id, { on: true, name: 'my files!', secrets: 'MCP_TOKEN=new' });
 await core.restart(core.view()[0].id);
 check('A renamed server names its tools anew, with its new environment', [stateOf(core)[0][2][0], await core.call('c8', 'mcp__my_files__env', {})], ['mcp__my_files__echo', 'new|one,two']);
 check('Adding by a command line starts the server', [core.add(`"${process.execPath}" "${SERVER}"`), core.view().length, core.add('{nonsense')], [1, 3, 0]);
 await core.restart(core.view()[2].id);
 check('The added server is named and runs', [core.view()[2].name, core.view()[2].state, core.view()[2].tools.length], ['server', 'ready', 5]);
 check('Removing a server forgets it', [core.remove(core.view()[2].id), core.view().length, local.written.length], [true, 2, 2]);
 core.stop();

 // Servers that fail.
 const broken = host([{ name: 'gone', command: path.join(__dirname, 'no-such-program') }, { name: 'dies', command: process.execPath, args: [SERVER] }]);
 broken.host.env = async () => ({ ...process.env, MCP_DIE: '1' });
 const bad = Mcp.create(broken.host);
 await bad.load();
 check('A program that is not there is said to be missing', bad.view()[0].state === 'error' && /was not found on this computer/.test(bad.view()[0].error), true);
 check('A server that stops says its last words', [bad.view()[1].state, bad.view()[1].error], ['error', 'The server stopped: no token given']);
 check('Its tool is an error the agent can read', /^Error: /.test(await bad.call('c1', 'mcp__dies__echo', {})), true);
 bad.stop();

 // Over HTTP.
 for (const stream of [false, true]) {
  const web = online({ stream }), far = host([{ name: 'web', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer t' } }], web.fetch);
  const remote = Mcp.create(far.host);
  await remote.load();
  const how = stream ? 'as a stream of events' : 'plainly';
  check(`A server online answers ${how}`, [stateOf(remote), await remote.call('c1', 'mcp__web__search', { q: 'ghosts' })], [[['web', 'ready', ['mcp__web__search']]], 'found ghosts']);
  check(`It is sent its headers, then its session and version (${how})`, web.seen.map(item => [item.rpc, item.auth, item.session, item.version]),
   [['initialize', 'Bearer t', '', ''], ['notifications/initialized', 'Bearer t', 'sess-1', '2025-03-26'], ['tools/list', 'Bearer t', 'sess-1', '2025-03-26'], ['tools/call', 'Bearer t', 'sess-1', '2025-03-26']]);
  remote.stop();
  await new Promise(resolve => setTimeout(resolve, 10));
  check(`Its session is closed when the server is stopped (${how})`, web.seen.at(-1).method, 'DELETE');
 }
 const locked = Mcp.create(host([{ name: 'web', url: 'https://example.com/mcp' }], online({ status: 401 }).fetch).host);
 await locked.load();
 check('A server that wants a sign-in says where the token goes', [locked.view()[0].state, locked.view()[0].error], ['error', 'The server asks to sign in: add its token under Headers']);

 // The page: the agent is given the servers' tools beside its own, and asks before using one.
 const view = [{ id: 's1', name: 'linear', on: true, state: 'ready', tools: [{ name: 'mcp__linear__create_issue', tool: 'create_issue', title: 'Create issue', description: 'Makes an issue.', parameters: { type: 'object', properties: {} } }] }];
 const called = [];
 let change = null;
 const window = {
  openghost: {
   platform: 'darwin',
   tools: { run: async () => ({}), cancel() {} },
   mcp: { list: async () => view, onChange: fn => { change = fn; }, call: async (id, name, args) => { called.push([id, name, args]); return 'made'; }, cancel: id => called.push(['cancel', id]) },
  },
 };
 const context = { window, console, Promise, setTimeout, clearTimeout, URL, JSON, I18n: { t: (key, params) => params ? `${key}:${Object.values(params).join(',')}` : key } };
 context.document = {};
 vm.createContext(context);
 vm.runInContext(fs.readFileSync(path.join(root, 'mcp.js'), 'utf8'), context);
 vm.runInContext(fs.readFileSync(path.join(root, 'agent-tools.js'), 'utf8'), context);
 const Tools = window.AgentTools;
 const own = Tools.schemas.length;
 await window.Mcp.ready;
 const names = () => Tools.schemas.map(tool => tool.function.name);
 check('The agent’s tools grow by the servers’ tools', [Tools.schemas.length - own, names().at(-1), Tools.schemas.at(-1).function.description], [1, 'mcp__linear__create_issue', 'From the user\'s MCP server “linear”. Makes an issue.']);
 check('The list stays the same one until the servers change', Tools.schemas === Tools.schemas, true);
 check('A server’s tool asks in Ask and in Auto, not with full access', ['ask', 'auto', 'full'].map(mode => Tools.needsApproval('mcp__linear__create_issue', {}, { mode, cwd: '/p' })), [true, true, false]);
 check('“Always” allows that one tool', [JSON.parse(Tools.approvalRule('mcp__linear__create_issue', { title: 'a' }, { cwd: '/p' }).key), Tools.approvalRule('mcp__linear__create_issue', {}, { cwd: '/p' }).key === Tools.approvalRule('mcp__linear__delete_issue', {}, { cwd: '/p' }).key], [['mcp__linear__create_issue', ''], false]);
 check('The card names the tool and its server, and shows what it is given', pick(Tools.describe('mcp__linear__create_issue', { title: 'Bug' }, '/p'), ['kind', 'title', 'effect', 'code']), { kind: 'command', title: 'approve.mcp:Create issue,linear', effect: 'run', code: '{\n "title": "Bug"\n}' });
 check('A call goes to the server, not to the app’s own tools', [await Tools.run('mcp__linear__create_issue', { title: 'Bug' }, { id: 't1', cwd: '/p' }), plain(called)], ['made', [['t1', 'mcp__linear__create_issue', { title: 'Bug' }]]]);
 Tools.cancel('t1');
 check('Stopping a step stops the server’s call too', plain(called.at(-1)), ['cancel', 't1']);
 change([]);
 check('With the server gone its tools are gone', [Tools.schemas.length, plain(window.Mcp.about('mcp__linear__create_issue'))], [own, { server: 'linear', tool: 'create_issue', title: '' }]);

 const failed = results.filter(result => !result.pass);
 console.log(JSON.stringify({ count: results.length, passed: results.length - failed.length, results: failed }, null, 2));
 process.exit(failed.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
