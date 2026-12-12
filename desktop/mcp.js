'use strict';

// MCP servers the user has added (Settings → MCP): each gives the agent tools of its own. A server is a program started
// here and spoken to over its input and output, or an address spoken to over HTTP. The list is kept encrypted like the
// API keys, since a server's environment and headers hold tokens. The agent sees a server's tool as
// mcp__<server>__<tool>, and every call of one asks the user first unless the chat has full access (agent-tools.js).
// Not here: signing in to a server through OAuth, and a server's resources, prompts and requests to the model.
const fs = require('node:fs');
const path = require('node:path');

const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'OpenGhost', version: '1' };
// servers: how many are kept; tools: how many of one server the agent is given; name: a tool's name as models take it;
// about: a tool's description; text: an answer's length; start and call: how long a server has, in milliseconds.
const LIMITS = { servers: 20, tools: 100, name: 64, about: 2000, text: 40000, start: 30000, call: 120000, pages: 20 };
const PREFIX = 'mcp__';

const slug = text => String(text || '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
const pairs = value => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
 .filter(([key, item]) => key && typeof key === 'string' && ['string', 'number', 'boolean'].includes(typeof item)).map(([key, item]) => [key, String(item)]));

// A command line as a shell splits it: spaces part the words, quotes keep them together, a backslash keeps the next sign.
function words(line) {
 const out = [];
 let word = '', quote = '', open = false;
 const text = String(line || '');
 for (let i = 0; i < text.length; i++) {
  const sign = text[i];
  if (quote) {
   if (sign === quote) quote = '';
   else if (sign === '\\' && quote === '"' && /["\\$`]/.test(text[i + 1] || '')) word += text[++i];
   else word += sign;
  } else if (sign === '"' || sign === '\'') { quote = sign; open = true; }
  else if (sign === '\\' && i + 1 < text.length && process.platform !== 'win32') { word += text[++i]; open = true; }
  else if (/\s/.test(sign)) { if (word || open) out.push(word); word = ''; open = false; }
  else word += sign;
 }
 if (word || open) out.push(word);
 return out;
}

// One server as it is kept, or null when it names nothing to start or to reach.
function clean(given, id = '') {
 if (!given || typeof given !== 'object') return null;
 const name = slug(given.name).slice(0, 24);
 const on = given.on !== false && given.disabled !== true;
 const url = typeof given.url === 'string' ? given.url.trim() : '';
 if (url) {
  let at;
  try { at = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(at.protocol)) return null;
  return { id: String(given.id || id), name: name || slug(at.hostname.replace(/^(www|mcp|api)\./, '').split('.')[0]).slice(0, 24) || 'server', on, kind: 'http', url: at.href, headers: pairs(given.headers) };
 }
 const line = typeof given.command === 'string' ? given.command.trim() : '';
 if (!line) return null;
 const args = Array.isArray(given.args) ? given.args.filter(arg => ['string', 'number'].includes(typeof arg)).map(String) : [];
 const guess = () => {
  const named = args.find(arg => !arg.startsWith('-')) || line;
  const file = named.split(/[\\/]/).pop().replace(/\.(js|mjs|cjs|py|exe)$/, '');
  return slug(file.replace(/^(mcp-)?(server-)?/, '').replace(/(-mcp)?(-server)?$/, '') || file).slice(0, 24);
 };
 return { id: String(given.id || id), name: name || guess() || 'server', on, kind: 'stdio', command: line, args, env: pairs(given.env) };
}

// What the user typed or pasted into "Add a server": an address, a command line, or the JSON other apps keep their
// servers in ({ "mcpServers": { name: { command, args, env } | { url, headers } } }, or one such entry alone).
function parse(text) {
 const raw = String(text || '').trim();
 if (!raw) return [];
 if (raw.startsWith('{')) {
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  const set = data.mcpServers || data.servers || (data.command || data.url ? { '': data } : data);
  if (!set || typeof set !== 'object') return [];
  return Object.entries(set).map(([name, entry]) => clean({ ...(entry && typeof entry === 'object' ? entry : {}), name: entry?.name || name })).filter(Boolean);
 }
 if (/^https?:\/\/\S+$/i.test(raw)) return [clean({ url: raw })].filter(Boolean);
 const [command, ...args] = words(raw);
 return [clean({ command, args })].filter(Boolean);
}

// Environment or headers as the settings page shows them: NAME=value, one to a line.
function lines(text) {
 const out = {};
 for (const line of String(text || '').split('\n')) {
  const at = line.search(/[=:]/);
  if (at > 0 && line.slice(0, at).trim()) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
 }
 return out;
}

// The agent's name for a server's tool: the letters every model takes, the two names told apart, no longer than allowed.
function toolName(server, tool, taken = new Set()) {
 const head = `${PREFIX}${slug(server) || 'server'}__`;
 const base = (head + (slug(tool) || 'tool')).slice(0, LIMITS.name);
 let name = base;
 for (let n = 2; taken.has(name); n++) name = `${base.slice(0, LIMITS.name - String(n).length - 1)}_${n}`;
 taken.add(name);
 return name;
}

// A tool's input as models take it: always an object, without the key that names the JSON Schema dialect.
function schema(given) {
 const { $schema, ...rest } = given && typeof given === 'object' && !Array.isArray(given) ? given : {};
 return { ...rest, type: 'object', properties: rest.properties && typeof rest.properties === 'object' ? rest.properties : {} };
}

// What a tool answered, as text for the agent. Pictures and sounds are named, not carried.
function answer(result) {
 const parts = [];
 for (const item of Array.isArray(result?.content) ? result.content : []) {
  if (item?.type === 'text') parts.push(String(item.text ?? ''));
  else if (item?.type === 'image' || item?.type === 'audio') parts.push(`[${item.type}${item.mimeType ? `: ${item.mimeType}` : ''}, not shown]`);
  else if (item?.type === 'resource') parts.push(typeof item.resource?.text === 'string' ? item.resource.text : `[resource: ${item.resource?.uri || ''}]`);
  else if (item?.type === 'resource_link') parts.push(`[${item.name || 'resource'}: ${item.uri || ''}]`);
 }
 let text = parts.join('\n').trim();
 if (!text && result?.structuredContent !== undefined) text = JSON.stringify(result.structuredContent, null, 1);
 if (!text) text = result?.isError ? 'The tool failed and said nothing.' : 'Done. The tool returned nothing.';
 if (text.length > LIMITS.text) text = `${text.slice(0, LIMITS.text)}\n\n[… ${text.length - LIMITS.text} characters omitted …]`;
 return result?.isError && !/^error\b/i.test(text) ? `Error: ${text}` : text;
}

const failure = error => new Error(typeof error?.message === 'string' ? error.message : 'The server refused the request');

// The requests of one server by their numbers, whichever way they travel. `send(message)` puts one on its way.
class Wire {
 constructor() {
  this.next = 1;
  this.waiting = new Map();
  this.closed = null;
 }

 request(method, params, { timeout = LIMITS.call, signal = null } = {}) {
  if (this.closed) return Promise.reject(this.closed);
  const id = this.next++;
  return new Promise((resolve, reject) => {
   const end = (fn, value) => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    this.waiting.delete(id);
    fn(value);
   };
   const stop = () => {
    Promise.resolve(this.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'Stopped by the user' } })).catch(() => {});
    end(reject, new Error('Stopped'));
   };
   const timer = setTimeout(() => {
    Promise.resolve(this.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'Took too long' } })).catch(() => {});
    end(reject, new Error(`The server did not answer in ${Math.round(timeout / 1000)} seconds`));
   }, timeout);
   this.waiting.set(id, { resolve: value => end(resolve, value), reject: error => end(reject, error) });
   if (signal?.aborted) { stop(); return; }
   signal?.addEventListener('abort', stop, { once: true });
   Promise.resolve(this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })).catch(error => this.waiting.get(id)?.reject(error));
  });
 }

 notify(method, params) {
  return Promise.resolve(this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })).catch(() => {});
 }

 // A message from the server: an answer to one of ours, or a request of its own. It may ask whether we are here; it is
 // told no to everything else, since nothing else was offered to it.
 take(message) {
  if (!message || typeof message !== 'object') return;
  if (message.method) {
   if (message.id === undefined || message.id === null) return;
   const reply = message.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported' } };
   Promise.resolve(this.send({ jsonrpc: '2.0', id: message.id, ...reply })).catch(() => {});
   return;
  }
  const waiting = this.waiting.get(message.id);
  if (!waiting) return;
  if (message.error) waiting.reject(failure(message.error));
  else waiting.resolve(message.result);
 }

 fail(error) {
  this.closed ||= error;
  for (const waiting of [...this.waiting.values()]) waiting.reject(error);
 }
}

