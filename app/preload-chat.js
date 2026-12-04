// Runs inside the hidden claude.ai page — the "engine" behind Claude Screen's own interface.
// It reports what the page is doing, streams Claude's replies out, and does things in the page on request.
const { ipcRenderer, webFrame } = require('electron');
let testMode = false;

function q(sel, root = document) { try { return root.querySelector(sel); } catch { return null; } }
function qa(sel, root = document) { try { return [...root.querySelectorAll(sel)]; } catch { return []; } }
function isBusy() {
  if (q('[data-is-streaming="true"]')) return true;
  return !!qa('button[aria-label]').find(b => /^stop/i.test(b.getAttribute('aria-label')) && b.offsetParent);
}
const currentChatId = () => { const m = /\/chat\/([0-9a-f-]{36})/i.exec(location.pathname); return m ? m[1] : null; };
const chatUpdated = new Map();

// Text of the reply being written right now (used when no stream is visible to us).
function liveMarkdown() {
  const el = [...qa('[data-is-streaming="true"]')].pop();
  if (!el) return '';
  const parts = qa('.standard-markdown, .progressive-markdown', el).filter(p => !p.closest('[class*="thinking" i], details'));
  const roots = parts.filter(p => !parts.some(o => o !== p && o.contains(p)));
  const walk = root => { const out = []; (function w(n) { for (const c of n.children) { const t = c.tagName;
    if (t === 'BUTTON' || /svg/i.test(t)) continue;
    if (t === 'PRE') out.push('```\n' + (c.querySelector('code') || c).textContent.replace(/\n$/, '') + '\n```');
    else if (/^H[1-6]$/.test(t)) out.push('#'.repeat(+t[1]) + ' ' + c.textContent.trim());
    else if (t === 'UL' || t === 'OL') [...c.children].forEach((li, i) => out.push((t === 'OL' ? (i + 1) + '. ' : '- ') + li.textContent.trim()));
    else if (t === 'P' || t === 'BLOCKQUOTE') out.push(c.textContent.trim());
    else if (t === 'DIV' || t === 'SECTION') w(c);
    else if (c.textContent.trim()) out.push(c.textContent.trim()); } })(root); return out.join('\n\n'); };
  return (roots.length ? roots.map(walk).join('\n\n') : el.innerText).trim();
}

// ---------- Stream tap: copies claude.ai's own reply stream (it keeps working untouched) ----------
const TAP = `(() => { if (window.__csTap) return; window.__csTap = 1;
  const of = window.fetch;
  window.fetch = async function (input, init) {
    const res = await of.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const ct = res.headers.get('content-type') || '';
      if (/\\/api\\//.test(url) && /event-stream/.test(ct) && res.body) {
        const m = /chat_conversations\\/([0-9a-f-]{36})/.exec(url);
        const conv = m ? m[1] : null;
        const [a, b] = res.body.tee();
        (async () => { const rd = b.getReader(), dec = new TextDecoder(); let buf = '';
          window.postMessage({ __cs: 'sse-open', conv }, '*');
          for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }).replace(/\\r/g, '');
            let i; while ((i = buf.indexOf('\\n\\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
              const data = chunk.split('\\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\\n');
              if (data) { try { window.postMessage({ __cs: 'sse', conv, ev: JSON.parse(data) }, '*'); } catch {} } } }
          window.postMessage({ __cs: 'sse-close', conv }, '*'); })().catch(() => window.postMessage({ __cs: 'sse-close', conv }, '*'));
        return new Response(a, { status: res.status, statusText: res.statusText, headers: res.headers });
      }
    } catch {}
    return res;
  };
})();`;
try { webFrame.executeJavaScript(TAP); } catch {}
window.addEventListener('DOMContentLoaded', () => { try { webFrame.executeJavaScript(TAP); } catch {} });
window.addEventListener('message', e => {
  const d = e.data;
  if (!d || e.source !== window || typeof d.__cs !== 'string') return;
  ipcRenderer.send('engine-sse', { kind: d.__cs, conv: d.conv || currentChatId(), ev: d.ev });
});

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
      chats = (Array.isArray(list) ? list : list.data || []).map(c => ({ id: c.uuid, name: c.name || '', updated: c.updated_at, starred: !!c.is_starred, project: c.project ? { id: c.project.uuid, name: c.project.name } : null, model: c.model || '', effort: (c.settings && c.settings.effort_level) || '', live: c.live_status === 'running', needsInput: !!c.needs_input, scheduled: !!(c.scheduled_task || c.is_scheduled) }));
    }
  } catch { orgId = null; }
  if (!chats) {
    // Fallback: read the links claude.ai has on the page.
    const seen = new Set();
    chats = qa('a[href^="/chat/"]').map(a => ({ id: a.getAttribute('href').split('/')[2], name: a.textContent.trim(), updated: null, starred: false, project: null }))
      .filter(c => c.id && !seen.has(c.id) && seen.add(c.id));
  }
  chats.forEach(c => { if (c.updated) chatUpdated.set(c.id, c.updated); });
  const sig = chats.map(c => c.id + c.name + c.updated + c.starred + c.live + c.needsInput).join('|');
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
    const out = { name: '', plan: '', email: '' };
    try { const a = await getJson('/api/account'); out.name = a.display_name || a.full_name || a.name || (a.email_address || '').split('@')[0]; out.email = a.email_address || a.email || ''; } catch {}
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

