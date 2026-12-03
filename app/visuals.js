// Claude Screen: space background that reacts to Claude's state, plus layout of the sidebar, conversation and live claude.ai window.
(() => {
  const cv = document.getElementById('bg');
  const ctx = cv.getContext('2d');
  const frameEl = document.getElementById('frame');
  const statusEl = document.getElementById('status');
  const panel = document.getElementById('panel');
  let W = 0, H = 0, DPR = 1;
  let view = 'main'; // 'main' = sidebar + conversation; 'full' = claude.ai page enlarged (sign-in, files, settings)

  const PALETTE = { idle: [217, 119, 87], listening: [240, 226, 205], thinking: [150, 135, 255], talking: [255, 150, 100] };
  let state = 'idle', color = PALETTE.idle.slice(), energy = 0.1, glow = 0, keyPulse = 0;
  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  // ---------- layout ----------
  const TOP = 50, PAD = 12, SIDE_W = 280, MINI_W = 192, MINI_H = 108; // smallest that still shows the page (and its ads) legibly
  function layout() {
    DPR = window.devicePixelRatio || 1;
    W = innerWidth; H = innerHeight;
    cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const side = document.getElementById('sidebar'), convo = document.getElementById('convo'), mini = document.getElementById('miniLabel');
    let chatRect, zoom;
    if (view === 'full') {
      side.style.display = 'none'; convo.style.display = 'none'; mini.style.display = 'none';
      chatRect = { x: PAD, y: TOP, w: W - PAD * 2, h: H - TOP - PAD }; zoom = 1;
    } else {
      Object.assign(side.style, { display: 'flex', left: PAD + 'px', top: TOP + 'px', width: SIDE_W + 'px', height: (H - TOP - PAD) + 'px' });
      const cx = PAD * 2 + SIDE_W;
      Object.assign(convo.style, { display: 'flex', left: cx + 'px', top: TOP + 'px', width: (W - cx - PAD) + 'px', height: (H - TOP - PAD) + 'px' });
      // claude.ai stays visible (small) at the bottom of the sidebar so its page and any extension ads are on screen.
      chatRect = { x: PAD + 10, y: H - PAD - 10 - MINI_H, w: MINI_W, h: MINI_H }; zoom = 0.4;
      Object.assign(mini.style, { display: 'block', left: chatRect.x + 'px', top: (chatRect.y - 17) + 'px' });
      document.getElementById('chatList').style.marginBottom = (MINI_H + 34) + 'px';
    }
    if (panel.style.display === 'block') { window.shell.setChatBounds({ hidden: true }); frameEl.style.display = 'none'; }
    else {
      // Glow outline only around the full claude.ai page; the small box stays quiet.
      Object.assign(frameEl.style, { display: view === 'full' ? 'block' : 'none', left: chatRect.x + 'px', top: chatRect.y + 'px', width: chatRect.w + 'px', height: chatRect.h + 'px', borderRadius: '18px' });
      window.shell.setChatBounds({ ...chatRect, zoom });
    }
    const fb = document.getElementById('fullBtn');
    fb.textContent = view === 'full' ? '← Back to chat' : 'claude.ai';
    fb.classList.toggle('on', view === 'full');
    buildStars();
  }
  function setView(v) { view = v; if (panel.style.display === 'block') panel.style.display = 'none'; layout(); }
  window.addEventListener('resize', layout);
  document.getElementById('fullBtn').onclick = () => setView(view === 'full' ? 'main' : 'full');
  window.__setView = setView; window.__getView = () => view; window.__keyPulse = () => { keyPulse = 1; };

  // ---------- background ----------
  let stars = [];
  function buildStars() {
    const n = Math.round(W * H / 2600);
    stars = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), p: Math.random() * 6.28, s: Math.random() * 1.4 + 0.2 }));
  }
  function drawBackground(t) {
    const g = ctx.createRadialGradient(W * 0.3, H * 0.2, 0, W * 0.3, H * 0.2, Math.max(W, H));
    g.addColorStop(0, '#120f22'); g.addColorStop(0.5, '#07060f'); g.addColorStop(1, '#030308');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const nx = W * 0.7 + Math.sin(t * 0.05) * 60, ny = H * 0.3;
    const n = ctx.createRadialGradient(nx, ny, 0, nx, ny, W * 0.5);
    n.addColorStop(0, rgb(color, 0.10 + glow * 0.08)); n.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = n; ctx.fillRect(0, 0, W, H);
    const drift = 0.04 + energy * 0.6 + keyPulse * 0.6;
    for (const s of stars) {
      s.x -= drift * (0.3 + s.z);
      if (s.x < 0) { s.x = W; s.y = Math.random() * H; }
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t * (0.6 + s.z) + s.p));
      ctx.fillStyle = `rgba(255,255,255,${a * (0.3 + s.z * 0.7)})`;
      ctx.fillRect(s.x, s.y, s.s, s.s);
    }
    const R = Math.max(W, H) * 1.25, cx = W * 0.5, cy = H + R * 0.8;
    const pg = ctx.createRadialGradient(cx, cy - R * 0.2, R * 0.6, cx, cy, R);
    pg.addColorStop(0, '#0b0c14'); pg.addColorStop(0.97, '#121528'); pg.addColorStop(1, rgb(color, 0.5));
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = pg; ctx.fill();
    ctx.save(); ctx.shadowColor = rgb(color, 0.9); ctx.shadowBlur = 30 + glow * 40;
    ctx.strokeStyle = rgb(color.map(v => Math.min(255, v + 60)), 0.5 + glow * 0.35); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); ctx.restore();
  }

  window.shell.onState(s => {
    if (s.key) { keyPulse = 1; if (state === 'idle') { state = 'listening'; statusEl.textContent = 'listening'; } return; }
    state = s.state;
    statusEl.textContent = state;
  });

  function frame(now) {
    const t = now / 1000;
    const target = PALETTE[state] || PALETTE.idle;
    for (let i = 0; i < 3; i++) color[i] += (target[i] - color[i]) * 0.05;
    energy += (({ idle: 0.1, listening: 0.25, thinking: 0.45, talking: 0.6 })[state] - energy) * 0.05;
    glow += (((state === 'thinking' || state === 'talking') ? 1 : state === 'listening' ? 0.4 : 0.08) - glow) * 0.05;
    keyPulse *= 0.9;
    document.documentElement.style.setProperty('--accent', rgb(color));
    document.documentElement.style.setProperty('--glow', glow.toFixed(3));
    drawBackground(t);
    requestAnimationFrame(frame);
  }

  // ---------- extensions panel ----------
  const panelOpen = () => panel.style.display === 'block';
  function closePanel() { if (!panelOpen()) return; panel.style.display = 'none'; layout(); }
  document.getElementById('extBtn').onclick = async e => {
    e.stopPropagation();
    if (panelOpen()) return closePanel();
    panel.style.display = 'block';
    // The claude.ai window is a native layer drawn above this page, so hide it while the panel is up.
    window.shell.setChatBounds({ hidden: true }); frameEl.style.display = 'none';
    await fillPanel();
  };
  document.addEventListener('mousedown', e => { if (panelOpen() && !panel.contains(e.target) && e.target.id !== 'extBtn') closePanel(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closePanel(); if (view === 'full') setView('main'); } });
  async function fillPanel() {
    window.shell.appVersion().then(n => { document.getElementById('ver').textContent = 'Claude Screen v' + n + ' · updates install automatically'; });
    const list = await window.shell.getExtensions();
    const mk = (e, loadedList) => {
      const row = document.createElement('div'); row.className = 'ext';
      const tag = e.loaded ? '<span class="tag ok">running</span>' : e.error ? '<span class="tag err" title="' + e.error.replace(/"/g, '') + '">failed</span>' : e.disabled ? '<span class="tag">off</span>' : '<span class="tag">not loaded</span>';
      row.innerHTML = `<div class="n"></div>${loadedList ? tag : ''}`;
      row.querySelector('.n').textContent = e.name;
      const sm = document.createElement('small'); sm.textContent = (e.desc || '').slice(0, 80); row.querySelector('.n').appendChild(sm);
      if (e.loaded) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Open'; b.onclick = () => window.shell.openExtPopup(e.id); row.appendChild(b); }
      const tg = document.createElement('button'); tg.className = 'btn';
      tg.textContent = loadedList ? (e.disabled ? 'Turn on' : 'Turn off') : 'Add';
      tg.onclick = async () => { await window.shell.toggleExtension(e.id); tg.textContent = 'Restart to apply'; tg.disabled = true; };
      row.appendChild(tg);
      return row;
    };
    const el = document.getElementById('extList'), ol = document.getElementById('otherList');
    el.innerHTML = ''; ol.innerHTML = '';
    const cands = list.filter(e => e.candidate), others = list.filter(e => !e.candidate);
    if (!cands.length) el.textContent = 'No earning extensions found in your Chrome profile.';
    cands.forEach(e => el.appendChild(mk(e, true)));
    others.forEach(e => ol.appendChild(mk(e, false)));
  }
  document.getElementById('resync').onclick = async () => { await window.shell.resyncLogins(); window.shell.restart(); };
  document.getElementById('restartBtn').onclick = () => window.shell.restart();
  document.getElementById('reloadBtn').onclick = () => window.shell.reloadChat();

  layout();
  requestAnimationFrame(frame);
})();
