'use strict';

// Módulo reutilizável: para outro sistema Electron, mude apenas product, version e productName.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ARTISYS_WHATSAPP = '5516982338805';
const POPUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const KEEP_MS = 400 * 24 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE = 128 * 1024;
const ID = /^aviso-[a-f0-9-]{36}$/;

const EMPTY = () => ({ version: 1, offersEnabled: true, lastPopupAt: null, lastUsageDay: null, items: {} });
const clip = (value, max) =>
  String(value ?? '')
    .trim()
    .slice(0, max);

function loadState(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY();
    const items = {};
    for (const [id, item] of Object.entries(raw.items || {}))
      if (ID.test(id) && item && typeof item === 'object') items[id] = item;
    return {
      version: 1,
      offersEnabled: raw.offersEnabled !== false,
      lastPopupAt: Number(raw.lastPopupAt) || null,
      lastUsageDay: /^\d{4}-\d{2}-\d{2}$/.test(raw.lastUsageDay) ? raw.lastUsageDay : null,
      items,
    };
  } catch {
    return EMPTY();
  }
}

function sanitize(payload) {
  const list = Array.isArray(payload?.announcements) ? payload.announcements.slice(0, 20) : [];
  return list
    .filter(
      (item) =>
        item &&
        ID.test(String(item.id)) &&
        ['OFFER', 'INFO'].includes(item.kind) &&
        clip(item.title, 60) &&
        clip(item.body, 280),
    )
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      title: clip(item.title, 60),
      body: clip(item.body, 280),
      whatsappText: clip(item.whatsappText, 300) || null,
      popup: item.popup === true,
      publishedAt: Number.isFinite(Date.parse(item.publishedAt))
        ? new Date(item.publishedAt).toISOString()
        : null,
      endsAt: Number.isFinite(Date.parse(item.endsAt)) ? new Date(item.endsAt).toISOString() : null,
    }));
}

// Electron 22 (Windows 7 e 8) não tem fetch no processo principal.
function httpFetch(target, { method = 'GET', headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(target);
    const client = url.protocol === 'http:' ? require('node:http') : require('node:https');
    const request = client.request(url, { method, headers, signal }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        text += chunk;
        if (text.length > MAX_RESPONSE) request.destroy(new Error('Resposta de avisos acima do limite.'));
      });
      response.on('error', reject);
      response.on('end', () =>
        resolve({
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          text: async () => text,
        }),
      );
    });
    request.on('error', reject);
    request.end(body);
  });
}