// A program on this computer: one JSON message to a line, in and out.
class Stdio extends Wire {
 constructor(server, { spawn, env, onClose }) {
  super();
  this.errors = '';
  const windows = process.platform === 'win32';
  // On Windows npx and its like are scripts, which only the shell starts.
  const quoted = arg => /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
  this.child = windows
   ? spawn([server.command, ...server.args].map(quoted).join(' '), [], { env: { ...env, ...server.env }, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
   : spawn(server.command, server.args, { env: { ...env, ...server.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let rest = '';
  this.child.stdout.setEncoding('utf8');
  this.child.stdout.on('data', chunk => {
   rest += chunk;
   for (let at; (at = rest.indexOf('\n')) >= 0;) {
    const line = rest.slice(0, at).trim();
    rest = rest.slice(at + 1);
    if (!line.startsWith('{')) continue;
    try { this.take(JSON.parse(line)); } catch {}
   }
  });
  this.child.stderr.setEncoding('utf8');
  this.child.stderr.on('data', chunk => { this.errors = (this.errors + chunk).slice(-2000); });
  this.child.stdin.on('error', () => {});
  const ended = error => {
   if (this.closed) return;
   this.fail(error);
   onClose?.(error);
  };
  this.child.once('error', error => ended(new Error(error.code === 'ENOENT' ? `“${server.command}” was not found on this computer` : error.message)));
  this.child.once('exit', code => {
   const last = this.errors.trim().split('\n').filter(Boolean).pop();
   ended(new Error(last ? `The server stopped: ${last.slice(0, 300)}` : `The server stopped${code ? ` with code ${code}` : ''}`));
  });
 }

 async send(message) {
  if (this.closed) throw this.closed;
  this.child.stdin.write(`${JSON.stringify(message)}\n`);
 }

 close() {
  this.closed ||= new Error('Closed');
  this.fail(this.closed);
  try { this.child.stdin.end(); } catch {}
  const child = this.child;
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000);
  timer.unref?.();
  child.once('exit', () => clearTimeout(timer));
  try { child.kill(); } catch {}
 }
}

// An address (Streamable HTTP): each message is posted, and the answer comes back at once or as a stream of events.
class Http extends Wire {
 constructor(server, { fetch }) {
  super();
  this.server = server;
  this.fetch = fetch;
  this.session = '';
  this.version = '';
  this.stops = new Set();
 }

 async send(message) {
  if (this.closed) throw this.closed;
  const stop = new AbortController();
  this.stops.add(stop);
  try {
   const response = await this.fetch(this.server.url, {
    method: 'POST',
    headers: {
     ...this.server.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
     ...(this.session ? { 'Mcp-Session-Id': this.session } : {}), ...(this.version ? { 'MCP-Protocol-Version': this.version } : {}),
    },
    body: JSON.stringify(message),
    signal: stop.signal,
   });
   const session = response.headers.get('mcp-session-id');
   if (session) this.session = session;
   if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const why = response.status === 401 || response.status === 403 ? 'The server asks to sign in: add its token under Headers'
     : response.status === 404 ? 'There is no MCP server at this address' : `The server answered ${response.status}`;
    throw new Error(why);
   }
   const kind = response.headers.get('content-type') || '';
   if (kind.includes('text/event-stream')) await this.events(response);
   else if (kind.includes('json')) {
    const data = await response.json();
    for (const item of Array.isArray(data) ? data : [data]) this.take(item);
   } else await response.body?.cancel().catch(() => {});
  } finally {
   this.stops.delete(stop);
  }
 }

 async events(response) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of response.body) {
   rest += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, '\n');
   for (let at; (at = rest.indexOf('\n\n')) >= 0;) {
    const event = rest.slice(0, at);
    rest = rest.slice(at + 2);
    const data = event.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) continue;
    try { this.take(JSON.parse(data)); } catch {}
   }
  }
 }

 close() {
  this.closed ||= new Error('Closed');
  this.fail(this.closed);
  for (const stop of this.stops) stop.abort();
  if (this.session) {
   Promise.resolve(this.fetch(this.server.url, { method: 'DELETE', headers: { ...this.server.headers, 'Mcp-Session-Id': this.session } })).then(response => response.body?.cancel(), () => {}).catch(() => {});
  }
 }
}