// ---------- v8: data and actions for Claude Screen's own interface ----------
Object.assign(bridge, {
  async conversation(id) {
    await ensureOrg();
    return getJson(`/api/organizations/${orgId}/chat_conversations/${id}?tree=True&rendering_mode=messages&render_all_tools=true`);
  },
  async chats() { lastChatsSig = ''; await loadChats(); return 'ok'; },
  async project(id) {
    await ensureOrg();
    const p = await getJson(`/api/organizations/${orgId}/projects/${id}`);
    return { id: p.uuid, name: p.name, desc: p.description || '', instructions: p.prompt_template || '', starred: !!p.is_starred };
  },
  // Pictures from claude.ai (attachments, previews) as data URLs, fetched with your login.
  async fileData(url) {
    if (!/^(\/|https:\/\/([a-z0-9-]+\.)*claude\.ai\/)/.test(url || '')) return null;
    const r = await fetch(url, { credentials: 'include' });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\//.test(type)) return null;
    const blob = await r.blob();
    return await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(blob); });
  },
  // Soft navigation: use claude.ai's own link when it has one (no reload), otherwise load the page.
  async nav(path) {
    if (typeof path !== 'string' || !path.startsWith('/')) return 'bad';
    if (location.pathname === path) return 'here';
    const a = qa('a[href]').find(x => x.getAttribute('href') === path);
    if (a) { press(a); await sleepP(400); if (location.pathname === path) return 'ok'; }
    location.href = path; return 'loading';
  },
  // Approval cards / questions claude.ai shows in the conversation.
  attention() {
    const btns = qa('button').filter(b => visible(b) && /^(allow|always allow|allow once|allow for this chat|deny|don.t allow|approve|reject|submit|skip|continue|yes|no)\b/i.test(b.textContent.trim()));
    if (!btns.length) return null;
    const box = btns[0].closest('[role="dialog"], [role="alertdialog"], [data-testid], section, form') || btns[0].parentElement.parentElement;
    let text = '';
    if (box) {
      const lines = []; let lastBlock = null;
      const tw = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let n;
      while ((n = tw.nextNode())) {
        const par = n.parentElement; if (!par || par.closest('button') || !n.nodeValue.trim()) continue;
        const blk = par.closest('p, li, h1, h2, h3, h4, pre, label, div');
        if (blk !== lastBlock) { lines.push(''); lastBlock = blk; }
        lines[lines.length - 1] += n.nodeValue;
      }
      text = lines.map(t => t.trim()).filter(Boolean).join('\n');
    }
    return { text: text.slice(0, 1500), buttons: btns.map(b => b.textContent.trim()) };
  },
  attentionClick(i) {
    const btns = qa('button').filter(b => visible(b) && /^(allow|always allow|allow once|allow for this chat|deny|don.t allow|approve|reject|submit|skip|continue|yes|no)\b/i.test(b.textContent.trim()));
    if (!btns[i]) return 'gone';
    press(btns[i]); return 'ok';
  },
  attachments() {
    const ed = composerEl(); const box = ed && (ed.closest('fieldset') || ed.parentElement && ed.parentElement.parentElement && ed.parentElement.parentElement.parentElement);
    if (!box) return [];
    return qa('[data-testid*="file" i], [data-testid*="attachment" i]', box).map(el => el.innerText.split('\n')[0].trim()).filter(Boolean);
  },
  async removeAttachments() {
    const ed = composerEl(); const box = ed && ed.closest('fieldset');
    for (const b of qa('button[aria-label]', box || document).filter(b => /^remove/i.test(b.getAttribute('aria-label')))) { press(b); await sleepP(80); }
    return 'ok';
  }
});

// Page state, sent whenever it changes.
let lastStateSig = '';
setInterval(() => {
  const busy = isBusy();
  const st = {
    path: location.pathname, busy,
    model: modelLabel(), perm: permLabel(), dictating: isDictating(), composer: isDictating() ? composerText() : null,
    attention: !!bridge.attention(), live: busy ? liveMarkdown() : '',
    loggedOut: /\/login|\/signup|\/logout/.test(location.pathname) || (!!q('input[type="email"]') && !composerEl()),
    hasComposer: !!composerEl()
  };
  const sig = JSON.stringify(st);
  if (sig !== lastStateSig) { lastStateSig = sig; ipcRenderer.send('page-state', st); }
}, 250);
let wasBusyL = false;
setInterval(() => { const b = isBusy(); if (b !== wasBusyL || !b) { wasBusyL = b; } }, 1000);
// Keep the chat list fresh (new chats, titles, running / needs-input dots).
setTimeout(() => loadChats(), 1500);
setInterval(() => loadChats(), 15000);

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
