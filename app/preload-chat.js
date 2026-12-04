// Runs inside claude.ai. Watches the page and reports what Claude is doing: idle / listening / thinking / talking.
const { ipcRenderer } = require('electron');
let testMode = false;

let codeGrow = 0, lastCodeLen = 0;
let lastLen = 0, lastGrowth = 0, lastKey = 0, lastSent = '', lastMsgEl = null, totalChars = 0;

function q(sel, root = document) { try { return root.querySelector(sel); } catch { return null; } }
function qa(sel, root = document) { try { return [...root.querySelectorAll(sel)]; } catch { return []; } }

function isBusy() {
  if (q('[data-is-streaming="true"]')) return true;
  const stop = qa('button[aria-label]').find(b => /stop/i.test(b.getAttribute('aria-label')) && b.offsetParent);
  return !!stop;
}

function lastAssistant() {
  const streaming = qa('[data-is-streaming]');
  if (streaming.length) return streaming[streaming.length - 1];
  const r = qa('.font-claude-response, .font-claude-message, [data-testid*="assistant"]');
  return r[r.length - 1] || null;
}

// Walks the reply's text nodes (cheap, no layout). Code blocks and the thinking block are left out.
function responseText(el) {
  if (!el) return { text: '', inCode: false };
  const scope = qa('.standard-markdown, .progressive-markdown', el).filter(p => !p.closest('[class*="thinking" i], details'));
  const roots = scope.length ? scope.filter(p => !scope.some(o => o !== p && o.contains(p))) : [el];
  let out = '', lastBlock = null, lastNodeInCode = false;
  for (const root of roots) {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      if (!n.nodeValue.trim()) continue;
      const par = n.parentElement;
      if (!par) continue;
      if (par.closest('pre, [class*="code-block" i]')) { lastNodeInCode = true; continue; }
      if (par.closest('button, [class*="thinking" i]')) continue;
      lastNodeInCode = false;
      const block = par.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th') || root;
      if (lastBlock && block !== lastBlock) out += '\n';
      lastBlock = block;
      out += n.nodeValue;
    }
    lastBlock = null; out += '\n';
  }
  return { text: out.trim(), inCode: lastNodeInCode };
}

function tick() {
  const now = performance.now();
  const busy = isBusy();
  const el = lastAssistant();
  if (el !== lastMsgEl) { lastMsgEl = el; lastLen = 0; lastCodeLen = 0; }
  const { text, inCode } = responseText(el);
  let delta = 0;
  if (text.length > lastLen) { delta = text.length - lastLen; lastGrowth = now; totalChars += delta; }
  lastLen = text.length;
  const codeLen = el ? qa('pre', el).reduce((a, p) => a + p.textContent.length, 0) : 0;
  if (codeLen > lastCodeLen) { delta += Math.min(40, codeLen - lastCodeLen); codeGrow = now; }
  lastCodeLen = codeLen;

  let state = 'idle';
  if (busy) state = ((now - lastGrowth < 700 && text.length > 0) || now - codeGrow < 700) ? 'talking' : 'thinking';
  else if (now - lastKey < 1500) state = 'listening';

  const payload = { state, delta, busy, draft: !!(typeof composerText === 'function' && composerText().trim()) };
  const sig = state + '|' + delta + '|' + payload.draft;
  if (sig !== lastSent || delta) { lastSent = sig; ipcRenderer.send('claude-state', payload); }
}

window.addEventListener('keydown', e => {
  const t = e.target;
  if (t && (t.isContentEditable || /INPUT|TEXTAREA/.test(t.tagName))) {
    lastKey = performance.now();
    ipcRenderer.send('claude-state', { state: 'listening', key: true, delta: 0, text: '' });
  }
}, true);

setInterval(tick, 90);

// ---------- Full conversation, for the in-visuals chat ----------
const USER_SEL = '[data-testid="user-message"], .font-user-message';
const CLAUDE_SEL = '.font-claude-response, .font-claude-message';
const mdCache = new WeakMap();

