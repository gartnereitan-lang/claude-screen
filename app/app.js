// Claude Screen — the app UI. Talks to the hidden claude.ai page through window.shell.
(() => {
  const S = window.shell;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

  // ---------- icons ----------
  const P = {
    plus: 'M12 5v14M5 12h14', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    artifact: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2', plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
    chev: 'M6 9l6 6 6-6', chevR: 'M9 6l6 6-6 6', side: 'M3 5h18v14H3zM9 5v14', mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
    up: 'M12 19V5M5 12l7-7 7 7', stop: 'M7 7h10v10H7z', copy: 'M8 8h11v11H8zM5 16V5h11', retry: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
    edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', check: 'M5 12l5 5L20 7', file: 'M7 3h7l5 5v13H7zM14 3v5h5', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
    dots: 'M5 12h.01M12 12h.01M19 12h.01', ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4.4V4a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5.3z'
  };
  const svg = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${P[n] || ''}"/></svg>`;
  document.querySelectorAll('[data-i]').forEach(e => { e.innerHTML = svg(e.dataset.i); });
  $('collapseBtn').innerHTML = svg('side'); $('expandBtn').innerHTML = svg('side');
  $('plusBtn').innerHTML = svg('plus'); $('micBtn').innerHTML = svg('mic'); $('sendBtn').innerHTML = svg('up');

  // ---------- theme ----------
  function setTheme(t) {
    document.body.dataset.theme = t; store.set('theme', t);
    const dark = t !== 'light';
    S.setTheme && S.setTheme({ color: dark ? (t === 'space' ? '#05050b' : '#262624') : '#faf9f5', symbolColor: dark ? '#e8e6df' : '#3d3d3a' });
  }
  setTheme(store.get('theme', 'light'));
  if (store.get('collapsed', false)) document.body.classList.add('collapsed');
  $('collapseBtn').onclick = () => { document.body.classList.add('collapsed'); store.set('collapsed', true); };
  $('expandBtn').onclick = () => { document.body.classList.remove('collapsed'); store.set('collapsed', false); };

  // ---------- views: our UI vs. the real claude.ai page ----------
  let full = false, autoFull = false, beforeFull = null;
  function setFull(on, auto) {
    if (on && !full) beforeFull = currentId;
    if (!on && full && beforeFull && currentId !== beforeFull && !/\/chat\//.test(lastUrl)) setTimeout(() => openChat(beforeFull), 0); // came back from a claude.ai-only page
    full = on; autoFull = !!(on && auto);
    $('fullBar').hidden = !on; $('app').style.visibility = on ? 'hidden' : 'visible';
    if (on) { closeMenus(); S.setChatBounds({ x: 0, y: 44, w: innerWidth, h: innerHeight - 44, zoom: 1 }); }
    else S.setChatBounds({ offscreen: true });
  }
  $('backBtn').onclick = () => setFull(false);
  addEventListener('resize', () => { if (full) setFull(true, autoFull); });
  setFull(false);
  let page = 'chat';
  function showPage(p) {
    page = p;
    $('viewChat').hidden = p !== 'chat'; $('viewProjects').hidden = p !== 'projects'; $('viewProject').hidden = p !== 'project';
    if (p !== 'chat') $('chatTitle').textContent = p === 'projects' ? 'Projects' : (curProject && curProject.name) || 'Project';
    else updateTitle();
  }

  // ---------- toast / confirm / lightbox ----------
  function toast(msg, ms = 4500) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('on'));
    setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 300); }, ms);
  }
  function confirmBox(text, okLabel, onOk) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box"><p style="margin:4px 0 16px;font-size:15px">${esc(text)}</p><div class="row" style="justify-content:flex-end;gap:8px"><button class="pill" data-x="no">Cancel</button><button class="pill" data-x="yes" style="color:var(--danger);border-color:var(--danger)">${esc(okLabel)}</button></div></div>`;
    m.onclick = e => { const x = e.target.dataset.x; if (x === 'yes') { m.remove(); onOk(); } else if (x === 'no' || e.target === m) m.remove(); };
    document.body.appendChild(m);
  }
  function lightbox(src) {
    const lb = document.createElement('div'); lb.id = 'lightbox'; lb.innerHTML = `<img src="${src}">`;
    lb.onclick = () => lb.remove(); document.body.appendChild(lb);
  }

  // ---------- popup menus ----------
  let menuEl = null;
  function closeMenus() { if (menuEl) { const c = menuEl._claude; menuEl.remove(); menuEl = null; if (c) S.cv('menuClose'); } }
  document.addEventListener('mousedown', e => { if (menuEl && !menuEl.contains(e.target)) { const c = menuEl._claude; menuEl.remove(); menuEl = null; if (c) S.cv('menuClose'); } });
  function popMenu(anchor, build, opts = {}) {
    if (menuEl) { menuEl.remove(); menuEl = null; } // replacing a menu doesn't close claude.ai's (submenus stay open there)
    const m = document.createElement('div'); m.className = 'menu'; m._claude = !!opts.claude;
    build(m); document.body.appendChild(m); menuEl = m;
    const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect();
    let x = opts.alignRight ? r.right - mr.width : r.left, y = opts.above ? r.top - mr.height - 6 : r.bottom + 6;
    if (y + mr.height > innerHeight - 8) y = r.top - mr.height - 6;
    if (y < 8) y = 8;
    m.style.left = Math.max(8, Math.min(x, innerWidth - mr.width - 8)) + 'px'; m.style.top = y + 'px';
    return m;
  }
  const mi = (m, label, fn, o = {}) => {
    const b = document.createElement('button'); b.className = 'mi' + (o.danger ? ' danger' : '');
    b.innerHTML = (o.icon ? `<span class="ic">${svg(o.icon)}</span>` : '') + `<span class="t">${esc(label)}${o.detail ? `<small>${esc(o.detail)}</small>` : ''}</span>` + (o.checked ? `<span class="ic">${svg('check')}</span>` : '') + (o.sub ? `<span class="ic small">${svg('chevR')}</span>` : '');
    if (o.disabled) b.disabled = true;
    b.onclick = e => { e.stopPropagation(); fn(b); }; m.appendChild(b); return b;
  };
  const sep = m => { const d = document.createElement('div'); d.className = 'sep'; m.appendChild(d); };

  // Mirror one of claude.ai's own menus (model, effort, permission mode, + menu).
  async function claudeMenu(anchor, labelRx, extra) {
    const r = await S.cv('menuOpen', labelRx);
    if (!r || r.error) { if (extra) return popMenu(anchor, m => extra(m), { above: true, alignRight: anchor.id !== 'plusBtn' }); toast("Couldn't open that menu. Try the claude.ai page (account menu)."); return; }
    const render = (items, depth) => popMenu(anchor, m => {
      if (extra && depth === 0) { extra(m); if (items.length) sep(m); }
      if (depth > 0) mi(m, 'Back', async () => { closeMenus(); await S.cv('menuClose'); claudeMenu(anchor, labelRx, extra); }, { icon: 'chevR' });
      items.forEach(it => mi(m, it.title, async () => {
        const res = await S.cv('menuStep', it.i);
        if (res && res.items && !res.stayed) render(res.items, depth + 1);
        else if (res && res.stayed) render(res.items, depth);
        else { closeMenus(); await S.cv('menuClose'); }
      }, { detail: it.detail, checked: it.checked, sub: it.sub, disabled: it.disabled }));
    }, { above: true, alignRight: anchor.id !== 'plusBtn', claude: true });
    render(r.items, 0);
  }

  // ---------- markdown ----------
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  function mdToHtml(md) {
    const out = [];
    md.split(/^```[^\n]*\n?/m).forEach((part, i) => {
      if (i % 2) { out.push('<pre><code>' + esc(part.replace(/\n$/, '')) + '</code></pre>'); return; }
      let list = null, para = [], tools = [];
      const fp = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
      const fl = () => { if (list) { out.push(`<${list.t}>` + list.items.map(x => '<li>' + inline(x) + '</li>').join('') + `</${list.t}>`); list = null; } };
      const ft = () => {
        if (!tools.length) return;
        const label = tools.length === 1 ? tools[0] : `${tools.length} steps · ${tools[tools.length - 1]}`;
        out.push(`<details class="tools"><summary><span class="ic small">${svg('chevR')}</span><span>${esc(label)}</span></summary>` + (tools.length > 1 ? '<div class="steps">' + tools.map(t => `<div class="step">${esc(t)}</div>`).join('') + '</div>' : '') + '</details>');
        tools = [];
      };
      for (const line of part.split('\n')) {
        const l = line.trimEnd(); let m;
        if (!l.trim()) { fp(); fl(); continue; }
        if (l.startsWith('⚙ ')) { fp(); fl(); tools.push(l.slice(2)); continue; }
        ft();
        if (l.startsWith('⟦file⟧')) { fp(); fl(); out.push(`<div class="card" data-file="${esc(l.slice(6))}"><span class="cic">${svg('file')}</span><span><b>${esc(l.slice(6))}</b><small>File · open in claude.ai to download</small></span></div>`); continue; }
        if (l.startsWith('⟦artifact⟧')) { fp(); fl(); const [t, u] = l.slice(10).split('|'); out.push(`<div class="card" data-url="${esc(u || '')}"><span class="cic">${svg('artifact')}</span><span><b>${esc(t)}</b><small>Artifact${u ? ' · click to open' : ''}</small></span></div>`); continue; }
        if ((m = /^(#{1,6})\s+(.*)/.exec(l))) { fp(); fl(); out.push('<h4>' + inline(m[2]) + '</h4>'); continue; }
        if ((m = /^\s*[-*•]\s+(.*)/.exec(l))) { fp(); if (!list || list.t !== 'ul') { fl(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
        if ((m = /^\s*\d+[.)]\s+(.*)/.exec(l))) { fp(); if (!list || list.t !== 'ol') { fl(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
        if (/^\s*[-*_]{3,}\s*$/.test(l)) { fp(); fl(); out.push('<hr>'); continue; }
        fl(); para.push(l.replace(/^>\s?/, ''));
      }
      ft(); fp(); fl();
    });
    return out.join('');
  }
  const plainText = t => t.split('\n').filter(l => !/^(⚙ |⟦file⟧|⟦artifact⟧)/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // ---------- conversation ----------
  const msgsEl = $('msgs'), scroller = $('scroller'), prompt = $('prompt'), sendBtn = $('sendBtn');
  let rendered = [], pending = null, lastUrl = '', busy = false, wasLogged = false, wasAttention = false;
  let currentId = null, chats = [], projects = [], curProject = null, queue = [], usage = { limited: false };
  const openSteps = new Set();
  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160;

  function greet() {
    const h = new Date().getHours(), n = (account.name || '').split(' ')[0];
    $('greet').textContent = (h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + (n ? ', ' + n : '');
  }
  function setNewChat(on) {
    document.body.classList.toggle('newchat', on);
    prompt.placeholder = on ? 'How can I help you today?' : 'Reply…';
  }

  function render(msgs) {
    const stick = nearBottom();
    const isNew = !msgs.length && !pending && !queuedHere().length;
    setNewChat(isNew && page === 'chat');
    if (pending && (msgs.filter(m => m.role === 'user').length > pending.userCount || msgs.some(m => m.role === 'user' && m.text.replace(/\s+/g, '') === pending.text.replace(/\s+/g, '')))) { pending.el.remove(); pending = null; }
    msgs.forEach((m, i) => {
      let r = rendered[i];
      if (!r || r.role !== m.role) {
        rendered.slice(i).forEach(x => x.el.remove()); rendered = rendered.slice(0, i);
        const el = document.createElement('div'); el.className = 'm ' + m.role;
        msgsEl.insertBefore(el, pending && m.role === 'user' ? pending.el : $('queueAnchor'));
        r = { role: m.role, sig: null, el }; rendered.push(r);
      }
      const imgs = m.images || [];
      const sig = m.text + '|' + (m.live ? 1 : 0) + '|' + imgs.map(x => x.src ? x.src.length : x.failed ? 'f' : 'p').join(',') + '|' + i;
      if (r.sig === sig) return;
      r.sig = sig; r.el.classList.toggle('live', !!m.live);
      if (m.role === 'user') renderUser(r.el, m, i); else renderClaude(r.el, m, i);
    });
    rendered.slice(msgs.length).forEach(x => x.el.remove()); rendered = rendered.slice(0, msgs.length);
    rendered.forEach((x, k) => x.el.classList.toggle('lastc', x.role === 'claude' && k === rendered.length - 1));
    if (stick) scroller.scrollTop = scroller.scrollHeight;
    if (!$('findBar').hidden && $('findInput').value) runFind(false);
  }
  function renderUser(el, m, i) {
    el.innerHTML = '';
    const imgs = m.images || [];
    if (imgs.length) {
      const g = document.createElement('div'); g.className = 'imgs';
      imgs.forEach(im => { if (im.src) { const x = document.createElement('img'); x.src = im.src; x.title = im.name; x.onclick = () => lightbox(im.src); g.appendChild(x); } else { const p = document.createElement('div'); p.className = 'imgph'; p.textContent = im.failed ? '🖼 ' + im.name : 'Loading image…'; g.appendChild(p); } });
      el.appendChild(g);
    }
    if (m.text) { const b = document.createElement('div'); b.className = 'bub'; b.textContent = m.text; el.appendChild(b); }
    const a = document.createElement('div'); a.className = 'acts';
    a.appendChild(actBtn('edit', 'Edit', () => startEdit(el, m, i)));
    a.appendChild(actBtn('copy', 'Copy', b => copy(m.text, b)));
    el.appendChild(a);
  }
  function renderClaude(el, m, i) {
    el.innerHTML = '<div class="body">' + mdToHtml(m.text) + '</div>';
    el.querySelectorAll('details.tools').forEach((d, gi) => { const k = i + ':' + gi; d.open = openSteps.has(k); d.addEventListener('toggle', () => d.open ? openSteps.add(k) : openSteps.delete(k)); });
    el.querySelectorAll('pre').forEach(pre => { const b = document.createElement('button'); b.className = 'copyCode'; b.textContent = 'Copy'; b.onclick = () => copy(pre.innerText.replace(/Copy$/, ''), b, true); pre.appendChild(b); });
    el.querySelectorAll('.card[data-url]').forEach(c => c.onclick = () => { const u = c.dataset.url; if (u) window.open(u, '_blank'); else setFull(true); });
    el.querySelectorAll('.card[data-file]').forEach(c => c.onclick = () => setFull(true));
    if (!m.live) {
      const a = document.createElement('div'); a.className = 'acts';
      a.appendChild(actBtn('copy', 'Copy', b => copy(plainText(m.text), b)));
      a.appendChild(actBtn('retry', 'Retry', async () => { const r = await S.cv('msgAction', i, 'retry'); if (r !== 'ok') toast("Couldn't retry here (" + (r && r.error || r) + '). Use the claude.ai page.'); }));
      el.appendChild(a);
    }
  }
  function actBtn(icon, title, fn) { const b = document.createElement('button'); b.title = title; b.innerHTML = svg(icon); b.onclick = () => fn(b); return b; }
  function copy(text, b, textual) { S.copyText(text); if (textual) { b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy', 1200); } else { b.innerHTML = svg('check'); setTimeout(() => b.innerHTML = svg('copy'), 1200); } }
  function startEdit(el, m, i) {
    el.innerHTML = '';
    const box = document.createElement('div'); box.className = 'editBox';
    box.innerHTML = '<textarea></textarea><div class="row" style="gap:8px;margin-top:8px"><button class="pill" data-x="c">Cancel</button><button class="pill" data-x="s" style="background:var(--text);color:var(--bg)">Save</button></div>';
    const ta = box.querySelector('textarea'); ta.value = m.text; el.appendChild(box); ta.focus();
    box.onclick = async e => {
      if (e.target.dataset.x === 'c') { const r = rendered[i]; if (r) r.sig = null; renderUser(el, m, i); }
      if (e.target.dataset.x === 's') {
        const r = await S.cv('msgAction', i, 'edit', ta.value);
        if (r !== 'ok') { toast("Couldn't edit here (" + (r && r.error || r) + '). Opening claude.ai.'); setFull(true); }
        const rr = rendered[i]; if (rr) rr.sig = null;
      }
    };
  }

  S.onTranscript(t => {
    if (t.url !== lastUrl) { lastUrl = t.url; rendered.forEach(x => x.el.remove()); rendered = []; openSteps.clear(); onChatUrl(t.url); }
    if (t.loggedOut && !wasLogged) setFull(true, true);
    if (!t.loggedOut && wasLogged && full && autoFull) setFull(false);
    wasLogged = !!t.loggedOut;
    if (t.attention && !wasAttention && !full) setFull(true, true);
    if (!t.attention && wasAttention && full && autoFull) setFull(false);
    wasAttention = !!t.attention;
    // model / permission labels straight from claude.ai's own buttons
    if (t.model) { const parts = t.model.split(/\s+(?=(?:Low|Medium|High|Max|Extra|Auto|Minimal)\b)/i); $('modelName').textContent = parts[0]; $('modelEffort').textContent = parts[1] || ''; }
    $('permBtn').textContent = t.perm || ''; $('permBtn').hidden = !t.perm;
    if (dictating && t.dictating) { prompt.value = t.composer || ''; autosize(); updateSend(); }
    if (dictating && !t.dictating && dictatingSeen) setDictating(false);
    if (t.dictating) dictatingSeen = true;
    render(t.msgs || []);
    renderQueue();
  });
  S.onState(s => {
    if (s.key) return;
    busy = !!s.busy; updateSend();
    $('status').innerHTML = busy ? '<span class="spark spin" style="width:13px;height:13px"></span>' : '';
  });

  // ---------- composer ----------
  let attachments = [], dictating = false, dictatingSeen = false;
  function autosize() { prompt.style.height = 'auto'; prompt.style.height = Math.min(280, prompt.scrollHeight) + 'px'; prompt.style.overflowY = prompt.scrollHeight > 280 ? 'auto' : 'hidden'; }
  function updateSend() {
    const has = !!prompt.value.trim() || attachments.length > 0, stop = busy && !has;
    sendBtn.classList.toggle('ready', has); sendBtn.classList.toggle('stop', stop);
    sendBtn.innerHTML = svg(stop ? 'stop' : 'up');
    sendBtn.title = stop ? 'Stop Claude' : busy ? 'Send while Claude works' : usage.limited ? 'Queue (usage limit reached)' : 'Send';
  }
  prompt.addEventListener('input', () => { autosize(); updateSend(); S.setDraft(!!prompt.value.trim()); });
  prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  sendBtn.onclick = send;
  async function send() {
    const text = prompt.value;
    if (!text.trim() && !attachments.length) { if (busy) S.stopReply(); return; }
    if (dictating) await setDictating(false, true);
    if (usage.limited && text.trim()) { await queueIt(text); return; }
    prompt.value = ''; autosize(); S.setDraft(false);
    attachments = []; renderAtt(); updateSend();
    setNewChat(false);
    const el = document.createElement('div'); el.className = 'm user'; el.style.opacity = '.6';
    el.innerHTML = '<div class="bub"></div>'; el.querySelector('.bub').textContent = text;
    msgsEl.insertBefore(el, $('queueAnchor')); scroller.scrollTop = scroller.scrollHeight;
    pending = { text, el, userCount: rendered.filter(r => r.role === 'user').length };
    const r = await S.sendPrompt(text);
    if (r !== 'ok') {
      el.remove(); pending = null;
      const u = await S.usage().catch(() => null); if (u) setUsage(u);
      if (usage.limited) { await queueIt(text); return; }
      prompt.value = text; autosize(); updateSend();
      toast("Couldn't reach claude.ai's message box. Check the claude.ai page (account menu).");
    }
    setTimeout(async () => setUsage(await S.usage()), 8000);
    prompt.focus();
  }

  // attachments
  function renderAtt() {
    const bar = $('attBar'); bar.innerHTML = ''; bar.style.display = attachments.length ? 'flex' : 'none';
    attachments.forEach(a => { const c = document.createElement('div'); c.className = 'att'; c.title = a.name; c.innerHTML = (a.thumb ? `<img src="${a.thumb}">` : `<span class="fi">${svg('file')}</span>`) + `<span>${esc(a.name)}</span><small>${esc(a.status)}</small>`; bar.appendChild(c); });
  }
  async function addFiles(list) {
    const files = [...list]; if (!files.length) return;
    const payload = [];
    for (const f of files) {
      const name = f.name && f.name !== 'image.png' ? f.name : (f.type.startsWith('image/') ? 'pasted-' + Date.now() + '.' + (f.type.split('/')[1] || 'png') : f.name || 'file');
      const a = { name, status: 'uploading…', thumb: f.type.startsWith('image/') ? URL.createObjectURL(f) : null };
      attachments.push(a); payload.push({ name, data: new Uint8Array(await f.arrayBuffer()), a });
    }
    renderAtt(); updateSend();
    const res = await S.attachFiles(payload.map(p => ({ name: p.name, data: p.data })));
    payload.forEach(p => p.a.status = res === 'ok' ? 'attached' : 'failed'); renderAtt();
    if (res !== 'ok') setTimeout(() => { attachments = attachments.filter(a => a.status !== 'failed'); renderAtt(); updateSend(); }, 4000);
  }
  prompt.addEventListener('paste', e => { const fs = e.clipboardData && e.clipboardData.files; if (fs && fs.length) { e.preventDefault(); addFiles(fs); } });
  const comp = $('composer'), viewChat = $('viewChat');
  viewChat.addEventListener('dragover', e => { e.preventDefault(); comp.classList.add('drop'); });
  viewChat.addEventListener('dragleave', e => { if (!viewChat.contains(e.relatedTarget)) comp.classList.remove('drop'); });
  viewChat.addEventListener('drop', e => { e.preventDefault(); comp.classList.remove('drop'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  $('filePick').onchange = () => { addFiles($('filePick').files); $('filePick').value = ''; };

  // + menu = local file picker + claude.ai's own + menu (connectors, tools, devices…)
  $('plusBtn').onclick = () => claudeMenu($('plusBtn'), '^(add files|add|attach|open attachments|plus|add content|upload|more options for (the )?(message|composer))', m => {
    mi(m, 'Upload files or images', () => { closeMenus(); S.cv('menuClose'); $('filePick').click(); }, { icon: 'file' });
  });
  $('modelBtn').onclick = () => claudeMenu($('modelBtn'), '^Model:');
  $('permBtn').onclick = () => claudeMenu($('permBtn'), '^Permission mode:');

  // dictation through claude.ai's own Dictate button
  async function setDictating(on, keepText) {
    const r = await S.cv('dictate', on);
    if (on && r !== 'on') { toast(r === 'no-button' ? 'Dictation isn\'t available in this chat.' : "Couldn't start dictation (microphone?)."); return; }
    dictating = on; dictatingSeen = false; $('micBtn').classList.toggle('on', on);
    if (!on && !keepText) { /* text stays in the box for you to edit/send */ }
  }
  $('micBtn').onclick = () => setDictating(!dictating);

  // ---------- usage + queue ----------
  function fmtTime(iso) { if (!iso) return 'soon'; const d = new Date(iso); const same = d.toDateString() === new Date().toDateString(); return (same ? '' : d.toLocaleDateString('en', { weekday: 'short' }) + ' ') + d.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }); }
  function setUsage(u) {
    if (!u || u.error) return; usage = u;
    const bar = $('limitBar');
    bar.classList.toggle('on', !!u.limited);
    bar.textContent = u.limited ? `Usage limit reached. Anything you send now is queued and sent automatically at ${fmtTime(u.resetsAt)}.` : '';
    updateSend();
  }
  S.onUsage(setUsage);
  S.usage().then(setUsage).catch(() => {});
  async function queueIt(text) {
    queue = await S.queueAdd({ text, chatId: currentId, projectId: !currentId && curProject ? curProject.id : null });
    prompt.value = ''; autosize(); updateSend(); S.setDraft(false);
    setNewChat(false); renderQueue(); scroller.scrollTop = scroller.scrollHeight;
    toast('Queued. It sends by itself when your usage resets (' + fmtTime(usage.resetsAt) + ').');
  }
  const queuedHere = () => queue.filter(q => (q.chatId || null) === (currentId || null));
  function renderQueue() {
    let anchor = $('queueAnchor');
    if (!anchor) { anchor = document.createElement('div'); anchor.id = 'queueAnchor'; msgsEl.appendChild(anchor); }
    anchor.innerHTML = '';
    queuedHere().forEach(q => {
      const el = document.createElement('div'); el.className = 'm user queued';
      el.innerHTML = `<div class="bub"></div><div class="qnote"><span class="ic small">${svg('clock')}</span>Queued · sends automatically at ${esc(fmtTime(usage.resetsAt))}<button class="link" data-id="${esc(q.id)}">Cancel</button></div>`;
      el.querySelector('.bub').textContent = q.text;
      el.querySelector('button').onclick = async () => { queue = await S.queueRemove(q.id); renderQueue(); };
      anchor.appendChild(el);
    });
  }
  S.queueList().then(q => { queue = q || []; renderQueue(); });
  S.onQueue(q => { queue = q || []; renderQueue(); });
  S.onQueueSent(it => toast('Sent your queued message: "' + it.text.slice(0, 60) + (it.text.length > 60 ? '…' : '') + '"'));

  // ---------- sidebar ----------
  const listsEl = $('lists');
  const secOpen = store.get('sections', {});
  function onChatUrl(url) {
    const m = /\/chat\/([0-9a-f-]{36})/i.exec(url || ''), p = /\/project\/([0-9a-f-]{36})/i.exec(url || '');
    currentId = m ? m[1] : null;
    if (p && !curProject) curProject = projects.find(x => x.id === p[1]) || { id: p[1], name: 'Project' };
    if (!p && !currentId) curProject = null;
    renderSidebar(); updateTitle(); renderQueue();
  }
  function updateTitle() {
    if (page !== 'chat') return;
    const c = chats.find(x => x.id === currentId);
    $('chatTitle').textContent = currentId ? (c && c.name) || 'Untitled' : curProject ? 'New chat in ' + curProject.name : 'New chat';
  }
  function chatItem(c) {
    const b = document.createElement('button'); b.className = 'item' + (c.id === currentId && page === 'chat' ? ' on' : ''); b.dataset.id = c.id; b.title = c.name || 'Untitled';
    b.innerHTML = `<span class="t">${esc(c.name || 'Untitled')}</span><span class="more" title="More">${svg('dots')}</span>`;
    b.onclick = e => { if (e.target.closest('.more')) { e.stopPropagation(); chatMenu(e.target.closest('.more'), c); return; } openChat(c.id); };
    b.oncontextmenu = e => { e.preventDefault(); chatMenu(b, c); };
    return b;
  }
  function section(key, title, items) {
    if (!items.length) return;
    const s = document.createElement('div'); s.className = 'sec' + (secOpen[key] === false ? ' closed' : '');
    const h = document.createElement('button'); h.className = 'sec-h'; h.innerHTML = `${esc(title)}<span class="ic small">${svg('chev')}</span>`;
    h.onclick = () => { s.classList.toggle('closed'); secOpen[key] = !s.classList.contains('closed'); store.set('sections', secOpen); };
    const b = document.createElement('div'); b.className = 'sec-b'; items.forEach(c => b.appendChild(chatItem(c)));
    s.append(h, b); listsEl.appendChild(s);
  }
  function renderSidebar() {
    if (!chats) return;
    listsEl.innerHTML = '';
    if (!chats.length) { listsEl.innerHTML = '<div class="note">No chats yet.</div>'; return; }
    const pinned = chats.filter(c => c.starred);
    section('pinned', 'Pinned', pinned);
    const starredProjects = projects.filter(p => p.starred);
    const inGroups = new Set();
    starredProjects.forEach(p => { const items = chats.filter(c => !c.starred && c.project && c.project.id === p.id); items.forEach(c => inGroups.add(c.id)); section('p:' + p.id, p.name, items); });
    section('recents', 'Recents', chats.filter(c => !c.starred && !inGroups.has(c.id)));
  }
  function openChat(id) { showPage('chat'); currentId = id; renderSidebar(); updateTitle(); S.openChat(id); prompt.focus(); }
  function newChat(project) {
    showPage('chat'); currentId = null; curProject = project || null; rendered.forEach(x => x.el.remove()); rendered = [];
    setNewChat(true); renderSidebar(); updateTitle(); renderQueue();
    if (project) S.go('/project/' + project.id); else S.newChat();
    prompt.focus();
  }
  function chatMenu(anchor, c) {
    popMenu(anchor, m => {
      mi(m, c.starred ? 'Unpin' : 'Pin', () => { closeMenus(); act(c, 'star', !c.starred); }, { icon: 'star' });
      mi(m, 'Rename', () => { closeMenus(); renameChat(c); }, { icon: 'edit' });
      mi(m, 'Open in claude.ai', () => { closeMenus(); openChat(c.id); setFull(true); }, { icon: 'ext' });
      sep(m);
      mi(m, 'Delete', () => { closeMenus(); confirmBox(`Delete "${c.name || 'Untitled'}"? This can't be undone.`, 'Delete', () => act(c, 'delete')); }, { danger: true });
    });
  }
  async function act(c, action, value) {
    const r = await S.chatAction(c.id, action, value);
    if (r !== 'ok') toast("Couldn't " + action + ' that chat (' + (r && r.error || r) + ').');
    else if (action === 'delete' && c.id === currentId) newChat();
  }
  function renameChat(c) {
    const b = listsEl.querySelector(`.item[data-id="${c.id}"]`);
    const inp = document.createElement('input'); inp.className = 'rename'; inp.value = c.name || '';
    if (b) b.replaceWith(inp); else { $('chatTitle').replaceWith(inp); }
    inp.focus(); inp.select();
    let done = false;
    const fin = ok => { if (done) return; done = true; const v = inp.value.trim(); if (ok && v && v !== c.name) { c.name = v; act(c, 'rename', v); } if (!b) inp.replaceWith(Object.assign(document.createElement('span'), { id: 'chatTitle' })); renderSidebar(); updateTitle(); };
    inp.onkeydown = e => { if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); };
    inp.onblur = () => fin(true);
  }
  $('titleBtn').onclick = () => { const c = chats.find(x => x.id === currentId); if (c && page === 'chat') chatMenu($('titleBtn'), c); };
  S.onChats(c => { chats = c || []; renderSidebar(); updateTitle(); if (page === 'project') renderProject(); });
  S.getChats().then(c => { if (c) { chats = c; renderSidebar(); } });
  $('navNew').onclick = () => newChat();
  document.querySelectorAll('[data-claude]').forEach(b => b.onclick = async () => { setFull(true); const r = await S.cv('navClick', b.dataset.claude); if (r !== 'ok') S.go('/' + b.dataset.claude.toLowerCase()); });

  // ---------- projects ----------
  async function loadProjects() { const r = await S.cv('projects'); if (Array.isArray(r)) { projects = r; renderSidebar(); renderProjects(); } }
  function renderProjects() {
    const q = $('projSearch').value.trim().toLowerCase(), grid = $('projGrid'); grid.innerHTML = '';
    const list = projects.filter(p => !q || p.name.toLowerCase().includes(q)).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
    if (!list.length) grid.innerHTML = '<div class="note">No projects.</div>';
    list.forEach(p => { const b = document.createElement('button'); b.className = 'pcard'; b.innerHTML = `<b>${esc(p.name)}</b><span>${esc(p.desc.slice(0, 120))}</span><small>${p.updated ? 'Updated ' + new Date(p.updated).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : ''}</small>`; b.onclick = () => openProject(p); grid.appendChild(b); });
  }
  function openProject(p) { curProject = p; showPage('project'); renderProject(); }
  function renderProject() {
    if (!curProject) return;
    $('projName').textContent = curProject.name; $('projDesc').textContent = curProject.desc || '';
    const box = $('projChats'); box.innerHTML = '';
    const list = chats.filter(c => c.project && c.project.id === curProject.id);
    if (!list.length) box.innerHTML = '<div class="note">No chats in this project yet.</div>';
    list.forEach(c => box.appendChild(chatItem(c)));
  }
  $('navProjects').onclick = () => { showPage('projects'); renderProjects(); loadProjects(); };
  $('projSearch').oninput = renderProjects;
  $('backToProjects').onclick = () => { showPage('projects'); renderProjects(); };
  $('projNewChat').onclick = () => newChat(curProject);

  // ---------- search (Ctrl+K) ----------
  function openSearch() {
    $('searchModal').hidden = false; const i = $('searchInput'); i.value = ''; i.focus(); runSearch();
  }
  function runSearch() {
    const q = $('searchInput').value.trim().toLowerCase(), box = $('searchResults'); box.innerHTML = '';
    const hits = [...projects.filter(p => !q || p.name.toLowerCase().includes(q)).slice(0, 5).map(p => ({ p })), ...chats.filter(c => !q || (c.name || '').toLowerCase().includes(q)).slice(0, 40).map(c => ({ c }))];
    hits.forEach((h, idx) => {
      const b = document.createElement('button'); b.className = 'item' + (idx === 0 ? ' on' : '');
      b.innerHTML = h.p ? `<span class="ic">${svg('folder')}</span><span class="t">${esc(h.p.name)}</span><small>Project</small>` : `<span class="t">${esc(h.c.name || 'Untitled')}</span><small>${h.c.updated ? new Date(h.c.updated).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : ''}</small>`;
      b.onclick = () => { $('searchModal').hidden = true; h.p ? openProject(h.p) : openChat(h.c.id); };
      box.appendChild(b);
    });
    if (!hits.length) box.innerHTML = '<div class="note">Nothing found.</div>';
  }
  $('navSearch').onclick = openSearch;
  $('searchInput').oninput = runSearch;
  $('searchInput').onkeydown = e => { if (e.key === 'Enter') { const f = $('searchResults').querySelector('.item'); if (f) f.click(); } if (e.key === 'Escape') $('searchModal').hidden = true; };
  $('searchModal').onclick = e => { if (e.target.id === 'searchModal') $('searchModal').hidden = true; };

  // ---------- find in chat (Ctrl+F) ----------
  let hits = [], hitIdx = 0;
  function clearFind() { msgsEl.querySelectorAll('mark.hit').forEach(mk => { const t = document.createTextNode(mk.textContent); mk.replaceWith(t); t.parentNode.normalize(); }); hits = []; }
  function runFind(jump = true) {
    clearFind(); const q = $('findInput').value; if (!q) { $('findCount').textContent = ''; return; }
    const ql = q.toLowerCase(), tw = document.createTreeWalker(msgsEl, NodeFilter.SHOW_TEXT), nodes = [];
    let n; while ((n = tw.nextNode())) if (n.nodeValue.toLowerCase().includes(ql) && !n.parentElement.closest('button')) nodes.push(n);
    nodes.forEach(node => {
      let s = node.nodeValue, low = s.toLowerCase(), pos = 0, idx; const frag = document.createDocumentFragment();
      while ((idx = low.indexOf(ql, pos)) !== -1) { frag.append(s.slice(pos, idx)); const mk = document.createElement('mark'); mk.className = 'hit'; mk.textContent = s.slice(idx, idx + q.length); frag.append(mk); hits.push(mk); pos = idx + q.length; }
      frag.append(s.slice(pos)); node.replaceWith(frag);
    });
    msgsEl.querySelectorAll('details.tools').forEach(d => { if (d.querySelector('mark.hit')) d.open = true; });
    if (hitIdx >= hits.length) hitIdx = 0;
    $('findCount').textContent = hits.length ? `${hitIdx + 1}/${hits.length}` : '0/0';
    if (jump) gotoHit(0);
  }
  function gotoHit(d) { if (!hits.length) return; hitIdx = (hitIdx + d + hits.length) % hits.length; hits.forEach((h, i) => h.classList.toggle('cur', i === hitIdx)); hits[hitIdx].scrollIntoView({ block: 'center' }); $('findCount').textContent = `${hitIdx + 1}/${hits.length}`; }
  function openFind() { if (page !== 'chat') return; $('findBar').hidden = false; $('findInput').focus(); $('findInput').select(); }
  $('findInput').oninput = () => { hitIdx = 0; runFind(); };
  $('findInput').onkeydown = e => { if (e.key === 'Enter') gotoHit(e.shiftKey ? -1 : 1); if (e.key === 'Escape') closeFind(); };
  $('findNext').onclick = () => gotoHit(1); $('findPrev').onclick = () => gotoHit(-1);
  function closeFind() { $('findBar').hidden = true; clearFind(); }
  $('findClose').onclick = closeFind;

  // ---------- keyboard ----------
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openFind(); }
    else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newChat(); }
    else if (e.key === 'Escape') { closeMenus(); $('searchModal').hidden = true; $('panel').hidden = true; if (full) setFull(false); }
  });
  S.onModeKey && S.onModeKey(k => { if (k === 'find') openFind(); if (k === 'search') openSearch(); if (k === 'back' && full) setFull(false); });

  // ---------- account menu ----------
  const account = { name: '', plan: '' };
  S.cv('account').then(a => { if (a && !a.error) { Object.assign(account, a); $('who').textContent = a.name || 'You'; $('plan').textContent = a.plan ? '· ' + a.plan : ''; $('avatar').textContent = (a.name || '?')[0].toUpperCase(); greet(); } });
  greet();
  $('account').onclick = async () => {
    const u = usage;
    popMenu($('account'), m => {
      const h = document.createElement('div'); h.className = 'mh'; h.textContent = 'Usage'; m.appendChild(h);
      (u.limits || []).forEach(l => { const r = document.createElement('div'); r.className = 'mh'; r.innerHTML = `<span style="flex:1">${esc(l.kind === 'session' ? 'Current session' : l.kind === 'weekly_all' ? 'This week' : l.kind)}</span><span>${Math.round(l.percent)}%</span>`; m.appendChild(r); const bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = `<i style="width:${Math.min(100, l.percent)}%"></i>`; m.appendChild(bar); });
      if (u.limited) { const r = document.createElement('div'); r.className = 'mh'; r.textContent = 'Resets ' + fmtTime(u.resetsAt) + ' · messages are queued'; m.appendChild(r); }
      sep(m);
      const t = document.body.dataset.theme;
      mi(m, 'Light theme', () => { setTheme('light'); closeMenus(); }, { checked: t === 'light' });
      mi(m, 'Dark theme', () => { setTheme('dark'); closeMenus(); }, { checked: t === 'dark' });
      mi(m, 'Space theme', () => { setTheme('space'); closeMenus(); }, { checked: t === 'space' });
      sep(m);
      mi(m, 'Extensions', () => { closeMenus(); openPanel(); }, { icon: 'plug' });
      mi(m, 'Settings (claude.ai)', () => { closeMenus(); setFull(true); S.go('/settings'); }, { icon: 'gear' });
      mi(m, 'Open claude.ai page', () => { closeMenus(); setFull(true); }, { icon: 'ext' });
    }, { above: true });
    S.usage().then(setUsage);
  };

  // ---------- extensions panel ----------
  async function openPanel() {
    $('panel').hidden = false;
    S.appVersion().then(n => $('ver').textContent = 'Claude Screen v' + n + ' · updates install automatically');
    const list = await S.getExtensions();
    const mk = (e, loadedList) => {
      const row = document.createElement('div'); row.className = 'ext';
      const tag = e.loaded ? '<span class="tag ok">running</span>' : e.error ? `<span class="tag err" title="${esc(e.error)}">failed</span>` : e.disabled ? '<span class="tag">off</span>' : '<span class="tag">not loaded</span>';
      row.innerHTML = `<div class="n">${esc(e.name)}<small>${esc((e.desc || '').slice(0, 90))}</small></div>${loadedList ? tag : ''}`;
      if (e.loaded) { const b = document.createElement('button'); b.className = 'pill'; b.textContent = 'Open'; b.onclick = () => S.openExtPopup(e.id); row.appendChild(b); }
      const tg = document.createElement('button'); tg.className = 'pill';
      tg.textContent = loadedList ? (e.disabled ? 'Turn on' : 'Turn off') : 'Add';
      tg.onclick = async () => { await S.toggleExtension(e.id); tg.textContent = 'Restart to apply'; tg.disabled = true; };
      row.appendChild(tg); return row;
    };
    const el = $('extList'), ol = $('otherList'); el.innerHTML = ''; ol.innerHTML = '';
    const c = list.filter(e => e.candidate), o = list.filter(e => !e.candidate);
    if (!c.length) el.innerHTML = '<div class="note">No earning extensions found in your Chrome profile.</div>';
    c.forEach(e => el.appendChild(mk(e, true))); o.forEach(e => ol.appendChild(mk(e, false)));
  }
  $('panel').onclick = e => { if (e.target.id === 'panel' || e.target.closest('[data-close]')) $('panel').hidden = true; };
  $('resync').onclick = async () => { await S.resyncLogins(); S.restart(); };
  $('restartBtn').onclick = () => S.restart();
  $('reloadBtn').onclick = () => S.reloadChat();

  // ---------- update notice ----------
  const ut = document.createElement('div'); ut.id = 'updToast';
  ut.innerHTML = '<span>Update ready</span><button class="pill">Restart now</button>'; document.body.appendChild(ut);
  ut.querySelector('button').onclick = () => S.applyUpdate();
  S.onUpdateReady(() => ut.classList.add('on'));

  // ---------- space theme background ----------
  const cv = $('bg'), ctx = cv.getContext('2d'); let stars = [], W = 0, H = 0;
  function bgSize() { const d = devicePixelRatio || 1; W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0); stars = Array.from({ length: Math.round(W * H / 2600) }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), p: Math.random() * 6.3, s: Math.random() * 1.4 + .2 })); }
  addEventListener('resize', bgSize); bgSize();
  (function frame(now) {
    if (document.body.dataset.theme === 'space') {
      const t = now / 1000, c = busy ? [150, 135, 255] : [217, 119, 87];
      const g = ctx.createRadialGradient(W * .3, H * .2, 0, W * .3, H * .2, Math.max(W, H)); g.addColorStop(0, '#120f22'); g.addColorStop(1, '#030308'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      for (const s of stars) { s.x -= (busy ? .35 : .05) * (.3 + s.z); if (s.x < 0) { s.x = W; s.y = Math.random() * H; } ctx.fillStyle = `rgba(255,255,255,${(.35 + .65 * Math.abs(Math.sin(t * (.6 + s.z) + s.p))) * (.3 + s.z * .7)})`; ctx.fillRect(s.x, s.y, s.s, s.s); }
      const R = Math.max(W, H) * 1.25, cx = W / 2, cy = H + R * .8; ctx.save(); ctx.shadowColor = `rgb(${c})`; ctx.shadowBlur = 40; ctx.strokeStyle = `rgba(${c},.6)`; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); ctx.restore();
    }
    requestAnimationFrame(frame);
  })(0);

  // ---------- startup ----------
  loadProjects(); setInterval(loadProjects, 120000);
  renderQueue(); setNewChat(true); autosize(); updateSend();
  setTimeout(() => prompt.focus(), 400);
})();
