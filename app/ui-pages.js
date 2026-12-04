// Claude Screen — pages (home, projects, project), search, usage, Claude Screen's own menu & panels.
(() => {
  const { S, state, on, emit, go, menu, modal, h, $, cv, ago, fmtTime, toast } = CS;
  const page = $('#page');

  function greeting() {
    const d = new Date(), hr = d.getHours(), name = (state.account.name || '').split(' ')[0];
    const day = d.toLocaleDateString('en', { weekday: 'long' });
    const opts = hr < 5 ? ['Hello, night owl'] : hr < 12 ? ['Good morning', `Happy ${day}`] : hr < 18 ? ['Good afternoon', `Happy ${day}`] : ['Good evening', `Happy ${day}`];
    const pick = opts[(d.getDate() + hr) % opts.length];
    return name ? `${pick}, ${name}` : pick;
  }

  // ---------- Home (new chat) ----------
  function renderHome() {
    topbarPlain();
    page.innerHTML = `<div id="home">${state.homeProject ? `<div class="home-proj">${esc(state.homeProject.name)}</div>` : ''}<div class="greet">${sparkSvg('spark')}<span>${esc(greeting())}</span></div><div id="homeComposer" style="width:100%;display:flex;flex-direction:column;align-items:center"></div></div>`;
    CS.mountComposer($('#homeComposer'), 'home');
  }
  CS.renderHome = renderHome;
  function topbarPlain(title) {
    const tb = $('#topbar');
    tb.className = 'drag';
    tb.innerHTML = `${state.collapsed ? `<button class="iconbtn" id="tbOpen" title="Open sidebar">${icon('sidebar')}</button>` : ''}${title ? `<span style="padding-left:6px">${esc(title)}</span>` : ''}<span class="sp"></span>`;
    if ($('#tbOpen')) $('#tbOpen').onclick = CS.toggleSidebar;
  }

  // ---------- Projects ----------
  async function renderProjects() {
    topbarPlain();
    page.innerHTML = `<div class="pagewrap"><div class="pageinner"><div class="pagetitle">Projects<span class="sp"></span><button class="btn-dark" id="newProj">${icon('plus', 's')}New project</button></div><input class="search-in" id="pq" placeholder="Search projects…"><div class="grid" id="pgrid"><div class="empty">Loading…</div></div></div></div>`;
    $('#newProj').onclick = () => S.showReal(true, '/projects/create');
    const draw = () => {
      const q = $('#pq').value.toLowerCase();
      const list = state.projects.filter(p => !q || (p.name + ' ' + p.desc).toLowerCase().includes(q)).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
      $('#pgrid').innerHTML = list.length ? list.map(p => `<div class="pcard" data-p="${p.id}"><div class="n">${esc(p.name)}</div><div class="d">${esc(p.desc || '')}</div><div class="u">Updated ${esc(ago(p.updated))}</div></div>`).join('') : `<div class="empty">No projects</div>`;
      $('#pgrid').querySelectorAll('[data-p]').forEach(c => c.onclick = () => go({ view: 'project', id: c.dataset.p }));
    };
    $('#pq').oninput = draw;
    await CS.loadProjects(); if (state.route.view === 'projects') draw();
  }
  async function renderProject() {
    const id = state.route.id;
    const p = state.projects.find(x => x.id === id) || { id, name: '', desc: '' };
    topbarPlain();
    page.innerHTML = `<div class="pagewrap"><div class="pageinner"><div style="color:var(--text-3);font-size:14px;margin-bottom:8px;cursor:pointer" id="allP">${icon('back', 's')} All projects</div><div class="pagetitle" id="pName">${esc(p.name)}</div><div class="hint" id="pDesc" style="color:var(--text-3);margin:-12px 0 18px">${esc(p.desc || '')}</div><div id="projComposer"></div><div style="margin-top:26px" id="pChats"></div></div></div>`;
    $('#allP').onclick = () => go({ view: 'projects' });
    CS.mountComposer($('#projComposer'), 'project');
    const chats = state.chats.filter(c => c.project && c.project.id === id);
    $('#pChats').innerHTML = chats.length ? chats.map(c => `<div class="listrow" data-c="${c.id}"><span class="n">${esc(c.name || 'Untitled')}</span><span class="u">${esc(ago(c.updated))}</span></div>`).join('') : `<div class="empty">No chats in this project yet</div>`;
    $('#pChats').querySelectorAll('[data-c]').forEach(r => r.onclick = () => go({ view: 'chat', id: r.dataset.c }));
    const full = await cv('project', id);
    if (full && !full.error && state.route.view === 'project' && state.route.id === id) { $('#pName').textContent = full.name; $('#pDesc').textContent = full.desc || ''; }
  }

  // ---------- Search (Ctrl+K) ----------
  CS.openSearch = () => {
    const m = modal(`<div class="searchm" style="display:flex;flex-direction:column;min-height:0"><div class="sin">${icon('search')}<input placeholder="Search chats and projects"><button class="iconbtn" data-close>${icon('x', 's')}</button></div><div class="res"></div></div>`, { cls: 'search' });
    const inp = m.el.querySelector('input'), res = m.el.querySelector('.res');
    let kb = 0, rows = [];
    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      const chats = state.chats.filter(c => !q || (c.name || '').toLowerCase().includes(q)).slice(0, 60);
      const projs = q ? state.projects.filter(p => p.name.toLowerCase().includes(q)).slice(0, 8) : [];
      rows = [...projs.map(p => ({ kind: 'p', id: p.id, name: p.name, u: p.updated })), ...chats.map(c => ({ kind: 'c', id: c.id, name: c.name || 'Untitled', u: c.updated }))];
      kb = Math.min(kb, Math.max(0, rows.length - 1));
      res.innerHTML = rows.length ? rows.map((r, i) => `<div class="r${i === kb ? ' kb' : ''}" data-i="${i}">${icon(r.kind === 'p' ? 'projects' : 'chat', 's')}<span class="n">${esc(r.name)}</span><span class="u">${esc(ago(r.u))}</span></div>`).join('') : `<div class="empty">No matches</div>`;
      res.querySelectorAll('[data-i]').forEach(el => el.onclick = () => pick(+el.dataset.i));
    };
    const pick = i => { const r = rows[i]; if (!r) return; m.close(); go(r.kind === 'p' ? { view: 'project', id: r.id } : { view: 'chat', id: r.id }); };
    inp.oninput = () => { kb = 0; draw(); };
    inp.onkeydown = e => { if (e.key === 'ArrowDown') { kb = Math.min(rows.length - 1, kb + 1); draw(); e.preventDefault(); } else if (e.key === 'ArrowUp') { kb = Math.max(0, kb - 1); draw(); e.preventDefault(); } else if (e.key === 'Enter') pick(kb); };
    draw(); inp.focus();
  };

  // ---------- Usage ----------
  CS.openUsage = async () => {
    const m = modal(`<div class="mh">Usage<span class="sp"></span><button class="iconbtn" data-close>${icon('x', 's')}</button></div><div class="mb" id="ub"><div class="empty">Loading…</div></div><div class="mf"><button class="btn-line" id="uFull">Open usage settings</button></div>`);
    m.el.querySelector('#uFull').onclick = () => { m.close(); S.showReal(true, '/settings/usage'); };
    await CS.loadUsage();
    const u = state.usage, ub = m.el.querySelector('#ub');
    const name = l => /week|seven/i.test(l.kind + ' ' + l.group) ? 'Weekly' : /five|session/i.test(l.kind + ' ' + l.group) ? 'Current session' : (l.group || l.kind || 'Limit');
    ub.innerHTML = (u.limits || []).map(l => `<div style="margin:10px 0 16px"><div style="display:flex;justify-content:space-between;font-size:14px"><span>${esc(name(l))}</span><span style="color:var(--text-3)">${Math.round(l.percent || 0)}% used${l.resets ? ' · resets ' + esc(fmtTime(l.resets)) : ''}</span></div><div style="height:8px;border-radius:8px;background:var(--surface-2);margin-top:8px;overflow:hidden"><div style="height:100%;width:${Math.min(100, l.percent || 0)}%;background:${(l.percent || 0) >= 90 ? 'var(--danger)' : 'var(--accent)'}"></div></div></div>`).join('') || `<div class="empty">No usage info right now</div>`;
    if (state.queue.length) ub.innerHTML += `<div class="hint" style="margin-top:8px">${state.queue.length} queued message${state.queue.length > 1 ? 's' : ''} will send at ${esc(fmtTime(u.resetsAt))}.</div>`;
  };

  // ---------- Claude Screen's own menu (bottom-left device button) ----------
  CS.appMenu = async anchor => {
    const v = await S.appVersion();
    menu(anchor, [
      { head: 'Claude Screen' + (v ? ' · version ' + v : '') },
      { label: 'Extensions…', icon: 'puzzle', onClick: openExtensions },
      { label: 'Customize look…', icon: 'palette', onClick: openCss },
      { label: `Queued messages${state.queue.length ? ' (' + state.queue.length + ')' : ''}`, icon: 'queue', onClick: openQueue },
      { label: 'Usage', icon: 'gauge', onClick: CS.openUsage },
      { sep: 1 },
      { label: 'Open this in claude.ai', icon: 'eye', onClick: () => S.showReal(true, state.route.view === 'chat' && state.route.id ? '/chat/' + state.route.id : null) },
      { label: 'Reload', icon: 'refresh', kbd: 'Ctrl+R', onClick: () => location.reload() },
      { label: 'Restart app', icon: 'retry', onClick: () => S.restart() }
    ], { up: true, width: 250, align: 'right' });
  };
  async function openQueue() {
    const m = modal(`<div class="mh">Queued messages<span class="sp"></span><button class="iconbtn" data-close>${icon('x', 's')}</button></div><div class="mb" id="qb"></div>`);
    const draw = () => {
      const qb = m.el.querySelector('#qb');
      qb.innerHTML = state.queue.length ? `<div class="hint">They send by themselves when your usage resets${state.usage.resetsAt ? ' (' + esc(fmtTime(state.usage.resetsAt)) + ')' : ''}.</div>` + state.queue.map(q => `<div class="listrow" style="cursor:default"><span class="n">${esc(q.text)}</span><button class="btn-line" data-q="${esc(q.id)}">Cancel</button></div>`).join('') : `<div class="empty">Nothing queued</div>`;
      qb.querySelectorAll('[data-q]').forEach(b => b.onclick = async () => { state.queue = await S.queueRemove(b.dataset.q); emit('queue'); draw(); });
    };
    draw();
  }
  async function openCss() {
    const css = await S.getCss();
    const m = modal(`<div class="mh">Customize look<span class="sp"></span><button class="iconbtn" data-close>${icon('x', 's')}</button></div><div class="mb"><div class="hint">CSS applied on top of Claude Screen. Example: <code>:root { --accent: #3b82f6; --text-reply: 17px; }</code> — all the names are in ui-theme.css.</div><textarea class="css" spellcheck="false"></textarea></div><div class="mf"><button class="btn-line" id="cReset">Reset</button><button class="btn-dark" id="cSave">Apply</button></div>`);
    const ta = m.el.querySelector('textarea'); ta.value = css || '';
    m.el.querySelector('#cSave').onclick = async () => { await S.setCss(ta.value); m.close(); toast('Look updated'); };
    m.el.querySelector('#cReset').onclick = async () => { ta.value = ''; await S.setCss(''); m.close(); };
  }
  async function openExtensions() {
    const m = modal(`<div class="mh">Extensions<span class="sp"></span><button class="iconbtn" data-close>${icon('x', 's')}</button></div><div class="mb" id="eb"><div class="empty">Loading…</div></div><div class="mf"><button class="btn-line" id="eSync">Copy logins from Chrome again</button><button class="btn-dark" id="eRestart">Restart to apply</button></div>`);
    const draw = async () => {
      const list = await S.getExtensions();
      const eb = m.el.querySelector('#eb');
      eb.innerHTML = `<div class="hint">Your Chrome extensions, loaded into Claude Screen. Changes apply after a restart.</div>` + (list.filter(x => !x.isClaude).length ? list.filter(x => !x.isClaude).map(x => {
        const on = x.candidate && !x.disabled;
        return `<div class="ext"><div class="ic" style="width:28px;height:28px;border-radius:6px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;color:var(--text-3)">${icon('puzzle','s')}</div><div class="n">${esc(x.name)}<small>${esc(x.desc || '')}${x.error ? ' · couldn’t load' : ''}</small></div>${x.loaded ? `<button class="btn-line" data-pop="${esc(x.id)}" style="height:28px">Open</button>` : ''}<button class="switch${on ? ' on' : ''}" data-t="${esc(x.id)}"></button></div>`;
      }).join('') : `<div class="empty">No Chrome extensions found</div>`);
      eb.querySelectorAll('[data-t]').forEach(b => b.onclick = async () => { await S.toggleExtension(b.dataset.t); b.classList.toggle('on'); });
      eb.querySelectorAll('[data-pop]').forEach(b => b.onclick = () => S.openExtPopup(b.dataset.pop));
    };
    m.el.querySelector('#eRestart').onclick = () => S.restart();
    m.el.querySelector('#eSync').onclick = async () => { await S.resyncLogins(); toast('Logins copied — restart to apply'); };
    draw();
  }

  // ---------- The real claude.ai page, when you open something only it has ----------
  const bar = h(`<div id="realbar" class="drag hidden"><button id="realBack">${icon('back', 's')}<span>Back to Claude Screen</span></button><span>Showing the real claude.ai</span></div>`);
  document.body.appendChild(bar);
  bar.querySelector('#realBack').onclick = () => { S.showReal(false); setTimeout(() => { CS.loadChats(); if (state.route.view === 'chat' && state.route.id) emit('route', { soft: true }); }, 300); };
  on('real', () => bar.classList.toggle('hidden', !state.realShown));

  // Signed out: the real page is where you sign in.
  on('page', () => {
    const out = !!state.page.loggedOut;
    let ov = $('#signin');
    if (out && !ov) { ov = h(`<div id="signin"><div class="greet">${sparkSvg('spark')}<span>Sign in to Claude</span></div><button class="btn-dark" id="siGo">Sign in</button></div>`); $('#main').appendChild(ov); ov.querySelector('#siGo').onclick = () => S.showReal(true); }
    if (!out && ov) { ov.remove(); CS.loadChats(); CS.loadProjects(); CS.loadAccount(); }
  });

  // ---------- Router ----------
  on('route', opts => {
    const v = state.route.view;
    if (v === 'home') renderHome();
    else if (v === 'projects') renderProjects();
    else if (v === 'project') renderProject();
    // 'chat' is drawn by ui-chat.js
  });
  on('collapsed', () => { if (state.route.view !== 'chat') { const v = state.route.view; if (v === 'home') topbarPlain(); else topbarPlain(); } });
  on('account', () => { if (state.route.view === 'home') { const g = $('.greet span'); if (g) g.textContent = greeting(); } });

  // Start where you left off.
  CS.loadUsage();
  setInterval(CS.loadUsage, 2 * 60000);
  const start = state.route && state.route.view ? state.route : { view: 'home' };
  if (start.view === 'chat' && !start.id) start.view = 'home';
  go(start);
})();