function blockMd(root) {
  const lines = [];
  (function walk(n) {
    for (const c of n.children) {
      const t = c.tagName;
      if (t === 'BUTTON' || t === 'SVG' || t === 'svg' || c.matches('[class*="thinking" i]')) continue;
      if (t === 'PRE') { const code = c.querySelector('code') || c; lines.push('```\n' + code.textContent.replace(/\n$/, '') + '\n```'); }
      else if (/^H[1-6]$/.test(t)) lines.push('## ' + c.textContent.trim());
      else if (t === 'LI') lines.push('• ' + c.textContent.trim());
      else if (t === 'P' || t === 'BLOCKQUOTE') lines.push(c.textContent.trim());
      else if (t === 'TABLE') lines.push([...c.querySelectorAll('tr')].map(r => [...r.children].map(x => x.textContent.trim()).join(' | ')).join('\n'));
      else if (t === 'UL' || t === 'OL' || t === 'DIV' || t === 'SECTION' || t === 'ARTICLE') walk(c);
      else if (c.textContent.trim()) lines.push(c.textContent.trim());
    }
  })(root);
  return lines.filter(Boolean).join('\n\n');
}

function messageMd(el, role) {
  const len = el.textContent.length;
  const hit = mdCache.get(el);
  if (hit && hit.len === len) return hit.md;
  let md;
  if (role === 'user') md = el.innerText.trim();
  else {
    const parts = qa('.standard-markdown, .progressive-markdown', el).filter(p => !p.closest('[class*="thinking" i], details'));
    const roots = parts.filter(p => !parts.some(o => o !== p && o.contains(p)));
    md = roots.length ? roots.map(blockMd).join('\n\n') : blockMd(el) || el.innerText.trim();
  }
  mdCache.set(el, { len, md });
  return md;
}

let lastTranscriptSig = '';
function domTranscript() {
  const all = qa(USER_SEL + ', ' + CLAUDE_SEL);
  const els = all.filter(el => !all.some(o => o !== el && el.contains(o))); // innermost only
  return els.map(el => { const role = el.matches(USER_SEL) ? 'user' : 'claude'; return { role, text: messageMd(el, role) }; });
}

// ---- Full history (with tool steps) from claude.ai's own conversation data ----
let apiMsgsRaw = null, apiMsgs = null, apiFor = null, apiStamp = null, apiLoading = false, liveText = '';
const chatUpdated = new Map(); // chat id -> updated_at, from the sidebar list
const currentChatId = () => { const m = /\/chat\/([0-9a-f-]{36})/i.exec(location.pathname); return m ? m[1] : null; };

function findMessages(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 5) return null;
  if (Array.isArray(o.chat_messages)) return o.chat_messages;
  if (Array.isArray(o)) {
    if (o.length && o.every(m => m && typeof m === 'object' && 'sender' in m)) return o;
    for (const x of o) { const r = findMessages(x, depth + 1); if (r) return r; }
    return null;
  }
  for (const k of Object.keys(o)) { const v = o[k]; if (v && typeof v === 'object') { const r = findMessages(v, depth + 1); if (r) return r; } }
  return null;
}
function activeBranch(msgs, leaf) {
  const byId = new Map(msgs.map(m => [m.uuid, m]));
  if (leaf && byId.has(leaf)) {
    const chain = [], seen = new Set();
    for (let m = byId.get(leaf); m && !seen.has(m.uuid); m = byId.get(m.parent_message_uuid)) { seen.add(m.uuid); chain.push(m); }
    return chain.reverse();
  }
  return msgs.slice().sort((x, y) => (x.index ?? 0) - (y.index ?? 0));
}
function short(v, n = 70) { v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v; }
function toolLabel(name, input) {
  const raw = String(name || 'tool');
  const n = raw.replace(/^mcp__/, '').replace(/__/g, ' › ').replace(/_/g, ' ');
  const i = input && typeof input === 'object' ? input : {};
  const hint = i.query || i.url || i.command || i.path || i.file_path || i.description || i.text || i.action || '';
  if (/web_search/i.test(raw)) return 'Searched the web: ' + short(hint);
  if (/web_fetch/i.test(raw)) return 'Read page: ' + short(hint);
  if (/claude-in-chrome|Claude_Browser/i.test(raw)) return 'Browser › ' + n.split(' › ').pop() + (hint ? ': ' + short(hint) : '');
  if (/computer/i.test(raw)) return 'Computer › ' + n.split(' › ').pop() + (hint ? ': ' + short(hint) : '');
  if (/^bash$|device_bash/i.test(raw)) return 'Ran a command' + (hint ? ': ' + short(hint) : '');
  return n + (hint ? ': ' + short(hint) : '');
}
// Attached images: fetched here (same site as claude.ai, so your login applies) and passed on as data URLs.
const imgCache = new Map(); // key -> data URL | 'pending' | 'failed'
function collectUrls(o, out = [], depth = 0) {
  if (!o || typeof o !== 'object' || depth > 3) return out;
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && /url/i.test(k) && /^(\/|https:\/\/([a-z0-9-]+\.)*claude\.ai\/)/.test(v)) out.push({ k, v });
    else if (v && typeof v === 'object') collectUrls(v, out, depth + 1);
  }
  return out;
}
function rankUrl(u) { return /preview/i.test(u.k + u.v) ? 0 : /thumb/i.test(u.k + u.v) ? 1 : 2; }
async function loadImage(key, urls) {
  imgCache.set(key, 'pending');
  for (const u of urls) {
    try {
      const r = await fetch(u.v, { credentials: 'include' });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !/^image\//.test(type)) continue;
      const blob = await r.blob();
      const data = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });
      if (data) { imgCache.set(key, data); lastTranscriptSig = ''; return; }
    } catch {}
  }
  imgCache.set(key, 'failed'); lastTranscriptSig = '';
}
function isImageFile(f) {
  const kind = String(f.file_kind || f.kind || f.file_type || '');
  return /image/i.test(kind) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.file_name || f.name || '');
}

