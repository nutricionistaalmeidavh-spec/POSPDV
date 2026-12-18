// Narrow native bridge on Electron; ordinary browser APIs on LAN/web clients.
export async function copyText(text) {
  if (globalThis.pospdvDesktop) return globalThis.pospdvDesktop.copyText(text);
  return navigator.clipboard.writeText(text);
}

export async function openExternal(url) {
  if (globalThis.pospdvDesktop) return globalThis.pospdvDesktop.openExternal(url);
  window.open(url, '_blank', 'noopener,noreferrer');
}

export const preferences = {
  getItem(key) {
    const native = globalThis.pospdvDesktop?.preferences;
    if (!native) return localStorage.getItem(key);
    const value = native.getItem(key);
    if (value !== null) return value;
    // Preserve any preference already present at the current origin.
    const legacy = localStorage.getItem(key);
    if (legacy !== null) native.setItem(key, legacy);
    return legacy;
  },
  setItem(key, value) {
    const native = globalThis.pospdvDesktop?.preferences;
    if (native) return native.setItem(key, value);
    return localStorage.setItem(key, value);
  },
};
