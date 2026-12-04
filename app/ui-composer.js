// Claude Screen — the message box, its menus (+, model & effort, permissions), dictation, banners above it.
(() => {
  const { S, state, on, emit, go, menu, closeMenus, h, $, cv, fmtTime, toast } = CS;
  let attachments = [];   // { name, type, data: ArrayBuffer, preview }
  let dismissedUsage = false;
  let draft = '';
  const mounts = new Set();

  // Menus that belong to claude.ai (model, effort, + menu, permissions) are read from the hidden page and drawn here.
  const mapItems = (list, skipRx) => (list || []).filter(it => !(skipRx && skipRx.test(it.title))).map(it => ({
    label: it.title, detail: it.detail && it.detail !== it.title ? it.detail : '', check: it.checked, disabled: it.disabled,
    sub: it.sub ? () => cv('menuStep', it.i).then(r => r && r.items ? mapItems(r.items) : [{ note: 'Done' }]) : null,
    clickOnly: true,
    onClick: it.sub ? null : async () => { stepping = true; await cv('menuStep', it.i); cv('menuClose'); stepping = false; }
  }));
  let stepping = false;
  function pageMenu(anchor, labelRx, opts = {}) {
    const p = cv('menuOpen', labelRx).then(r => {
      if (!r || r.error || !r.items) return [{ note: 'This menu isn’t available right now.' }];
      return [...(opts.before || []), ...mapItems(r.items, opts.skip), ...(opts.after || [])];
    });
    menu(anchor, p, { up: true, width: opts.width || 280, align: opts.align, onClose: () => setTimeout(() => { if (!stepping) cv('menuClose'); }, 120) });
  }

  function modelParts() {
    const raw = state.page.model || '';
    const c = CS.currentConv && CS.currentConv();
    let model = raw, effort = '';
    const m = /^(.*?)\s+(Low|Medium|High|Max|Extended|Auto)$/i.exec(raw);
    if (m) { model = m[1]; effort = m[2]; }
    if (!model && c && c.model) { model = c.model.replace(/^claude-/, '').replace(/-(\d+)-(\d+)/, ' $1.$2').replace(/^\w/, x => x.toUpperCase()); effort = c.effort ? c.effort[0].toUpperCase() + c.effort.slice(1) : ''; }
    return { model: model || 'Claude', effort };
  }

  function bannersHtml(mode) {
    let html = '';
    if (state.page.attention && state.route.view === 'chat') html += `<div class="banner attn" id="attn"><div class="txt">Claude needs your input…</div><div class="row"></div></div>`;
    if (state.usage.limited) html += `<div class="banner">${icon('clock', 's')}<span>Usage limit reached. Messages you send now are queued and go out automatically at ${esc(fmtTime(state.usage.resetsAt))}.</span><span class="sp"></span><button class="btn" data-b="usage">Usage</button></div>`;
    else if (!dismissedUsage && mode === 'chat') {
      const top = (state.usage.limits || []).filter(l => l.percent >= 75).sort((a, b) => b.percent - a.percent)[0];
      if (top) html += `<div class="banner">${icon('clock', 's')}<span>You’ve used ${Math.round(top.percent)}% of your ${/week|seven/i.test(top.kind + top.group) ? 'weekly' : 'session'} limit</span><span class="sp"></span><button class="btn" data-b="more">Get more usage</button><button class="iconbtn" data-b="x">${icon('x', 's')}</button></div>`;
    }
    return html;
  }
  async function fillAttention(root) {
    const box = root.querySelector('#attn'); if (!box) return;
    const a = await cv('attention');
    if (!a || a.error) { box.querySelector('.txt').textContent = 'Claude needs your input in this chat.'; box.querySelector('.row').innerHTML = `<button data-open>Open in claude.ai</button>`; }
    else {
      box.querySelector('.txt').textContent = a.text || 'Claude needs your input.';
      box.querySelector('.row').innerHTML = a.buttons.map((b, i) => `<button data-ai="${i}">${esc(b)}</button>`).join('') + `<button data-open>Open in claude.ai</button>`;
    }
    box.querySelectorAll('[data-ai]').forEach(b => b.onclick = async () => { await cv('attentionClick', +b.dataset.ai); setTimeout(() => refreshAll(), 600); });
    box.querySelector('[data-open]').onclick = () => S.showReal(true, state.page.path);
  }

  function mountComposer(root, mode) {
    root.innerHTML = '';
    const wrap = h(`<div class="cwrap"></div>`);
    root.appendChild(wrap);
    const isHome = mode === 'home';
    wrap.innerHTML = `
      <div class="banners"></div>
      <div class="composer">
        <div class="thumbs hidden"></div>
        <div class="row1"><textarea rows="1" placeholder="${isHome ? 'How can I help you today?' : 'Reply'}"></textarea>${isHome ? '' : `<button class="sendbtn" title="Send">${icon('arrowUp')}</button>`}</div>
        ${isHome ? `<div class="crow"><button class="pill icon" data-k="plus" title="Add files, connectors, and more">${icon('plus')}</button><span class="sp"></span>
          <button class="pill mic" data-k="mic" title="Dictate">${icon('mic', 's')}</button><button class="pill icon" data-k="micmenu" style="width:18px">${icon('chevDown', 'xs')}</button>
          <button class="pill icon" data-k="voice" title="Voice mode">${icon('waves', 's')}</button><button class="sendbtn hidden" title="Send">${icon('arrowUp')}</button></div>` : ''}
      </div>
      ${isHome ? `<div class="below"><button class="pill" data-k="project"><span class="pl">${esc(state.homeProject ? state.homeProject.name : 'Project')}</span>${icon('chevDown', 'xs')}</button><button class="pill" data-k="model"></button></div>`
        : `<div class="under"><button class="pill icon" data-k="plus" title="Add files, connectors, and more">${icon('plus')}</button><button class="pill icon" data-k="mic" title="Dictate">${icon('mic', 's')}</button><button class="pill icon" data-k="micmenu" style="width:16px">${icon('chevDown', 'xs')}</button>
          <span class="disc">Claude is AI and can make mistakes.</span>
          <button class="pill" data-k="model"></button><button class="pill" data-k="perm"></button></div>`}
      <input type="file" multiple class="hidden" data-k="file">`;
    const ta = wrap.querySelector('textarea'), send = wrap.querySelector('.sendbtn'), thumbs = wrap.querySelector('.thumbs'), fileIn = wrap.querySelector('[data-k=file]');
    ta.value = draft;
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, innerHeight * .4) + 'px'; };
    const refreshSend = () => {
      const has = ta.value.trim() || attachments.length;
      const busy = state.page.busy && state.route.view === 'chat' && state.page.path === '/chat/' + state.route.id;
      send.classList.toggle('stop', !has && busy);
      send.innerHTML = !has && busy ? icon('stop') : icon('arrowUp');
      send.title = !has && busy ? 'Stop' : 'Send';
      send.disabled = !has && !busy;
      if (isHome) send.classList.toggle('hidden', !has);
      if (isHome) wrap.querySelectorAll('[data-k=mic],[data-k=micmenu],[data-k=voice]').forEach(b => b.classList.toggle('hidden', !!has));
    };
    const renderThumbs = () => {
      thumbs.classList.toggle('hidden', !attachments.length);
      thumbs.innerHTML = attachments.map((a, i) => `<div class="thumb" style="${a.preview ? `background-image:url('${a.preview}')` : ''}" title="${esc(a.name)}">${a.preview ? '' : esc(a.name.slice(0, 24))}<button data-rm="${i}">${icon('x', 'xs')}</button></div>`).join('');
      thumbs.querySelectorAll('[data-rm]').forEach(b => b.onclick = e => { e.stopPropagation(); attachments.splice(+b.dataset.rm, 1); renderThumbs(); refreshSend(); });
    };
    const addFiles = async list => {
      for (const f of list) {
        const data = await f.arrayBuffer();
        const preview = /^image\//.test(f.type) ? await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); }) : null;
        attachments.push({ name: f.name || 'pasted.png', type: f.type, data, preview });
      }
      renderThumbs(); refreshSend(); ta.focus();
    };
    const doSend = async () => {
      const text = ta.value.trim();
      if (!text && !attachments.length) {
        if (send.classList.contains('stop')) S.stopReply();
        return;
      }
      if (!text) { toast('Add a message to go with the files'); return; }
      const att = attachments; attachments = [];
      ta.value = ''; draft = ''; S.setDraft(false); grow(); renderThumbs(); refreshSend();
      const ok = await CS.sendMessage({ text, images: att.filter(a => a.preview).map(a => a.preview), files: att.filter(a => !a.preview).map(a => ({ name: a.name, kind: (a.name.split('.').pop() || '').toUpperCase() })), attach: att.map(a => ({ name: a.name, data: a.data })) });
      if (!ok && !state.usage.limited) { ta.value = text; attachments = att; grow(); renderThumbs(); refreshSend(); }
    };
    ta.addEventListener('input', () => { draft = ta.value; S.setDraft(!!ta.value.trim()); grow(); refreshSend(); });
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); doSend(); } });
    ta.addEventListener('paste', e => { const fs = [...(e.clipboardData.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
    wrap.querySelector('.composer').addEventListener('click', e => { if (!e.target.closest('button')) ta.focus(); });
    wrap.addEventListener('dragover', e => { e.preventDefault(); });
    wrap.addEventListener('drop', e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); });
    send.onclick = doSend;
    fileIn.onchange = () => { addFiles([...fileIn.files]); fileIn.value = ''; };

    const btn = k => wrap.querySelector(`[data-k=${k}]`);
    btn('plus').onclick = () => pageMenu(btn('plus'), '^(add files|add files, connectors|add content|attach|open attachments|add)', {
      before: [{ label: 'Upload or add files', icon: 'clip', kbd: 'Ctrl+U', onClick: () => fileIn.click() }, { sep: 1 }],
      skip: /^(upload|add files|add from computer|upload a file)/i, width: 260, align: 'left'
    });
    btn('mic').onclick = async () => { const r = await cv('dictate', !state.page.dictating); if (r === 'no-button') toast('Dictation isn’t available here'); };
    btn('micmenu').onclick = () => pageMenu(btn('micmenu'), '(dictation|microphone) (settings|options|language)|^dictation language', { width: 240 });
    btn('model').onclick = () => pageMenu(btn('model'), '^Model:', { width: 300, align: 'right' });
    if (btn('perm')) btn('perm').onclick = () => pageMenu(btn('perm'), '^Permission mode:', { width: 280, align: 'right' });
    if (btn('voice')) btn('voice').onclick = () => S.showReal(true, state.page.path || '/new');
    if (btn('project')) btn('project').onclick = () => menu(btn('project'), CS.loadProjects().then(ps => [
      { label: 'No project', check: !state.homeProject, onClick: () => { state.homeProject = null; S.nav('/new'); paint(); } },
      ...(ps.length ? [{ sep: 1 }] : []),
      ...ps.map(p => ({ label: p.name, check: state.homeProject && state.homeProject.id === p.id, onClick: () => { state.homeProject = { id: p.id, name: p.name }; S.nav('/project/' + p.id); paint(); } }))
    ]), { width: 260 });

    function paint() {
      const { model, effort } = modelParts();
      const mb = btn('model');
      mb.innerHTML = `<span>${esc(model)}</span>${effort ? `<span class="dim">${esc(effort)}</span>` : ''}${/max/i.test(effort) ? `<span class="warn-i">${icon('warn', 'xs')}</span>` : ''}`;
      if (btn('perm')) { const p = state.page.perm || ''; btn('perm').innerHTML = esc(p || 'Auto'); btn('perm').classList.toggle('hidden', !p); }
      if (btn('project')) btn('project').querySelector('.pl').textContent = state.homeProject ? state.homeProject.name : 'Project';
      btn('mic').classList.toggle('rec', !!state.page.dictating);
      if (state.page.dictating && typeof state.page.composer === 'string') { ta.value = state.page.composer; draft = ta.value; grow(); }
      wrap.querySelector('.banners').innerHTML = bannersHtml(mode);
      wrap.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { const k = b.dataset.b; if (k === 'x') { dismissedUsage = true; paint(); } else if (k === 'usage') CS.openUsage(); else S.showReal(true, '/settings/usage'); });
      fillAttention(wrap);
      refreshSend();
    }
    let lastSig = '';
    const update = () => {
      if (!wrap.isConnected) { mounts.delete(update); return; }
      const sig = [state.page.model, state.page.perm, state.page.busy, state.page.path, state.page.dictating, state.page.dictating ? state.page.composer : '', state.page.attention, state.usage.limited, JSON.stringify(state.usage.limits || []), state.route.id, state.homeProject && state.homeProject.id].join('|');
      if (sig !== lastSig) { lastSig = sig; paint(); }
    };
    mounts.add(update);
    renderThumbs(); grow(); paint();
    setTimeout(() => ta.focus(), 30);
    // Ctrl+U opens the file picker.
    wrap._fileIn = fileIn;
    return { ta, focus: () => ta.focus() };
  }
  const refreshAll = () => mounts.forEach(f => f());
  on('page', refreshAll); on('usage', refreshAll); on('route', refreshAll); on('chats', refreshAll);
  document.addEventListener('keydown', e => { if (e.ctrlKey && e.key.toLowerCase() === 'u') { const f = document.querySelector('[data-k=file]'); if (f) { e.preventDefault(); f.click(); } } });
  CS.mountComposer = mountComposer;
})();
