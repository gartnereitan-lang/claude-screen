// Claude Screen frame: title bar menu, Extensions and Customize-look panels.
(() => {
  const S = window.shell, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Title bar takes claude.ai's own background colour.
  S.onPageColors(c => { document.documentElement.style.setProperty('--bg', c.bg); document.documentElement.style.setProperty('--fg', c.fg); document.documentElement.style.setProperty('--panel', c.dark ? '#30302e' : '#ffffff'); });

  $('menuBtn').onclick = () => { const r = $('menuBtn').getBoundingClientRect(); S.appMenu({ x: Math.round(r.left), y: Math.round(r.bottom + 2) }); };

  // Panels sit where claude.ai is, so the page is hidden while one is open.
  function open(id) { document.querySelectorAll('.modal').forEach(m => m.hidden = m.id !== id); S.viewVisible(false); }
  function close() { document.querySelectorAll('.modal').forEach(m => m.hidden = true); S.viewVisible(true); }
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  S.onOpen(what => { if (what === 'extensions') openExt(); if (what === 'css') openCss(); });

  async function openCss() { $('cssBox').value = await S.getCss(); open('cssModal'); $('cssBox').focus(); }
  $('cssSave').onclick = async () => { await S.setCss($('cssBox').value); close(); };
  $('cssClear').onclick = async () => { $('cssBox').value = ''; await S.setCss(''); close(); };
  $('cssBox').addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.value = t.value.slice(0, s) + '  ' + t.value.slice(t.selectionEnd); t.selectionStart = t.selectionEnd = s + 2; } });

  async function openExt() {
    open('extModal');
    S.appVersion().then(n => $('ver').textContent = 'Claude Screen v' + n + ' · updates install automatically');
    const list = await S.getExtensions();
    const mk = (e, main) => {
      const row = document.createElement('div'); row.className = 'ext';
      const tag = e.loaded ? '<span class="tag ok">running</span>' : e.error ? `<span class="tag err" title="${esc(e.error)}">failed</span>` : e.disabled ? '<span class="tag">off</span>' : '<span class="tag">not loaded</span>';
      row.innerHTML = `<div class="n">${esc(e.name)}<small>${esc((e.desc || '').slice(0, 90))}</small></div>${main ? tag : ''}`;
      if (e.loaded) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Open'; b.onclick = () => S.openExtPopup(e.id); row.appendChild(b); }
      if (!e.isClaude) {
        const t = document.createElement('button'); t.className = 'btn';
        t.textContent = main ? (e.disabled ? 'Turn on' : 'Turn off') : 'Add';
        t.onclick = async () => { await S.toggleExtension(e.id); t.textContent = 'Restart to apply'; t.disabled = true; };
        row.appendChild(t);
      }
      return row;
    };
    const el = $('extList'), ol = $('otherList'); el.innerHTML = ''; ol.innerHTML = '';
    const c = list.filter(e => e.candidate), o = list.filter(e => !e.candidate);
    if (!c.length) el.innerHTML = '<p class="muted">No earning extensions found in your Chrome profile.</p>';
    c.forEach(e => el.appendChild(mk(e, true))); o.forEach(e => ol.appendChild(mk(e, false)));
  }
  $('resync').onclick = async () => { await S.resyncLogins(); S.restart(); };
  $('restartBtn').onclick = () => S.restart();

  S.onUpdateReady(() => { $('upd').hidden = false; });
  $('updBtn').onclick = () => S.applyUpdate();
})();
