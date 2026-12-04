// Claude Screen — markdown → HTML for Claude's replies (uses marked + highlight.js, bundled).
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.esc = esc;
  const renderer = new marked.Renderer();
  // Raw HTML in a reply is shown as text, never run.
  renderer.html = token => esc(typeof token === 'string' ? token : token.text || token.raw || '');
  renderer.code = (code, lang) => {
    if (code && typeof code === 'object') { lang = code.lang; code = code.text; }
    const l = String(lang || '').trim().split(/\s+/)[0].toLowerCase();
    let html;
    try { html = l && hljs.getLanguage(l) ? hljs.highlight(code, { language: l, ignoreIllegals: true }).value : esc(code); } catch { html = esc(code); }
    return `<div class="codeblock"><div class="ch"><span>${esc(l || 'text')}</span><span class="sp"></span><button data-copy>${icon('copy', 's')}<span>Copy</span></button></div><pre><code>${html}</code></pre></div>`;
  };
  renderer.link = (href, title, text) => {
    if (href && typeof href === 'object') { title = href.title; text = href.text; href = href.href; }
    const safe = /^(https?:|mailto:)/i.test(href || '') ? href : '#';
    return `<a href="${esc(safe)}" data-ext title="${esc(title || href || '')}">${text}</a>`;
  };
  renderer.image = (href, title, text) => {
    if (href && typeof href === 'object') { text = href.text; href = href.href; }
    return /^https?:/i.test(href || '') ? `<img src="${esc(href)}" alt="${esc(text || '')}">` : esc(text || '');
  };
  marked.setOptions({ gfm: true, breaks: false, renderer });
  const cache = new Map();
  window.md = text => {
    const t = String(text || '');
    if (cache.has(t)) return cache.get(t);
    let out;
    try { out = marked.parse(t); } catch { out = '<p>' + esc(t) + '</p>'; }
    if (cache.size > 800) cache.clear();
    cache.set(t, out);
    return out;
  };
})();