function toEntry(m) {
  const role = /human|user/i.test(m.sender || '') ? 'user' : 'claude';
  const parts = [], images = [], otherFiles = [];
  const pendingCards = new Map(); // tool_use id -> index in parts
  for (const b of Array.isArray(m.content) ? m.content : []) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && b.text) parts.push(b.text);
    else if (b.type === 'tool_use' || b.type === 'server_tool_use') {
      const name = String(b.name || ''), inp = b.input || {};
      if (/SendUserFile|present_files/i.test(name) && Array.isArray(inp.files)) {
        for (const f of inp.files) parts.push('⟦file⟧' + String(f).split(/[\\/]/).pop());
      } else if (/claude-artifacts__(publish|create_from_type|edit_version)|^Artifact$/i.test(name)) {
        pendingCards.set(b.id, parts.length);
        parts.push('⟦artifact⟧' + (inp.title || inp.label || 'Artifact') + '|');
      } else parts.push('⚙ ' + toolLabel(name, inp));
    } else if (b.type === 'tool_result' && pendingCards.has(b.tool_use_id)) {
      const txt = JSON.stringify(b.content || '');
      const url = (txt.match(/https:\/\/claude\.ai\/[^\s"'\\)<>]+/) || [])[0];
      const t = (txt.match(/"title\\?"\s*:\s*\\?"([^"\\]+)/) || [])[1];
      const idx = pendingCards.get(b.tool_use_id);
      const cur = parts[idx].slice('⟦artifact⟧'.length).split('|')[0];
      parts[idx] = '⟦artifact⟧' + (t && cur === 'Artifact' ? t : cur) + '|' + (url || '');
    }
  }
  if (!parts.length && typeof m.text === 'string' && m.text) parts.push(m.text);
  const files = [...(m.files || []), ...(m.files_v2 || []), ...(m.attachments || [])];
  const seen = new Set();
  for (const f of files) {
    if (!f || typeof f !== 'object') continue;
    const key = f.file_uuid || f.uuid || f.id || f.file_name;
    if (seen.has(key)) continue; seen.add(key);
    if (isImageFile(f)) {
      const urls = collectUrls(f).sort((a, b) => rankUrl(a) - rankUrl(b));
      if (!imgCache.has(key) && urls.length) loadImage(key, urls);
      const src = imgCache.get(key);
      images.push({ name: f.file_name || 'image', src: src && src.startsWith('data:') ? src : null, failed: src === 'failed' || !urls.length });
    } else otherFiles.push(f.file_name || 'file');
  }
  if (otherFiles.length) parts.push('📎 ' + otherFiles.join(', '));
  return { role, text: parts.join('\n\n'), images };
}
async function loadConversation(id) {
  if (apiLoading) return;
  apiLoading = true;
  try {
    await ensureOrg();
    const data = await getJson(`/api/organizations/${orgId}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`);
    const msgs = findMessages(data);
    if (msgs && id === currentChatId()) {
      apiMsgsRaw = activeBranch(msgs, data.current_leaf_message_uuid);
      apiMsgs = apiMsgsRaw.map(toEntry).filter(e => e.text || e.images.length);
      apiFor = id; apiStamp = data.updated_at || chatUpdated.get(id) || null;
      // Drop the live copy only once the saved copy contains the latest turn.
      const domUser = [...domTranscript()].reverse().find(m => m.role === 'user');
      const n = t => (t || '').replace(/\s+/g, '');
      if (!isBusy() && (!domUser || apiMsgs.some(m => m.role === 'user' && n(m.text) === n(domUser.text)))) liveText = '';
      lastTranscriptSig = '';
    }
  } catch { /* fall back to reading the page */ }
  apiLoading = false;
}

