// Claude Screen — claude.ai in a custom visual shell, with your Chrome earning extensions loaded.
const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');

const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
app.userAgentFallback = CHROME_UA;
const authIds = new Set();   // webContents ids of sign-in windows
let authWin = null;          // the one open sign-in window (no duplicates)
const isAuthUrl = u => /^https:\/\/(accounts\.google\.com|appleid\.apple\.com)\//i.test(u || '');
app.setAppUserModelId('Eitan.ClaudeScreen');
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const USER = app.getPath('userData');
const CFG_FILE = path.join(USER, 'config.json');
const EXT_CACHE = path.join(USER, 'ext-cache');
const MONEY_RX = /(earn|cash|money|reward|idlen|yap|paid|payout|income|monet|coin|points)/i;

let win, chatView, extInfo = [];
let cfg = { disabled: [], forceInclude: [], mode: 'immersive' };
try { cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch {}
if (!cfg.v2) { cfg.mode = 'immersive'; cfg.v2 = true; }
const saveCfg = () => { try { fs.mkdirSync(USER, { recursive: true }); fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)); } catch {} };

// ---------- Chrome extension discovery ----------
function chromeUserData() {
  const local = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
  return path.join(local, 'Google', 'Chrome', 'User Data');
}
function profiles() {
  const root = chromeUserData();
  try {
    return fs.readdirSync(root).filter(n => n === 'Default' || /^Profile \d+$/.test(n)).map(n => path.join(root, n));
  } catch { return []; }
}
function verCmp(a, b) {
  const pa = a.split(/[._]/).map(Number), pb = b.split(/[._]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
function resolveMsg(dir, s) {
  const m = /^__MSG_(.+)__$/.exec(s || '');
  if (!m) return s || '';
  let locs = ['en', 'en_US', 'en_GB'];
  try { locs = locs.concat(fs.readdirSync(path.join(dir, '_locales'))); } catch {}
  for (const loc of locs) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(dir, '_locales', loc, 'messages.json'), 'utf8'));
      const key = Object.keys(msgs).find(k => k.toLowerCase() === m[1].toLowerCase());
      if (key) return msgs[key].message;
    } catch {}
  }
  return m[1];
}
function findExtensions() {
  const found = new Map(); // id -> {id, dir, version, profile, manifest}
  for (const prof of profiles()) {
    const extRoot = path.join(prof, 'Extensions');
    let ids = [];
    try { ids = fs.readdirSync(extRoot); } catch { continue; }
    for (const id of ids) {
      let vers = [];
      try { vers = fs.readdirSync(path.join(extRoot, id)).filter(v => fs.existsSync(path.join(extRoot, id, v, 'manifest.json'))); } catch { continue; }
      if (!vers.length) continue;
      vers.sort(verCmp);
      const v = vers[vers.length - 1];
      const dir = path.join(extRoot, id, v);
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { continue; }
      const prev = found.get(id);
      if (!prev || verCmp(v, prev.version) > 0) found.set(id, { id, dir, version: v, profile: prof, manifest });
    }
  }
  const out = [];
  for (const e of found.values()) {
    const m = e.manifest;
    const name = resolveMsg(e.dir, m.name);
    const desc = resolveMsg(e.dir, m.description);
    const patterns = [
      ...((m.content_scripts || []).flatMap(c => c.matches || [])),
      ...(m.host_permissions || []), ...((m.permissions || []).filter(p => typeof p === 'string' && p.includes('://')))
    ];
    const hitsClaude = patterns.some(p => /claude\.ai/i.test(p));
    const allUrls = patterns.some(p => p === '<all_urls>' || /^\*:\/\/\*\/\*$/.test(p) || /^https?:\/\/\*\/\*$/.test(p));
    const money = MONEY_RX.test(name) || MONEY_RX.test(desc);
    // Never load Claude in Chrome itself: a second copy with the same identity fights the real one in Chrome.
    const isClaudeExt = e.id === 'fcoeoabgfenejglbffodgkkbkcdhcgfn' || /claude|anthropic/i.test(name + ' ' + (m.homepage_url || '') + ' ' + (m.author || '') + ' ' + (m.short_name || ''));
    const candidate = !isClaudeExt && (cfg.forceInclude.includes(e.id) || (hitsClaude && (money || patterns.length < 40)) || (allUrls && money));
    out.push({ id: e.id, isClaude: isClaudeExt, name, desc, version: e.version, dir: e.dir, profile: e.profile, candidate, money, hitsClaude, popup: (m.action || m.browser_action || {}).default_popup || null, loaded: false, error: null });
  }
  return out.sort((a, b) => (b.candidate - a.candidate) || a.name.localeCompare(b.name));
}

