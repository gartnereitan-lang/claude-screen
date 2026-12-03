// The conversation drawn inside the visuals: mirrors claude.ai's chat and sends what you type into it.
(() => {
  const msgsEl = document.getElementById('msgs');
  const prompt = document.getElementById('prompt');
  const sendBtn = document.getElementById('sendBtn');
  let busy = false, rendered = [], pending = null, wasLoggedOut = false, lastUrl = '';

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

  function mdToHtml(md) {
    const out = [];
    const parts = md.split(/```\n?/);
    parts.forEach((part, i) => {
      if (i % 2) { out.push('<pre><code>' + esc(part.replace(/\n$/, '')) + '</code></pre>'); return; }
      let list = [];
      const flush = () => { if (list.length) { out.push('<ul>' + list.map(li => '<li>' + inline(li) + '</li>').join('') + '</ul>'); list = []; } };
      for (const block of part.split(/\n{2,}/)) {
        const b = block.trim();
        if (!b) continue;
        if (b.startsWith('• ')) { b.split('\n').forEach(l => list.push(l.replace(/^•\s*/, ''))); continue; }
        flush();
        if (b.startsWith('## ')) out.push('<h4>' + inline(b.slice(3)) + '</h4>');
        else out.push('<p>' + inline(b).replace(/\n/g, '<br>') + '</p>');
      }
      flush();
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
        msgsEl.insertBefore(el, pending ? pending.el : null);
        r = { role: m.role, text: null, el };
        rendered.push(r);
      }
      if (r.text !== m.text) {
        r.text = m.text;
        if (m.role === 'user') r.el.textContent = m.text; else r.el.innerHTML = mdToHtml(m.text);
      }
    });
    rendered.slice(msgs.length).forEach(x => x.el.remove());
    rendered = rendered.slice(0, msgs.length);
    if (stick) msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  window.shell.onTranscript(t => {
    if (t.url !== lastUrl) { lastUrl = t.url; rendered.forEach(x => x.el.remove()); rendered = []; }
    if (t.loggedOut && !wasLoggedOut && window.__getView() === 'main') window.__setView('full'); // sign in on the full page
    if (!t.loggedOut && wasLoggedOut && window.__getView() === 'full') window.__setView('main');
    window.__onChatUrl && window.__onChatUrl(t.url);
    wasLoggedOut = t.loggedOut;
    render(t.msgs || []);
  });

  window.shell.onState(s => {
    if (s.key) return;
    busy = !!s.busy;
    sendBtn.classList.toggle('stop', busy);
    sendBtn.textContent = busy ? '■' : '↑';
    sendBtn.title = busy ? 'Stop' : 'Send';
  });

  function autosize() { prompt.style.height = 'auto'; prompt.style.height = Math.min(200, prompt.scrollHeight + 2) + 'px'; prompt.style.overflowY = prompt.scrollHeight > 200 ? 'auto' : 'hidden'; }
  prompt.addEventListener('input', () => { autosize(); window.__keyPulse(); window.shell.setDraft(!!prompt.value.trim()); });

  async function send() {
    if (busy) { window.shell.stopReply(); return; }
    const text = prompt.value;
    if (!text.trim()) return;
    prompt.value = ''; autosize(); window.shell.setDraft(false);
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
      b.title = c.name || 'Untitled';
      if (c.starred) { const s = document.createElement('span'); s.className = 'star'; s.textContent = '★'; b.appendChild(s); }
      b.appendChild(document.createTextNode(c.name || 'Untitled'));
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
  document.getElementById('newChatBtn').onclick = () => { currentId = null; render(); updateTitle(); window.shell.newChat(); document.getElementById('prompt').focus(); };
})();