let wasBusyT = false, lastBusyPoll = 0;
function transcript() {
  const id = currentChatId(), busy = isBusy();
  if (id !== apiFor) { apiMsgs = null; apiMsgsRaw = null; apiFor = null; liveText = ''; if (id) loadConversation(id); }
  else if (id && !busy && !apiLoading && chatUpdated.get(id) && chatUpdated.get(id) !== apiStamp) loadConversation(id);
  if (wasBusyT && !busy && id) { setTimeout(() => loadConversation(id), 1200); setTimeout(() => loadConversation(id), 5000); } // reply finished: pull the final version
  if (busy && id && !apiLoading && Date.now() - lastBusyPoll > 10000) { lastBusyPoll = Date.now(); loadConversation(id); } // long tasks: show tool steps as they happen
  wasBusyT = busy;

  const dom = domTranscript();
  let msgs;
  if (apiMsgs) {
    if (lastTranscriptSig === '' && apiMsgsRaw) apiMsgs = apiMsgsRaw.map(toEntry).filter(e => e.text || e.images.length); // picks up images that just loaded
    msgs = apiMsgs.slice();
    // While Claude is replying (or until the saved copy catches up), show the live text from the page.
    const streamEl = q('[data-is-streaming="true"]');
    const domLast = dom.length && dom[dom.length - 1].role === 'claude' ? dom[dom.length - 1].text : '';
    if (busy) liveText = (streamEl && (messageMd(streamEl, 'claude') || streamEl.innerText.trim())) || domLast || liveText || '…';
    if (liveText) {
      const norm = t => (t || '').replace(/\s+/g, '');
      // Everything on the page after the last message the saved copy already has (e.g. several messages sent mid-reply).
      const lastApiUser = [...msgs].reverse().find(m => m.role === 'user');
      let idx = -1;
      if (lastApiUser) for (let i = dom.length - 1; i >= 0; i--) if (dom[i].role === 'user' && norm(dom[i].text) === norm(lastApiUser.text)) { idx = i; break; }
      const tail = idx >= 0 ? dom.slice(idx + 1) : dom.filter(m => m.role === 'user' && !msgs.some(a => a.role === 'user' && norm(a.text) === norm(m.text)));
      msgs.push(...tail);
      const last = msgs[msgs.length - 1];
      if (last && last.role === 'claude') msgs[msgs.length - 1] = { ...last, text: liveText.length > last.text.length ? liveText : last.text, live: busy };
      else msgs.push({ role: 'claude', text: liveText, live: busy });
    }
  } else msgs = dom;

  const loggedOut = /\/login|\/signup/.test(location.pathname) || (!!q('input[type="email"]') && !q('[contenteditable="true"]'));
  const attention = needsAttention();
  const sig = location.pathname + '|' + loggedOut + '|' + attention + '|' + modelLabel() + '|' + permLabel() + '|' + composerText() + '|' + isDictating() + '|' + msgs.length + '|' + msgs.reduce((a, m) => a + m.text.length + (m.images || []).filter(i => i.src || i.failed).length * 7, 0);
  if (sig === lastTranscriptSig) return;
  lastTranscriptSig = sig;
  ipcRenderer.send('transcript', { url: location.pathname, msgs, loggedOut, attention, model: modelLabel(), perm: permLabel(), composer: composerText(), dictating: isDictating() });
}