function copyDir(src, dst, skip = []) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.includes(ent.name)) continue;
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    try { ent.isDirectory() ? copyDir(s, d, skip) : fs.copyFileSync(s, d); } catch {}
  }
}
// Bring each extension's saved login/settings over from Chrome (only the first time, or when asked).
function syncStorage(ext, force) {
  const pairs = [
    [path.join(ext.profile, 'Local Extension Settings', ext.id), path.join(USER, 'Local Extension Settings', ext.id)],
    [path.join(ext.profile, 'Sync Extension Settings', ext.id), path.join(USER, 'Sync Extension Settings', ext.id)],
    [path.join(ext.profile, 'IndexedDB', `chrome-extension_${ext.id}_0.indexeddb.leveldb`), path.join(USER, 'IndexedDB', `chrome-extension_${ext.id}_0.indexeddb.leveldb`)]
  ];
  for (const [src, dst] of pairs) {
    if (!fs.existsSync(src)) continue;
    if (fs.existsSync(dst) && !force) continue;
    try { copyDir(src, dst, ['LOCK']); } catch {}
  }
}

async function loadExtensions(force = false) {
  extInfo = findExtensions();
  const ses = session.defaultSession;
  const api = ses.extensions || ses;
  for (const ext of extInfo) {
    if (!ext.candidate || cfg.disabled.includes(ext.id)) {
      // Clean up a copy loaded by an older version, so it can't come back.
      if (ext.isClaude) { try { fs.rmSync(path.join(EXT_CACHE, ext.id), { recursive: true, force: true }); fs.rmSync(path.join(USER, 'Local Extension Settings', ext.id), { recursive: true, force: true }); } catch {} }
      continue;
    }
    try {
      // Copy to a private cache so Chrome updating the folder can't break us mid-run.
      const cacheDir = path.join(EXT_CACHE, ext.id);
      const stamp = path.join(cacheDir, '.version');
      const cachedVer = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8') : '';
      if (cachedVer !== ext.version) {
        fs.rmSync(cacheDir, { recursive: true, force: true });
        copyDir(ext.dir, cacheDir);
        fs.writeFileSync(stamp, ext.version);
      }
      syncStorage(ext, force);
      const loaded = await api.loadExtension(cacheDir, { allowFileAccess: false });
      ext.loaded = true; ext.loadedId = loaded.id;
    } catch (err) { ext.error = String(err && err.message || err); }
  }
}