// Says hello to a server and asks what tools it has.
async function greet(wire) {
 const hello = await wire.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT }, { timeout: LIMITS.start });
 if (wire instanceof Http) wire.version = typeof hello?.protocolVersion === 'string' ? hello.protocolVersion : PROTOCOL;
 await wire.notify('notifications/initialized');
 if (!hello?.capabilities?.tools) return [];
 const tools = [];
 let cursor;
 for (let page = 0; page < LIMITS.pages && tools.length < LIMITS.tools; page++) {
  const got = await wire.request('tools/list', cursor ? { cursor } : {}, { timeout: LIMITS.start });
  for (const tool of Array.isArray(got?.tools) ? got.tools : []) if (tool && typeof tool.name === 'string' && tool.name) tools.push(tool);
  cursor = got?.nextCursor;
  if (!cursor) break;
 }
 return tools.slice(0, LIMITS.tools);
}

// host: { read() (the kept list), write(list), spawn, fetch, env() (a promise of the environment programs start in),
// changed(view), log(text) }.
function create(host) {
 let servers = [];
 const live = new Map(); // id → { state: 'starting' | 'ready' | 'error', error, wire, tools, ready (a promise) }
 const calls = new Map();
 let names = new Map(); // the agent's name of a tool → { id, tool }
 const log = host.log || (() => {});

 function view() {
  const taken = new Set(), next = new Map();
  const list = servers.map(server => {
   const at = live.get(server.id);
   const tools = server.on && at?.state === 'ready' ? at.tools.map(tool => {
    const name = toolName(server.name, tool.name, taken);
    next.set(name, { id: server.id, tool: tool.name });
    const title = typeof tool.title === 'string' && tool.title ? tool.title : typeof tool.annotations?.title === 'string' ? tool.annotations.title : '';
    return { name, tool: tool.name, title, description: String(tool.description || title || tool.name).slice(0, LIMITS.about), parameters: schema(tool.inputSchema) };
   }) : [];
   return { ...server, state: !server.on ? 'off' : at?.state || 'starting', error: at?.state === 'error' ? at.error : '', tools };
  });
  names = next;
  return list;
 }
 const tell = () => host.changed?.(view());

 function stop(id) {
  const at = live.get(id);
  live.delete(id);
  at?.wire?.close();
 }

 function start(server) {
  stop(server.id);
  if (!server.on) return Promise.resolve();
  const at = { state: 'starting', error: '', wire: null, tools: [], ready: null };
  live.set(server.id, at);
  const mine = () => live.get(server.id) === at;
  const broke = error => {
   if (!mine()) return;
   at.state = 'error';
   at.error = error.message;
   at.wire?.close();
   log(`MCP: ${server.name}: ${error.message}`);
   tell();
  };
  at.ready = (async () => {
   try {
    at.wire = server.kind === 'http' ? new Http(server, { fetch: host.fetch }) : new Stdio(server, { spawn: host.spawn, env: await host.env(), onClose: broke });
    if (!mine()) { at.wire.close(); return; }
    const tools = await greet(at.wire);
    if (!mine()) return;
    at.tools = tools;
    at.state = 'ready';
    tell();
   } catch (error) {
    broke(error);
   }
  })();
  return at.ready;
 }

 function keep() {
  host.write(servers);
  tell();
 }

 const core = {
  view,
  // Reads the kept list and starts every server that is on.
  load() {
   const taken = new Set();
   servers = (Array.isArray(host.read()) ? host.read() : []).map((item, i) => clean(item, `s${i}`)).filter(Boolean).slice(0, LIMITS.servers);
   for (const server of servers) server.name = unique(server.name, taken);
   return Promise.all(servers.map(start));
  },
  // Adds what the user typed or pasted; returns how many servers that made.
  add(text) {
   const found = parse(text), taken = new Set(servers.map(server => server.name));
   const fresh = [];
   for (const server of found) {
    if (servers.length >= LIMITS.servers) break;
    server.id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    server.name = unique(server.name, taken);
    servers.push(server);
    fresh.push(server);
   }
   if (fresh.length) keep();
   for (const server of fresh) start(server);
   return fresh.length;
  },
  // Changes one server: its name, whether it is on, what it starts or where it is, its environment or headers.
  update(id, patch) {
   const at = servers.findIndex(server => server.id === id);
   if (at < 0 || !patch || typeof patch !== 'object') return false;
   const old = servers[at];
   let next = { ...old };
   if (typeof patch.target === 'string') {
    const [parsed] = parse(patch.target);
    if (!parsed) return false;
    const { name, id: _, on, ...rest } = parsed;
    next = { id: old.id, name: old.name, on: old.on, ...rest, ...(rest.kind === 'http' ? { headers: old.headers || {} } : { env: old.env || {} }) };
   }
   if (typeof patch.secrets === 'string') next[next.kind === 'http' ? 'headers' : 'env'] = lines(patch.secrets);
   if (typeof patch.on === 'boolean') next.on = patch.on;
   if (typeof patch.name === 'string' && slug(patch.name)) next.name = unique(slug(patch.name).slice(0, 24), new Set(servers.filter(server => server.id !== id).map(server => server.name)));
   servers[at] = next;
   const same = JSON.stringify({ ...old, name: '' }) === JSON.stringify({ ...next, name: '' });
   keep();
   if (!same) start(next);
   return true;
  },
  remove(id) {
   if (!servers.some(server => server.id === id)) return false;
   servers = servers.filter(server => server.id !== id);
   stop(id);
   keep();
   return true;
  },
  restart(id) {
   const server = servers.find(item => item.id === id);
   if (!server) return Promise.resolve(false);
   const going = start(server);
   tell();
   return going.then(() => true);
  },
  // One call of a tool by the agent's name for it. A server that stopped is started once more first.
  async call(callId, name, args) {
   view();
   const found = names.get(name);
   const server = found && servers.find(item => item.id === found.id);
   if (!server || !server.on) return 'Error: this MCP tool is not available now. Its server is off or was removed.';
   let at = live.get(server.id);
   if (at?.state === 'error') { await start(server); at = live.get(server.id); }
   else if (at?.state === 'starting') await at.ready;
   if (at?.state !== 'ready') return `Error: the MCP server “${server.name}” is not running: ${at?.error || 'it did not start'}`;
   const stopper = new AbortController();
   calls.set(callId, stopper);
   try {
    return answer(await at.wire.request('tools/call', { name: found.tool, arguments: args && typeof args === 'object' ? args : {} }, { signal: stopper.signal }));
   } catch (error) {
    return `Error: ${error.message}`;
   } finally {
    calls.delete(callId);
   }
  },
  cancel(callId) {
   calls.get(callId)?.abort();
  },
  stop() {
   for (const id of [...live.keys()]) stop(id);
  },
 };
 return core;
}

