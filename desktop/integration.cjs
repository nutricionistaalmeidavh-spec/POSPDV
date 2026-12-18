const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const { networkInterfaces } = require('node:os');
const { join } = require('node:path');

function validExternalLink(value, lan = {}) {
  if (typeof value !== 'string' || value.length > 2081) return false;
  try {
    const url = new URL(value);
    if (url.href.length > 2081 || url.protocol !== 'https:' || url.username || url.password || url.hash)
      return false;
    const keys = [...url.searchParams.keys()];
    if (url.hostname === 'wa.me' && !url.port && /^\/[0-9]{12,15}$/.test(url.pathname))
      return keys.length === 0 || (keys.length === 1 && keys[0] === 'text');
    return (
      lan.enabled === true &&
      lan.addresses?.includes(url.hostname) &&
      Number(url.port || 443) === lan.port &&
      url.pathname === '/cardapio' &&
      (keys.length === 0 ||
        (keys.length === 1 && keys[0] === 'mesa' && /^[\w-]{1,128}$/.test(url.searchParams.get('mesa'))))
    );
  } catch {
    return false;
  }
}

function localAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((x) => x && !x.internal && x.family === 'IPv4')
    .map((x) => x.address)
    .filter((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip));
}

function validPreference(key) {
  return (
    typeof key === 'string' &&
    key.length <= 512 &&
    /^(pospdv-sidebar-collapsed|pospdv-card:(configuracoes|relatorios)\.html:\d+|pospdv-favorites:.+|pospdv-finance-filter:.+|pospdv:onboarding:v1:.+)$/.test(
      key,
    )
  );
}

// Keep non-sensitive UI preferences independent of the backend's ephemeral port.
function preferences(dir) {
  const file = join(dir, 'desktop-preferences.json');
  function read() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      return Object.fromEntries(
        Object.entries(data).filter(([k, v]) => validPreference(k) && typeof v === 'string'),
      );
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }
  return {
    get(key) {
      if (!validPreference(key)) throw Error('Preferência inválida');
      return read()[key] ?? null;
    },
    set(key, value) {
      if (!validPreference(key) || typeof value !== 'string' || value.length > 65536)
        throw Error('Preferência inválida');
      const data = read();
      if (data[key] === value) return;
      data[key] = value;
      const serialized = JSON.stringify(data);
      if (serialized.length > 1048576) throw Error('Limite de preferências atingido');
      writeFileSync(file + '.tmp', serialized, { mode: 0o600 });
      renameSync(file + '.tmp', file);
    },
  };
}

module.exports = { validExternalLink, localAddresses, preferences };