// ---------- Sign-in windows ----------
function authWindowOptions() {
  return {
    width: 520, height: 720, title: 'Sign in', autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png'),
    webPreferences: { session: session.defaultSession, preload: path.join(__dirname, 'preload-auth.js'), contextIsolation: false, nodeIntegration: false, sandbox: false }
  };
}
function trackAuthWindow(w, standalone) {
  authWin = w;
  const id = w.webContents.id;
  authIds.add(id);
  w.webContents.setUserAgent(FIREFOX_UA);
  w.on('closed', () => { authIds.delete(id); if (authWin === w) authWin = null; });
  if (standalone) {
    // Full-page sign-in: when Google hands back to claude.ai, finish it in the main chat and close this window.
    const back = (e, url) => {
      if (/^https:\/\/([a-z0-9-]+\.)*claude\.ai\//i.test(url)) { e.preventDefault(); chatView.webContents.loadURL(url); w.close(); }
    };
    w.webContents.on('will-redirect', back);
    w.webContents.on('will-navigate', back);
  }
}
function openAuthWindow(url) {
  if (authWin && !authWin.isDestroyed()) { authWin.loadURL(url, { userAgent: FIREFOX_UA }); authWin.focus(); return; }
  const w = new BrowserWindow(authWindowOptions());
  trackAuthWindow(w, true);
  w.loadURL(url, { userAgent: FIREFOX_UA });
}

// ---------- Layout: the real claude.ai under a slim title bar ----------
const BAR = 36;
let viewHidden = false;
function layoutView() {
  if (!win || !chatView) return;
  const [w, h] = win.getContentSize();
  const top = win.isFullScreen() ? 0 : BAR;
  chatView.setVisible(!viewHidden);
  chatView.setBounds({ x: 0, y: top, width: w, height: Math.max(1, h - top) });
}
let cssKey = null;
async function applyCustomCss() {
  if (!chatView) return;
  try { if (cssKey) await chatView.webContents.removeInsertedCSS(cssKey); } catch {}
  cssKey = null;
  if (cfg.customCss && cfg.customCss.trim()) { try { cssKey = await chatView.webContents.insertCSS(cfg.customCss); } catch {} }
}

// ---------- Windows ----------
function createWindow() {
  const wb = cfg.bounds || {};
  win = new BrowserWindow({
    width: wb.width || 1500, height: wb.height || 900, x: wb.x, y: wb.y, minWidth: 900, minHeight: 600,
    backgroundColor: '#faf9f5', title: 'Claude Screen',
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#faf9f5', symbolColor: '#3d3d3a', height: 36 },
    webPreferences: { preload: path.join(__dirname, 'preload-shell.js'), contextIsolation: true, sandbox: false }
  });
  if (cfg.maximized) win.maximize();
  win.webContents.on('did-finish-load', () => { if (updatePending) win.webContents.send('update-ready', updatePending); });
  win.loadFile(path.join(__dirname, 'shell.html'));
  // Links inside the conversation open in your normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  const rememberWindow = () => { if (!win || win.isDestroyed()) return; cfg.maximized = win.isMaximized(); if (!cfg.maximized && !win.isMinimized() && !win.isFullScreen()) cfg.bounds = win.getBounds(); };
  win.on('resize', rememberWindow); win.on('move', rememberWindow);

  chatView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload-chat.js'), contextIsolation: true, sandbox: false, session: session.defaultSession, backgroundThrottling: false }
  });
  if (chatView.setBorderRadius) chatView.setBorderRadius(16);
  chatView.setBackgroundColor('#1f1e1d');
  win.contentView.addChildView(chatView);
  layoutView();
  for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) win.on(ev, () => setTimeout(layoutView, 0));
  // Your own look adjustments (Customize look…), applied on top of the real claude.ai page.
  chatView.webContents.on('dom-ready', applyCustomCss);
  chatView.webContents.loadURL(/^https:\/\/claude\.ai\/(chat|project)\//.test(cfg.lastUrl || '') ? cfg.lastUrl : 'https://claude.ai/new');
  chatView.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthUrl(url) || url === 'about:blank') {
      // Only ever one sign-in window.
      if (authWin && !authWin.isDestroyed()) { authWin.focus(); return { action: 'deny' }; }
      return { action: 'allow', overrideBrowserWindowOptions: authWindowOptions() };
    }
    if (/^https:\/\/([a-z0-9-]+\.)*(claude\.ai|anthropic\.com)\//i.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 900, height: 760, autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png'), webPreferences: { session: session.defaultSession } } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  chatView.webContents.on('did-create-window', (w, { url }) => {
    if (isAuthUrl(url) || url === 'about:blank') trackAuthWindow(w, false);
  });
  chatView.webContents.on('will-navigate', (e, url) => {
    if (isAuthUrl(url)) { e.preventDefault(); openAuthWindow(url); return; }
    if (!/^https:\/\/([a-z0-9-]+\.)*(claude\.ai|anthropic\.com)/i.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  chatView.webContents.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    items.push({ type: 'separator' }, { label: 'Reload', click: () => chatView.webContents.reload() });
    Menu.buildFromTemplate(items).popup();
  });
  const keys = (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  };
  chatView.webContents.on('before-input-event', keys);
  win.webContents.on('before-input-event', keys);
  win.on('blur', () => setTimeout(maybeApplyUpdate, 1500));
  win.on('minimize', () => setTimeout(maybeApplyUpdate, 1500));
  win.on('closed', () => { win = null; });
}