function unique(name, taken) {
 let next = name;
 for (let n = 2; taken.has(next); n++) next = `${name.slice(0, 24 - String(n).length - 1)}_${n}`;
 taken.add(next);
 return next;
}

// The PATH of the user's own shell. An app opened from the Dock or the Finder is given a bare one, where npx, uvx and
// what Homebrew installed are not found.
function shellPath(spawn) {
 if (process.platform === 'win32') return Promise.resolve('');
 return new Promise(resolve => {
  let out = '', child;
  const done = () => resolve(/__OG__([^\n]*?)__OG__/.exec(out)?.[1] || '');
  try { child = spawn(process.env.SHELL || '/bin/sh', ['-ilc', 'printf "\\n__OG__%s__OG__\\n" "$PATH"'], { stdio: ['ignore', 'pipe', 'ignore'], detached: true }); }
  catch { resolve(''); return; }
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 5000);
  child.stdout.on('data', chunk => { out += chunk; });
  child.once('error', () => { clearTimeout(timer); resolve(''); });
  child.once('close', () => { clearTimeout(timer); done(); });
 });
}

function setup({ fromApp }) {
 const { app, ipcMain, net, safeStorage, BrowserWindow } = require('electron');
 const { spawn } = require('node:child_process');
 const file = () => path.join(app.getPath('userData'), 'store', 'auth', 'mcp.bin');
 const encrypted = () => safeStorage.isEncryptionAvailable();
 let env = null;
 const core = create({
  read() {
   try {
    const data = fs.readFileSync(file());
    return JSON.parse(encrypted() ? safeStorage.decryptString(data) : data.toString('utf8'));
   } catch { return []; }
  },
  write(list) {
   const target = file(), temp = `${target}.tmp`, text = JSON.stringify(list);
   // No servers, no file: reading an encrypted file at the start asks the system's keychain, which can stop the app
   // on a question to the user before any window is there. Nobody without a server should meet that.
   if (!list.length) { try { fs.rmSync(target, { force: true }); } catch {} return; }
   try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(temp, encrypted() ? safeStorage.encryptString(text) : text, { mode: 0o600 });
    fs.renameSync(temp, target);
   } catch (error) { console.log(`MCP: the list was not saved: ${error.message}`); }
  },
  spawn,
  fetch: (url, init) => net.fetch(url, init),
  env: () => env ||= shellPath(spawn).then(found => {
   const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|npm_)/i.test(name)));
   if (found) base.PATH = [...new Set([...found.split(':'), ...(base.PATH || '').split(':')].filter(Boolean))].join(':');
   return base;
  }),
  changed: view => { for (const each of BrowserWindow.getAllWindows()) if (!each.isDestroyed()) each.webContents.send('mcp:changed', view); },
  log: text => console.log(text),
 });
 ipcMain.handle('mcp:list', event => fromApp(event) ? core.view() : []);
 ipcMain.handle('mcp:add', (event, text) => fromApp(event) ? core.add(String(text || '')) : 0);
 ipcMain.handle('mcp:update', (event, id, patch) => fromApp(event) && core.update(String(id || ''), patch));
 ipcMain.handle('mcp:remove', (event, id) => fromApp(event) && core.remove(String(id || '')));
 ipcMain.handle('mcp:restart', (event, id) => fromApp(event) ? core.restart(String(id || '')) : false);
 ipcMain.handle('mcp:call', (event, callId, name, args) => fromApp(event) ? core.call(String(callId || ''), String(name || ''), args) : 'Error: not allowed');
 ipcMain.handle('mcp:cancel', (event, callId) => { if (fromApp(event)) core.cancel(String(callId || '')); });
 app.on('will-quit', () => core.stop());
 core.load();
 return core;
}

module.exports = { setup, create, parse, clean, words, lines, toolName, schema, answer, PREFIX, LIMITS };
