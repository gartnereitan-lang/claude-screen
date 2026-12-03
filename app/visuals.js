// Claude Screen visuals: starfield, planet horizon, reactive orb, lyric-style streaming text.
(() => {
  const cv = document.getElementById('bg');
  const ctx = cv.getContext('2d');
  const lyricsEl = document.getElementById('lyrics');
  const frameEl = document.getElementById('frame');
  const statusEl = document.getElementById('status');
  let W = 0, H = 0, DPR = 1, mode = 'immersive';

  const PALETTE = {
    idle:      [217, 119, 87],
    listening: [240, 226, 205],
    thinking:  [150, 135, 255],
    talking:   [255, 150, 100]
  };
  const LABEL = { idle: 'idle', listening: 'listening', thinking: 'thinking', talking: 'talking' };

  let state = 'idle', color = PALETTE.idle.slice(), energy = 0.12, spike = 0, glow = 0;
  let lastActive = 0, keyPulse = 0, wasBusy = false;

  // ---------- layout ----------
  let chatRect = { x: 0, y: 0, w: 0, h: 0 }, stage = { x: 0, y: 0, w: 0, h: 0 }, orb = { x: 0, y: 0, r: 80 };
  function layout() {
    DPR = window.devicePixelRatio || 1;
    W = innerWidth; H = innerHeight;
    cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const top = 52, pad = 18;
    let convoRect = null, zoom = 1;
    if (mode === 'immersive') {
      const cw = Math.min(780, Math.max(460, W * 0.46));
      convoRect = { x: W - cw - pad, y: top, w: cw, h: H - top - pad };
      stage = { x: 0, y: top, w: W - cw - pad * 2, h: H - top - pad };
      // claude.ai stays on screen as a small live window so its page (and any extension ads) remain visible.
      const mw = Math.max(300, Math.min(420, stage.w - pad * 2)), mh = Math.round(mw * 0.62);
      chatRect = { x: pad, y: H - pad - mh, w: mw, h: mh }; zoom = 0.67;
      const avail = chatRect.y - 30 - stage.y;
      orb = { x: stage.w / 2 + pad / 2, y: stage.y + avail * 0.68, r: Math.min(stage.w, avail) * 0.12 };
    } else if (mode === 'split') {
      const cw = Math.max(520, Math.min(W * 0.5, 980));
      chatRect = { x: W - cw - pad, y: top, w: cw, h: H - top - pad };
      stage = { x: 0, y: top, w: W - cw - pad * 2, h: H - top - pad };
      orb = { x: stage.w / 2 + pad / 2, y: stage.y + stage.h * 0.66, r: Math.min(stage.w, stage.h) * 0.12 };
    } else if (mode === 'chat') {
      const cw = Math.min(980, W * 0.66);
      chatRect = { x: (W - cw) / 2, y: top, w: cw, h: H - top - pad };
      stage = { x: 0, y: top, w: 0, h: 0 };
      orb = { x: (W - cw) / 4, y: H * 0.5, r: Math.min((W - cw) / 2, H) * 0.16 };
    } else {
      chatRect = null;
      stage = { x: 0, y: top, w: W, h: H - top };
      orb = { x: W / 2, y: H * 0.62, r: Math.min(W, H) * 0.12 };
    }
    if (chatRect && document.getElementById('panel').style.display !== 'block') {
      Object.assign(frameEl.style, { display: 'block', left: chatRect.x + 'px', top: chatRect.y + 'px', width: chatRect.w + 'px', height: chatRect.h + 'px' });
      window.shell.setChatBounds({ ...chatRect, zoom });
    } else {
      frameEl.style.display = 'none';
      window.shell.setChatBounds({ hidden: true });
    }
    const convo = document.getElementById('convo'), mini = document.getElementById('miniLabel');
    if (convoRect) {
      Object.assign(convo.style, { display: 'flex', left: convoRect.x + 'px', top: convoRect.y + 'px', width: convoRect.w + 'px', height: convoRect.h + 'px' });
      Object.assign(mini.style, { display: 'block', left: chatRect.x + 'px', top: (chatRect.y - 18) + 'px' });
    } else { convo.style.display = 'none'; mini.style.display = 'none'; }
    document.getElementById('hint').style.display = convoRect ? 'none' : 'block';
    const showLyrics = stage.w > 300;
    lyricsEl.style.display = showLyrics ? 'flex' : 'none';
    Object.assign(lyricsEl.style, { left: stage.x + 'px', top: (stage.y + 20) + 'px', width: stage.w + 'px', height: (orb.y - orb.r * 1.9 - stage.y - 20) + 'px' });
    lyricsEl.style.fontSize = Math.max(30, Math.min(stage.w / (mode === 'stage' ? 13 : 9), 104)) + 'px';
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    buildStars();
  }
  function setMode(m) { if (typeof closePanel === 'function') panel.style.display = 'none'; mode = m; window.shell.setMode(m); layout(); }
  window.addEventListener('resize', layout);
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  window.shell.onModeKey(k => { if (k === 'cycle') setMode(mode === 'split' ? 'chat' : mode === 'chat' ? 'stage' : 'split'); else setMode(k); });

  // ---------- stars ----------
  let stars = [];
  function buildStars() {
    const n = Math.round(W * H / 2600);
    stars = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), p: Math.random() * 6.28, s: Math.random() * 1.4 + 0.2 }));
  }

  // ---------- sparks ----------
  const sparks = [];
  function emit(n) {
    for (let i = 0; i < n && sparks.length < 400; i++) {
      const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 4;
      sparks.push({ x: orb.x + Math.cos(a) * orb.r, y: orb.y + Math.sin(a) * orb.r, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1 });
    }
  }

  // ---------- orb bars ----------
  const BARS = 140;
  const bars = new Float32Array(BARS);
  const noise = (i, t) => (Math.sin(i * 0.37 + t * 2.1) + Math.sin(i * 1.13 - t * 3.3) * 0.6 + Math.sin(i * 0.071 + t * 0.7) * 0.8) / 2.4;

  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  function drawBackground(t) {
    const g = ctx.createRadialGradient(W * 0.3, H * 0.2, 0, W * 0.3, H * 0.2, Math.max(W, H));
    g.addColorStop(0, '#120f22'); g.addColorStop(0.5, '#07060f'); g.addColorStop(1, '#030308');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // nebula tinted with the current mood
    const nx = W * 0.72 + Math.sin(t * 0.05) * 60, ny = H * 0.3;
    const n = ctx.createRadialGradient(nx, ny, 0, nx, ny, W * 0.45);
    n.addColorStop(0, rgb(color, 0.10 + glow * 0.06)); n.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = n; ctx.fillRect(0, 0, W, H);
    // stars, drifting faster while Claude works
    const drift = 0.04 + energy * 0.5;
    for (const s of stars) {
      s.x -= drift * (0.3 + s.z);
      if (s.x < 0) { s.x = W; s.y = Math.random() * H; }
      const a = 0.35 + 0.65 * Math.abs(Math.sin(t * (0.6 + s.z) + s.p));
      ctx.fillStyle = `rgba(255,255,255,${a * (0.3 + s.z * 0.7)})`;
      ctx.fillRect(s.x, s.y, s.s, s.s);
    }
    // planet horizon
    const R = Math.max(W, H) * 1.25, cx = W * 0.5, cy = H + R * 0.78;
    const pg = ctx.createRadialGradient(cx, cy - R * 0.2, R * 0.6, cx, cy, R);
    pg.addColorStop(0, '#0b0c14'); pg.addColorStop(0.97, '#121528'); pg.addColorStop(1, rgb(color, 0.5));
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = pg; ctx.fill();
    ctx.save(); ctx.shadowColor = rgb(color, 0.9); ctx.shadowBlur = 30 + glow * 40;
    ctx.strokeStyle = rgb(color.map(v => Math.min(255, v + 60)), 0.55 + glow * 0.3); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); ctx.restore();
  }

  function drawOrb(t) {
    const { x, y, r } = orb;
    if (r < 10) return;
    // halo
    const h = ctx.createRadialGradient(x, y, r * 0.8, x, y, r * (2.6 + energy * 1.5));
    h.addColorStop(0, rgb(color, 0.22 + glow * 0.25)); h.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = h; ctx.beginPath(); ctx.arc(x, y, r * 4, 0, Math.PI * 2); ctx.fill();

    // radial bars
    ctx.save(); ctx.translate(x, y);
    ctx.shadowColor = rgb(color, 1); ctx.shadowBlur = 12 + glow * 18;
    const rot = t * (state === 'thinking' ? 0.6 : 0.08);
    for (let i = 0; i < BARS; i++) {
      let target = 0.06 + energy * (0.35 + 0.65 * Math.abs(noise(i, t)));
      if (state === 'thinking') target = 0.08 + 0.35 * Math.max(0, Math.sin(i / BARS * Math.PI * 6 - t * 4));
      target += spike * Math.random() * 0.9 + keyPulse * 0.4 * Math.random();
      bars[i] += (target - bars[i]) * 0.22;
      const a = i / BARS * Math.PI * 2 + rot;
      const len = r * bars[i] * 1.6;
      const r0 = r * 1.12;
      ctx.strokeStyle = rgb(color.map(v => Math.min(255, v + 50 * bars[i])), 0.55 + Math.min(0.45, bars[i]));
      ctx.lineWidth = Math.max(1.2, r * 0.018);
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * (r0 + len), Math.sin(a) * (r0 + len));
      ctx.stroke();
    }
    ctx.restore();

    // thinking rings
    if (state === 'thinking' || glow > 0.05) {
      ctx.save(); ctx.translate(x, y);
      ctx.strokeStyle = rgb(color, 0.35 * (state === 'thinking' ? 1 : glow));
      ctx.setLineDash([4, 10]); ctx.lineWidth = 1.2;
      ctx.rotate(t * 0.9); ctx.beginPath(); ctx.arc(0, 0, r * 1.02, 0, Math.PI * 2); ctx.stroke();
      ctx.rotate(-t * 1.7); ctx.setLineDash([22, 18]); ctx.beginPath(); ctx.arc(0, 0, r * 2.45, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      if (state === 'thinking') for (let k = 0; k < 5; k++) {
        const a = t * (1.4 + k * 0.17) + k * 1.26, rr = r * (1.6 + 0.18 * k);
        ctx.fillStyle = rgb(color, 0.9); ctx.beginPath(); ctx.arc(Math.cos(a) * rr, Math.sin(a) * rr, 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // disk + Claude spark
    ctx.save(); ctx.translate(x, y);
    const d = ctx.createRadialGradient(0, -r * 0.3, r * 0.1, 0, 0, r);
    d.addColorStop(0, '#2a2433'); d.addColorStop(1, '#0d0b12');
    ctx.fillStyle = d; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgb(color, 0.5); ctx.lineWidth = 1.5; ctx.stroke();
    const spin = t * (state === 'thinking' ? 1.4 : state === 'talking' ? 0.5 : 0.15);
    ctx.rotate(spin);
    const pulse = 1 + energy * 0.25 * Math.sin(t * 8) + spike * 0.3;
    ctx.shadowColor = rgb(color, 1); ctx.shadowBlur = 25 + glow * 25;
    ctx.fillStyle = rgb(color.map(v => Math.min(255, v + 30)), 1);
    for (let k = 0; k < 12; k++) {
      const len = r * (k % 2 ? 0.46 : 0.62) * pulse;
      ctx.save(); ctx.rotate(k * Math.PI / 6);
      ctx.beginPath(); ctx.moveTo(-r * 0.035, 0); ctx.lineTo(0, -len); ctx.lineTo(r * 0.035, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, 0, r * 0.07, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawSparks() {
    ctx.save();
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx; s.y += s.vy; s.vx *= 0.985; s.vy *= 0.985; s.life -= 0.012;
      if (s.life <= 0) { sparks.splice(i, 1); continue; }
      ctx.fillStyle = rgb(color, s.life);
      ctx.fillRect(s.x, s.y, 2, 2);
    }
    ctx.restore();
  }

  // ---------- lyrics ----------
  let lines = [];          // {key, el, words:Set}
  let lyricFadeTimer = 0;
  const MAX_WORDS = 6;
  function cleanWord(w) { return w.replace(/[*_`#>|\[\]]/g, '').replace(/\(https?:[^)]*\)/g, '').trim(); }
  function tokenize(text, fullLen) {
    const base = fullLen - text.length;
    const toks = []; const rx = /\S+/g; let m, prevEnd = 0;
    while ((m = rx.exec(text))) {
      const w = cleanWord(m[0]);
      const gap = text.slice(prevEnd, m.index);
      prevEnd = m.index + m[0].length;
      if (!w || /^[-–—•]+$/.test(w)) continue;
      toks.push({ w, off: base + m.index, nl: gap.includes('\n') });
    }
    return toks;
  }
  function groupLines(toks, truncated) {
    const out = []; let cur = null, started = !truncated;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i], prev = toks[i - 1];
      const boundary = !prev || t.nl || /[.!?:;]["')]?$/.test(prev.w);
      if (!started) { if (boundary && prev) started = true; else continue; }
      if (!cur || boundary || cur.length >= MAX_WORDS || (cur.length >= 4 && /,$/.test(prev.w))) { cur = []; out.push(cur); }
      cur.push(t);
    }
    return out;
  }
  function renderLyrics(text, fullLen, inCode, final) {
    let groups;
    if (inCode) groups = [[{ w: '‹ writing code ›', off: 'code-' + fullLen }]];
    else {
      const toks = tokenize(text, fullLen);
      // Hold back the word still being typed so half-words never pop in.
      if (!final && toks.length && !/[.,!?:;]$/.test(toks[toks.length - 1].w)) toks.pop();
      groups = groupLines(toks, fullLen > text.length);
    }
    if (!groups.length) return;
    const curG = groups[groups.length - 1];
    const key = curG[0].off;
    let cur = lines.find(l => l.key === key);
    if (!cur) {
      lines.forEach(l => { if (l.el.classList.contains('prev')) l.el.classList.replace('prev', 'old'); else if (!l.el.classList.contains('old')) l.el.classList.add('prev'); });
      const el = document.createElement('div'); el.className = 'line';
      if (inCode) el.style.fontFamily = 'Consolas, monospace';
      lyricsEl.appendChild(el);
      cur = { key, el, spans: new Map() };
      lines.push(cur);
      setTimeout(() => { lines = lines.filter(l => { if (l.el.classList.contains('old')) { l.el.remove(); return false; } return true; }); }, 1200);
    }
    for (const t of curG) {
      const have = cur.spans.get(t.off);
      if (have) { if (have.textContent !== t.w) have.textContent = t.w; continue; }
      cur.el.querySelectorAll('.hot').forEach(h => h.classList.remove('hot'));
      const s = document.createElement('span'); s.className = 'w hot'; s.textContent = t.w;
      cur.el.appendChild(s); cur.spans.set(t.off, s);
    }
    lyricsEl.style.justifyContent = 'flex-end';
  }
  function clearLyrics() { lines.forEach(l => l.el.classList.add('old')); setTimeout(() => { lines.forEach(l => l.el.remove()); lines = []; }, 1000); }

  // ---------- state from claude.ai ----------
  window.shell.onState(s => {
    if (s.key) { keyPulse = 1; if (state === 'idle') { state = 'listening'; statusEl.textContent = 'listening'; } lastActive = performance.now(); return; }
    state = s.state;
    statusEl.textContent = LABEL[state] || state;
    if (s.delta) { spike = Math.min(1, spike + s.delta / 60); emit(Math.min(14, Math.ceil(s.delta / 6))); }
    if (!s.busy && wasBusy && s.text) renderLyrics(s.text, s.fullLen || s.text.length, false, true);
    wasBusy = !!s.busy;
    if (s.busy) {
      lastActive = performance.now();
      clearTimeout(lyricFadeTimer);
      if (s.text) renderLyrics(s.text, s.fullLen || s.text.length, s.inCode);
      lyricFadeTimer = setTimeout(clearLyrics, 9000);
    }
  });

  // ---------- loop ----------
  let last = performance.now();
  function frame(now) {
    const t = now / 1000; last = now;
    const target = PALETTE[state] || PALETTE.idle;
    for (let i = 0; i < 3; i++) color[i] += (target[i] - color[i]) * 0.05;
    const targetE = { idle: 0.12, listening: 0.3, thinking: 0.45, talking: 0.6 }[state] || 0.12;
    energy += (targetE - energy) * 0.05;
    glow += (((state === 'thinking' || state === 'talking') ? 1 : state === 'listening' ? 0.4 : 0.08) - glow) * 0.05;
    spike *= 0.9; keyPulse *= 0.85;
    document.documentElement.style.setProperty('--accent', rgb(color));
    document.documentElement.style.setProperty('--glow', glow.toFixed(3));
    drawBackground(t);
    drawSparks();
    drawOrb(t);
    requestAnimationFrame(frame);
  }

  // ---------- extensions panel ----------
  const panel = document.getElementById('panel');
  const panelOpen = () => panel.style.display === 'block';
  function closePanel() { if (!panelOpen()) return; panel.style.display = 'none'; layout(); }
  document.getElementById('extBtn').onclick = async e => {
    e.stopPropagation();
    if (panelOpen()) return closePanel();
    panel.style.display = 'block';
    // The chat is a native layer drawn above this page, so hide it while the panel is up.
    window.shell.setChatBounds({ hidden: true }); frameEl.style.display = 'none';
    await fillPanel();
  };
  // Any click outside the panel (another button, the background) or Esc closes it.
  document.addEventListener('mousedown', e => { if (panelOpen() && !panel.contains(e.target) && e.target.id !== 'extBtn') closePanel(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
  window.shell.onModeKey(() => closePanel());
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

  window.__setMode = m => setMode(m); window.__getMode = () => mode; window.__keyPulse = () => { keyPulse = 1; };
  window.shell.getMode().then(m => { mode = m || 'immersive'; layout(); requestAnimationFrame(frame); });
})();