ipcMain.on('chat-bounds', (_e, b) => {
  if (!chatView || !b) return;
  if (b.hidden || b.offscreen) {
    // Kept alive and full-size, just off the edge of the window, so claude.ai keeps running normally.
    chatView.setVisible(true);
    chatView.setBounds({ x: -6000, y: 0, width: 1200, height: 860 });
    if (Math.abs(chatView.webContents.getZoomFactor() - 1) > 0.01) chatView.webContents.setZoomFactor(1);
    return;
  }
  chatView.setVisible(true);
  chatView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(1, Math.round(b.w)), height: Math.max(1, Math.round(b.h)) });
  const z = b.zoom || 1;
  if (Math.abs(chatView.webContents.getZoomFactor() - z) > 0.01) chatView.webContents.setZoomFactor(z);
});
ipcMain.on('transcript', (_e, t) => { if (win) win.webContents.send('transcript', t); });
let lastChats = null;
ipcMain.on('chats', (_e, c) => { lastChats = c; if (win) win.webContents.send('chats', c); });
ipcMain.handle('get-chats', () => { if (chatView) chatView.webContents.send('refresh-chats'); return lastChats; });
ipcMain.on('open-chat', (_e, id) => {
  if (chatView && /^[0-9a-f-]{36}$/i.test(id || '')) chatView.webContents.loadURL('https://claude.ai/chat/' + id);
});

