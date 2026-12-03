// The conversation drawn inside the visuals: mirrors claude.ai's chat and sends what you type into it.
(() => {
  const msgsEl = document.getElementById('msgs');
  const prompt = document.getElementById('prompt');
  const sendBtn = document.getElementById('sendBtn');
  const openSteps = new Set();
  let attachments = [];
  let busy = false, rendered = [], pending = null, wasLoggedOut = false, lastUrl = '', wasAttention = false, autoFull = false;

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');

  // Markdown → HTML for Claude's replies (headings, lists, code, bold/italic, links, tool steps).
  function mdToHtml(md) {
    const out = [];
    const parts = md.split(/^```[^\n]*\n?/m);
    parts.forEach((part, i) => {
      if (i % 2) { out.push('<pre><code>' + esc(part.replace(/\n$/, '')) + '</code></pre>'); return; }
      let list = null, para = [], tools = [];
      const flushTools = () => {
        if (!tools.length) return;
        const label = tools.length === 1 ? esc(tools[0]) : tools.length + ' steps · last: ' + esc(tools[tools.length - 1]);
        out.push('<details class="tools"><summary>' + label + '</summary>' + (tools.length > 1 ? tools.map(t => '<div class="tool">' + esc(t) + '</div>').join('') : '') + '</details>');
        tools = [];
      };
      const flushPara = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
      const flushList = () => { if (list) { out.push('<' + list.tag + '>' + list.items.map(li => '<li>' + inline(li) + '</li>').join('') + '</' + list.tag + '>'); list = null; } };
      for (const line of part.split('\n')) {
        const l = line.trimEnd();
        let m;
        if (!l.trim()) { flushPara(); flushList(); continue; }
        if (l.startsWith('⚙ ')) { flushPara(); flushList(); tools.push(l.slice(2)); continue; }
        flushTools();
        if ((m = /^(#{1,6})\s+(.*)/.exec(l))) { flushPara(); flushList(); out.push('<h4>' + inline(m[2]) + '</h4>'); continue; }
        if ((m = /^\s*(?:[-*•])\s+(.*)/.exec(l))) { flushPara(); if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; } list.items.push(m[1]); continue; }
        if ((m = /^\s*\d+[.)]\s+(.*)/.exec(l))) { flushPara(); if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; } list.items.push(m[1]); continue; }
        if (/^\s*[-*_]{3,}\s*$/.test(l)) { flushPara(); flushList(); out.push('<hr>'); continue; }
        if (/^>\s?/.test(l)) { flushList(); para.push(l.replace(/^>\s?/, '')); continue; }
        flushList(); para.push(l);
      }
      flushPara(); flushList(); flushTools();
    });
    return out.join('');
  }

  function nearBottom() { return msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 140; }

  function render(msgs) {
    const stick = nearBottom();
    if (!msgs.length && !pending) { msgsEl.innerHTML = '<div id="empty">Say something.</div>'; rendered = []; return; }
    const empty = document.getElementById('empty'); if (empty) empty.remove();
    // Drop the optimistic bubble once claude.ai shows the real message.
    const norm = s => s.replace(/\s+/g, '');
    const userCount = msgs.filter(m => m.role === 'user').length;
    if (pending && (userCount > pending.userCount || msgs.some(m => m.role === 'user' && norm(m.text) === norm(pending.text)))) { pending.el.remove(); pending = null; }
    msgs.forEach((m, i) => {
      let r = rendered[i];
      if (!r || r.role !== m.role) {
        rendered.slice(i).forEach(x => x.el.remove());
        rendered = rendered.slice(0, i);
        const el = document.createElement('div');
        el.className = 'm ' + m.role;
        msgsEl.insertBefore(el, pending && m.role === 'user' ? pending.el : null);
        r = { role: m.role, text: null, el };
        rendered.push(r);
      }
      r.el.classList.toggle('live', !!m.live);
      const imgs = m.images || [];
      const sig = m.text + '|' + imgs.map(x => x.src ? x.src.length : x.failed ? 'f' : 'p').join(',');
      if (r.text !== sig) {
        r.text = sig;
        if (m.role === 'user') {
          r.el.innerHTML = '';
          if (imgs.length) {
            const g = document.createElement('div'); g.className = 'imgs';
            for (const im of imgs) {
              if (im.src) { const img = document.createElement('img'); img.src = im.src; img.alt = im.name; img.title = im.name; img.onclick = () => openLightbox(im.src); g.appendChild(img); }
              else { const ph = document.createElement('div'); ph.className = 'imgph'; ph.textContent = im.failed ? '🖼 ' + im.name : 'Loading image…'; g.appendChild(ph); }
            }
            r.el.appendChild(g);
          }
          if (m.text) { const t = document.createElement('div'); t.textContent = m.text; r.el.appendChild(t); }
        } else {
          r.el.innerHTML = mdToHtml(m.text);
          const cp = document.createElement('button'); cp.className = 'copyBtn'; cp.textContent = 'Copy'; cp.title = 'Copy this reply';
          cp.onclick = () => { window.shell.copyText(m.text.split('\n').filter(l => !l.startsWith('⚙ ')).join('\n').replace(/\n{3,}/g, '\n\n').trim()); cp.textContent = 'Copied'; setTimeout(() => cp.textContent = 'Copy', 1200); };
          r.el.appendChild(cp);
          r.el.querySelectorAll('pre').forEach(pre => {
            const b = document.createElement('button'); b.className = 'copyBtn code'; b.textContent = 'Copy';
            b.onclick = () => { window.shell.copyText(pre.innerText); b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy', 1200); };
            pre.appendChild(b);
          });
          r.el.querySelectorAll('details.tools').forEach((d, gi) => {
            const k = i + ':' + gi;
            d.open = openSteps.has(k);
            d.addEventListener('toggle', () => { if (d.open) openSteps.add(k); else openSteps.delete(k); });
          });
        }
      }
    });
    rendered.slice(msgs.length).forEach(x => x.el.remove());
    rendered = rendered.slice(0, msgs.length);
    if (stick) msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  window.shell.onTranscript(t => {
    if (t.url !== lastUrl) { lastUrl = t.url; rendered.forEach(x => x.el.remove()); rendered = []; openSteps.clear(); }
    if (t.loggedOut && !wasLoggedOut && window.__getView() === 'main') window.__setView('full'); // sign in on the full page
    if (!t.loggedOut && wasLoggedOut && window.__getView() === 'full') window.__setView('main');
    window.__onChatUrl && window.__onChatUrl(t.url);
    wasLoggedOut = t.loggedOut;
    // claude.ai is asking for something (approval, question card): show the full page, come back when it's handled.
    if (t.attention && !wasAttention && window.__getView() === 'main') { autoFull = true; window.__setView('full'); }
    if (!t.attention && wasAttention && autoFull) { autoFull = false; if (window.__getView() === 'full') window.__setView('main'); }
    wasAttention = !!t.attention;
    render(t.msgs || []);
  });

  window.shell.onState(s => {
    if (s.key) return;
    busy = !!s.busy;
    updateSendBtn();
  });

  function updateSendBtn() {
    const stop = busy && !prompt.value.trim() && !attachments.length;
    sendBtn.classList.toggle('stop', stop);
    sendBtn.textContent = stop ? '■' : '↑';
    sendBtn.title = stop ? 'Stop Claude' : busy ? 'Send to Claude while it works' : 'Send';
  }
  function autosize() { prompt.style.height = 'auto'; prompt.style.height = Math.min(200, prompt.scrollHeight + 2) + 'px'; prompt.style.overflowY = prompt.scrollHeight > 200 ? 'auto' : 'hidden'; }
  prompt.addEventListener('input', () => { autosize(); updateSendBtn(); window.__keyPulse(); window.shell.setDraft(!!prompt.value.trim()); });

  async function send() {
    const text = prompt.value;
    // Empty box while Claude works = stop. Text while Claude works = send it in, like claude.ai does.
    if (!text.trim() && !attachments.length) { if (busy) window.shell.stopReply(); return; }
    prompt.value = ''; autosize(); window.shell.setDraft(false);
    attachments = []; renderAttachments(); updateSendBtn();
    const empty = document.getElementById('empty'); if (empty) empty.remove();
    const el = document.createElement('div'); el.className = 'm user'; el.style.opacity = '.6'; el.textContent = text;
    msgsEl.appendChild(el); msgsEl.scrollTop = msgsEl.scrollHeight;
    pending = { text, el, userCount: rendered.filter(r => r.role === 'user').length };
    const r = await window.shell.sendPrompt(text);
    if (r !== 'ok') {
      el.remove(); pending = null; prompt.value = text; autosize();
      const n = document.createElement('div'); n.className = 'm claude'; n.style.opacity = '.7';
      n.textContent = "Couldn't reach claude.ai's message box. Is the page loaded and signed in? (Click claude.ai at the top to check.)";
      msgsEl.appendChild(n); setTimeout(() => n.remove(), 6000);
    }
    setTimeout(() => prompt.focus(), 50);
  }
  prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  sendBtn.onclick = send;

  // ---- Attachments: paste, drag-and-drop, or the paperclip. Handed to claude.ai's own uploader. ----
  const attBar = document.getElementById('attBar');
  function renderAttachments() {
    attBar.innerHTML = '';
    attBar.style.display = attachments.length ? 'flex' : 'none';
    attachments.forEach((a, idx) => {
      const chip = document.createElement('div'); chip.className = 'att';
      if (a.thumb) { const im = document.createElement('img'); im.src = a.thumb; chip.appendChild(im); }
      const n = document.createElement('span'); n.textContent = a.name; chip.appendChild(n);
      const st = document.createElement('small'); st.textContent = a.status; chip.appendChild(st);
      chip.title = a.name;
      attBar.appendChild(chip);
    });
  }
  async function addFiles(fileList) {
    const files = [...fileList].filter(f => f && f.size >= 0);
    if (!files.length) return;
    const payload = [];
    for (const f of files) {
      const buf = new Uint8Array(await f.arrayBuffer());
      const name = f.name && f.name !== 'image.png' ? f.name : (f.type.startsWith('image/') ? 'pasted-' + Date.now() + '.' + (f.type.split('/')[1] || 'png') : (f.name || 'file'));
      const a = { name, status: 'uploading…', thumb: f.type.startsWith('image/') ? URL.createObjectURL(f) : null };
      attachments.push(a); payload.push({ name, data: buf, a });
    }
    renderAttachments(); updateSendBtn();
    const res = await window.shell.attachFiles(payload.map(p => ({ name: p.name, data: p.data })));
    payload.forEach(p => { p.a.status = res === 'ok' ? 'attached' : 'failed'; });
    renderAttachments();
    if (res !== 'ok') setTimeout(() => { attachments = attachments.filter(a => a.status !== 'failed'); renderAttachments(); updateSendBtn(); }, 4000);
  }
  prompt.addEventListener('paste', e => { const fs = e.clipboardData && e.clipboardData.files; if (fs && fs.length) { e.preventDefault(); addFiles(fs); } });
  const convoEl = document.getElementById('convo');
  convoEl.addEventListener('dragover', e => { e.preventDefault(); convoEl.classList.add('drop'); });
  convoEl.addEventListener('dragleave', e => { if (!convoEl.contains(e.relatedTarget)) convoEl.classList.remove('drop'); });
  convoEl.addEventListener('drop', e => { e.preventDefault(); convoEl.classList.remove('drop'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  const picker = document.getElementById('filePick');
  document.getElementById('clipBtn').onclick = () => picker.click();
  picker.onchange = () => { addFiles(picker.files); picker.value = ''; };
  document.getElementById('plusBtn').onclick = () => window.__setView('full'); // attach files, tools, Devices: claude.ai's own + menu
  setTimeout(() => prompt.focus(), 600);
})();

// Update toast: the app restarts into the new version by itself when you switch away; this lets you do it now.
(() => {
  const t = document.createElement('div');
  t.id = 'updToast';
  t.innerHTML = '<span title="Installs by itself when you switch to another window">Update ready</span><button class="btn">Restart now</button>';
  document.body.appendChild(t);
  t.querySelector('button').onclick = () => window.shell.applyUpdate();
  window.shell.onUpdateReady(() => t.classList.add('on'));
})();

// ---------- Sidebar: previous chats ----------
(() => {
  const listEl = document.getElementById('chatList');
  const search = document.getElementById('chatSearch');
  const titleEl = document.getElementById('chatTitle');
  let chats = null, currentId = null;

  function groupOf(iso) {
    if (!iso) return 'Recent';
    const d = new Date(iso), now = new Date();
    const day = 864e5, start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const t = d.getTime();
    if (t >= start) return 'Today';
    if (t >= start - day) return 'Yesterday';
    if (t >= start - 7 * day) return 'Previous 7 days';
    if (t >= start - 30 * day) return 'Previous 30 days';
    return d.toLocaleString('en', { month: 'long', year: 'numeric' });
  }

  function render() {
    if (!chats) return;
    const q = search.value.trim().toLowerCase();
    const shown = chats.filter(c => !q || (c.name || 'untitled').toLowerCase().includes(q));
    listEl.innerHTML = '';
    if (!shown.length) { listEl.innerHTML = '<div class="cl-note">' + (q ? 'No chats match.' : 'No chats yet.') + '</div>'; return; }
    const starred = q ? [] : shown.filter(c => c.starred);
    const rest = q ? shown : shown.filter(c => !c.starred);
    let group = null;
    const add = (c, g) => {
      if (g !== group) { group = g; const h = document.createElement('div'); h.className = 'cl-group'; h.textContent = g; listEl.appendChild(h); }
      const b = document.createElement('button');
      b.className = 'cl-item' + (c.id === currentId ? ' on' : '');
      b.dataset.id = c.id;
      b.title = c.name || 'Untitled';
      if (c.starred) { const s = document.createElement('span'); s.className = 'star'; s.textContent = '★'; b.appendChild(s); }
      b.appendChild(document.createTextNode(c.name || 'Untitled'));
      b.oncontextmenu = e => { e.preventDefault(); showMenu(e.clientX, e.clientY, c); };
      b.onclick = () => { currentId = c.id; render(); window.shell.openChat(c.id); document.getElementById('prompt').focus(); };
      listEl.appendChild(b);
    };
    starred.forEach(c => add(c, 'Starred'));
    rest.forEach(c => add(c, groupOf(c.updated)));
    updateTitle();
  }
  function updateTitle() {
    const c = chats && chats.find(x => x.id === currentId);
    titleEl.textContent = currentId ? ((c && c.name) || 'Untitled') : 'New chat';
  }

  window.__onChatUrl = url => {
    const m = /\/chat\/([0-9a-f-]{36})/i.exec(url || '');
    const id = m ? m[1] : null;
    if (id !== currentId) { currentId = id; render(); updateTitle(); }
  };
  window.shell.onChats(c => { chats = c || []; render(); });
  window.shell.getChats().then(c => { if (c) { chats = c; render(); } });
  search.addEventListener('input', render);

  // Right-click a chat: star, rename, delete.
  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  document.addEventListener('mousedown', e => { if (menu && !menu.contains(e.target)) closeMenu(); });
  async function act(c, action, value) {
    const res = await window.shell.chatAction(c.id, action, value);
    if (res !== 'ok') toast("Couldn't " + (action === 'star' ? (value ? 'star' : 'unstar') : action) + ' that chat (' + res + '). You can do it from the claude.ai button.');
  }
  function showMenu(x, y, c) {
    closeMenu();
    menu = document.createElement('div'); menu.className = 'ctx';
    const item = (label, fn, danger) => { const b = document.createElement('button'); b.textContent = label; if (danger) b.className = 'danger'; b.onclick = () => { closeMenu(); fn(); }; menu.appendChild(b); };
    item(c.starred ? 'Unstar' : 'Star', () => act(c, 'star', !c.starred));
    item('Rename', () => {
      const btn = listEl.querySelector('.cl-item[data-id="' + c.id + '"]');
      if (!btn) return;
      const inp = document.createElement('input'); inp.className = 'cl-rename'; inp.value = c.name || '';
      btn.replaceWith(inp); inp.focus(); inp.select();
      let finished = false;
      const done = ok => { if (finished) return; finished = true; const v = inp.value.trim(); if (ok && v && v !== c.name) { c.name = v; act(c, 'rename', v); } render(); };
      inp.onkeydown = e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      inp.onblur = () => done(true);
    });
    item('Delete', () => confirmBox('Delete "' + (c.name || 'Untitled') + '"? This can\'t be undone.', 'Delete', () => act(c, 'delete')), true);
    document.body.appendChild(menu);
    menu.style.left = Math.min(x, innerWidth - 170) + 'px'; menu.style.top = Math.min(y, innerHeight - 120) + 'px';
  }
  document.getElementById('newChatBtn').onclick = () => { currentId = null; render(); updateTitle(); window.shell.newChat(); document.getElementById('prompt').focus(); };
})();

// Full-size image viewer
function openLightbox(src) {
  const lb = document.createElement('div'); lb.id = 'lightbox';
  const img = document.createElement('img'); img.src = src; lb.appendChild(img);
  lb.onclick = () => { lb.remove(); window.__setView(window.__getView()); };
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { lb.remove(); document.removeEventListener('keydown', esc); window.__setView(window.__getView()); } });
  document.body.appendChild(lb);
  window.shell.setChatBounds({ hidden: true }); // the claude.ai box is drawn above the page; hide it while viewing
}

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.classList.add('on'), 10);
  setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 400); }, 5000);
}
function confirmBox(text, okLabel, onOk) {
  const bg = document.createElement('div'); bg.id = 'confirmBg';
  bg.innerHTML = '<div class="box"><p></p><div class="row"><button class="btn" data-x="no">Cancel</button><button class="btn danger" data-x="yes"></button></div></div>';
  bg.querySelector('p').textContent = text; bg.querySelector('[data-x=yes]').textContent = okLabel;
  const close = () => { bg.remove(); window.__setView(window.__getView()); };
  bg.onclick = e => { const x = e.target.dataset.x; if (x === 'yes') { close(); onOk(); } else if (x === 'no' || e.target === bg) close(); };
  document.body.appendChild(bg);
  window.shell.setChatBounds({ hidden: true });
}
