const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('shell', {
  setChatBounds: b => ipcRenderer.send('chat-bounds', b),
  onState: fn => ipcRenderer.on('claude-state', (_e, s) => fn(s)),
  focusChat: () => ipcRenderer.send('focus-chat'),
  getExtensions: () => ipcRenderer.invoke('get-extensions'),
  toggleExtension: id => ipcRenderer.invoke('toggle-extension', id),
  openExtPopup: id => ipcRenderer.invoke('open-ext-popup', id),
  resyncLogins: () => ipcRenderer.invoke('resync-logins'),
  restart: () => ipcRenderer.invoke('restart'),
  getMode: () => ipcRenderer.invoke('get-mode'),
  setMode: m => ipcRenderer.send('set-mode', m),
  onModeKey: fn => ipcRenderer.on('mode-key', (_e, k) => fn(k)),
  onTranscript: fn => ipcRenderer.on('transcript', (_e, t) => fn(t)),
  sendPrompt: t => ipcRenderer.invoke('send-prompt', t),
  stopReply: () => ipcRenderer.invoke('stop-reply'),
  newChat: () => ipcRenderer.send('new-chat'),
  onUpdateReady: fn => ipcRenderer.on('update-ready', (_e, v) => fn(v)),
  applyUpdate: () => ipcRenderer.send('apply-update'),
  appVersion: () => ipcRenderer.invoke('app-version'),
  setDraft: d => ipcRenderer.send('draft', d),
  reloadChat: () => ipcRenderer.send('chat-reload')
});
