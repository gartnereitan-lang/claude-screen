// Claude Screen — sidebar: navigation, pinned chats, project groups, recents, account menu.
(() => {
  const { S, state, on, go, menu, h, $, store, cv, loadChats, loadProjects } = CS;
  const sb = $('#sidebar');
  const closedSecs = new Set(store('closedSecs') || []);

  sb.innerHTML = `
    <div class="sb-top drag">
      <button class="iconbtn" id="sbToggle" title="Close sidebar">${icon('sidebar')}</button>
      <span class="wordmark">Claude</span><span class="sp"></span>
      <div class="seg"><button class="on" title="Chat">${icon('chat', 's')}</button><button id="codeMode" title="Code">${icon('code', 's')}</button></div>
    </div>
    <div class="sb-scroll" id="sbScroll">
      <div class="nav" data-nav="new">${icon('plus')}<span>New</span></div>
      <div class="nav" data-nav="search">${icon('search')}<span>Search</span></div>
      <div class="nav" data-nav="projects">${icon('projects')}<span>Projects</span></div>
      <div class="nav" data-nav="artifacts">${icon('artifacts')}<span>Artifacts</span></div>
      <div class="nav" data-nav="scheduled">${icon('clock')}<span>Scheduled</span></div>
      <div class="nav" data-nav="plugins">${icon('plugins')}<span>Plugins</span></div>
      <div id="sbLists"></div>
    </div>
    <div id="updPill"></div>
    <div class="sb-foot">
      <div class="me" id="meBtn"><span class="avatar" id="meAv">?</span><span id="meName"></span><span class="plan" id="mePlan"></span>${icon('chevDown', 'xs')}</div>
      <span style="flex:1"></span>
      <button class="iconbtn" id="devBtn" title="Claude Screen">${icon('devices')}</button>
    </div>`;

  const app = $('#app');
  const applyCollapsed = () => app.classList.toggle('collapsed', state.collapsed);
  applyCollapsed();
  const toggle = () => { state.collapsed = !state.collapsed; store('collapsed', state.collapsed); applyCollapsed(); CS.emit('collapsed'); };
  $('#sbToggle').onclick = toggle;
  CS.toggleSidebar = toggle;
  $('#codeMode').onclick = () => S.showReal(true, '/code');

  sb.querySelectorAll('[data-nav]').forEach(n => n.onclick = () => {
    const k = n.dataset.nav;
    if (k === 'new') { state.homeProject = null; go({ view: 'home' }); }
    else if (k === 'search') CS.openSearch();
    else if (k === 'projects') go({ view: 'projects' });
    else S.showReal(true, '/' + k);     // pages only claude.ai has: shown as the real page
  });

  // ---------- Chat lists ----------
  function chatItem(c, withIcon) {
    const on = state.route.view === 'chat' && state.route.id === c.id;
    const st = c.needsInput ? '<span class="st input" title="Needs your input"></span>' : c.live ? '<span class="st live" title="Working"></span>' : '';
    const el = h(`<div class="item${on ? ' on' : ''}" data-id="${c.id}">${withIcon ? icon('chat') : ''}<span class="t">${esc(c.name || 'Untitled')}</span>${st}<button class="iconbtn more" title="More">${icon('more', 's')}</button></div>`);
    el.onclick = () => go({ view: 'chat', id: c.id });
    el.querySelector('.more').onclick = e => { e.stopPropagation(); chatMenu(c, el.querySelector('.more'), el); };
    el.oncontextmenu = e => { e.preventDefault(); chatMenu(c, { x: e.clientX, y: e.clientY }, el); };
    return el;
  }
  function chatMenu(c, anchor, row) {
    row && row.classList.add('menu-open');
    menu(anchor, [
      { label: c.starred ? 'Unstar' : 'Star', icon: 'star', onClick: () => act(c, 'star', !c.starred) },
      { label: 'Rename', icon: 'edit', onClick: () => rename(c) },
      { label: 'Open in claude.ai', icon: 'external', onClick: () => S.showReal(true, '/chat/' + c.id) },
      { sep: 1 },
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => del(c) }
    ], { onClose: () => row && row.classList.remove('menu-open') });
  }
  CS.chatMenu = chatMenu;
  async function act(c, a, v) { const r = await S.chatAction(c.id, a, v); if (r !== 'ok') CS.toast('Couldn’t do that (' + r + ')'); loadChats(); }
  function rename(c) {
    const m = CS.modal(`<div class="mh">Rename chat</div><div class="mb"><input class="search-in" id="rn" value="${esc(c.name || '')}" style="margin:0"></div><div class="mf"><button class="btn-line" data-close>Cancel</button><button class="btn-dark" id="rnOk">Save</button></div>`);
    const inp = m.el.querySelector('#rn'); inp.focus(); inp.select();
    const ok = async () => { const v = inp.value.trim(); m.close(); if (v && v !== c.name) { c.name = v; render(); await act(c, 'rename', v); } };
    m.el.querySelector('#rnOk').onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  }
  CS.renameChat = rename;
  function del(c) {
    const m = CS.modal(`<div class="mh">Delete chat?</div><div class="mb"><div class="hint">“${esc(c.name || 'Untitled')}” will be permanently deleted.</div></div><div class="mf"><button class="btn-line" data-close>Cancel</button><button class="btn-dark" id="delOk" style="background:var(--danger);border-color:var(--danger);color:#fff">Delete</button></div>`);
    m.el.querySelector('#delOk').onclick = async () => { m.close(); if (state.route.view === 'chat' && state.route.id === c.id) go({ view: 'home' }); await act(c, 'delete'); };
  }
  CS.deleteChat = del;

  function section(key, title, items, withIcon, extra = '') {
    const sec = h(`<div class="sec${closedSecs.has(key) ? ' closed' : ''}"><div class="sec-h"><span>${esc(title)}</span>${icon('chevDown', 'xs chev')}<span class="sp"></span>${extra}</div><div class="sec-b"></div></div>`);
    sec.querySelector('.sec-h').onclick = e => { if (e.target.closest('button')) return; sec.classList.toggle('closed'); sec.classList.contains('closed') ? closedSecs.add(key) : closedSecs.delete(key); store('closedSecs', [...closedSecs]); };
    const body = sec.querySelector('.sec-b');
    items.forEach(c => body.appendChild(chatItem(c, withIcon)));
    return sec;
  }
  let shown = 40;
  function render() {
    const box = $('#sbLists'); const keep = $('#sbScroll').scrollTop;
    box.innerHTML = '';
    const chats = state.chats.slice().sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    const pinned = chats.filter(c => c.starred);
    if (pinned.length) box.appendChild(section('pinned', 'Pinned', pinned, true));
    // Starred projects get their own group, like claude.ai.
    const starredProj = state.projects.filter(p => p.starred);
    const inGroup = new Set();
    for (const p of starredProj) {
      const list = chats.filter(c => !c.starred && c.project && c.project.id === p.id).slice(0, 8);
      list.forEach(c => inGroup.add(c.id));
      const sec = section('p-' + p.id, p.name, list, false);
      sec.querySelector('.sec-h span').onclick = e => { e.stopPropagation(); go({ view: 'project', id: p.id }); };
      box.appendChild(sec);
    }
    const recents = chats.filter(c => !c.starred && !inGroup.has(c.id));
    const sec = section('recents', 'Recents', recents.slice(0, shown), false);
    if (recents.length > shown) { const more = h(`<div class="item" style="color:var(--text-3)"><span class="t">Show more</span></div>`); more.onclick = () => { shown += 60; render(); }; sec.querySelector('.sec-b').appendChild(more); }
    box.appendChild(sec);
    $('#sbScroll').scrollTop = keep;
    markNav();
  }
  function markNav() {
    const v = state.route.view;
    sb.querySelectorAll('[data-nav]').forEach(n => n.classList.toggle('on', (n.dataset.nav === 'new' && v === 'home') || (n.dataset.nav === 'projects' && (v === 'projects'))));
    sb.querySelectorAll('.item[data-id]').forEach(el => el.classList.toggle('on', v === 'chat' && el.dataset.id === state.route.id));
  }
  on('chats', render); on('projects', render); on('route', markNav);

  // ---------- Account ----------
  function renderMe() {
    const n = state.account.name || '';
    $('#meAv').textContent = (n[0] || '?').toUpperCase();
    $('#meName').textContent = n;
    $('#mePlan').textContent = state.account.plan ? '· ' + state.account.plan : '';
  }
  on('account', renderMe);
  $('#meBtn').onclick = () => menu($('#meBtn'), [
    ...(state.account.email ? [{ head: state.account.email }] : []),
    { label: 'Settings', icon: 'gear', kbd: 'Ctrl+Shift+,', onClick: () => S.showReal(true, '/settings') },
    { label: 'Usage', icon: 'gauge', onClick: () => CS.openUsage() },
    { label: 'Language', icon: 'globe', onClick: () => S.showReal(true, '/settings/general') },
    { label: 'Help', icon: 'help', sub: () => [
      { label: 'Help center', icon: 'external', onClick: () => S.openExternal('https://support.claude.com') },
      { label: 'Release notes', icon: 'external', onClick: () => S.openExternal('https://support.claude.com/en/articles/12138966-release-notes') }
    ] },
    { sep: 1 },
    { label: 'Upgrade plan', icon: 'up', onClick: () => S.showReal(true, '/upgrade') },
    { label: 'Get apps and extensions', icon: 'devices', onClick: () => S.showReal(true, '/download') },
    { label: 'Get API keys', icon: 'key', right: icon('external', 's'), onClick: () => S.openExternal('https://console.anthropic.com') },
    { sep: 1 },
    { label: 'Log out', icon: 'logout', onClick: () => S.showReal(true, '/logout') }
  ], { up: true, width: 272 });

  // The little device button: Claude Screen's own things.
  $('#devBtn').onclick = () => CS.appMenu($('#devBtn'));

  // Update notice
  S.onUpdateReady(v => { $('#updPill').innerHTML = `<div class="update-pill">${icon('download', 's')}<span>Update ready</span><button id="updGo">Restart</button></div>`; $('#updGo').onclick = () => S.applyUpdate(); });

  // Keyboard shortcuts like claude.ai
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); state.homeProject = null; go({ view: 'home' }); }
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); CS.openSearch(); }
    else if (e.ctrlKey && e.key === '.') { e.preventDefault(); toggle(); }
  });

  CS.renderSidebar = render;
  loadChats(); loadProjects(); CS.loadAccount();
  setInterval(loadChats, 20000);
  setInterval(loadProjects, 5 * 60000);
})();