// Typing from the visuals: real keystrokes into claude.ai's own message box, then its own Send button.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function sendPrompt(text) {
  if (!chatView || !text || !text.trim()) return 'empty';
  const wc = chatView.webContents;
  const ok = await wc.executeJavaScript(`(() => {
    const ed = document.querySelector('div.ProseMirror[contenteditable="true"]') || document.querySelector('[contenteditable="true"][role="textbox"]') || document.querySelector('div[contenteditable="true"]') || document.querySelector('textarea');
    if (!ed) return false;
    ed.focus();
    if (ed.isContentEditable) { const r = document.createRange(); r.selectNodeContents(ed); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } // replace whatever is there (e.g. dictated text)
    return true;
  })()`).catch(() => false);
  if (!ok) return 'no-composer';
  wc.focus();
  const lines = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (i) { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter', modifiers: ['shift'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter', modifiers: ['shift'] }); await sleep(15); }
    if (lines[i]) wc.insertText(lines[i]);
  }
  await sleep(300);
  const sent = await wc.executeJavaScript(`(() => {
    const b = [...document.querySelectorAll('button[aria-label]')].find(b => /send/i.test(b.getAttribute('aria-label')) && !b.disabled && b.offsetParent);
    if (b) { b.click(); return true; } return false;
  })()`).catch(() => false);
  if (!sent) { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' }); }
  if (win) win.webContents.focus();
  return 'ok';
}
ipcMain.handle('send-prompt', (_e, text) => sendPrompt(text));
// Attachments: save to a temp folder, then put them into claude.ai's own file input (same as picking files there).
ipcMain.handle('attach-files', async (_e, files) => {
  if (!chatView || !Array.isArray(files) || !files.length) return 'empty';
  const dir = path.join(app.getPath('temp'), 'claude-screen-uploads', String(Date.now()));
  fs.mkdirSync(dir, { recursive: true });
  const paths = files.map((f, i) => {
    const safe = String(f.name || 'file').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || 'file';
    const p = path.join(dir, (files.length > 1 ? i + '_' : '') + safe);
    fs.writeFileSync(p, Buffer.from(f.data));
    return p;
  });
  const dbg = chatView.webContents.debugger;
  let attachedHere = false;
  try {
    if (!dbg.isAttached()) { dbg.attach('1.3'); attachedHere = true; }
    const { root } = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeIds } = await dbg.sendCommand('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type="file"]' });
    if (!nodeIds.length) return 'no-input';
    // Prefer the composer's multi-file input.
    let target = nodeIds[0];
    for (const id of nodeIds) {
      const { attributes } = await dbg.sendCommand('DOM.getAttributes', { nodeId: id });
      if (attributes.includes('multiple')) { target = id; break; }
    }
    await dbg.sendCommand('DOM.setFileInputFiles', { nodeId: target, files: paths });
    return 'ok';
  } catch (e) { return 'error: ' + e.message; }
  finally { if (attachedHere) try { dbg.detach(); } catch {} }
});
ipcMain.on('theme', (_e, t) => { try { if (win && t && t.color) { win.setTitleBarOverlay({ color: t.color, symbolColor: t.symbolColor, height: 48 }); win.setBackgroundColor(t.color); } } catch {} });
ipcMain.on('view-visible', (_e, on) => { viewHidden = !on; layoutView(); if (on && chatView) chatView.webContents.focus(); });
ipcMain.on('page-colors', (_e, c) => {
  // Match the title bar to claude.ai's current light/dark background.
  if (!win || !c || !c.bg) return;
  try { win.setTitleBarOverlay({ color: c.bg, symbolColor: c.fg || '#3d3d3a', height: BAR }); win.setBackgroundColor(c.bg); } catch {}
  win.webContents.send('page-colors', c);
});
ipcMain.handle('get-css', () => cfg.customCss || '');
ipcMain.handle('set-css', async (_e, css) => { cfg.customCss = String(css || ''); saveCfg(); await applyCustomCss(); return 'ok'; });
ipcMain.on('app-menu', (_e, pos) => {
  const q = cfg.queue || [];
  const u = usageState || {};
  const fmt = iso => iso ? new Date(iso).toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'soon';
  const tpl = [
    { label: 'New chat', accelerator: 'Ctrl+Shift+O', click: () => chatView.webContents.loadURL('https://claude.ai/new') },
    { type: 'separator' },
    { label: 'Usage', submenu: [
      ...((u.limits || []).map(l => ({ label: (l.kind === 'session' ? 'Current session' : /week/.test(l.kind) ? 'This week' : l.kind) + ': ' + Math.round(l.percent) + '%', enabled: false }))),
      { label: u.limited ? 'Limit reached · resets ' + fmt(u.resetsAt) : 'Within limits', enabled: false },
      { label: 'Refresh', click: async () => { const r = await cv('usage'); if (r && !r.error) usageState = r; } }
    ] },
    { label: 'Queued messages (' + q.length + ')', submenu: q.length ? q.map(it => ({ label: (it.text.length > 50 ? it.text.slice(0, 50) + '…' : it.text), submenu: [
      { label: 'Send now (if usage allows)', click: () => processQueue(true) },
      { label: 'Cancel this message', click: () => { cfg.queue = cfg.queue.filter(x => x.id !== it.id); pushQueue(); } }
    ] })) : [{ label: 'Nothing queued', enabled: false }] },
    { type: 'separator' },
    { label: 'Extensions…', click: () => win.webContents.send('open', 'extensions') },
    { label: 'Customize look…', click: () => win.webContents.send('open', 'css') },
    { type: 'separator' },
    { label: 'Reload claude.ai', accelerator: 'Ctrl+R', click: () => chatView.webContents.reload() },
    { label: 'Back', accelerator: 'Alt+Left', click: () => { const n = chatView.webContents.navigationHistory; if (n && n.canGoBack()) n.goBack(); } },
    { label: 'Zoom in', accelerator: 'Ctrl+=', click: () => chatView.webContents.setZoomLevel(chatView.webContents.getZoomLevel() + 0.5) },
    { label: 'Zoom out', accelerator: 'Ctrl+-', click: () => chatView.webContents.setZoomLevel(chatView.webContents.getZoomLevel() - 0.5) },
    { label: 'Reset zoom', accelerator: 'Ctrl+0', click: () => chatView.webContents.setZoomLevel(0) },
    { type: 'separator' },
    { label: 'Claude Screen v' + (updater ? updater.version : '?') + (updatePending ? ' · update ready, restart' : ''), click: () => { if (updatePending && updater) { saveSession(); updater.restart(); } } },
    { label: 'Check for updates', click: () => updater && updater.check() }
  ];
  Menu.buildFromTemplate(tpl).popup({ window: win, x: pos && pos.x, y: pos && pos.y });
});
ipcMain.on('copy-text', (_e, t) => clipboard.writeText(String(t || '')));
// Generic bridge: the app asks the claude.ai page to do something and waits for the answer.
let cvSeq = 0;
const cvWaiters = new Map();
function cv(method, ...args) {
  return new Promise(resolve => {
    if (!chatView) return resolve({ error: 'no-view' });
    const req = ++cvSeq;
    cvWaiters.set(req, resolve);
    chatView.webContents.send('cv-req', { req, method, args });
    setTimeout(() => { if (cvWaiters.has(req)) { cvWaiters.delete(req); resolve({ error: 'timeout' }); } }, 20000);
  });
}
ipcMain.handle('cv', (_e, method, args) => cv(method, ...(args || [])));
ipcMain.on('cv-res', (_e, { req, result }) => { const w = cvWaiters.get(req); if (w) { cvWaiters.delete(req); w(result); } });
ipcMain.handle('chat-action', (_e, id, action, value) => /^[0-9a-f-]{36}$/i.test(id || '') && ['star', 'rename', 'delete'].includes(action) ? cv('chatAction', id, action, value) : 'bad');
ipcMain.on('go', (_e, p) => { if (chatView && typeof p === 'string' && p.startsWith('/')) chatView.webContents.loadURL('https://claude.ai' + p); });

