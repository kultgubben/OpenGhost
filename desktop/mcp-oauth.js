'use strict';

// Signing in to an MCP server on the net, as the protocol's authorization chapter has it (OAuth 2.1): the server says
// where its authorization server is (RFC 9728), that one says where its doors are (RFC 8414, or OpenID's discovery),
// the app registers itself there when it has no client ID (RFC 7591), the user agrees in their own browser, and the
// code that comes back to this computer is exchanged for a token with PKCE (RFC 7636). The token is asked for the one
// server alone (RFC 8707) and is never sent anywhere else. Nothing here knows Electron: `fetch` is handed in.
const crypto = require('node:crypto');

const LIMITS = { wait: 15000, text: 200000 };
const CLIENT_NAME = 'OpenGhost';

const local = host => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
// Where a token or the user may be sent: over TLS, to this computer, or to the server's own origin, which the user chose.
function allowed(url, server) {
 let at;
 try { at = new URL(url); } catch { return false; }
 if (at.protocol === 'https:') return true;
 if (at.protocol !== 'http:') return false;
 return local(at.hostname) || (!!server && at.origin === new URL(server).origin);
}

const trim = url => String(url || '').replace(/\/+$/, '');

// What a 401 says in WWW-Authenticate: where the server's own description is, and the scope it wants.
function challenge(header) {
 const text = String(header || '');
 return { metadata: /resource_metadata="([^"]+)"/i.exec(text)?.[1] || '', scope: /\bscope="([^"]*)"/i.exec(text)?.[1] || '' };
}

async function json(fetch, url, init) {
 const response = await fetch(url, { ...init, signal: AbortSignal.timeout(LIMITS.wait), redirect: 'error' });
 const text = (await response.text()).slice(0, LIMITS.text);
 let data = null;
 try { data = JSON.parse(text); } catch {}
 return { ok: response.ok, status: response.status, data: data && typeof data === 'object' ? data : null };
}

async function first(fetch, urls) {
 for (const url of urls) {
  try {
   const got = await json(fetch, url, { headers: { Accept: 'application/json' } });
   if (got.ok && got.data) return got.data;
  } catch {}
 }
 return null;
}

// Where to sign in for the server at `url`. `hint` is the WWW-Authenticate of its 401, when there was one.
async function discover(url, hint, fetch) {
 const server = new URL(url);
 server.hash = '';
 const asked = challenge(hint);
 const places = [];
 if (asked.metadata && allowed(asked.metadata, server.href)) places.push(asked.metadata);
 const way = server.pathname.replace(/\/+$/, '');
 if (way) places.push(`${server.origin}/.well-known/oauth-protected-resource${way}`);
 places.push(`${server.origin}/.well-known/oauth-protected-resource`);
 const about = await first(fetch, places);
 // The token is for this server: its own name for itself when that covers the address, else the address.
 const named = typeof about?.resource === 'string' ? about.resource : '';
 const resource = named && (trim(server.href) === trim(named) || server.href.startsWith(`${trim(named)}/`)) && new URL(named).origin === server.origin ? named : server.href;
 // A server that describes nothing is taken to be its own authorization server, as the protocol's first version had it.
 const issuer = (Array.isArray(about?.authorization_servers) ? about.authorization_servers : []).find(item => typeof item === 'string' && allowed(item, server.href)) || server.origin;
 const at = new URL(issuer);
 const path = at.pathname.replace(/\/+$/, '');
 const meta = await first(fetch, path
  ? [`${at.origin}/.well-known/oauth-authorization-server${path}`, `${at.origin}/.well-known/openid-configuration${path}`, `${at.origin}${path}/.well-known/openid-configuration`]
  : [`${at.origin}/.well-known/oauth-authorization-server`, `${at.origin}/.well-known/openid-configuration`]);
 if (!meta) throw new Error('This server does not say how to sign in to it. If it takes a token, add it under Headers');
 if (typeof meta.issuer === 'string' && trim(meta.issuer) !== trim(issuer)) throw new Error('The sign-in service names itself differently from what the server said');
 const { authorization_endpoint: authorize, token_endpoint: token, registration_endpoint: registration } = meta;
 if (typeof authorize !== 'string' || typeof token !== 'string' || !allowed(authorize, server.href) || !allowed(token, server.href)) throw new Error('The sign-in service gave no safe address to sign in at');
 const methods = meta.code_challenge_methods_supported;
 if (Array.isArray(methods) && !methods.includes('S256')) throw new Error('The sign-in service does not protect the sign-in the way the app requires (PKCE)');
 const scopes = Array.isArray(about?.scopes_supported) ? about.scopes_supported.filter(item => typeof item === 'string' && /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(item)) : [];
 return {
  resource, issuer: trim(issuer), authorize, token,
  registration: typeof registration === 'string' && allowed(registration, server.href) ? registration : '',
  scope: asked.scope || scopes.join(' '),
 };
}

