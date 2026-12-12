(() => {
'use strict';

// Settings → MCP: the user's MCP servers (mcp.js). One is added by a command, an address or pasted JSON; each can be
// renamed, pointed elsewhere, given an environment or headers, signed in to, switched off, started anew or removed. Everything saves
// as it changes, and a row says whether its server runs and which tools it brought.
const CROSS = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>';
const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const quoted = arg => arg === '' || /[\s"'\\]/.test(arg) ? `"${arg.replace(/(["\\])/g, '\\$1')}"` : arg;

// A server's command or address as one line, the way it was typed.
const targetOf = server => server.kind === 'http' ? server.url : [server.command, ...(server.args || [])].map(quoted).join(' ');
const secretsOf = server => Object.entries((server.kind === 'http' ? server.headers : server.env) || {}).map(([name, value]) => `${name}=${value}`).join('\n');

class McpSettings {
 constructor({ root, mcp }) {
  this.root = root;
  this.mcp = mcp;
  this.rows = new Map();
  const t = key => escapeHtml(I18n.t(key));
  root.innerHTML = `
   <p class="settings-lead">${t('settings.mcp.lead')}</p>
   <section class="general-block mcp-add-block">
    <span class="settings-label" id="settings-mcp-add-label">${t('settings.mcp.add')}</span>
    <div class="mcp-add">
     <div class="general-field mcp-add-field"><textarea class="mcp-new" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" aria-labelledby="settings-mcp-add-label" placeholder="${t('settings.mcp.add.place')}"></textarea></div>
     <button type="button" class="settings-button mcp-add-button">${t('settings.mcp.add.button')}</button>
    </div>
    <p class="settings-hint mcp-bad" role="alert" hidden>${t('settings.mcp.add.bad')}</p>
    <p class="settings-hint">${t('settings.mcp.add.hint')}</p>
   </section>
   <section class="general-block mcp-list-block">
    <ul class="mcp-list"></ul>
    <p class="memory-empty mcp-empty">${t('settings.mcp.empty')}</p>
    <p class="settings-hint">${t('settings.mcp.ask')}</p>
   </section>`;
  this.input = root.querySelector('.mcp-new');
  this.bad = root.querySelector('.mcp-bad');
  this.list = root.querySelector('.mcp-list');
  this.empty = root.querySelector('.mcp-empty');
  const add = async () => {
   const text = this.input.value.trim();
   if (!text) return;
   const made = await mcp.add(text);
   this.bad.hidden = made > 0;
   if (made > 0) this.input.value = '';
  };
  root.querySelector('.mcp-add-button').addEventListener('click', add);
  this.input.addEventListener('input', () => { this.bad.hidden = true; });
  // Enter adds a command or an address; pasted JSON has lines of its own, so there Enter is a new line.
  this.input.addEventListener('keydown', event => {
   if (event.key !== 'Enter' || event.shiftKey || event.isComposing || this.input.value.includes('\n') || this.input.value.trim().startsWith('{')) return;
   event.preventDefault();
   add();
  });
  this.list.addEventListener('click', event => {
   const row = event.target.closest('.mcp-row');
   if (!row) return;
   const id = row.dataset.id;
   if (event.target.closest('.mcp-switch')) mcp.update(id, { on: event.target.closest('.mcp-switch').getAttribute('aria-checked') !== 'true' });
   else if (event.target.closest('.mcp-remove')) mcp.remove(id);
   else if (event.target.closest('.mcp-restart')) mcp.restart(id);
   // One button: sign in when the server asks for it, call it off while the browser is open, sign out afterwards.
   else if (event.target.closest('.mcp-sign')) (event.target.closest('.mcp-sign').dataset.act === 'in' ? mcp.signIn(id) : mcp.signOut(id));
  });
  // A field saves when it is left, and Enter leaves the one-line ones.
  this.list.addEventListener('change', event => {
   const row = event.target.closest('.mcp-row'), field = event.target;
   if (!row) return;
   if (field.matches('.mcp-name')) mcp.update(row.dataset.id, { name: field.value });
   else if (field.matches('.mcp-target') && field.value.trim()) mcp.update(row.dataset.id, { target: field.value.trim() });
   else if (field.matches('.mcp-secrets')) mcp.update(row.dataset.id, { secrets: field.value });
  });
  this.list.addEventListener('keydown', event => {
   if (event.key === 'Enter' && !event.isComposing && event.target.matches('.mcp-name, .mcp-target')) { event.preventDefault(); event.target.blur(); }
  });
  mcp.onChange(() => this.render());
  mcp.ready.then(() => this.render());
 }

 row(server) {
  const t = key => escapeHtml(I18n.t(key));
  const el = document.createElement('li');
  el.className = 'mcp-row';
  el.dataset.id = server.id;
  el.innerHTML = `
   <div class="mcp-row-head">
    <button type="button" class="memory-switch mcp-switch" role="switch" aria-label="${t('settings.mcp.switch')}"><span class="memory-switch-knob"></span></button>
    <input class="mcp-name" type="text" maxlength="24" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="${t('settings.mcp.name')}">
    <span class="mcp-state" aria-live="polite"></span>
    <button type="button" class="settings-button mcp-sign" hidden></button>
    <button type="button" class="settings-button mcp-restart">${t('settings.mcp.restart')}</button>
    <button type="button" class="general-file-remove mcp-remove" aria-label="${t('settings.mcp.remove')}">${CROSS}</button>
   </div>
   <p class="mcp-error" role="alert" hidden></p>
   <input class="mcp-field mcp-target" type="text" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="${t('settings.mcp.target')}">
   <details class="mcp-more"><summary class="mcp-secrets-label"></summary>
    <textarea class="mcp-field mcp-secrets" rows="2" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="${t('settings.mcp.secrets.place')}"></textarea>
   </details>
   <details class="mcp-more mcp-tools" hidden><summary>${t('settings.mcp.tools')}</summary><ul class="mcp-tool-list"></ul></details>`;
  return el;
 }

 // A field the user is typing in is left as they have it; the rest follows the list.
 render() {
  const servers = this.mcp.servers, keep = new Set(servers.map(server => server.id));
  this.empty.hidden = servers.length > 0;
  for (const [id, el] of this.rows) {
   if (keep.has(id)) continue;
   this.rows.delete(id);
   el.remove();
  }
  for (const server of servers) {
   let el = this.rows.get(server.id);
   if (!el) {
    el = this.row(server);
    this.rows.set(server.id, el);
   }
   this.list.append(el);
   const set = (selector, value) => {
    const field = el.querySelector(selector);
    if (field !== document.activeElement && field.value !== value) field.value = value;
   };
   set('.mcp-name', server.name);
   set('.mcp-target', targetOf(server));
   set('.mcp-secrets', secretsOf(server));
   const label = I18n.t(server.kind === 'http' ? 'settings.mcp.headers' : 'settings.mcp.env');
   el.querySelector('.mcp-secrets-label').textContent = label;
   el.querySelector('.mcp-secrets').setAttribute('aria-label', label);
   el.querySelector('.mcp-switch').setAttribute('aria-checked', String(server.on));
   el.classList.toggle('is-off', !server.on);
   el.dataset.state = server.state;
   const count = server.tools.length;
   el.querySelector('.mcp-state').textContent = server.state === 'ready'
    ? (count === 1 ? I18n.t('settings.mcp.state.ready.one') : I18n.t('settings.mcp.state.ready', { count }))
    : I18n.t(`settings.mcp.state.${server.state}`);
   const error = el.querySelector('.mcp-error');
   error.hidden = !server.error;
   error.textContent = server.error || '';
   el.querySelector('.mcp-restart').hidden = !server.on;
   const sign = el.querySelector('.mcp-sign');
   const act = !server.on || server.kind !== 'http' ? '' : server.state === 'signin' ? 'in' : server.state === 'signing' ? 'stop' : server.signedIn ? 'out' : '';
   sign.hidden = !act;
   sign.dataset.act = act;
   sign.classList.toggle('is-primary', act === 'in');
   if (act) sign.textContent = I18n.t(`settings.mcp.sign.${act}`);
   const tools = el.querySelector('.mcp-tools');
   tools.hidden = !count;
   const names = el.querySelector('.mcp-tool-list');
   names.textContent = '';
   for (const tool of server.tools) {
    const item = document.createElement('li');
    const name = document.createElement('code');
    name.textContent = tool.tool;
    item.append(name);
    const about = String(tool.description || '').split('\n')[0];
    if (about && about !== tool.tool) item.append(` ${about.length > 140 ? `${about.slice(0, 140)}…` : about}`);
    names.append(item);
   }
  }
 }
}

window.McpSettings = McpSettings;
})();