// ---------- Queue: messages written while usage is used up, sent automatically once it resets ----------
cfg.queue = Array.isArray(cfg.queue) ? cfg.queue : [];
let usageState = { limited: false, resetsAt: null, limits: [] };
const pushQueue = () => { saveCfg(); if (win) win.webContents.send('queue', cfg.queue); if (chatView) chatView.webContents.send('queue', cfg.queue); };
ipcMain.handle('queue-list', () => cfg.queue);
ipcMain.handle('queue-add', (_e, item) => {
  cfg.queue.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), text: String(item.text || ''), chatId: item.chatId || null, projectId: item.projectId || null, at: new Date().toISOString() });
  pushQueue(); return cfg.queue;
});
ipcMain.handle('queue-remove', (_e, id) => { cfg.queue = cfg.queue.filter(q => q.id !== id); pushQueue(); return cfg.queue; });
ipcMain.handle('usage', async () => { const u = await cv('usage'); if (u && !u.error) usageState = u; return usageState; });
let queueBusy = false;
async function processQueue(force) {
  if (queueBusy || !cfg.queue.length || !chatView) return;
  queueBusy = true;
  try {
    const u = await cv('usage');
    if (u && !u.error) { usageState = u; if (win) win.webContents.send('usage', u); }
    if (!u || u.error || u.limited || claudeBusy) return;
    const item = cfg.queue[0];
    const want = item.chatId ? 'https://claude.ai/chat/' + item.chatId : item.projectId ? 'https://claude.ai/project/' + item.projectId : 'https://claude.ai/new';
    if (!chatView.webContents.getURL().startsWith(want)) {
      chatView.webContents.loadURL(want);
      await new Promise(r => chatView.webContents.once('did-finish-load', r));
      await sleep(4000);
    }
    const r = await sendPrompt(item.text);
    if (r === 'ok') { cfg.queue.shift(); pushQueue(); if (win) win.webContents.send('queue-sent', item); }
  } catch {} finally { queueBusy = false; }
}
setInterval(processQueue, 60 * 1000);
setInterval(async () => { const u = await cv('usage'); if (u && !u.error) { usageState = u; if (win) win.webContents.send('usage', u); } }, 5 * 60 * 1000);
ipcMain.handle('stop-reply', () => chatView && chatView.webContents.executeJavaScript(`(() => {
  const b = [...document.querySelectorAll('button[aria-label]')].find(b => /stop/i.test(b.getAttribute('aria-label')));
  if (b) b.click(); return !!b;
})()`).catch(() => false));
ipcMain.on('new-chat', () => chatView && chatView.webContents.loadURL('https://claude.ai/new'));
let claudeBusy = false, hasDraft = false;
ipcMain.on('claude-state', (_e, s) => { if (!s.key) { claudeBusy = !!s.busy; hasDraft = !!s.draft; } if (win) win.webContents.send('claude-state', s); });
ipcMain.on('draft', (_e, d) => { hasDraft = !!d; });
function saveSession() {
  try { if (chatView) cfg.lastUrl = chatView.webContents.getURL(); } catch {}
  saveCfg();
}
app.on('before-quit', saveSession);