// Approval prompts, questions and other cards only claude.ai can show.
function needsAttention() {
  const btn = qa('button').find(b => b.offsetParent && /^(allow|always allow|allow once|allow for this chat|deny|don.t allow|approve|reject|submit|skip)\b/i.test(b.textContent.trim()));
  const dlg = qa('[role="dialog"], [role="alertdialog"]').find(d => d.offsetParent && d.textContent.trim().length > 0);
  return !!(btn || dlg);
}
// (v6) the real claude.ai page is shown, so the conversation is no longer mirrored

// ---------- Chat list for the sidebar (same list claude.ai's own sidebar shows) ----------
let orgId = null, lastChatsSig = '';
async function getJson(url) {
  const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}
async function ensureOrg() {
  if (orgId) return orgId;
  const orgs = await getJson('/api/organizations');
  const pick = orgs.find(o => (o.capabilities || []).includes('chat')) || orgs[0];
  orgId = pick && pick.uuid;
  return orgId;
}
async function loadChats() {
  const onClaude = /(^|\.)claude\.ai$/.test(location.hostname);
  if (!onClaude && !testMode) return; // only claude.ai pages have the chat list
  let chats = null;
  try {
    await ensureOrg();
    if (orgId) {
      const list = await getJson(`/api/organizations/${orgId}/chat_conversations?limit=200`);
      chats = (Array.isArray(list) ? list : list.data || []).map(c => ({ id: c.uuid, name: c.name || '', updated: c.updated_at, starred: !!c.is_starred, project: c.project ? { id: c.project.uuid, name: c.project.name } : null }));
    }
  } catch { orgId = null; }
  if (!chats) {
    // Fallback: read the links claude.ai has on the page.
    const seen = new Set();
    chats = qa('a[href^="/chat/"]').map(a => ({ id: a.getAttribute('href').split('/')[2], name: a.textContent.trim(), updated: null, starred: false }))
      .filter(c => c.id && !seen.has(c.id) && seen.add(c.id));
  }
  chats.forEach(c => { if (c.updated) chatUpdated.set(c.id, c.updated); });
  const sig = chats.map(c => c.id + c.name + c.updated + c.starred).join('|');
  if (sig === lastChatsSig) return;
  lastChatsSig = sig;
  ipcRenderer.send('chats', chats);
}
let lastPath = '';

ipcRenderer.on('refresh-chats', () => loadChats());
let wasBusyForList = false;


// ---------- Bridge: everything the app asks claude.ai to do ----------
const sleepP = ms => new Promise(r => setTimeout(r, ms));
const visible = el => !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
function btnByLabel(rx) { return qa('button[aria-label]').find(b => rx.test(b.getAttribute('aria-label')) && visible(b)); }
function modelLabel() { const b = btnByLabel(/^Model:/i); return b ? b.getAttribute('aria-label').replace(/^Model:\s*/i, '') : ''; }
function permLabel() { const b = btnByLabel(/^Permission mode:/i); return b ? b.getAttribute('aria-label').replace(/^Permission mode:\s*/i, '') : ''; }
function composerEl() { return q('div.ProseMirror[contenteditable="true"]') || q('[contenteditable="true"][role="textbox"]') || q('div[contenteditable="true"]'); }
function composerText() { const e = composerEl(); return e ? e.innerText.replace(/\n$/, '') : ''; }
function dictateBtn() { return btnByLabel(/dictat|stop recording|stop dictation/i); }
function isDictating() { const b = dictateBtn(); return !!(b && (/stop/i.test(b.getAttribute('aria-label')) || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('data-state') === 'on')); }

// A real-looking click that React / Radix menus respond to.
function press(el) {
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, composed: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true, pointerId: 1 };
  el.dispatchEvent(new PointerEvent('pointerover', o)); el.dispatchEvent(new PointerEvent('pointerenter', o)); el.dispatchEvent(new MouseEvent('mouseover', o));
  el.dispatchEvent(new PointerEvent('pointerdown', o)); el.dispatchEvent(new MouseEvent('mousedown', o));
  el.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); el.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 }));
  return true;
}
function key(el, k) { (el || document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })); }
const openMenus = () => qa('[role="menu"]').filter(visible);
function readMenu() {
  const menus = openMenus(); const top = menus[menus.length - 1];
  if (!top) return null;
  const items = qa('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]', top).filter(el => el.closest('[role="menu"]') === top && visible(el));
  return items.map((el, i) => {
    const lines = el.innerText.split('\n').map(t => t.trim()).filter(Boolean);
    return { i, title: lines[0] || '', detail: lines.slice(1).join(' · '), checked: el.getAttribute('aria-checked') === 'true' || el.getAttribute('data-state') === 'checked' || !!el.querySelector('[data-state="checked"]'), sub: el.getAttribute('aria-haspopup') === 'menu' || el.hasAttribute('data-has-submenu') || el.getAttribute('aria-expanded') !== null, disabled: el.getAttribute('aria-disabled') === 'true' };
  });
}
async function waitFor(fn, ms = 1500) { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleepP(60); } return null; }

