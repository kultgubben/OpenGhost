'use strict';

// MCP servers the user has added (Settings → MCP): each gives the agent tools of its own. A server is a program started
// here and spoken to over its input and output, or an address spoken to over HTTP. The list is kept encrypted like the
// API keys, since a server's environment and headers hold tokens. The agent sees a server's tool as
// mcp__<server>__<tool>, and every call of one asks the user first unless the chat has full access (agent-tools.js).
// A server on the net that asks to sign in is signed in to through OAuth in the user's own browser (mcp-oauth.js); the
// token is kept with the server and sent to it alone. Not here: a server's resources, prompts and requests to the model.
const fs = require('node:fs');
const path = require('node:path');
const OAuth = require('./mcp-oauth');

const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'OpenGhost', version: '1' };
// servers: how many are kept; tools: how many of one server the agent is given; name: a tool's name as models take it;
// about: a tool's description; text: an answer's length; start and call: how long a server has, in milliseconds.
const LIMITS = { servers: 20, tools: 100, name: 64, about: 2000, text: 40000, start: 30000, call: 120000, pages: 20, signIn: 300000, early: 60000, pictures: 8, picture: 8000000 };
// The pictures a model can look at. Others, and sounds, are named in the text only.
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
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
const text = (value, max = 4000) => typeof value === 'string' ? value.slice(0, max) : '';
// A sign-in as it is kept with its server: where it was made, the app's name there, and the tokens.
function kept(auth) {
 if (!auth || typeof auth !== 'object' || !text(auth.token) || !text(auth.client)) return null;
 return {
  issuer: text(auth.issuer), token: text(auth.token), resource: text(auth.resource), redirect: text(auth.redirect), client: text(auth.client), secret: text(auth.secret),
  access: text(auth.access, 20000), refresh: text(auth.refresh, 20000), expires: Number.isFinite(auth.expires) ? auth.expires : 0,
 };
}

// `own`: read from the app's own list, where a sign-in may be kept. What is typed or pasted brings none.
function clean(given, id = '', own = false) {
 if (!given || typeof given !== 'object') return null;
 const name = slug(given.name).slice(0, 24);
 const on = given.on !== false && given.disabled !== true;
 const url = typeof given.url === 'string' ? given.url.trim() : '';
 if (url) {
  let at;
  try { at = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(at.protocol)) return null;
  return { id: String(given.id || id), name: name || slug(at.hostname.replace(/^(www|mcp|api)\./, '').split('.')[0]).slice(0, 24) || 'server', on, kind: 'http', url: at.href, headers: pairs(given.headers),
   ...(text(given.oauth?.clientId || given.oauth?.client_id) ? { oauth: { clientId: text(given.oauth.clientId || given.oauth.client_id), clientSecret: text(given.oauth.clientSecret || given.oauth.client_secret) } } : {}),
   ...(own && kept(given.auth) ? { auth: kept(given.auth) } : {}),
  };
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

// What kind of picture the data is, read from its first bytes and not from what the server calls it: a model's service
// refuses a whole request over one picture it cannot read. '' for what is not a picture a model looks at.
function pictureKind(data) {
 if (typeof data !== 'string' || data.length < 16 || data.length > LIMITS.picture || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return '';
 const head = Buffer.from(data.slice(0, 16), 'base64');
 const kind = head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47])) ? 'image/png'
  : head.subarray(0, 3).equals(Buffer.from([0xFF, 0xD8, 0xFF])) ? 'image/jpeg'
  : head.subarray(0, 4).toString('latin1') === 'GIF8' ? 'image/gif'
  : head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : '';
 return PICTURES.has(kind) ? kind : '';
}

