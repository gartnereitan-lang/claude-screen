// Runs inside claude.ai. Watches the page and reports what Claude is doing: idle / listening / thinking / talking.
const { ipcRenderer } = require('electron');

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

  const payload = { state, delta, text: text.slice(-700), fullLen: text.length, inCode: busy && inCode, busy };
  const sig = state + '|' + delta + '|' + payload.text.length;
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
function transcript() {
  const all = qa(USER_SEL + ', ' + CLAUDE_SEL);
  const els = all.filter(el => !all.some(o => o !== el && el.contains(o))); // innermost only
  const msgs = els.map(el => { const role = el.matches(USER_SEL) ? 'user' : 'claude'; return { role, text: messageMd(el, role) }; });
  const loggedOut = /\/login|\/signup/.test(location.pathname) || (!!q('input[type="email"]') && !q('[contenteditable="true"]'));
  const sig = location.pathname + '|' + loggedOut + '|' + msgs.length + '|' + msgs.reduce((a, m) => a + m.text.length, 0);
  if (sig === lastTranscriptSig) return;
  lastTranscriptSig = sig;
  ipcRenderer.send('transcript', { url: location.pathname, msgs, loggedOut });
}
setInterval(transcript, 250);

// ---------- Chat list for the sidebar (same list claude.ai's own sidebar shows) ----------
let orgId = null, lastChatsSig = '';
async function getJson(url) {
  const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}
async function loadChats() {
  let chats = null;
  try {
    if (!orgId) {
      const orgs = await getJson('/api/organizations');
      const pick = orgs.find(o => (o.capabilities || []).includes('chat')) || orgs[0];
      orgId = pick && pick.uuid;
    }
    if (orgId) {
      const list = await getJson(`/api/organizations/${orgId}/chat_conversations?limit=200`);
      chats = (Array.isArray(list) ? list : list.data || []).map(c => ({ id: c.uuid, name: c.name || '', updated: c.updated_at, starred: !!c.is_starred }));
    }
  } catch { orgId = null; }
  if (!chats) {
    // Fallback: read the links claude.ai has on the page.
    const seen = new Set();
    chats = qa('a[href^="/chat/"]').map(a => ({ id: a.getAttribute('href').split('/')[2], name: a.textContent.trim(), updated: null, starred: false }))
      .filter(c => c.id && !seen.has(c.id) && seen.add(c.id));
  }
  const sig = chats.map(c => c.id + c.name + c.updated + c.starred).join('|');
  if (sig === lastChatsSig) return;
  lastChatsSig = sig;
  ipcRenderer.send('chats', chats);
}
let lastPath = '';
setInterval(() => { if (location.pathname !== lastPath) { lastPath = location.pathname; setTimeout(loadChats, 1500); } }, 500);
setInterval(loadChats, 30000);
ipcRenderer.on('refresh-chats', () => loadChats());
let wasBusyForList = false;
setInterval(() => { const b = isBusy(); if (wasBusyForList && !b) setTimeout(loadChats, 2500); wasBusyForList = b; }, 1000); // new titles appear after a reply
