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
  for (const loc of ['en', 'en_US', 'en_GB']) {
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
    const isClaudeExt = /claude/i.test(name); // skip Claude in Chrome itself
    const candidate = !isClaudeExt && (cfg.forceInclude.includes(e.id) || (hitsClaude && (money || patterns.length < 40)) || (allUrls && money));
    out.push({ id: e.id, name, desc, version: e.version, dir: e.dir, profile: e.profile, candidate, money, hitsClaude, popup: (m.action || m.browser_action || {}).default_popup || null, loaded: false, error: null });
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
    if (!ext.candidate || cfg.disabled.includes(ext.id)) continue;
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

// ---------- Windows ----------
function createWindow() {
  const wb = cfg.bounds || {};
  win = new BrowserWindow({
    width: wb.width || 1500, height: wb.height || 900, x: wb.x, y: wb.y, minWidth: 900, minHeight: 600,
    backgroundColor: '#05050b', title: 'Claude Screen',
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#05050b', symbolColor: '#e8e2d8', height: 38 },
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
    webPreferences: { preload: path.join(__dirname, 'preload-chat.js'), contextIsolation: true, sandbox: false, session: session.defaultSession }
  });
  if (chatView.setBorderRadius) chatView.setBorderRadius(16);
  chatView.setBackgroundColor('#1f1e1d');
  win.contentView.addChildView(chatView);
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
  if (b.hidden) { chatView.setVisible(false); return; }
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
ipcMain.handle('send-prompt', async (_e, text) => {
  if (!chatView || !text || !text.trim()) return 'empty';
  const wc = chatView.webContents;
  const ok = await wc.executeJavaScript(`(() => {
    const ed = document.querySelector('div.ProseMirror[contenteditable="true"]') || document.querySelector('[contenteditable="true"][role="textbox"]') || document.querySelector('div[contenteditable="true"]') || document.querySelector('textarea');
    if (!ed) return false;
    ed.focus();
    if (ed.isContentEditable) { const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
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
});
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
ipcMain.on('copy-text', (_e, t) => clipboard.writeText(String(t || '')));
// Star / rename / delete: run inside claude.ai (where you're signed in).
let actionSeq = 0;
const actionWaiters = new Map();
ipcMain.handle('chat-action', (_e, id, action, value) => new Promise(resolve => {
  if (!chatView || !/^[0-9a-f-]{36}$/i.test(id || '') || !['star', 'rename', 'delete'].includes(action)) return resolve('bad');
  const req = ++actionSeq;
  actionWaiters.set(req, resolve);
  chatView.webContents.send('chat-action', { req, id, action, value });
  setTimeout(() => { if (actionWaiters.has(req)) { actionWaiters.delete(req); resolve('timeout'); } }, 15000);
}));
ipcMain.on('chat-action-result', (_e, { req, result }) => { const w = actionWaiters.get(req); if (w) { actionWaiters.delete(req); w(result); } });
ipcMain.handle('stop-reply', () => chatView && chatView.webContents.executeJavaScript(`(() => {
  const b = [...document.querySelectorAll('button[aria-label]')].find(b => /stop/i.test(b.getAttribute('aria-label')));
  if (b) b.click(); return !!b;
})()`).catch(() => false));
ipcMain.on('new-chat', () => chatView && chatView.webContents.loadURL('https://claude.ai/new'));
let claudeBusy = false, hasDraft = false;
ipcMain.on('claude-state', (_e, s) => { if (!s.key) claudeBusy = !!s.busy; if (win) win.webContents.send('claude-state', s); });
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