// ---------- Auto-update (the bootstrap downloads; this decides when to switch over) ----------
const updater = global.__updater;
let updatePending = 0;
function maybeApplyUpdate() {
  // Only restart when you're not looking, Claude isn't mid-reply and nothing is typed.
  if (!updatePending || !updater || !win || win.isDestroyed()) return;
  if (win.isFocused() || claudeBusy || hasDraft) return;
  saveSession();
  updater.restart();
}
ipcMain.handle('app-version', () => (updater ? updater.version : 0));
ipcMain.on('apply-update', () => { if (updater) { saveSession(); updater.restart(); } });
ipcMain.on('focus-chat', () => chatView && chatView.webContents.focus());
ipcMain.handle('get-extensions', () => extInfo.map(({ dir, profile, ...rest }) => ({ ...rest, disabled: cfg.disabled.includes(rest.id) })));
ipcMain.handle('toggle-extension', (_e, id) => {
  const ext = extInfo.find(x => x.id === id);
  if (cfg.disabled.includes(id)) cfg.disabled = cfg.disabled.filter(x => x !== id);
  else if (ext && ext.candidate) cfg.disabled.push(id);
  else if (!cfg.forceInclude.includes(id)) cfg.forceInclude.push(id);
  else cfg.forceInclude = cfg.forceInclude.filter(x => x !== id);
  saveCfg();
  return 'restart';
});
ipcMain.handle('open-ext-popup', (_e, id) => {
  const ext = extInfo.find(x => x.id === id);
  if (!ext || !ext.loaded) return false;
  const page = ext.popup || 'options.html';
  const w = new BrowserWindow({ width: 420, height: 640, title: ext.name, autoHideMenuBar: true, backgroundColor: '#111', webPreferences: { session: session.defaultSession } });
  w.loadURL(`chrome-extension://${ext.loadedId}/${page.replace(/^\//, '')}`);
  return true;
});
ipcMain.handle('resync-logins', async () => {
  for (const ext of extInfo) if (ext.candidate && !cfg.disabled.includes(ext.id)) syncStorage(ext, true);
  return 'restart';
});
ipcMain.handle('restart', () => { app.relaunch(); app.exit(0); });
ipcMain.handle('get-mode', () => cfg.mode || 'immersive');
ipcMain.on('set-mode', (_e, m) => { cfg.mode = m; saveCfg(); });
ipcMain.on('chat-reload', () => chatView && chatView.webContents.reload());

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(async () => {
  if (!gotLock) return;
  if (updater) {
    updater.onReady(v => { updatePending = v; if (win) win.webContents.send('update-ready', v); maybeApplyUpdate(); });
    setInterval(maybeApplyUpdate, 60 * 1000);
  }
  session.defaultSession.setUserAgent(CHROME_UA);
  // Microphone for claude.ai dictation / voice; clipboard for its copy buttons.
  const okOrigin = u => /^https:\/\/([a-z0-9-]+\.)*claude\.ai/i.test(u || '');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(['media', 'clipboard-sanitized-write', 'clipboard-read', 'notifications'].includes(perm) && okOrigin(details.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => ['media', 'clipboard-sanitized-write', 'clipboard-read'].includes(perm) && okOrigin(origin));
  session.defaultSession.webRequest.onBeforeSendHeaders((d, cb) => {
    const h = d.requestHeaders;
    if (authIds.has(d.webContentsId) || (isAuthUrl(d.url) && d.resourceType === 'mainFrame')) {
      // Sign-in windows present as Firefox, which sends no client-hint headers.
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
      h['User-Agent'] = FIREFOX_UA;
      return cb({ requestHeaders: h });
    }
    for (const k of Object.keys(h)) if (/^sec-ch-ua$/i.test(k)) h[k] = `"Chromium";v="${process.versions.chrome.split('.')[0]}", "Google Chrome";v="${process.versions.chrome.split('.')[0]}", "Not?A_Brand";v="99"`;
    cb({ requestHeaders: h });
  });
  await loadExtensions();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