const bridge = {
  async usage() {
    await ensureOrg();
    const u = await getJson(`/api/organizations/${orgId}/usage`);
    const limits = (u.limits || []).map(l => ({ kind: l.kind, group: l.group, percent: l.percent_precise ?? l.percent, resets: l.resets_at }));
    if (!limits.length) for (const [k, v] of [['session', u.five_hour], ['weekly', u.seven_day]]) if (v) limits.push({ kind: k, group: k, percent: v.utilization, resets: v.resets_at });
    const over = limits.filter(l => l.percent >= 100);
    const locked = [u.five_hour, u.seven_day].some(v => v && v.locked_reason);
    const res = { limited: over.length > 0 || locked, resetsAt: over.map(l => l.resets).sort().pop() || null, limits };
    usageNow = res; renderQueueUi();
    return res;
  },
  async account() {
    const out = { name: '', plan: '' };
    try { const a = await getJson('/api/account'); out.name = a.display_name || a.full_name || a.name || (a.email_address || '').split('@')[0]; } catch {}
    try { const orgs = await getJson('/api/organizations'); const o = orgs.find(x => (x.capabilities || []).includes('chat')) || orgs[0]; const caps = (o && o.capabilities) || []; out.plan = caps.includes('claude_max') ? 'Max' : caps.includes('claude_pro') ? 'Pro' : caps.includes('raven') ? 'Team' : 'Free'; } catch {}
    return out;
  },
  async projects() {
    await ensureOrg();
    const list = await getJson(`/api/organizations/${orgId}/projects?include_harmony_projects=true&limit=200&with_own_projects=true`);
    return (Array.isArray(list) ? list : list.data || []).map(p => ({ id: p.uuid, name: p.name, desc: p.description || '', starred: !!p.is_starred, updated: p.updated_at }));
  },
  async go(path) { if (typeof path === 'string' && path.startsWith('/')) location.href = path; return 'ok'; },
  // Menus (model, effort, permission mode, + menu): open claude.ai's own menu and report its items.
  async menuOpen(labelRx) {
    bridge.menuClose();
    await sleepP(80);
    const rx = new RegExp(labelRx, 'i');
    const b = btnByLabel(rx) || qa('button').find(x => rx.test(x.innerText.trim()) && visible(x));
    if (!b) return { error: 'not-found' };
    press(b);
    let items = await waitFor(() => openMenus().length && readMenu(), 900);
    if (!items) { b.focus(); key(b, 'Enter'); items = await waitFor(() => openMenus().length && readMenu(), 900); }
    return items ? { items } : { error: 'no-menu' };
  },
  async menuStep(i) {
    const before = openMenus().length;
    const menus = openMenus(); const top = menus[menus.length - 1];
    if (!top) return { error: 'closed' };
    const items = qa('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]', top).filter(el => el.closest('[role="menu"]') === top && visible(el));
    const el = items[i]; if (!el) return { error: 'no-item' };
    const sub = el.getAttribute('aria-haspopup') === 'menu' || el.getAttribute('aria-expanded') !== null;
    if (sub) {
      el.focus(); press(el); key(el, 'ArrowRight');
      const opened = await waitFor(() => openMenus().length > before, 900);
      if (opened) return { items: readMenu() };
    } else press(el);
    await sleepP(250);
    if (openMenus().length > 0 && openMenus().length >= before && !sub) { /* menus that stay open (e.g. toggles) */ return { items: readMenu(), stayed: true }; }
    return { done: true };
  },
  menuClose() { for (let k = 0; k < 4 && openMenus().length; k++) key(document.activeElement, 'Escape'); return 'ok'; },
  // Retry / edit / copy on a message, by its position in the conversation.
  async msgAction(index, action, text) {
    const arts = qa('article[aria-label^="Message"]');
    const art = arts[index];
    if (!art) return 'no-message';
    art.scrollIntoView({ block: 'center' });
    for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) art.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, { bubbles: true }));
    await sleepP(150);
    const find = rx => qa('button[aria-label]', art).find(b => rx.test(b.getAttribute('aria-label'))) || qa('button', art).find(b => rx.test(b.innerText.trim()));
    if (action === 'retry') {
      const b = find(/^retry$|regenerate/i); if (!b) return 'no-button';
      press(b);
      const m = await waitFor(() => openMenus().length && readMenu(), 600); // some versions ask how to retry
      if (m && m.length) await bridge.menuStep(0);
      return 'ok';
    }
    if (action === 'edit') {
      const b = find(/^edit$/i); if (!b) return 'no-button';
      press(b);
      const ta = await waitFor(() => q('textarea', art) || q('textarea'), 1500);
      if (!ta) return 'no-editor';
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, text); ta.dispatchEvent(new Event('input', { bubbles: true }));
      await sleepP(150);
      const save = qa('button', art).find(x => /^(save|send|submit|update)$/i.test(x.innerText.trim()) || /save|send|submit/i.test(x.getAttribute('aria-label') || ''));
      if (save) { press(save); return 'ok'; }
      key(ta, 'Enter'); return 'ok';
    }
    return 'bad-action';
  },
  async dictate(on) {
    const b = dictateBtn(); if (!b) return 'no-button';
    if (!!on !== isDictating()) press(b);
    await sleepP(300);
    return isDictating() ? 'on' : 'off';
  },
  clearComposer() { const e = composerEl(); if (e) { e.focus(); document.execCommand('selectAll'); document.execCommand('delete'); } return 'ok'; },
  // Sidebar items that only claude.ai has a page for (Artifacts, Scheduled, Plugins…): click its own link.
  async navClick(text) {
    const rx = new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
    const el = qa('a, button, [role="link"]').find(x => rx.test((x.innerText || '').trim()));
    if (!el) return 'not-found';
    press(el); return 'ok';
  },
  async chatAction(id, action, value) {
    await ensureOrg();
    const url = `/api/organizations/${orgId}/chat_conversations/${id}`;
    const r = action === 'delete' ? await fetch(url, { method: 'DELETE', credentials: 'include' })
      : await fetch(url, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'star' ? { is_starred: !!value } : { name: String(value).slice(0, 200) }) });
    if (!r.ok) return 'http ' + r.status;
    lastChatsSig = ''; loadChats();
    if (action === 'delete' && currentChatId() === id) location.href = '/new';
    return 'ok';
  }
};
ipcRenderer.on('cv-req', async (_e, { req, method, args }) => {
  let result;
  try { result = bridge[method] ? await bridge[method](...(args || [])) : { error: 'no-method' }; }
  catch (err) { result = { error: String(err && err.message || err) }; }
  ipcRenderer.send('cv-res', { req, result });
});