function createAnnouncementsService({
  product,
  productName,
  version,
  endpoint,
  statePath,
  enabled = true,
  whatsapp = ARTISYS_WHATSAPP,
  openExternal,
  canReport = () => false,
  countUsage = !process.env.CI,
  fetchImpl = globalThis.fetch || httpFetch,
  now = Date.now,
  logger = console,
} = {}) {
  if (!product || !version || !statePath)
    throw new TypeError('product, version e statePath sao obrigatorios.');
  let state = loadState(statePath);
  let announcements = [];
  let refreshing = null;
  let refreshedAt = 0;
  let attemptedAt = 0;

  function save() {
    const limit = now() - KEEP_MS;
    for (const [id, item] of Object.entries(state.items))
      if (Number(item.seenAt || 0) < limit) delete state.items[id];
    try {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      const tmp = `${statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, statePath);
    } catch (error) {
      logger.warn?.('Nao foi possivel salvar a leitura dos avisos.', error?.message);
    }
  }
  function entry(id) {
    // O recibo é sorteado por aviso: não identifica a instalação nem liga um aviso ao outro.
    if (!state.items[id]) state.items[id] = { receipt: randomUUID(), seenAt: now() };
    state.items[id].seenAt = now();
    return state.items[id];
  }
  const visible = (manager) =>
    announcements.filter(
      (item) =>
        (!item.endsAt || Date.parse(item.endsAt) > now()) &&
        (item.kind === 'INFO' || (manager && state.offersEnabled)),
    );
  const find = (id) => announcements.find((item) => item.id === id) || null;

  async function request(target, options = {}) {
    const response = await fetchImpl(target, {
      redirect: 'error',
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_RESPONSE) throw new Error('Resposta de avisos acima do limite.');
    return text ? JSON.parse(text) : {};
  }
  async function refresh() {
    if (!enabled || !endpoint) return;
    if (refreshing) return refreshing;
    attemptedAt = now();
    refreshing = (async () => {
      try {
        const target = new URL('/v1/announcements', endpoint);
        target.searchParams.set('product', product);
        target.searchParams.set('version', version);
        // Marca só a primeira consulta do dia, para a Central contar computadores por versão sem identificá-los.
        const day = new Date(now() - 3 * 36e5).toISOString().slice(0, 10),
          first = countUsage && state.lastUsageDay !== day;
        if (first) target.searchParams.set('first', '1');
        announcements = sanitize(await request(target));
        refreshedAt = now();
        if (first) {
          state.lastUsageDay = day;
          save();
        }
      } catch {
        /* sem internet: o sistema segue normal e sem aviso de erro */
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }
  async function report(id, event) {
    if (!enabled || !endpoint || !canReport()) return false;
    const item = entry(id);
    if ((item.sent || []).includes(event)) return false;
    try {
      await request(new URL(`/v1/announcements/${id}/events`, endpoint), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ event, product, version, receiptId: item.receipt }),
      });
      item.sent = [...(item.sent || []), event];
      save();
      return true;
    } catch {
      return false;
    }
  }

  function snapshot({ manager = false } = {}) {
    const items = visible(manager).map((item) => ({ ...item, read: Boolean(state.items[item.id]?.read) }));
    const waited =
      !state.lastPopupAt || now() - state.lastPopupAt >= POPUP_INTERVAL_MS || state.lastPopupAt > now();
    const popup = waited
      ? items.find((item) => item.popup && !item.read && !state.items[item.id]?.popped) || null
      : null;
    return {
      items,
      unread: items.filter((item) => !item.read).length,
      popupId: popup?.id || null,
      offersEnabled: state.offersEnabled,
    };
  }
  async function current(options = {}) {
    if (
      refreshing ||
      (now() - refreshedAt >= REFRESH_INTERVAL_MS && now() - attemptedAt >= RETRY_INTERVAL_MS)
    )
      await refresh();
    return snapshot(options);
  }
  function markRead(ids = []) {
    const valid = (Array.isArray(ids) ? ids : []).filter((id) => find(id)).slice(0, 20);
    for (const id of valid) {
      entry(id).read = true;
      void report(id, 'VIEW');
    }
    if (valid.length) save();
  }
  function popupShown(id) {
    if (!find(id)) return false;
    entry(id).popped = true;
    state.lastPopupAt = now();
    save();
    void report(id, 'VIEW');
    return true;
  }
  function dismiss(id) {
    if (!find(id)) return false;
    markRead([id]);
    void report(id, 'DISMISS');
    return true;
  }
  function setOffers(value) {
    state.offersEnabled = Boolean(value);
    save();
  }

  function interestUrl(id) {
    const item = find(id);
    if (!item || item.kind !== 'OFFER') throw new Error('Este aviso não está mais disponível.');
    const message =
      item.whatsappText ||
      `Olá! Vi o aviso "${item.title}" no ${productName || 'sistema'} e tenho interesse.`;
    // O número vem sempre do aplicativo, nunca do texto recebido pela internet.
    return `https://wa.me/${whatsapp}?text=${encodeURIComponent(`${message}\n\n(${productName || product} ${version})`)}`;
  }
  async function interest(id) {
    const url = interestUrl(id);
    if (openExternal) await openExternal(url);
    markRead([id]);
    void report(id, 'INTEREST');
    return url;
  }
  return { refresh, current, snapshot, markRead, popupShown, dismiss, interest, interestUrl, setOffers };
}

function registerAnnouncementsIpc({
  ipcMain,
  service,
  isTrustedSender,
  isManager = (input) => input.manager === true,
} = {}) {
  if (!ipcMain || !service || typeof isTrustedSender !== 'function')
    throw new TypeError('ipcMain, service e isTrustedSender sao obrigatorios.');
  const handle = (channel, run) =>
    ipcMain.handle(channel, async (event, input = {}) => {
      if (!isTrustedSender(event)) throw new Error('Origem IPC nao autorizada.');
      return run(input && typeof input === 'object' ? input : {});
    });
  const view = (input) => ({ manager: Boolean(isManager(input)) });
  handle('artisys:announcements:state', (input) => service.current(view(input)));
  handle('artisys:announcements:read', (input) => {
    service.markRead(input.ids);
    return service.snapshot(view(input));
  });
  handle('artisys:announcements:popup', (input) => service.popupShown(String(input.id || '')));
  handle('artisys:announcements:dismiss', (input) => {
    service.dismiss(String(input.id || ''));
    return service.snapshot(view(input));
  });
  handle('artisys:announcements:interest', async (input) => {
    await service.interest(String(input.id || ''));
    return service.snapshot(view(input));
  });
  handle('artisys:announcements:offers', (input) => {
    service.setOffers(input.enabled === true);
    return service.snapshot(view(input));
  });
}

module.exports = {
  ARTISYS_WHATSAPP,
  POPUP_INTERVAL_MS,
  createAnnouncementsService,
  registerAnnouncementsIpc,
  sanitize,
  httpFetch,
};
