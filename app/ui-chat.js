// Claude Screen — the conversation: messages, Claude's steps (thinking / tools), live streaming, message actions.
(() => {
  const { S, state, on, emit, go, menu, h, $, cv, ago, fmtTime, lightbox, toast } = CS;

  let conv = null;            // { id, name, project, model, effort, msgs }
  let loadingId = null;
  let live = null;            // reply being streamed: { uuid, blocks, started, conv }
  let sseActive = false, lastSse = 0;
  const pending = [];         // messages you sent that claude.ai hasn't saved yet: { key, text, images, files, at }
  const openSteps = new Set(); // which step groups / steps are expanded (survives re-render)
  const imgCache = new Map();

  // ---------- Reading claude.ai's conversation data ----------
  function activeBranch(msgs, leaf) {
    const byId = new Map(msgs.map(m => [m.uuid, m]));
    if (leaf && byId.has(leaf)) {
      const chain = [], seen = new Set();
      for (let m = byId.get(leaf); m && !seen.has(m.uuid); m = byId.get(m.parent_message_uuid)) { seen.add(m.uuid); chain.push(m); }
      return chain.reverse();
    }
    return msgs.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  }
  function findMessages(o, d = 0) {
    if (!o || typeof o !== 'object' || d > 5) return null;
    if (Array.isArray(o.chat_messages)) return o.chat_messages;
    for (const k of Object.keys(o)) { const v = o[k]; if (v && typeof v === 'object') { const r = findMessages(v, d + 1); if (r) return r; } }
    return null;
  }
  function normalize(data, id) {
    const raw = findMessages(data) || [];
    const msgs = activeBranch(raw, data.current_leaf_message_uuid).map(m => ({
      uuid: m.uuid, role: /human|user/i.test(m.sender || '') ? 'user' : 'claude',
      blocks: Array.isArray(m.content) && m.content.length ? m.content : (m.text ? [{ type: 'text', text: m.text }] : []),
      files: [...(m.files || []), ...(m.files_v2 || []), ...(m.attachments || [])],
      at: m.created_at, stop: m.stop_reason
    }));
    return { id, name: data.name || '', project: data.project ? { id: data.project.uuid, name: data.project.name } : null, model: data.model || '', effort: (data.settings && data.settings.effort_level) || '', msgs, updated: data.updated_at };
  }
  async function loadConv(id, { quiet } = {}) {
    if (!id) return;
    loadingId = id;
    if (!quiet) renderThread();
    const data = await cv('conversation', id);
    if (loadingId !== id && !(conv && conv.id === id)) return;
    loadingId = null;
    if (!data || data.error) { if (!quiet) { conv = { id, name: '', msgs: [], error: data && data.error }; render(); } return; }
    const fresh = normalize(data, id);
    // Drop pending messages that are now saved.
    const userTexts = fresh.msgs.filter(m => m.role === 'user').map(m => norm(textOf(m)));
    for (let i = pending.length - 1; i >= 0; i--) if (pending[i].key === id && userTexts.includes(norm(pending[i].text))) pending.splice(i, 1);
    if (live && live.conv === id && !state.page.busy && !sseActive) live = null;
    const changed = !conv || conv.id !== id || JSON.stringify(conv.msgs.map(m => [m.uuid, m.blocks.length, textOf(m).length])) !== JSON.stringify(fresh.msgs.map(m => [m.uuid, m.blocks.length, textOf(m).length]));
    conv = fresh;
    if (changed || !quiet) render(); else renderHeader();
  }
  const norm = t => String(t || '').replace(/\s+/g, '');
  const textOf = m => m.blocks.filter(b => b.type === 'text').map(b => b.text || '').join('\n\n');

  // ---------- Steps: labels for Claude's tool calls ----------
  const base = p => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
  const short = (v, n = 80) => { v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v; };
  function category(name) {
    const n = String(name || '');
    if (/claude-in-chrome|Claude_Browser|browser_batch/i.test(n)) return 'browser';
    if (/computer_|__computer$/i.test(n)) return 'computer';
    if (/^bash$|device_bash|^Bash$/i.test(n)) return 'command';
    if (/^(Read|read_file|view)$|read_page|get_page_text|device_list_dir|memory_read|stage_files/i.test(n)) return 'read';
    if (/^(Write|create_file)$/i.test(n)) return 'create';
    if (/^(Edit|str_replace|MultiEdit|NotebookEdit)$|str_replace/i.test(n)) return 'edit';
    if (/web_search|WebSearch/i.test(n)) return 'search';
    if (/web_fetch|WebFetch/i.test(n)) return 'fetch';
    return 'other';
  }
  function stepLabel(b) {
    if (b.type === 'thinking' || b.type === 'redacted_thinking') return { html: esc(thinkSummary(b)), cat: 'think' };
    const n = String(b.name || ''), i = b.input && typeof b.input === 'object' ? b.input : {};
    const cat = category(n);
    const B = v => `<b>${esc(short(v, 70))}</b>`;
    let html;
    switch (cat) {
      case 'browser': html = 'Browser' + (i.action || i.url || n ? ' ' + B(i.url || i.action || n.split('__').pop().replace(/_/g, ' ')) : ''); break;
      case 'computer': html = 'Computer ' + B(i.action || n.split('__').pop().replace(/^computer_/, '').replace(/_/g, ' ')); break;
      case 'command': html = 'Ran a command'; break;
      case 'read': html = /memory_read/i.test(n) ? 'Read memory' : 'Read ' + B(base(i.file_path || i.path || i.url || (Array.isArray(i.paths) ? i.paths[0] : '') || n)); break;
      case 'create': html = 'Created ' + B(base(i.file_path || i.path)); break;
      case 'edit': html = 'Edited ' + B(base(i.file_path || i.path || i.notebook_path)); break;
      case 'search': html = 'Searched the web ' + B(i.query || ''); break;
      case 'fetch': html = 'Fetched ' + B((/^https?:\/\/([^/]+)/.exec(i.url || '') || [])[1] || i.url || ''); break;
      default:
        if (/^Skill$/.test(n)) html = 'Read ' + B(i.skill || 'a') + ' skill';
        else if (/^Task(Create|Update)$/.test(n)) html = 'Updated the task list';
        else if (/^ToolSearch$/.test(n)) html = 'Loaded tools';
        else if (/AskUserQuestion/.test(n)) html = 'Asked you a question';
        else if (/memory_(write|append|str_replace|delete)/.test(n)) html = 'Updated memory';
        else if (/^mcp__/.test(n)) { const parts = n.split('__'); html = 'Used ' + B(parts[1].replace(/[_-]/g, ' ')) + ' ' + esc(parts.slice(2).join(' ').replace(/_/g, ' ')); }
        else html = b.message ? esc(b.message) : esc(n.replace(/_/g, ' ') || 'Tool');
    }
    return { html, cat };
  }
  function thinkSummary(b) {
    const s = Array.isArray(b.summaries) && b.summaries.length ? b.summaries[b.summaries.length - 1] : null;
    const t = (s && (s.summary || s.text)) || '';
    if (t) return short(t, 110);
    const first = String(b.thinking || '').split('\n').find(l => l.trim());
    return first ? short(first, 110) : 'Thinking';
  }
  function groupSummary(steps) {
    const tools = steps.filter(s => s.cat !== 'think');
    if (!tools.length) return steps.length === 1 ? steps[0].plain : 'Thought for a moment';
    const count = {}, order = [];
    for (const s of tools) { if (!count[s.cat]) order.push(s.cat); count[s.cat] = (count[s.cat] || 0) + 1; }
    const say = (c, k) => ({
      browser: `used the browser${k > 1 ? ` (${k} actions)` : ''}`, computer: `used your computer${k > 1 ? ` (${k} actions)` : ''}`,
      command: k > 1 ? `ran ${k} commands` : 'ran a command', read: k > 1 ? `read ${k} files` : 'read a file',
      create: k > 1 ? `created ${k} files` : 'created a file', edit: k > 1 ? `edited ${k} files` : 'edited a file',
      search: k > 1 ? `searched the web ${k} times` : 'searched the web', fetch: k > 1 ? `fetched ${k} pages` : 'fetched a page'
    }[c]);
    const named = order.filter(c => c !== 'other').slice(0, 2);
    const used = named.reduce((a, c) => a + count[c], 0);
    const rest = steps.length - used;
    let parts = named.map(c => say(c, count[c]));
    if (!parts.length) return tools.length === 1 && steps.length === 1 ? tools[0].plain : `Took ${steps.length} steps`;
    let s = parts.join(', ');
    if (rest > 0) s += (parts.length > 1 ? ', and ' : ' and ') + rest + ' more step' + (rest > 1 ? 's' : '');
    else if (parts.length > 1) s = parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
    return s[0].toUpperCase() + s.slice(1);
  }
  function resultText(r) {
    if (!r) return '';
    const c = r.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(x => x && (x.type === 'text' ? x.text : x.type === 'image' ? '[image]' : x.text || '')).filter(Boolean).join('\n');
    return r.text || '';
  }
  function resultImages(r) {
    if (!r || !Array.isArray(r.content)) return [];
    return r.content.filter(x => x && x.type === 'image' && x.source && x.source.data).map(x => `data:${x.source.media_type || 'image/png'};base64,${x.source.data}`);
  }

  // Splits a reply into text, step groups and cards, in order.
  function segments(blocks) {
    const results = new Map();
    for (const b of blocks) if (b && b.type === 'tool_result') results.set(b.tool_use_id, b);
    const segs = []; let group = null;
    const flush = () => { if (group) { segs.push(group); group = null; } };
    blocks.forEach((b, k) => {
      if (!b || typeof b !== 'object') return;
      const n = String(b.name || '');
      if (b.type === 'text') { if (b.text && b.text.trim()) { flush(); segs.push({ t: 'text', text: b.text }); } return; }
      if (b.type === 'tool_result') return;
      if ((b.type === 'tool_use' || b.type === 'server_tool_use') && /SendUserMessage/.test(n) && b.input && b.input.message) { flush(); segs.push({ t: 'text', text: b.input.message }); return; }
      if ((b.type === 'tool_use' || b.type === 'server_tool_use') && /SendUserFile|present_files/i.test(n) && b.input && Array.isArray(b.input.files)) { flush(); segs.push({ t: 'files', files: b.input.files }); return; }
      if ((b.type === 'tool_use' || b.type === 'server_tool_use') && /claude-artifacts__(publish|create_from_type|edit_version)|^Artifact$/i.test(n)) {
        flush(); const r = results.get(b.id); const txt = JSON.stringify((r && r.content) || '');
        segs.push({ t: 'artifact', title: (b.input && (b.input.title || b.input.label)) || (txt.match(/"title\\?"\s*:\s*\\?"([^"\\]+)/) || [])[1] || 'Artifact', url: (txt.match(/https:\/\/claude\.ai\/[^\s"'\\)<>]+/) || [])[0] || '' });
        return;
      }
      if (['thinking', 'redacted_thinking', 'tool_use', 'server_tool_use'].includes(b.type)) {
        if (!group) group = { t: 'steps', steps: [], key: k };
        const lab = stepLabel(b);
        group.steps.push({ b, r: results.get(b.id), cat: lab.cat, html: lab.html, plain: lab.html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
      }
    });
    flush();
    return segs;
  }

  // ---------- Rendering ----------
  const page = $('#page');
  function shell() {
    page.innerHTML = `<div id="scroller"><div id="thread"></div></div><div id="dock"><div class="inner" id="dockInner"></div></div>`;
    $('#scroller').addEventListener('scroll', () => { stick = $('#scroller').scrollHeight - $('#scroller').scrollTop - $('#scroller').clientHeight < 80; });
    $('#thread').addEventListener('click', threadClick);
    CS.mountComposer($('#dockInner'), 'chat');
  }
  let stick = true;

  function stepsHtml(seg, msgKey, liveTail) {
    const gk = msgKey + ':' + seg.key;
    const open = openSteps.has(gk);
    if (liveTail) {
      const cur = seg.steps[seg.steps.length - 1];
      const el = Math.max(0, Math.round((Date.now() - (live ? live.started : startedFallback || Date.now())) / 1000));
      const t = el >= 60 ? Math.floor(el / 60) + 'm ' + (el % 60) + 's' : el + 's';
      return `<div class="working" data-group="${gk}">${sparkSvg('spark')}<span>${cur ? cur.html.replace(/^Ran a command$/, 'Running a command') : 'Thinking'}</span><span class="el">${t}</span>${icon('chevRight', 'xs')}</div>${open ? boxHtml(seg, gk) : ''}`;
    }
    const sum = esc(groupSummary(seg.steps));
    return `<div class="steps-line${open ? ' open' : ''}" data-group="${gk}">${sum}${icon(open ? 'chevDown' : 'chevRight', 'xs chev')}</div>${open ? boxHtml(seg, gk) : ''}`;
  }
  function boxHtml(seg, gk) {
    return `<div class="steps-box">${seg.steps.map((s, i) => {
      const sk = gk + ':' + i, o = openSteps.has(sk), err = s.r && s.r.is_error;
      return `<div class="step${o ? ' open' : ''}${err ? ' err' : ''}" data-step="${sk}"><div class="step-h"><span style="min-width:0;display:flex;gap:6px;align-items:center;overflow:hidden">${s.html}</span>${icon('chevRight', 'xs chev')}</div>${o ? `<div class="step-b">${stepBody(s)}</div>` : ''}</div>`;
    }).join('')}</div>`;
  }
  function stepBody(s) {
    if (s.cat === 'think') return `<div class="think">${esc(s.b.thinking || (s.b.type === 'redacted_thinking' ? '(hidden)' : thinkSummary(s.b)))}</div>`;
    const i = s.b.input || {};
    const inp = i.command || i.code || (typeof i === 'object' ? JSON.stringify(i, null, 2) : String(i));
    const out = resultText(s.r), imgs = resultImages(s.r);
    return `<div class="lbl">Input</div><pre>${esc(String(inp).slice(0, 20000))}</pre>${s.r ? `<div class="lbl">${s.r.is_error ? 'Error' : 'Result'}</div>${out ? `<pre>${esc(out.slice(0, 20000))}</pre>` : ''}${imgs.map(src => `<img src="${src}" data-zoom>`).join('')}` : ''}`;
  }
  function claudeHtml(m, key, isLive) {
    const segs = segments(m.blocks);
    let out = '';
    segs.forEach((seg, k) => {
      const lastSeg = k === segs.length - 1;
      if (seg.t === 'text') out += `<div class="reply${isLive && lastSeg ? ' caret' : ''}">${md(seg.text)}</div>`;
      else if (seg.t === 'steps') out += stepsHtml(seg, key, isLive && lastSeg);
      else if (seg.t === 'files') out += seg.files.map(f => `<div class="art-card" data-real><div class="ic">${icon('file')}</div><div><div>${esc(base(f))}</div><div class="k">File · open in claude.ai to download</div></div></div>`).join('');
      else if (seg.t === 'artifact') out += `<div class="art-card" data-url="${esc(seg.url)}"><div class="ic">${icon('artifacts')}</div><div><div>${esc(seg.title)}</div><div class="k">Artifact</div></div></div>`;
    });
    if (isLive && !segs.length) out += `<div class="working">${sparkSvg('spark')}<span>Thinking</span></div>`;
    else if (isLive && segs.length && segs[segs.length - 1].t === 'text' && state.page.busy && !sseActive) { /* text streaming via page */ }
    return out;
  }
  function filesOf(m) {
    const seen = new Set(), imgs = [], other = [];
    for (const f of m.files || []) {
      if (!f || typeof f !== 'object') continue;
      const key = f.file_uuid || f.uuid || f.id || f.file_name; if (seen.has(key)) continue; seen.add(key);
      const kind = String(f.file_kind || f.kind || f.file_type || '');
      const isImg = /image/i.test(kind) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.file_name || f.name || '');
      if (isImg) {
        const urls = []; (function walk(o, d) { if (!o || typeof o !== 'object' || d > 3) return; for (const [k, v] of Object.entries(o)) { if (typeof v === 'string' && /url/i.test(k) && /^(\/|https:\/\/([a-z0-9-]+\.)*claude\.ai\/)/.test(v)) urls.push({ k, v }); else if (v && typeof v === 'object') walk(v, d + 1); } })(f, 0);
        urls.sort((a, b) => (/preview/i.test(a.k + a.v) ? 0 : /thumb/i.test(a.k + a.v) ? 1 : 2) - (/preview/i.test(b.k + b.v) ? 0 : /thumb/i.test(b.k + b.v) ? 1 : 2));
        imgs.push({ key, name: f.file_name || 'image', urls: urls.map(u => u.v) });
      } else other.push({ name: f.file_name || f.name || 'file', kind: (String(f.file_name || '').split('.').pop() || 'file').toUpperCase() });
    }
    return { imgs, other };
  }
  function imgTag(im) {
    const c = imgCache.get(im.key);
    if (c && c.startsWith('data:')) return `<img src="${c}" data-zoom alt="${esc(im.name)}">`;
    if (!c && im.urls.length) {
      imgCache.set(im.key, 'pending');
      (async () => { for (const u of im.urls) { const d = await cv('fileData', u); if (d && typeof d === 'string') { imgCache.set(im.key, d); scheduleRender(); return; } } imgCache.set(im.key, 'failed'); })();
    }
    return `<div class="ph" title="${esc(im.name)}"></div>`;
  }
  function userHtml(text, imgsHtml, files, extra = '') {
    return `${imgsHtml ? `<div class="u-imgs">${imgsHtml}</div>` : ''}${files.length ? `<div class="u-files">${files.map(f => `<div class="filecard"><div class="ic">${icon('file')}</div><div style="min-width:0"><div class="n">${esc(f.name)}</div><div class="k">${esc(f.kind || '')}</div></div></div>`).join('')}</div>` : ''}${text ? `<div class="bubble">${esc(text)}</div>` : ''}${extra}`;
  }

  let editing = null; // index of the user message being edited
  let startedFallback = 0;
  function renderThread() {
    const th = $('#thread'); if (!th) return;
    const sc = $('#scroller');
    if (loadingId && (!conv || conv.id !== loadingId)) { th.innerHTML = `<div class="working" style="justify-content:center;margin-top:30vh">${sparkSvg('spark')}</div>`; return; }
    if (!conv) { th.innerHTML = ''; return; }
    if (conv.error) { th.innerHTML = `<div class="empty">Couldn’t load this chat. <button class="btn-line" id="retryLoad">Try again</button></div>`; $('#retryLoad').onclick = () => loadConv(conv.id); return; }
    const key = conv.id;
    let msgs = conv.msgs;
    const liveHere = live && live.conv === key;
    if (liveHere && live.uuid) msgs = msgs.filter(m => m.uuid !== live.uuid);
    let html = '';
    // Working without a visible stream: the last saved reply is the one in progress.
    const busyHere = !liveHere && state.page.busy && state.page.path === '/chat/' + key;
    const growing = busyHere && msgs.length && msgs[msgs.length - 1].role === 'claude' && !pendingHere().length ? msgs.length - 1 : -1;
    msgs.forEach((m, i) => {
      const last = i === msgs.length - 1 && !liveHere && !pendingHere().length;
      if (i === growing) { if (!live || live.conv !== key) startedFallback = startedFallback || Date.now(); html += `<div class="msg claude live" data-i="${i}">${claudeHtml(m, m.uuid || 'm' + i, true)}</div>`; return; }
      if (m.role === 'user') {
        if (editing === i) { html += `<div class="msg user" data-i="${i}"><div class="edit-box"><textarea id="editTa">${esc(textOf(m))}</textarea><div class="row"><button class="btn-line" data-act="edit-cancel">Cancel</button><button class="btn-dark" data-act="edit-save" data-i="${i}">Save</button></div></div></div>`; return; }
        const { imgs, other } = filesOf(m);
        html += `<div class="msg user${last ? ' last' : ''}" data-i="${i}">${userHtml(textOf(m), imgs.map(imgTag).join(''), other)}<div class="acts"><span class="when">${esc(ago(m.at))}</span><button data-act="retry" data-i="${i}" title="Retry">${icon('retry', 's')}</button><button data-act="edit" data-i="${i}" title="Edit">${icon('edit', 's')}</button><button data-act="copy" data-i="${i}" title="Copy">${icon('copy', 's')}</button></div></div>`;
      } else {
        html += `<div class="msg claude${last ? ' last' : ''}" data-i="${i}">${claudeHtml(m, m.uuid || 'm' + i, false)}<div class="acts"><button data-act="copy" data-i="${i}" title="Copy">${icon('copy', 's')}</button><button data-act="retry" data-i="${i}" title="Retry">${icon('retry', 's')}</button></div></div>`;
      }
    });
    for (const p of pendingHere()) html += `<div class="msg user pending">${userHtml(p.text, (p.images || []).map(src => `<img src="${src}" data-zoom>`).join(''), p.files || [])}</div>`;
    for (const q of state.queue.filter(q => q.chatId === key)) html += `<div class="msg user queued">${userHtml(q.text, '', [])}<div class="qmeta"><span>Queued · sends automatically at ${esc(fmtTime(state.usage.resetsAt))}</span><button data-act="unqueue" data-q="${esc(q.id)}">Cancel</button></div></div>`;
    if (liveHere) html += `<div class="msg claude live">${claudeHtml(live, 'live', true)}</div>`;
    else if (busyHere && growing < 0) {
      const t = state.page.live;
      html += `<div class="msg claude live">${t ? `<div class="reply caret">${md(t)}</div>` : `<div class="working">${sparkSvg('spark')}<span>Working</span></div>`}</div>`;
    }
    const atBottom = stick;
    th.innerHTML = html;
    if (atBottom) sc.scrollTop = sc.scrollHeight;
    if (editing !== null) { const ta = $('#editTa'); if (ta) { ta.style.height = ta.scrollHeight + 'px'; } }
  }
  const pendingHere = () => pending.filter(p => p.key === (conv && conv.id));
  let raf = 0;
  function scheduleRender() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; renderThread(); }); }

  function renderHeader() {
    const tb = $('#topbar');
    const c = conv && state.route.view === 'chat' && conv.id === state.route.id ? conv : null;
    const listed = state.chats.find(x => x.id === state.route.id);
    const name = (c && c.name) || (listed && listed.name) || (state.route.view === 'chat' ? '' : '');
    const proj = (c && c.project) || (listed && listed.project);
    tb.className = 'drag';
    tb.innerHTML = `${state.collapsed ? `<button class="iconbtn" id="tbOpen" title="Open sidebar">${icon('sidebar')}</button>` : ''}
      ${proj ? `<button class="crumb" id="tbProj"><span class="t proj">${esc(proj.name)}</span></button><span style="color:var(--text-4)">/</span>` : ''}
      <button class="crumb" id="tbTitle"><span class="t">${esc(name || 'New chat')}</span>${icon('chevDown', 'xs')}</button>
      <span class="sp"></span>
      <button class="tb-btn" id="tbShare">${icon('share', 's')}<span>Share</span></button>`;
    if ($('#tbOpen')) $('#tbOpen').onclick = CS.toggleSidebar;
    if ($('#tbProj')) $('#tbProj').onclick = () => go({ view: 'project', id: proj.id });
    $('#tbTitle').onclick = () => { const cc = listed || { id: state.route.id, name, starred: false }; CS.chatMenu(cc, $('#tbTitle')); };
    $('#tbShare').onclick = () => S.showReal(true, '/chat/' + state.route.id);
  }

  function render() {
    if (state.route.view !== 'chat') return;
    if (!$('#thread')) shell();
    renderHeader();
    renderThread();
  }

  // ---------- Clicks inside the conversation ----------
  async function threadClick(e) {
    const t = e.target;
    const a = t.closest('a[data-ext]'); if (a) { e.preventDefault(); S.openExternal(a.getAttribute('href')); return; }
    const z = t.closest('[data-zoom]'); if (z) { lightbox(z.src); return; }
    const cp = t.closest('[data-copy]'); if (cp) { S.copyText(cp.closest('.codeblock').querySelector('code').innerText); cp.querySelector('span').textContent = 'Copied'; setTimeout(() => { if (cp.isConnected) cp.querySelector('span').textContent = 'Copy'; }, 1500); return; }
    const g = t.closest('[data-group]'); if (g && !t.closest('.steps-box')) { toggleSet(g.dataset.group); return; }
    const st = t.closest('.step-h'); if (st) { toggleSet(st.parentElement.dataset.step); return; }
    const card = t.closest('.art-card'); if (card) { const u = card.dataset.url; S.showReal(true, u ? u : '/chat/' + conv.id); return; }
    const b = t.closest('[data-act]'); if (!b) return;
    const i = +b.dataset.i, act = b.dataset.act;
    const m = conv && conv.msgs[i];
    if (act === 'copy' && m) { S.copyText(textOf(m)); toast('Copied'); }
    else if (act === 'retry') { const r = await cv('msgAction', m && m.role === 'user' ? i + 1 : i, 'retry'); if (r !== 'ok') toast('Couldn’t retry (' + (r.error || r) + ')'); else startWaiting(); }
    else if (act === 'edit') { editing = i; renderThread(); const ta = $('#editTa'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }
    else if (act === 'edit-cancel') { editing = null; renderThread(); }
    else if (act === 'edit-save') { const v = $('#editTa').value.trim(); editing = null; renderThread(); if (v) { const r = await cv('msgAction', i, 'edit', v); if (r !== 'ok') toast('Couldn’t edit (' + (r.error || r) + ')'); else startWaiting(); } }
    else if (act === 'unqueue') { state.queue = await S.queueRemove(b.dataset.q); emit('queue'); }
  }
  function toggleSet(k) { openSteps.has(k) ? openSteps.delete(k) : openSteps.add(k); const keep = stick; stick = false; renderThread(); stick = keep; }

  // ---------- Live: claude.ai's reply stream ----------
  S.onSse(x => {
    const id = conv && conv.id;
    if (x.kind === 'sse-open') { sseActive = true; lastSse = Date.now(); return; }
    if (x.kind === 'sse-close') { sseActive = false; setTimeout(() => { if (x.conv) refreshAfterReply(x.conv); }, 600); return; }
    const ev = x.ev; if (!ev || typeof ev !== 'object') return;
    lastSse = Date.now(); sseActive = true;
    const cid = x.conv || (state.page.path || '').split('/chat/')[1] || id;
    if (!live || live.conv !== cid || ev.type === 'message_start') {
      if (ev.type === 'message_start' && ev.message && /human|user/i.test(ev.message.role || ev.message.sender || '')) return;
      live = { conv: cid, uuid: ev.message && (ev.message.uuid || ev.message.id) || (live && live.conv === cid ? live.uuid : null), blocks: live && live.conv === cid && ev.type !== 'message_start' ? live.blocks : [], started: live && live.conv === cid ? live.started : Date.now() };
    }
    const B = live.blocks;
    switch (ev.type) {
      case 'content_block_start': B[ev.index] = { ...(ev.content_block || {}) }; if (B[ev.index].type === 'tool_use') B[ev.index]._json = ''; break;
      case 'content_block_delta': {
        const b = B[ev.index] || (B[ev.index] = { type: 'text', text: '' }); const d = ev.delta || {};
        if (d.type === 'text_delta') b.text = (b.text || '') + (d.text || '');
        else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + (d.thinking || '');
        else if (d.type === 'thinking_summary_delta') (b.summaries = b.summaries || []).push(d.summary || {});
        else if (d.type === 'input_json_delta') { b._json = (b._json || '') + (d.partial_json || ''); try { b.input = JSON.parse(b._json); } catch {} }
        break;
      }
      case 'content_block_stop': { const b = B[ev.index]; if (b && b._json) { try { b.input = JSON.parse(b._json); } catch {} } break; }
      case 'completion': { const last = B[B.length - 1]; if (last && last.type === 'text') last.text += ev.completion || ''; else B.push({ type: 'text', text: ev.completion || '' }); break; }
      case 'message_stop': setTimeout(() => refreshAfterReply(cid), 500); break;
    }
    if (conv && conv.id === cid) scheduleRender();
  });
  function refreshAfterReply(cid) {
    if (!conv || conv.id !== cid) { live = null; return; }
    loadConv(cid, { quiet: true }).then(() => { if (!state.page.busy) { live = null; renderThread(); } });
    CS.loadChats(); CS.loadUsage();
  }
  // No stream visible (e.g. long tasks): check claude.ai's saved copy every few seconds while it works.
  let pollT = 0, wasBusy = false;
  setInterval(() => {
    const busyHere = state.page.busy && conv && state.page.path === '/chat/' + conv.id;
    if (busyHere && Date.now() - lastSse > 4000 && Date.now() - pollT > 3500) { pollT = Date.now(); loadConv(conv.id, { quiet: true }); }
    if (state.route.view === 'chat' && busyHere) scheduleRender(); // elapsed time
  }, 1000);
  on('page', prev => {
    if (state.route.view !== 'chat' || !conv) return;
    const busyHere = state.page.busy && state.page.path === '/chat/' + conv.id;
    if (wasBusy && !state.page.busy) { setTimeout(() => refreshAfterReply(conv.id), 800); setTimeout(() => conv && loadConv(conv.id, { quiet: true }), 4000); }
    wasBusy = !!state.page.busy;
    if (!state.page.busy) startedFallback = 0;
    if (busyHere || (prev && prev.busy !== state.page.busy) || (prev && prev.live !== state.page.live)) scheduleRender();
  });
  function startWaiting() { stick = true; setTimeout(() => conv && loadConv(conv.id, { quiet: true }), 1500); }

  // ---------- Sending (called by the composer) ----------
  CS.sendMessage = async ({ text, images = [], files = [], attach = [] }) => {
    const r = state.route;
    const chatId = r.view === 'chat' ? r.id : null;
    const projectId = r.view === 'project' ? r.id : r.view === 'home' && state.homeProject ? state.homeProject.id : null;
    // Out of usage: it waits in the queue and goes out by itself after the reset.
    if (state.usage.limited) {
      state.queue = await S.queueAdd({ text, chatId, projectId });
      emit('queue');
      toast('Queued · sends automatically at ' + fmtTime(state.usage.resetsAt));
      if (!chatId) CS.renderHome && CS.renderHome();
      return true;
    }
    const key = chatId || 'new';
    pending.push({ key, text, images, files, at: Date.now() });
    stick = true;
    if (!chatId) { go({ view: 'chat', id: null, pendingNew: true }, { noEngine: true }); }
    else renderThread();
    const want = chatId ? '/chat/' + chatId : projectId ? '/project/' + projectId : '/new';
    if (state.page.path !== want) await S.nav(want);
    if (attach.length) { const a = await S.attachFiles(attach); if (a !== 'ok') toast('Couldn’t attach files (' + a + ')'); else await new Promise(res => setTimeout(res, 1500)); }
    const res = await S.send({ text, chatId, projectId });
    if (res !== 'ok') { toast('Couldn’t send (' + res + ')'); const k = pending.findIndex(p => p.text === text); if (k >= 0) pending.splice(k, 1); renderThread(); return false; }
    startWaiting();
    return true;
  };
  // A new chat gets its id once claude.ai creates it.
  on('page-path', p => {
    const m = /^\/chat\/([0-9a-f-]{36})$/i.exec(p || '');
    if (m && state.route.view === 'chat' && state.route.pendingNew) {
      pending.forEach(x => { if (x.key === 'new') x.key = m[1]; });
      conv = { id: m[1], name: '', msgs: [] };
      go({ view: 'chat', id: m[1] }, { noEngine: true });
      setTimeout(() => CS.loadChats(), 2500); setTimeout(() => CS.loadChats(), 8000);
    }
  });

  on('route', () => {
    if (state.route.view !== 'chat') return;
    editing = null;
    if (state.route.pendingNew) { conv = { id: 'new', name: '', msgs: [] }; shell(); pending.forEach(x => { if (x.key === 'new') x.key = 'new'; }); conv.id = 'new'; renderHeader(); renderThread(); return; }
    shell(); stick = true;
    if (!conv || conv.id !== state.route.id) { conv = null; live = live && live.conv === state.route.id ? live : null; }
    renderHeader(); renderThread();
    loadConv(state.route.id);
  });
  on('chats', () => { if (state.route.view === 'chat') renderHeader(); });
  on('collapsed', () => { if (state.route.view === 'chat') renderHeader(); });
  on('queue', () => { if (state.route.view === 'chat') renderThread(); });
  on('theme', () => { if (state.route.view === 'chat') renderThread(); });
  CS.currentConv = () => conv;
  CS.renderThread = renderThread;
})();