// ---------- v6: things added on top of the real claude.ai page ----------
let usageNow = { limited: false, resetsAt: null }, queueNow = [];
const onClaude = () => /(^|\.)claude\.ai$/.test(location.hostname) || testMode;

// Title bar follows claude.ai's light / dark colours.
let lastColors = '';
setInterval(() => {
  if (!document.body) return;
  const cs = getComputedStyle(document.body);
  let bg = cs.backgroundColor;
  if (!bg || bg === 'rgba(0, 0, 0, 0)') bg = getComputedStyle(document.documentElement).backgroundColor;
  const toHex = c => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || ''); return m ? '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('') : null; };
  const hex = toHex(bg); if (!hex) return;
  const lum = parseInt(hex.slice(1, 3), 16) * .299 + parseInt(hex.slice(3, 5), 16) * .587 + parseInt(hex.slice(5, 7), 16) * .114;
  const sig = hex;
  if (sig !== lastColors) { lastColors = sig; ipcRenderer.send('page-colors', { bg: hex, fg: lum > 140 ? '#3d3d3a' : '#e8e6df', dark: lum <= 140 }); }
}, 1500);

// When usage is used up: Enter / Send puts the message in the queue instead; it sends itself after the reset.
function chatPath() { const c = /\/chat\/([0-9a-f-]{36})/i.exec(location.pathname), p = /\/project\/([0-9a-f-]{36})/i.exec(location.pathname); return { chatId: c ? c[1] : null, projectId: p ? p[1] : null }; }
async function queueFromComposer() {
  const text = composerText();
  if (!text.trim()) return;
  queueNow = await ipcRenderer.invoke('queue-add', { text, ...chatPath() });
  bridge.clearComposer();
  renderQueueUi(true);
}
document.addEventListener('keydown', e => {
  if (!usageNow.limited || !onClaude()) return;
  const ed = composerEl();
  if (!ed || !ed.contains(e.target)) return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); queueFromComposer(); }
}, true);
document.addEventListener('click', e => {
  if (!usageNow.limited || !onClaude()) return;
  const b = e.target.closest && e.target.closest('button[aria-label]');
  if (b && /^send/i.test(b.getAttribute('aria-label'))) { e.preventDefault(); e.stopImmediatePropagation(); queueFromComposer(); }
}, true);
ipcRenderer.on('queue', (_e, q) => { queueNow = q || []; renderQueueUi(); });
ipcRenderer.invoke('queue-list').then(q => { queueNow = q || []; renderQueueUi(); }).catch(() => {});
setTimeout(() => bridge.usage().catch(() => {}), 3000);
setInterval(() => bridge.usage().catch(() => {}), 60000);

