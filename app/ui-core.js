// Claude Screen — core: shared state, events, routing, menus, modals.
// The interface is split into: ui-sidebar.js, ui-chat.js, ui-composer.js, ui-pages.js.
(() => {
  const S = window.shell;
  const $ = (sel, root = document) => root.querySelector(sel);
  const h = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('cs.' + k)); localStorage.setItem('cs.' + k, JSON.stringify(v)); } catch { return null; } };

  const state = {
    chats: [], projects: [], account: { name: '', plan: '' },
    route: store('route') || { view: 'home' },
    page: {},                 // what the hidden claude.ai page reports (path, busy, model…)
    usage: { limited: false, limits: [] }, queue: [],
    collapsed: !!store('collapsed'),
    homeProject: null,
    realShown: false
  };

  // Tiny event bus: emit('chats') → everything listening re-renders.
  const subs = {};
  const on = (ev, fn) => (subs[ev] = subs[ev] || []).push(fn);
  const emit = (ev, x) => (subs[ev] || []).forEach(fn => { try { fn(x); } catch (e) { console.error(ev, e); } });

  function go(route, opts = {}) {
    state.route = route;
    store('route', route);
    emit('route', opts);
    // Keep the hidden page on the same place, so sending, menus and model choice apply to the right chat.
    if (!opts.noEngine) {
      const p = route.view === 'chat' ? '/chat/' + route.id : route.view === 'project' ? '/project/' + route.id : route.view === 'home' ? (state.homeProject ? '/project/' + state.homeProject.id : '/new') : null;
      if (p && state.page.path !== p) S.nav(p);
    }
  }

  // ---------- Menus ----------
  const layer = () => $('#layer');
  let openStack = [];
  function closeMenus(from = 0) {
    while (openStack.length > from) { const m = openStack.pop(); m.el.remove(); m.onClose && m.onClose(); }
  }
  function place(el, anchor, opts) {
    const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
    const mw = el.offsetWidth, mh = el.offsetHeight, W = innerWidth, H = innerHeight;
    let x, y;
    if (opts.side === 'right') { x = r.right + 4; y = r.top - 6; }
    else {
      x = opts.align === 'right' ? r.right - mw : opts.align === 'center' ? r.left + r.width / 2 - mw / 2 : r.left;
      const below = r.bottom + 6, above = r.top - 6 - mh;
      y = opts.up ? (above > 8 ? above : below) : (below + mh < H - 8 ? below : Math.max(8, above));
    }
    if (x + mw > W - 8) x = opts.side === 'right' ? r.left - mw - 4 : W - 8 - mw;
    if (y + mh > H - 8) y = H - 8 - mh;
    el.style.left = Math.max(8, x) + 'px'; el.style.top = Math.max(8, y) + 'px';
  }
  // items: [{ label, detail, icon, kbd, check, right, sub: () => items|Promise, onClick, danger, disabled } | { sep:1 } | { head } | { note }]
  async function menu(anchor, items, opts = {}) {
    const level = opts.level || 0;
    closeMenus(level);
    const el = h(`<div class="menu" role="menu"></div>`);
    if (opts.width) el.style.minWidth = opts.width + 'px';
    layer().appendChild(el);
    const entry = { el, onClose: opts.onClose };
    openStack.push(entry);
    const render = list => {
      el.innerHTML = '';
      if (!list || !list.length) { el.appendChild(h(`<div class="mloading">Nothing here</div>`)); return; }
      for (const it of list) {
        if (it.sep) { el.appendChild(h('<div class="msep"></div>')); continue; }
        if (it.head) { el.appendChild(h(`<div class="mhead">${esc(it.head)}</div>`)); continue; }
        if (it.note) { el.appendChild(h(`<div class="mnote">${it.html ? it.note : esc(it.note)}</div>`)); continue; }
        const row = h(`<div class="mi${it.danger ? ' danger' : ''}${it.disabled ? ' dis' : ''}">
          ${it.icon ? icon(it.icon) : ''}
          <span class="tt">${esc(it.label)}${it.detail ? `<span class="dd">${esc(it.detail)}</span>` : ''}</span>
          ${it.right ? `<span class="rt">${it.right}</span>` : ''}
          ${it.kbd ? `<span class="kbd">${esc(it.kbd)}</span>` : ''}
          ${it.check ? `<span class="ck">${icon('check', 's')}</span>` : ''}
          ${it.sub ? icon('chevRight', 's') : ''}</div>`);
        const open = async () => {
          if (it.sub) {
            const res = it.sub();
            menu(row, res, { level: level + 1, side: 'right', onClose: it.onSubClose });
          } else { if (it.keepOpen) { it.onClick && it.onClick(row); return; } closeMenus(0); it.onClick && it.onClick(); }
        };
        row.addEventListener('click', e => { e.stopPropagation(); open(); });
        if (it.sub && !it.clickOnly) { let t; row.addEventListener('mouseenter', () => { t = setTimeout(() => { if (!openStack[level + 1] || openStack[level + 1].from !== row) { open(); if (openStack[level + 1]) openStack[level + 1].from = row; } }, 160); }); row.addEventListener('mouseleave', () => clearTimeout(t)); }
        else row.addEventListener('mouseenter', () => closeMenus(level + 1));
        el.appendChild(row);
      }
    };
    if (items && typeof items.then === 'function') {
      el.appendChild(h(`<div class="mloading">Loading…</div>`)); place(el, anchor, opts);
      try { items = await items; } catch { items = [{ note: 'Couldn’t load this menu.' }]; }
      if (!openStack.includes(entry)) return;
    }
    render(items);
    place(el, anchor, opts);
    return el;
  }
  document.addEventListener('mousedown', e => { if (openStack.length && !e.target.closest('.menu')) closeMenus(0); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openStack.length) { closeMenus(openStack.length - 1); e.stopPropagation(); } }, true);
  addEventListener('blur', () => closeMenus(0));

  // ---------- Modals, toasts, lightbox ----------
  function modal(html, { onClose, cls = '' } = {}) {
    const scrim = h(`<div class="scrim"><div class="modal ${cls}">${html}</div></div>`);
    const close = () => { scrim.remove(); document.removeEventListener('keydown', key, true); onClose && onClose(); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    scrim.addEventListener('mousedown', e => { if (e.target === scrim) close(); });
    scrim.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    document.addEventListener('keydown', key, true);
    document.body.appendChild(scrim);
    return { el: scrim.firstElementChild, close };
  }
  let toastT;
  function toast(text) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const t = h(`<div class="toast">${esc(text)}</div>`); document.body.appendChild(t);
    clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 2200);
  }
  function lightbox(src) { const lb = h(`<div class="lightbox"><img src="${esc(src)}"></div>`); lb.onclick = () => lb.remove(); document.body.appendChild(lb); }

  // ---------- Small helpers ----------
  const ago = iso => {
    if (!iso) return '';
    const d = (Date.now() - new Date(iso)) / 1000;
    if (d < 60) return 'just now'; if (d < 3600) return Math.floor(d / 60) + ' min ago'; if (d < 86400) { const n = Math.floor(d / 3600); return n + (n === 1 ? ' hour ago' : ' hours ago'); }
    if (d < 86400 * 30) { const n = Math.floor(d / 86400); return n + (n === 1 ? ' day ago' : ' days ago'); }
    return new Date(iso).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
  };
  const fmtTime = iso => { if (!iso) return 'soon'; const d = new Date(iso), same = d.toDateString() === new Date().toDateString(); return (same ? '' : d.toLocaleDateString('en', { weekday: 'short' }) + ' ') + d.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }); };
  const cv = (m, ...a) => S.cv(m, ...a);

  // ---------- Data loading ----------
  async function loadChats() { const r = await S.getChats(); if (Array.isArray(r)) { state.chats = r; emit('chats'); } }
  S.onChats(c => { state.chats = c || []; emit('chats'); });
  async function loadProjects() { const p = await cv('projects'); if (Array.isArray(p)) { state.projects = p; emit('projects'); } return state.projects; }
  async function loadAccount() { const a = await cv('account'); if (a && !a.error) { state.account = { ...state.account, ...a }; emit('account'); } }
  async function loadUsage() { const u = await S.usage(); if (u) { state.usage = u; emit('usage'); } }
  S.onUsage(u => { state.usage = u; emit('usage'); });
  S.onQueue(q => { state.queue = q || []; emit('queue'); });
  S.queueList().then(q => { state.queue = q || []; emit('queue'); });

  let lastPath = '';
  S.onPageState(st => {
    const prev = state.page;
    state.page = st;
    emit('page', prev);
    if (st.path !== lastPath) { lastPath = st.path; emit('page-path', st.path); }
  });
  S.onPageColors(c => {
    const dark = !!(c && c.dark);
    if ((document.documentElement.dataset.theme === 'dark') !== dark) { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; emit('theme'); }
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    S.titlebar({ color: bg, symbol: dark ? '#e8e6df' : '#3d3d3a' });
  });
  S.onRealShown(on => { state.realShown = on; emit('real'); });

  // Your own CSS (Customize look…), applied after everything else.
  const userCss = document.createElement('style'); userCss.id = 'user-css';
  S.getCss().then(c => { userCss.textContent = c || ''; document.head.appendChild(userCss); });
  S.onCss(c => { userCss.textContent = c || ''; });

  window.CS = { S, state, on, emit, go, menu, closeMenus, modal, toast, lightbox, h, $, store, ago, fmtTime, cv, loadChats, loadProjects, loadAccount, loadUsage };
})();
