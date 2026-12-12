'use strict';

// The menu at the top of the screen on macOS, in the app's language. Each line keeps its role, so the system does the
// work and the keys stay its own; only the names are ours. What macOS adds by itself (dictation, emoji) it names itself.
// `t`: the language's words (lang.js).
function template(t, name = 'OpenGhost') {
 const line = (role, key) => ({ role, label: t(key).replace('{name}', name) });
 const rule = { type: 'separator' };
 return [
  { label: name, submenu: [line('about', 'app.about'), rule, line('services', 'app.services'), rule, line('hide', 'app.hide'), line('hideOthers', 'app.hideOthers'), line('unhide', 'app.showAll'), rule, line('quit', 'app.quit')] },
  { label: t('app.edit'), submenu: [line('undo', 'app.undo'), line('redo', 'app.redo'), rule, line('cut', 'menu.cut'), line('copy', 'menu.copy'), line('paste', 'menu.paste'), line('pasteAndMatchStyle', 'app.pasteStyle'), line('delete', 'app.delete'), line('selectAll', 'menu.selectAll')] },
  // role 'windowMenu' on the menu itself lets macOS list the open windows under it.
  { label: t('app.window'), role: 'windowMenu', submenu: [line('minimize', 'app.minimize'), line('zoom', 'app.zoom'), rule, line('front', 'app.front')] },
 ];
}

module.exports = { template };