function fmtT(iso) { if (!iso) return 'soon'; const d = new Date(iso), same = d.toDateString() === new Date().toDateString(); return (same ? '' : d.toLocaleDateString('en', { weekday: 'short' }) + ' ') + d.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }); }
function renderQueueUi(flash) {
  if (!document.body || !onClaude()) return;
  let box = document.getElementById('cs-queue');
  const here = queueNow.filter(q => { const p = chatPath(); return (q.chatId || null) === p.chatId && (q.chatId || (q.projectId || null) === p.projectId); });
  if (!usageNow.limited && !here.length) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div'); box.id = 'cs-queue';
    const st = document.createElement('style'); st.textContent = `
      #cs-queue { position: fixed; left: 50%; transform: translateX(-50%); bottom: 132px; z-index: 2147483000; width: min(720px, calc(100% - 48px)); font: 13px/1.45 system-ui, "Segoe UI", sans-serif; color: inherit; pointer-events: none; }
      #cs-queue .cs-card { pointer-events: auto; background: color-mix(in srgb, Canvas 92%, #d97757); border: 1px solid color-mix(in srgb, Canvas 70%, #d97757); border-radius: 12px; padding: 9px 12px; box-shadow: 0 4px 18px rgba(0,0,0,.08); }
      #cs-queue .cs-row { display: flex; gap: 8px; align-items: baseline; margin-top: 6px; }
      #cs-queue .cs-row span { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; opacity: .85; }
      #cs-queue button { background: none; border: 0; color: #c6613f; cursor: pointer; font: inherit; padding: 0; }
      #cs-queue.flash .cs-card { animation: csflash .6s; } @keyframes csflash { 30% { transform: scale(1.02); } }`;
    box.appendChild(st);
    document.body.appendChild(box);
  }
  const card = box.querySelector('.cs-card') || box.appendChild(document.createElement('div'));
  card.className = 'cs-card';
  card.innerHTML = '';
  const head = document.createElement('div');
  head.textContent = usageNow.limited
    ? `Usage limit reached. Messages you send now are queued and sent automatically at ${fmtT(usageNow.resetsAt)}.`
    : `Sending queued messages…`;
  card.appendChild(head);
  here.forEach(q => {
    const r = document.createElement('div'); r.className = 'cs-row';
    const t = document.createElement('span'); t.textContent = '🕓 ' + q.text;
    const c = document.createElement('button'); c.textContent = 'Cancel';
    c.onclick = async () => { queueNow = await ipcRenderer.invoke('queue-remove', q.id); renderQueueUi(); };
    r.append(t, c); card.appendChild(r);
  });
  if (flash) { box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); }
}
let lastQPath = '';
setInterval(() => { if (location.pathname !== lastQPath) { lastQPath = location.pathname; renderQueueUi(); } }, 700);