// What a tool answered, as text for the agent. Its pictures follow the text, as the app's own tools hand theirs:
// `{ text, images }`. A sound, a picture of a kind models don't read, one too large and those past the eighth are named only.
function answer(result, from = 'the tool') {
 const parts = [];
 const images = [];
 for (const item of Array.isArray(result?.content) ? result.content : []) {
  if (item?.type === 'text') parts.push(String(item.text ?? ''));
  else if (item?.type === 'image' && images.length < LIMITS.pictures && pictureKind(item.data)) {
   const kind = pictureKind(item.data);
   images.push({ label: `Picture ${images.length + 1} from ${from}`, url: `data:${kind};base64,${item.data}` });
   parts.push(`[image: ${kind}, it follows as picture ${images.length}]`);
  }
  else if (item?.type === 'image' || item?.type === 'audio') parts.push(`[${item.type}${item.mimeType ? `: ${item.mimeType}` : ''}, not shown]`);
  else if (item?.type === 'resource') parts.push(typeof item.resource?.text === 'string' ? item.resource.text : `[resource: ${item.resource?.uri || ''}]`);
  else if (item?.type === 'resource_link') parts.push(`[${item.name || 'resource'}: ${item.uri || ''}]`);
 }
 let text = parts.join('\n').trim();
 if (!text && result?.structuredContent !== undefined) text = JSON.stringify(result.structuredContent, null, 1);
 if (!text) text = result?.isError ? 'The tool failed and said nothing.' : 'Done. The tool returned nothing.';
 if (text.length > LIMITS.text) text = `${text.slice(0, LIMITS.text)}\n\n[… ${text.length - LIMITS.text} characters omitted …]`;
 if (result?.isError && !/^error\b/i.test(text)) text = `Error: ${text}`;
 return images.length ? { text, images } : text;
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
 // auth: { now() (the token there is), fresh() (a promise of one that has not run out), renew() (a promise: whether a new one came) }.
 constructor(server, { fetch, auth = null }) {
  super();
  this.server = server;
  this.fetch = fetch;
  this.auth = auth;
  // A token of the user's own under Headers goes before the app's.
  this.own = Object.keys(server.headers || {}).some(name => name.toLowerCase() === 'authorization');
  this.session = '';
  this.version = '';
  this.stops = new Set();
 }

 async send(message) {
  if (this.closed) throw this.closed;
  const stop = new AbortController();
  this.stops.add(stop);
  try {
   const post = async () => {
    const token = this.own ? '' : await this.auth?.fresh() || '';
    return this.fetch(this.server.url, {
     method: 'POST',
     headers: {
      ...this.server.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(this.session ? { 'Mcp-Session-Id': this.session } : {}), ...(this.version ? { 'MCP-Protocol-Version': this.version } : {}),
     },
     body: JSON.stringify(message),
     signal: stop.signal,
    });
   };
   let response = await post();
   // A token the server no longer takes is renewed once, and the message goes again.
   if (response.status === 401 && !this.own && this.auth?.now() && await this.auth.renew()) {
    await response.body?.cancel().catch(() => {});
    response = await post();
   }
   const session = response.headers.get('mcp-session-id');
   if (session) this.session = session;
   if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) {
     if (this.own) throw new Error('The server does not take the token under Headers');
     const error = new Error('The server asks to sign in');
     error.signIn = { hint: response.headers.get('www-authenticate') || '' };
     throw error;
    }
    throw new Error(response.status === 403 ? 'The server does not allow this' : response.status === 404 ? 'There is no MCP server at this address' : `The server answered ${response.status}`);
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
   Promise.resolve(this.fetch(this.server.url, { method: 'DELETE', headers: { ...this.server.headers, ...(!this.own && this.auth?.now() ? { Authorization: `Bearer ${this.auth.now()}` } : {}), 'Mcp-Session-Id': this.session } })).then(response => response.body?.cancel(), () => {}).catch(() => {});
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
// changed(view), log(text), open(url) (in the user's browser), listen(redirect) (a promise of { redirect, wait(state,
// signal), close() }: this computer's door for the browser to come back through), now() }.
function create(host) {
 let servers = [];
 // state: 'starting' | 'ready' | 'error' | 'signin' (the server asks to sign in) | 'signing' (the user is in the browser)
 const live = new Map(); // id → { state, error, wire, tools, ready (a promise), hint (what the server's 401 said) }
 const renewing = new Map(); // id → a promise of whether a new token came
 const signing = new Map(); // id → what stops a sign-in under way
 const now = host.now || (() => Date.now());
 const calls = new Map();
 let names = new Map(); // the agent's name of a tool → { id, tool, from }
 const log = host.log || (() => {});

 function view() {
  const taken = new Set(), next = new Map();
  const list = servers.map(server => {
   const at = live.get(server.id);
   const tools = server.on && at?.state === 'ready' ? at.tools.map(tool => {
    const name = toolName(server.name, tool.name, taken);
    const title = typeof tool.title === 'string' && tool.title ? tool.title : typeof tool.annotations?.title === 'string' ? tool.annotations.title : '';
    next.set(name, { id: server.id, tool: tool.name, from: `${title || tool.name} (${server.name})` });
    return { name, tool: tool.name, title, description: String(tool.description || title || tool.name).slice(0, LIMITS.about), parameters: schema(tool.inputSchema) };
   }) : [];
   // The tokens stay here: the window is told only whether there is a sign-in.
   const { auth, oauth, ...shown } = server;
   return { ...shown, signedIn: !!auth?.access, state: !server.on ? 'off' : at?.state || 'starting', error: at?.state === 'error' || at?.state === 'signin' ? at.error : '', tools };
  });
  names = next;
  return list;
 }
 const tell = () => host.changed?.(view());

 function stop(id) {
  const at = live.get(id);
  live.delete(id);
  at?.wire?.close();
  signing.get(id)?.abort();
 }

 const found = auth => ({ issuer: auth.issuer, token: auth.token, resource: auth.resource });
 // One new token for a server at a time, however many messages wait for it. A plain no ends the sign-in.
 function renew(id) {
  const server = servers.find(item => item.id === id);
  if (!server?.auth?.refresh) return Promise.resolve(false);
  if (!renewing.has(id)) {
   const { auth } = server;
   renewing.set(id, OAuth.renew(found(auth), { id: auth.client, secret: auth.secret }, auth.refresh, host.fetch, now()).then(next => {
    if (server.auth !== auth) return false;
    server.auth = { ...auth, ...next };
    host.write(servers);
    return true;
   }, error => {
    log(`MCP: ${server.name}: ${error.message}`);
    if (error.refused && server.auth === auth) { server.auth = { ...auth, access: '', refresh: '', expires: 0 }; host.write(servers); }
    return false;
   }).finally(() => renewing.delete(id)));
  }
  return renewing.get(id);
 }
 const authOf = id => {
  const auth = () => servers.find(item => item.id === id)?.auth;
  return {
   now: () => auth()?.access || '',
   async fresh() {
    const at = auth();
    if (at?.access && at.refresh && at.expires && at.expires - now() < LIMITS.early) await renew(id);
    return auth()?.access || '';
   },
   renew: () => renew(id),
  };
 };

 function start(server) {
  stop(server.id);
  if (!server.on) return Promise.resolve();
  const at = { state: 'starting', error: '', wire: null, tools: [], ready: null };
  live.set(server.id, at);
  const mine = () => live.get(server.id) === at;
  const broke = error => {
   if (!mine()) return;
   // Asking to sign in is a state of its own, not a fault: the row says it and offers the way.
   at.state = error.signIn ? 'signin' : 'error';
   at.hint = error.signIn?.hint || '';
   at.error = error.signIn ? '' : error.message;
   at.wire?.close();
   log(`MCP: ${server.name}: ${error.message}`);
   tell();
  };
  at.ready = (async () => {
   try {
    at.wire = server.kind === 'http' ? new Http(server, { fetch: host.fetch, auth: authOf(server.id) }) : new Stdio(server, { spawn: host.spawn, env: await host.env(), onClose: broke });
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
   servers = (list => (Array.isArray(list) ? list : []).map((item, i) => clean(item, `s${i}`, true)))(host.read()).filter(Boolean).slice(0, LIMITS.servers);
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
    // A sign-in belongs to the address it was made for.
    next = { id: old.id, name: old.name, on: old.on, ...rest, ...(rest.kind === 'http' ? { headers: old.headers || {} } : { env: old.env || {} }), ...(rest.kind === 'http' && rest.url === old.url && old.auth ? { auth: old.auth } : {}), ...(rest.kind === 'http' && !rest.oauth && old.oauth ? { oauth: old.oauth } : {}) };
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
  // Signs in to a server on the net in the user's browser. Answers '' when it is done, else what went wrong.
  async signIn(id) {
   const server = servers.find(item => item.id === id);
   if (!server || server.kind !== 'http' || !server.on) return 'This server is not one to sign in to';
   if (!host.listen || !host.open) return 'Signing in is only possible in the desktop app';
   const hint = live.get(id)?.hint || '';
   stop(id);
   const stopper = new AbortController();
   const at = { state: 'signing', error: '', wire: null, tools: [], ready: null, hint };
   live.set(id, at);
   signing.set(id, stopper);
   tell();
   let door = null;
   try {
    const where = await OAuth.discover(server.url, hint, host.fetch);
    door = await host.listen(server.auth?.issuer === where.issuer ? server.auth.redirect : '');
    const old = server.auth;
    const client = server.oauth?.clientId ? { id: server.oauth.clientId, secret: server.oauth.clientSecret || '' }
     : old?.client && old.issuer === where.issuer && old.redirect === door.redirect ? { id: old.client, secret: old.secret }
     : await OAuth.register(where, door.redirect, host.fetch);
    const go = OAuth.begin(where, client, door.redirect);
    if (stopper.signal.aborted) throw new Error('Stopped');
    // The door is watched before the browser is sent off: one that is already signed in comes back at once.
    const coming = door.wait(go.state, stopper.signal, LIMITS.signIn);
    coming.catch(() => {});
    await host.open(go.url);
    const code = await coming;
    const tokens = await OAuth.exchange(where, client, door.redirect, code, go.verifier, host.fetch, now());
    if (live.get(id) !== at || !servers.includes(server)) return 'Stopped';
    server.auth = { issuer: where.issuer, token: where.token, resource: where.resource, redirect: door.redirect, client: client.id, secret: client.secret, ...tokens };
    signing.delete(id);
    keep();
    await start(server);
    return '';
   } catch (error) {
    if (live.get(id) === at) {
     signing.delete(id);
     at.state = 'signin';
     at.error = stopper.signal.aborted ? '' : error.message;
     if (at.error) log(`MCP: ${server.name}: ${error.message}`);
     tell();
    }
    return error.message;
   } finally {
    door?.close();
   }
  },
  // Forgets a sign-in. The server is asked again and will say that it wants one.
  signOut(id) {
   const server = servers.find(item => item.id === id);
   if (!server) return false;
   if (live.get(id)?.state === 'signing') { signing.get(id)?.abort(); return true; }
   if (!server.auth) return false;
   delete server.auth;
   keep();
   start(server);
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
    return answer(await at.wire.request('tools/call', { name: found.tool, arguments: args && typeof args === 'object' ? args : {} }, { signal: stopper.signal }), found.from);
   } catch (error) {
    // A sign-in that ran out and could not be renewed: the server waits for the user, and the agent is told so.
    if (error.signIn && live.get(server.id) === at) {
     at.state = 'signin';
     at.hint = error.signIn.hint;
     at.error = '';
     at.wire?.close();
     tell();
     return `Error: the MCP server “${server.name}” asks the user to sign in again, in Settings → MCP`;
    }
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

const BACK = text => `<!doctype html><meta charset="utf-8"><title>OpenGhost</title><body style="font:16px system-ui;margin:20vh auto;max-width:28em;text-align:center;color:#333">${text}</body>`;

// This computer's door for the browser to come back through after a sign-in: it listens on this computer alone, at the
// port of the last sign-in when that is free (the app is registered with that address), and takes one answer that
// carries the sign-in's own `state`. Anything else that knocks is turned away.
function listen(http, kept) {
 const port = (() => { try { const at = new URL(kept); return at.hostname === '127.0.0.1' ? Number(at.port) || 0 : 0; } catch { return 0; } })();
 return new Promise((resolve, reject) => {
  let taker = null;
  const server = http.createServer((request, response) => {
   const at = new URL(request.url, 'http://127.0.0.1');
   const mine = request.method === 'GET' && at.pathname === '/callback' && taker && at.searchParams.get('state') === taker.state;
   response.writeHead(mine ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
   if (!mine) { response.end(BACK('Nothing here.')); return; }
   const code = at.searchParams.get('code'), refused = at.searchParams.get('error');
   response.end(BACK(code ? 'Signed in. You can close this tab and go back to OpenGhost.' : 'The sign-in was not completed. You can close this tab.'));
   const { done } = taker;
   taker = null;
   done(code ? null : new Error(refused === 'access_denied' ? 'The sign-in was declined' : `The sign-in service answered: ${String(at.searchParams.get('error_description') || refused || 'no code').slice(0, 200)}`), code);
  });
  const door = () => ({
   redirect: `http://127.0.0.1:${server.address().port}/callback`,
   wait: (state, signal, limit) => new Promise((ok, no) => {
    const end = (error, code) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); taker = null; error ? no(error) : ok(code); };
    const stop = () => end(new Error('Stopped'));
    const timer = setTimeout(() => end(new Error('Nobody signed in')), limit);
    taker = { state, done: end };
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
   }),
   close: () => { try { server.close(); server.closeAllConnections?.(); } catch {} },
  });
  server.once('listening', () => resolve(door()));
  // The port of last time is taken: any free one will do, and the app registers itself anew.
  server.once('error', error => { if (port && error.code === 'EADDRINUSE') { server.once('error', reject); server.listen(0, '127.0.0.1'); } else reject(error); });
  server.listen(port, '127.0.0.1');
 });
}

function setup({ fromApp }) {
 const { app, ipcMain, net, safeStorage, shell, BrowserWindow } = require('electron');
 const http = require('node:http');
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
  open: url => OAuth.allowed(url) || /^http:/.test(url) ? shell.openExternal(url) : Promise.reject(new Error('Not an address to open')),
  listen: kept => listen(http, kept),
 });
 ipcMain.handle('mcp:list', event => fromApp(event) ? core.view() : []);
 ipcMain.handle('mcp:add', (event, text) => fromApp(event) ? core.add(String(text || '')) : 0);
 ipcMain.handle('mcp:update', (event, id, patch) => fromApp(event) && core.update(String(id || ''), patch));
 ipcMain.handle('mcp:remove', (event, id) => fromApp(event) && core.remove(String(id || '')));
 ipcMain.handle('mcp:signin', (event, id) => fromApp(event) ? core.signIn(String(id || '')) : 'Not allowed');
 ipcMain.handle('mcp:signout', (event, id) => fromApp(event) && core.signOut(String(id || '')));
 ipcMain.handle('mcp:restart', (event, id) => fromApp(event) ? core.restart(String(id || '')) : false);
 ipcMain.handle('mcp:call', (event, callId, name, args) => fromApp(event) ? core.call(String(callId || ''), String(name || ''), args) : 'Error: not allowed');
 ipcMain.handle('mcp:cancel', (event, callId) => { if (fromApp(event)) core.cancel(String(callId || '')); });
 app.on('will-quit', () => core.stop());
 core.load();
 return core;
}

module.exports = { setup, create, listen, parse, clean, words, lines, toolName, schema, answer, PREFIX, LIMITS };