// The app makes itself known to the sign-in service: a public client that comes back to this computer.
async function register(found, redirect, fetch) {
 if (!found.registration) throw new Error('The sign-in service does not register apps by itself. Give the server a client ID: paste it as JSON with "oauth": { "clientId": "…" }');
 const got = await json(fetch, found.registration, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({
   client_name: CLIENT_NAME, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
   token_endpoint_auth_method: 'none', application_type: 'native', ...(found.scope ? { scope: found.scope } : {}),
  }),
 });
 const id = got.data?.client_id;
 if (!got.ok || typeof id !== 'string' || !id) throw new Error(`The sign-in service did not register the app${say(got)}`);
 return { id, secret: typeof got.data.client_secret === 'string' ? got.data.client_secret : '' };
}

const say = got => {
 const why = got.data?.error_description || got.data?.error;
 return typeof why === 'string' && why ? `: ${why.slice(0, 200)}` : got.ok ? '' : ` (${got.status})`;
};

const random = bytes => crypto.randomBytes(bytes).toString('base64url');

// The address the user's browser is sent to, with what must be remembered until it comes back.
function begin(found, client, redirect) {
 const verifier = random(48), state = random(24);
 const url = new URL(found.authorize);
 const add = { response_type: 'code', client_id: client.id, redirect_uri: redirect, state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: found.resource };
 for (const [name, value] of Object.entries(add)) url.searchParams.set(name, value);
 if (found.scope) url.searchParams.set('scope', found.scope);
 return { url: url.href, verifier, state };
}

async function token(found, client, fields, fetch, now) {
 const body = new URLSearchParams({ ...fields, client_id: client.id, resource: found.resource });
 if (client.secret) body.set('client_secret', client.secret);
 const got = await json(fetch, found.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString() });
 const access = got.data?.access_token;
 if (!got.ok || typeof access !== 'string' || !access) {
  const error = new Error(`The sign-in service gave no token${say(got)}`);
  // Only a plain no ends a sign-in; a service that is down for a moment does not.
  error.refused = got.status >= 400 && got.status < 500;
  throw error;
 }
 if (got.data.token_type && !/^bearer$/i.test(String(got.data.token_type))) throw new Error('The sign-in service gave a token of a kind the app cannot use');
 const seconds = Number(got.data.expires_in);
 return {
  access, refresh: typeof got.data.refresh_token === 'string' ? got.data.refresh_token : '',
  expires: Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : 0,
 };
}

const exchange = (found, client, redirect, code, verifier, fetch, now = Date.now()) =>
 token(found, client, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, fetch, now);

// A new token for an old one. A service that gives no new refresh token lets the old one stand.
const renew = async (found, client, refresh, fetch, now = Date.now()) => {
 const next = await token(found, client, { grant_type: 'refresh_token', refresh_token: refresh }, fetch, now);
 return { ...next, refresh: next.refresh || refresh };
};

module.exports = { discover, register, begin, exchange, renew, challenge, allowed, LIMITS };
