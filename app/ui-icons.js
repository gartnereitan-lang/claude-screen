// Claude Screen — icons (simple line icons, 24×24 grid). Use: icon('plus') → '<svg …>'.
(() => {
  const P = {
    sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    projects: '<path d="M5 8.5h14M6.5 5h11M4.5 12h15v7.5h-15z"/>',
    artifacts: '<rect x="4" y="9" width="11" height="11" rx="2"/><path d="M9 9V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    plug: '<path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5"/>',
    plugins: '<path d="M14.5 4.5a2 2 0 1 1 3 2.6L16 8.6l2.4 2.4-2 2a2 2 0 1 0-2.8 2.8l-2 2L9.2 15.4l-1.5 1.5a2 2 0 1 1-2.6-3l1.5-1.5L4 10.4l2-2a2 2 0 1 0 2.8-2.8l2-2 2.4 2.4z"/>',
    chat: '<path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4.5 19.5l1.4-4A7.5 7.5 0 1 1 20 11.5z"/>',
    code: '<path d="m9 7-5 5 5 5M15 7l5 5-5 5"/>',
    chevDown: '<path d="m6 9 6 6 6-6"/>',
    chevRight: '<path d="m9 6 6 6-6 6"/>',
    chevUp: '<path d="m6 15 6-6 6 6"/>',
    more: '<circle cx="5.5" cy="12" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="18.5" cy="12" r="1.1" fill="currentColor"/>',
    mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    waves: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3"/>',
    arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
    retry: '<path d="M4.5 12a7.5 7.5 0 0 1 13-5.1L19.5 9M19.5 4.5V9H15M19.5 12a7.5 7.5 0 0 1-13 5.1L4.5 15M4.5 19.5V15H9"/>',
    edit: '<path d="M14.5 5.5l4 4L8 20H4v-4zM12.5 7.5l4 4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    clip: '<path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
    laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/>',
    devices: '<rect x="3" y="5" width="13" height="10" rx="1.5"/><path d="M2 18h12"/><rect x="17" y="9" width="5" height="10" rx="1.2"/>',
    list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
    share: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13"/>',
    star: '<path d="m12 4 2.4 5 5.4.7-4 3.7 1 5.4L12 16.2 7.2 18.8l1-5.4-4-3.7 5.4-.7z"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.4 1a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.6A7.6 7.6 0 0 0 7 6.6l-2.4-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.4-1a7.6 7.6 0 0 0 2.6 1.5l.4 2.6h4l.4-2.6a7.6 7.6 0 0 0 2.6-1.5l2.4 1 2-3.4z"/>',
    gauge: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5S9.5 6.1 12 3.5z"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2.2-2.5 3.7M12 17h.01"/>',
    up: '<circle cx="12" cy="12" r="8.5"/><path d="M12 16V8M8.5 11.5 12 8l3.5 3.5"/>',
    download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2"/>',
    external: '<path d="M14 4.5h5.5V10M19.5 4.5 11 13M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
    logout: '<path d="M14 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H14M10 12h10M16.5 8.5 20 12l-3.5 3.5"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-5-5L6 19.5"/>',
    file: '<path d="M13.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5z"/><path d="M13.5 3.5v5h5"/>',
    warn: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17h.01"/>',
    filter: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>',
    puzzle: '<path d="M10 3.5a2 2 0 0 1 4 0V5h4.5v4.5H20a2 2 0 0 1 0 4h-1.5V18H14v-1.5a2 2 0 0 0-4 0V18H5.5v-4.5H7a2 2 0 0 0 0-4H5.5V5H10z"/>',
    brush: '<path d="M14 4.5 19.5 10l-7 7-5.5-5.5zM7 11.5l-2.5 2.5a3 3 0 0 0 0 4.2 3 3 0 0 0 4.2 0L11 15.5"/>',
    queue: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9M19.5 4.5V9H15"/>',
    back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.1-1.6-1.1-2.8 0-1 .8-1.7 1.8-1.7h2.2a3.8 3.8 0 0 0 3.8-3.8C20.5 6.8 16.7 3.5 12 3.5z"/><circle cx="7.5" cy="11" r="1" fill="currentColor"/><circle cx="10" cy="7.5" r="1" fill="currentColor"/><circle cx="14.5" cy="7.5" r="1" fill="currentColor"/>',
    research: '<rect x="4" y="3.5" width="14" height="17" rx="2"/><circle cx="11" cy="11" r="3"/><path d="m13.2 13.2 2.6 2.6"/>',
    thumbUp: '<path d="M7.5 10.5v9h-3v-9zM7.5 10.5l3.5-7a2 2 0 0 1 2 2.3L12.5 9h5.2a2 2 0 0 1 2 2.4l-1.4 6.5a2 2 0 0 1-2 1.6H7.5"/>',
    thumbDown: '<path d="M7.5 13.5v-9h-3v9zM7.5 13.5l3.5 7a2 2 0 0 0 2-2.3l-.5-3.2h5.2a2 2 0 0 0 2-2.4l-1.4-6.5a2 2 0 0 0-2-1.6H7.5"/>'
  };
  window.icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || ''}</svg>`;
  // Claude's spark mark (an 8-armed asterisk, drawn here — not an image).
  window.sparkSvg = (cls = 'spark') => {
    let rays = '';
    for (let k = 0; k < 12; k++) { const a = (k * 30 + (k % 2 ? 8 : 0)) * Math.PI / 180, L = k % 3 === 0 ? 11 : 8.6; rays += `<path d="M12 12 L${(12 + Math.cos(a) * L).toFixed(2)} ${(12 + Math.sin(a) * L).toFixed(2)}"/>`; }
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" style="stroke:currentColor;stroke-width:2.3;stroke-linecap:round;fill:none">${rays}</svg>`;
  };
})();
