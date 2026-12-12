(() => {
'use strict';

// The user's MCP servers as the page knows them (desktop/mcp.js keeps and runs them): the list with each server's state,
// and the tools of those that run, as schemas the agent is given beside its own (agent-tools.js).
const bridge = window.openghost?.mcp || null;
const PREFIX = 'mcp__';
const listeners = new Set();
let servers = [];
let schemas = [];
let tools = new Map();

function take(view) {
 servers = Array.isArray(view) ? view : [];
 tools = new Map();
 schemas = [];
 for (const server of servers) {
  for (const tool of server.tools || []) {
   tools.set(tool.name, { server: server.name, tool: tool.tool, title: tool.title || '' });
   schemas.push({
    type: 'function',
    function: { name: tool.name, description: `From the user's MCP server “${server.name}”. ${tool.description}`, parameters: tool.parameters },
   });
  }
 }
 for (const listener of listeners) listener();
}

const ready = bridge ? bridge.list().then(take, () => {}) : Promise.resolve();
bridge?.onChange(take);

window.Mcp = {
 available: !!bridge,
 ready,
 prefix: PREFIX,
 get servers() { return servers; },
 // The same list until the servers change, so that a request's tools can be compared with the last one's.
 get schemas() { return schemas; },
 is: name => typeof name === 'string' && name.startsWith(PREFIX),
 // The server and the tool behind the agent's name for it; a tool whose server has gone is read from the name itself.
 about(name) {
  const known = tools.get(name);
  if (known) return known;
  const [server = '', ...rest] = String(name).slice(PREFIX.length).split('__');
  return { server, tool: rest.join('__'), title: '' };
 },
 call: (id, name, args) => bridge ? bridge.call(id, name, args) : Promise.resolve('Error: MCP servers are only available in the desktop app'),
 cancel: id => bridge?.cancel(id),
 add: text => bridge ? bridge.add(text) : Promise.resolve(0),
 update: (id, patch) => bridge ? bridge.update(id, patch) : Promise.resolve(false),
 remove: id => bridge ? bridge.remove(id) : Promise.resolve(false),
 restart: id => bridge ? bridge.restart(id) : Promise.resolve(false),
 // Signing in to a server on the net happens in the user's browser; '' when it is done, else what went wrong.
 signIn: id => bridge ? bridge.signIn(id) : Promise.resolve('Signing in is only possible in the desktop app'),
 signOut: id => bridge ? bridge.signOut(id) : Promise.resolve(false),
 onChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
 },
};
})();
