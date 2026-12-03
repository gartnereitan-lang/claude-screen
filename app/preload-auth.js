// Runs in the sign-in window before Google's own scripts.
// Electron can't do Windows Hello passkeys, so hide passkey support and Google falls back to password / phone prompt.
// Also hide Chromium-only hints so the window matches the Firefox identity it presents.
try { Object.defineProperty(window, 'PublicKeyCredential', { value: undefined, configurable: true, writable: true }); } catch {}
try { Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true }); } catch {}
try {
  const c = navigator.credentials;
  if (c) {
    const no = () => Promise.reject(new DOMException('Passkeys are not available in this app', 'NotAllowedError'));
    const g = c.get.bind(c), cr = c.create.bind(c);
    c.get = o => (o && o.publicKey ? no() : g(o));
    c.create = o => (o && o.publicKey ? no() : cr(o));
  }
} catch {}
try {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => UA, configurable: true });
  Object.defineProperty(Navigator.prototype, 'appVersion', { get: () => UA.slice(8), configurable: true });
  Object.defineProperty(Navigator.prototype, 'vendor', { get: () => '', configurable: true });
} catch {}
