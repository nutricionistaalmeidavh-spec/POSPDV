import { terminalFor, openCashFor, withCashTerminal } from './cash-context.js';
import { readNativeSnapshot, sqliteErrorMessage } from './sqlite-integrity.js';
import { createServer } from 'node:http';
import { randomUUID as recoveryUUID } from 'node:crypto';
import { createServer as createHttps } from 'node:https';
import { mkdirSync, createReadStream, statSync, readFileSync, existsSync } from 'node:fs';
import { resolve, extname, sep, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicMenu } from './public-menu.js';
import { allowedGroup } from '../src/permissions.js';
import { customerHistory } from './customers.js';
import { createStore } from './store.js';
import { createCommercial, CENTRAL } from './commercial.js';
import { createTerminals, TERMINAL_PORT } from './terminals.js';
import { connectTerminal } from './terminal-link.js';
import { createStation } from './station.js';
import announcementsModule from './announcements-service.cjs';
import { createPairings } from './pairing.js';
import { automaticBackup, backupStatus, BACKUP_LIMIT } from './auto-backup.js';
import { board, RuleError, execute as executeCommand } from './domain.js';
import { estimateCost } from './operations.js';
import { parseTokens, authenticate, waiterState, waiterCommand } from './waiter.js';
import { createScaleManager } from './peripherals/scale-manager.js';
import { detectScale, listPorts, resolveWeightedLabel } from './peripherals/scale.js';
import { windowsPrinters } from './peripherals/windows-document.js';
import { queueWorker, receiptFor } from './peripherals/queue.js';
import { scaleExport } from './peripherals/exports.js';
import { createRealtime } from './realtime.js';
import { authenticateDevice, deviceState, deviceCommand, publicDevices } from './devices.js';
import { report } from './finance.js';
import { adminView, shiftSummaries, shiftsToSum } from './views.js';
import { pdf, spreadsheet, selectedSections, serviceReceipt } from './reports.js';
import { servicePayouts } from './service.js';
import { readSheet, describeSheet, previewSheet, applySheet, exportSheet } from './spreadsheets.js';
import { lanConfig, publicLan, saveLan, privateAddress } from './lan.js';
import {
  createSessions,
  recoverLocal,
  verifyRecoveryCode,
  verifyPassword,
  publicUsers,
  cashierAllowed,
  cashierState,
  approvalNeeded,
  dropCostInput,
  hideCosts,
  hideProductCost,
} from './auth.js';
import { creditProfit, saleProfit } from '../src/profit-model.js';
const root = fileURLToPath(new URL('../src/', import.meta.url)),
  dir = process.env.POSPDV_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url));
mkdirSync(dir, { recursive: true });
// O programa desktop acompanha a etapa para explicar uma partida demorada.
const startupStage = (name) => {
  if (process.env.POSPDV_STARTUP_LOG === '1') console.log('POSPDV etapa: ' + name);
};
startupStage('abrindo os dados');
const store = createStore(resolve(dir, 'pos.sqlite'));
startupStage('ligando o servidor interno');
function recoveryBackup() {
  const folder = join(dir, 'recovery-backups');
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  } catch (e) {
    if (e?.code !== 'EEXIST' || !statSync(folder).isDirectory()) throw e;
  }
  store.nativeBackup(join(folder, 'pre-recovery-' + recoveryUUID() + '.sqlite'));
}
const testMode = process.env.NODE_ENV === 'test';
const embeddedKey = new URL('./commercial-key.json', import.meta.url);
const commercialRequired = existsSync(embeddedKey) || process.env.POSPDV_COMMERCIAL_REQUIRED === '1';
const commercial = createCommercial({
  dir,
  required: commercialRequired,
  key: commercialRequired
    ? JSON.parse(
        readFileSync(
          testMode && process.env.POSPDV_TEST_COMMERCIAL_KEY
            ? process.env.POSPDV_TEST_COMMERCIAL_KEY
            : embeddedKey,
        ),
      )
    : null,
});
// Login local só pode ser desligado em execução de teste (NODE_ENV=test). Fora disso é ignorado.
const authOffRequested = process.env.POSPDV_LOCAL_AUTH === '0';
const localAuth = commercialRequired || !(authOffRequested && testMode);
if (authOffRequested && !testMode)
  console.warn(
    '[POSPDV] POSPDV_LOCAL_AUTH=0 ignorado: o login só pode ser desligado com NODE_ENV=test. Login local ATIVO.',
  );
const sessions = createSessions(store);
const lanSessions = createSessions(store, { secure: true });
// O segundo computador entrega estas sessões à própria tela em http://127.0.0.1; na rede vão por TLS.
const terminalSessions = createSessions(store);
const terminals = createTerminals({ dir, commercial });
const cashLanEnabled = () =>
  localAuth &&
  commercial.status().active &&
  store.read().settings.multiCash === true &&
  store.read().settings.cashLan === true;
const lanCashier = (req) => {
  if (!cashLanEnabled()) return null;
  const user = lanSessions.get(req);
  return user?.role === 'cashier' ? user : null;
};
const announcementsOverride = process.env.POSPDV_ANNOUNCEMENTS_ENDPOINT || '';
// Avisos da ArtiSys: só no computador do caixa, sem contagem de uso e sem dado da loja.
const announcements = announcementsModule.createAnnouncementsService({
  product: 'POSPDV',
  productName: 'POSPDV',
  version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  endpoint: announcementsOverride || CENTRAL,
  enabled: process.env.NODE_ENV === 'production' || Boolean(announcementsOverride),
  statePath: join(dir, 'announcements.json'),
});
async function announcementsApi(req, res, action, user) {
  const view = { manager: user?.role === 'admin' };
  if (!action && req.method === 'GET') return json(res, 200, await announcements.current(view));
  if (req.method !== 'POST') return json(res, 405, { error: 'Método inválido' });
  const p = await body(req, 4096),
    id = String(p.id || '');
  if (action === 'read') announcements.markRead(p.ids);
  else if (action === 'popup') announcements.popupShown(id);
  else if (action === 'dismiss') announcements.dismiss(id);
  else if (action === 'offers' && view.manager) announcements.setOffers(p.enabled === true);
  else if (action === 'interest' && view.manager) {
    const url = await announcements.interest(id);
    return json(res, 200, { ...announcements.snapshot(view), url });
  } else return json(res, 404, { error: 'Não encontrado' });
  return json(res, 200, announcements.snapshot(view));
}
const pairings = createPairings();
let attempts = [];
const tokens = commercialRequired ? [] : parseTokens(process.env.POSPDV_WAITERS),
  cfg = lanConfig(dir);
const json = (res, status, value) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
};
const download = (res, data, type, name) => {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Disposition': 'attachment; filename="' + name + '"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
};
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const remoteFiles = new Set([
  '/shell.css',
  '/garcom.html',
  '/garcom.js',
  '/cozinha-remota.html',
  '/cozinha-remota.js',
  '/kds.js',
  '/api.js',
  '/operacao.css',
  '/modern-ui.css',
  '/modern-ui.js',
  '/nexus.css',
  '/realtime.js',
  '/pairing.js',
  '/platform.js',
  '/toast.js',
  '/dialogs.js',
  '/tabs.js',
]);
// Exposição HTTPS opt-in: apenas frente de caixa e seu financeiro operacional.
const cashLanPages = new Set([
  '/',
  '/login.html',
  '/index.html',
  '/financeiro.html',
  '/mesas.html',
  '/comandas.html',
]);
const cashLanApi = new Set([
  '/api/state',
  '/api/products',
  '/api/orders',
  '/api/command',
  '/api/hardware',
  '/api/hardware/weight',
  '/api/hardware/label',
  '/api/hardware/print',
  '/api/hardware/scale/status',
  '/api/hardware/jobs',
  '/api/hardware/receipt',
]);
const cashLanAssets = new Set([
  '/login.js',
  '/modern-ui.js',
  '/modern-ui.css',
  '/operacao.css',
  '/styles.css',
  '/shell.css',
  '/nexus.css',
  '/cashier-quick.css',
  '/finance-board.css',
  '/app.js',
  '/comanda-code.js',
  '/api.js',
  '/ui.js',
  '/ui-model.js',
  '/realtime.js',
  '/cashier-quick.js',
  '/cashier-dialogs.js',
  '/cashier-grid.js',
  '/receipt-actions.js',
  '/pix.js',
  '/pix-dialog.js',
  '/checkout-model.js',
  '/checkout-ui.js',
  '/financeiro.js',
  '/finance-board.js',
  '/finance-advanced-ui.js',
  '/customer-account.js',
  '/profit-model.js',
  '/customer-account-ui.js',
  '/ofx.js',
  '/recurrence-ui.js',
  '/mesas.js',
  '/comandas.js',
  '/onboarding.js',
  '/onboarding-model.js',
  '/onboarding.css',
  '/vendor/qrcode-generator.min.js',
  '/returns-model.js',
  '/barcode.js',
  '/permissions.js',
]);
const loopback = (a) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(a);
const localHost = (h) => /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(h || '');
async function body(req, limit = 65536) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new RuleError('JSON obrigatório');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new RuleError('Requisição grande demais');
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch {
    throw new RuleError('JSON inválido');
  }
}
function validCommand(p) {
  return p && typeof p.action === 'string' && p.data && typeof p.data === 'object' && !Array.isArray(p.data);
}
const scaleConfig = () => {
  const s = settings();
  return {
    path: s.scalePort,
    baud: s.scaleBaud,
    protocol: s.scaleProtocol || 'stream',
    divisor: s.scaleDivisor ?? 1000,
    dataBits: s.scaleDataBits ?? 8,
    stopBits: s.scaleStopBits ?? 1,
    parity: s.scaleParity || 'none',
  };
};
const cashierPages = new Set([
  '/',
  '/index.html',
  '/mesas.html',
  '/comandas.html',
  '/kds.html',
  '/delivery.html',
  '/equipamentos.html',
  '/balanca.html',
  '/financeiro.html',
  '/login.html',
]);
const hubs = [];
let worker;
const scaleManager = createScaleManager();
// Comanda e dados da loja para o cupom da balança, com as mesmas permissões de quem está na tela.
function stationTicket(user, id) {
  const s = store.read();
  const order =
    user?.role === 'admin' ? store.getOrder(id) : cashierState(s, user).orders.find((o) => o.id === id);
  if (!order?.scaleKey) throw Object.assign(Error('Comanda não encontrada'), { status: 404 });
  const { number, createdAt, total, items } = hideCosts(order);
  return {
    order: { number, createdAt, total, items },
    business: { name: store.read().settings?.business?.name || '' },
  };
}
const station = createStation({
  dir,
  scale: scaleManager,
  scaleConfig: () => scaleConfig(),
  ticket: async (req, id) => stationTicket(req.pospdvUser, id),
  defaultPrinter: () => store.read().printers.find((p) => p.active && p.purpose === 'receipt') || null,
});
const notify = () => hubs.forEach((h) => h.changed());
const changed = () => {
  notify();
  worker?.kick().catch((e) => console.error('Fila de impressão:', e.message));
};
const verifyDevice = (token, role) => {
  if (!commercial.status().active) return null;
  const d = authenticateDevice(store.read(), token);
  return d?.role === role ? d : null;
};
const settings = () => {
  const s = store.read().settings;
  return {
    ...s,
    printerIp: s.printerIp ?? process.env.POSPDV_PRINTER_IP ?? '',
    printerPort: s.printerPort ?? Number(process.env.POSPDV_PRINTER_PORT || 9100),
    scalePort: s.scalePort ?? process.env.POSPDV_SCALE_PORT ?? '',
    scaleBaud: s.scaleBaud ?? Number(process.env.POSPDV_SCALE_BAUD || 9600),
  };
};
function reportFor(s, url) {
  const from = url.searchParams.get('from'),
    to = url.searchParams.get('to');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || ''))
    throw new RuleError('Informe o período');
  const start = Date.parse(from + 'T00:00:00-03:00'),
    end = Date.parse(to + 'T00:00:00-03:00') + 86400000;
  // Pedidos do período vêm do banco (índice por data de fechamento), não da memória.
  return report(
    { ...s, orders: start < end ? store.ordersBetween(start, end) : [], orderById: store.getOrder },
    start,
    end,
    from,
    to,
  );
}
const isJson = (req) => /^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '');
// Computador adicional pareado: usa o sistema como no principal, menos licença, rede e restauração.
const terminalBlocked = (path) =>
  path.startsWith('/api/commercial/') ||
  path.startsWith('/api/terminals') ||
  path.startsWith('/api/announcements') ||
  ['/api/auth/setup', '/api/auth/recovery-local', '/api/restore'].includes(path);
function handler(secure = false, terminal = false) {
  const auth = terminal ? terminalSessions : sessions;
  return async (req, res) => {
    try {
      if (secure && !privateAddress(req.socket.remoteAddress))
        return json(res, 403, { error: 'Acesso permitido somente na rede privada' });
      const url = new URL(req.url, 'http://localhost'),
        path = url.pathname,
        local = terminal || (!secure && loopback(req.socket.remoteAddress) && localHost(req.headers.host)),
        origin = (secure ? 'https://' : 'http://') + req.headers.host;
      if (req.method === 'POST') {
        // Com Origin: precisa bater. Sem Origin: só JSON, que navegador não envia entre sites sem CORS.
        if (req.headers.origin ? req.headers.origin !== origin : !isJson(req))
          return json(res, 403, { error: 'Origem inválida' });
      }
      if (terminal) {
        if (path === '/terminal/hello' && req.method === 'GET') return json(res, 200, terminals.hello());
        if (path === '/terminal/pair' && req.method === 'POST') {
          const result = await terminals.pair(await body(req, 4096));
          changed();
          return json(res, 200, result);
        }
        if (commercial.status().active && !terminals.authenticate(req))
          return json(res, 403, {
            error: 'Este computador não está mais ligado ao principal.',
            code: 'TERMINAL_REVOKED',
          });
        if (path === '/api/commercial/status' && req.method === 'GET')
          return json(res, 200, { active: commercial.status().active, required: false, terminal: true });
        if (terminalBlocked(path) || (path === '/api/lan' && req.method !== 'GET'))
          return json(res, 403, { error: 'Disponível apenas no computador principal' });
      }
      // Instalação nova: em vez de ativar, este computador pode virar o segundo de um principal.
      if (local && !terminal && path === '/api/terminal/connect' && req.method === 'POST') {
        if (commercial.status().active && store.read().users.length)
          return json(res, 409, { error: 'Este computador já é um caixa principal' });
        const p = await body(req, 4096);
        return json(res, 200, await connectTerminal({ dir, code: p.code, address: p.address }));
      }
      const cashLan = secure && !terminal && cashLanEnabled();
      if (cashLan && path === '/api/commercial/status' && req.method === 'GET')
        return json(res, 200, { active: true, required: false });
      if (local && path === '/api/commercial/status' && req.method === 'GET')
        return json(res, 200, commercial.status());
      if (local && path === '/api/commercial/activate' && req.method === 'POST' && commercialRequired) {
        const result = await commercial.activate(await body(req));
        changed();
        return json(res, 200, result);
      }
      if (!commercial.status().active) {
        if (!local || path.startsWith('/api/'))
          return json(res, 403, { error: 'Ative sua licença POSPDV', code: 'LICENSE_REQUIRED' });
        if (path === '/' || (path.endsWith('.html') && path !== '/login.html')) {
          res.writeHead(302, { Location: '/login.html' });
          return res.end();
        }
      }
      if (local && commercialRequired && req.method === 'POST' && path === '/api/commercial/recovery/request')
        return json(res, 200, await commercial.requestRecovery(await body(req)));
      if (
        local &&
        commercialRequired &&
        req.method === 'POST' &&
        path === '/api/commercial/recovery/verify'
      ) {
        const p = await body(req);
        if (typeof p.password !== 'string' || p.password.length < 10 || p.password.length > 128)
          throw new RuleError('Senha deve ter 10–128 caracteres');
        const u = store.read().users.find((x) => x.active && x.role === 'admin' && x.username === p.username);
        if (!u) throw new RuleError('Informe o usuário administrador existente');
        await commercial.verifyRecovery(p);
        recoveryBackup();
        store.command('user.password', { id: u.id, password: p.password });
        sessions.clear();
        lanSessions.clear();
        terminalSessions.clear();
        changed();
        return json(res, 200, { recovered: true });
      }
      if (path === '/cardapio' && req.method === 'GET') {
        const s = store.read();
        if (!(local || secure) || s.settings.publicMenu !== true || !commercial.status().active)
          return json(res, 404, { error: 'Cardápio indisponível' });
        const tableId = url.searchParams.get('mesa');
        if (tableId && !s.tables.some((t) => t.id === tableId))
          return json(res, 404, { error: 'Mesa inexistente' });
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
        return res.end(publicMenu(s, tableId));
      }
      if (path === '/api/pairing/redeem' && req.method === 'POST' && secure) {
        const p = await body(req, 4096);
        const token = pairings.consume(p.code, p.role, verifyDevice);
        if (!token) return json(res, 403, { error: 'Link inválido, utilizado ou expirado' });
        return json(res, 200, { token });
      }
      if (path.startsWith('/api/waiter/') || path.startsWith('/api/kitchen/')) {
        const role = path.startsWith('/api/kitchen/') ? 'kitchen' : 'waiter',
          raw = req.headers.authorization || '',
          token = raw.startsWith('Bearer ') ? raw.slice(7) : '',
          device = verifyDevice(token, role),
          legacy = role === 'waiter' && !secure && local ? authenticate(tokens, raw) : null;
        if (!device && !legacy) return json(res, 401, { error: 'Credencial inválida' });
        if (path === '/api/' + role + '/state' && req.method === 'GET')
          return json(res, 200, { ...deviceState(store.read(), role), actor: device?.name || legacy });
        if (path === '/api/' + role + '/command' && req.method === 'POST') {
          const p = await body(req);
          if (!validCommand(p)) return json(res, 400, { error: 'Comando inválido' });
          const result = store.command(p.action, p.data, (s, a, d) =>
            device ? deviceCommand(s, a, d, authenticateDevice(s, token)) : waiterCommand(s, a, d, legacy),
          );
          changed();
          return json(res, 200, { id: result.id, number: result.number });
        }
        return json(res, 404, { error: 'Não encontrado' });
      }
      if (cashLan && path.startsWith('/api/auth/')) {
        if (path === '/api/auth/status' && req.method === 'GET') {
          const u = lanCashier(req);
          return json(res, 200, {
            required: true,
            setup: false,
            remote: true,
            user: u ? { id: u.id, name: u.name, role: u.role } : null,
          });
        }
        if (path === '/api/auth/logout' && req.method === 'POST') {
          lanSessions.logout(req, res);
          return json(res, 200, { ok: true });
        }
        if (path === '/api/auth/login' && req.method === 'POST') {
          attempts = attempts.filter((at) => Date.now() - at < 60000);
          if (attempts.length >= 12) return json(res, 429, { error: 'Muitas tentativas; aguarde um minuto' });
          attempts.push(Date.now());
          const p = await body(req, 4096);
          const u = verifyPassword(store.read(), p.username, p.password);
          if (!u || u.role !== 'cashier')
            return json(res, 401, { error: 'Login de caixa ou senha inválidos' });
          lanSessions.issue(res, u);
          return json(res, 200, { role: 'cashier' });
        }
        return json(res, 403, { error: 'Operação indisponível em terminal remoto' });
      }
      if (local && path.startsWith('/api/auth/')) {
        if (path === '/api/auth/status' && req.method === 'GET') {
          const u = localAuth ? auth.get(req) : { name: 'Administrador local', role: 'admin' };
          return json(res, 200, {
            required: localAuth,
            setup: localAuth && !store.read().users.length,
            ...(terminal ? { terminal: true } : {}),
            user: u
              ? { id: u.id, name: u.name, role: u.role, catalogAllowed: u.catalogAllowed === true }
              : null,
            business: u ? store.read().settings?.business || {} : {},
          });
        }
        if (!localAuth) return json(res, 403, { error: 'Autenticação local desativada nesta execução' });
        if (path === '/api/auth/logout' && req.method === 'POST') {
          auth.logout(req, res);
          return json(res, 200, { ok: true });
        }
        if (path === '/api/auth/login' && req.method === 'POST') {
          attempts = attempts.filter((at) => Date.now() - at < 60000);
          if (attempts.length >= 12) return json(res, 429, { error: 'Muitas tentativas; aguarde um minuto' });
          attempts.push(Date.now());
          const p = await body(req),
            u = verifyPassword(store.read(), p.username, p.password);
          if (!u) return json(res, 401, { error: 'Login ou senha inválidos' });
          auth.issue(res, u);
          return json(res, 200, { role: u.role });
        }
        if (path === '/api/auth/recovery-local' && req.method === 'POST') {
          attempts = attempts.filter((at) => Date.now() - at < 60000);
          if (attempts.length >= 12) return json(res, 429, { error: 'Muitas tentativas; aguarde um minuto' });
          attempts.push(Date.now());
          const p = await body(req, 4096);
          verifyRecoveryCode(store.read(), p);
          recoveryBackup();
          const result = store.command('user.recoverLocal', p, (s, _a, d) => recoverLocal(s, d, Date.now()));
          sessions.clear();
          lanSessions.clear();
          terminalSessions.clear();
          changed();
          return json(res, 200, result);
        }
        if (path === '/api/auth/setup' && req.method === 'POST') {
          if (store.read().users.length) return json(res, 409, { error: 'Administrador já configurado' });
          const p = await body(req),
            u = store.command('user.create', { ...p, role: 'admin' }, (s, a, d) => {
              if (s.users.length) throw new RuleError('Administrador já configurado');
              return executeCommand(s, a, d);
            });
          sessions.issue(res, u);
          changed();
          return json(res, 200, { role: 'admin' });
        }
        return json(res, 404, { error: 'Não encontrado' });
      }
      if (
        !local &&
        !remoteFiles.has(path) &&
        !(
          cashLan &&
          (cashLanPages.has(path) ||
            cashLanAssets.has(path) ||
            cashLanApi.has(path) ||
            path.startsWith('/foto/'))
        )
      )
        return json(res, 403, { error: 'Área administrativa disponível apenas no caixa local' });
      const user = local
        ? localAuth
          ? auth.get(req)
          : { name: 'Administrador local', role: 'admin' }
        : cashLan
          ? lanCashier(req)
          : null;
      if (cashLan && cashLanApi.has(path) && !user)
        return json(res, 401, { error: 'Entre com uma conta de caixa' });
      if (cashLan && cashLanPages.has(path) && path !== '/login.html' && !user) {
        res.writeHead(302, { Location: '/login.html' });
        return res.end();
      }
      if (local && localAuth && !user) {
        if (path.startsWith('/api/')) return json(res, 401, { error: 'Entre no POSPDV' });
        if (path === '/' || (path.endsWith('.html') && path !== '/login.html')) {
          res.writeHead(302, { Location: '/login.html' });
          return res.end();
        }
      }
      const notice = /^\/api\/announcements(?:\/([a-z]+))?$/.exec(path);
      if (notice) {
        if (!local) return json(res, 403, { error: 'Avisos disponíveis apenas no caixa local' });
        return await announcementsApi(req, res, notice[1], user);
      }
      if (path.startsWith('/api/station')) {
        if (!local) return json(res, 403, { error: 'Disponível no computador da balança' });
        if (path === '/api/station/ticket' && req.method === 'GET')
          return json(res, 200, stationTicket(user, url.searchParams.get('id') || ''));
        req.pospdvUser = user;
        return await station(req, path, {
          admin: user?.role === 'admin',
          read: body,
          reply: (status, value) => json(res, status, value),
        });
      }
      if ((local || cashLan) && ['cashier', 'manager'].includes(user?.role)) {
        if (
          (path === '/' || path.endsWith('.html')) &&
          !cashierPages.has(path) &&
          !(user.role === 'manager' && path === '/relatorios.html') &&
          !(path === '/catalogo.html' && allowedGroup(user, 'catalog'))
        ) {
          res.writeHead(302, { Location: '/index.html' });
          return res.end();
        }
        if (
          path.startsWith('/api/') &&
          !(
            user.role === 'manager' && ['/api/report', '/api/report.pdf', '/api/report.xlsx'].includes(path)
          ) &&
          ![
            '/api/state',
            '/api/products',
            '/api/products/movements',
            '/api/orders',
            '/api/command',
            '/api/hardware',
            '/api/hardware/weight',
            '/api/hardware/drawer',
            '/api/hardware/print',
            '/api/hardware/label',
            '/api/hardware/scale/status',
            '/api/hardware/jobs',
            '/api/hardware/receipt',
          ].includes(path)
        )
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
      }
      if (path.startsWith('/api/spreadsheets/')) {
        if (!local || user?.role !== 'admin')
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        if (path === '/api/spreadsheets/export' && req.method === 'GET') {
          const result = await exportSheet(store.read(), {
            type: url.searchParams.get('type'),
            format: url.searchParams.get('format') || 'xlsx',
            template: url.searchParams.get('template') === '1',
          });
          return download(res, result.buffer, result.mime, result.filename);
        }
        if (req.method === 'POST') {
          const p = await body(req, 8 * 1024 * 1024);
          if (path === '/api/spreadsheets/inspect') {
            const sheet = await readSheet(p);
            return json(res, 200, { ...sheet, ...describeSheet(p.type, sheet.headers) });
          }
          if (path === '/api/spreadsheets/preview') {
            const { errors, plan, summary, token } = previewSheet(store.read(), p);
            return json(res, 200, {
              errors,
              summary,
              token,
              rows: plan.slice(0, 100).map(({ line, name, action }) => ({ line, name, action })),
            });
          }
          if (path === '/api/spreadsheets/commit') {
            const result = store.command('spreadsheet.import', p, (s, _a, data) =>
              applySheet(s, data, user.name),
            );
            changed();
            return json(res, 200, { result });
          }
        }
        return json(res, 404, { error: 'Operação de planilha não encontrada' });
      }
      if (path === '/api/pairing/create' && req.method === 'POST' && local && user?.role === 'admin') {
        const p = await body(req, 4096);
        const device = authenticateDevice(store.read(), p.token);
        if (!device || !remote?.listening || !publicLan(dir).addresses.includes(p.address))
          throw new RuleError('Ative a rede HTTPS e selecione um endereço local válido');
        const code = pairings.issue(p.token, device.role);
        const page = device.role === 'waiter' ? 'garcom.html' : 'cozinha-remota.html';
        return json(res, 200, {
          url: 'https://' + p.address + ':' + remote.address().port + '/' + page + '#pair=' + code,
          expiresIn: 300,
        });
      }
      if (path === '/api/state' && req.method === 'GET') {
        const s = store.read(),
          view =
            user?.role !== 'admin'
              ? cashierState(s, user)
              : { ...adminView(s), devices: publicDevices(s), users: publicUsers(s) };
        const compact = url.searchParams.get('view') === 'pos';
        const totals = store.shiftTotals(shiftsToSum(user?.role === 'cashier' ? view.shifts : s.shifts));
        const stateView = compact ? (({ products, ...rest }) => rest)(view) : view;
        return json(res, 200, {
          ...stateView,
          currentShiftId: openCashFor(s, terminalFor(s, user))?.id || null,
          multiCash: s.settings?.multiCash === true,
          ...(user.role !== 'cashier'
            ? {
                allShiftSummaries: shiftSummaries(s, s.shifts, totals).map((summary) => ({
                  ...summary,
                  terminalId: s.shifts.find((sh) => sh.id === summary.id)?.terminalId || 'legacy',
                  operator: s.shifts.find((sh) => sh.id === summary.id)?.openedBy || '',
                  closed: s.shifts.find((sh) => sh.id === summary.id)?.closedAt != null,
                })),
              }
            : {}),
          actor: {
            id: user.id || null,
            name: user.name,
            role: user.role,
            catalogAllowed: allowedGroup(user, 'catalog'),
            permissions: user.permissions ?? null,
          },
          board: board(s),
          costs:
            user.role === 'admin'
              ? Object.fromEntries(s.products.map((p) => [p.code, estimateCost(s, p.code)]))
              : {},
          shiftSummaries: shiftSummaries(s, view.shifts, totals).map((summary) =>
            user.role === 'cashier' &&
            view.shifts.some((sh) => sh.id === summary.id && sh.blind && sh.closedAt == null)
              ? { id: summary.id, blind: true }
              : summary,
          ),
        });
      }
      if (path === '/api/products' && req.method === 'GET') {
        const codes = (url.searchParams.get('codes') || '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);
        return json(res, 200, {
          products: store
            .searchProducts({
              q: url.searchParams.get('q') || '',
              codes,
              limit: Number(url.searchParams.get('limit') || 20),
              active: url.searchParams.get('active') !== '0',
              browse: url.searchParams.get('browse') === '1',
              offset: Number(url.searchParams.get('offset') || 0),
              section: url.searchParams.get('section') || '',
            })
            .map((p) => (user?.role === 'admin' ? p : hideProductCost(p))),
          ...(url.searchParams.get('sections') === '1' ? { sections: store.productSections() } : {}),
        });
      }
      if (path === '/api/products/movements' && req.method === 'GET') {
        if (user.role !== 'admin' && !allowedGroup(user, 'catalog'))
          return json(res, 403, { error: 'Acesso exclusivo de quem edita o cardápio' });
        return json(res, 200, { movements: store.productMovements(url.searchParams.get('code') || '', 50) });
      }
      const photoHash = /^\/foto\/([a-f0-9]{64})$/.exec(path)?.[1];
      if (photoHash && req.method === 'GET') {
        const photo = user && store.photo(photoHash);
        if (!user) return json(res, 401, { error: 'Entre no POSPDV' });
        if (!photo) return json(res, 404, { error: 'Foto não encontrada' });
        res.writeHead(200, {
          'Content-Type': photo.mime,
          'X-Content-Type-Options': 'nosniff',
          // O endereço muda quando a foto muda; pode ficar guardada no navegador.
          'Cache-Control': 'private, max-age=31536000, immutable',
        });
        return res.end(Buffer.from(photo.data));
      }
      if (path === '/api/command' && req.method === 'POST') {
        const p = await body(req, 1024 * 1024);
        if (!validCommand(p)) return json(res, 400, { error: 'Comando inválido' });
        if (
          ['print.claim', 'print.finish', 'print.requeue', 'print.drawer', 'print.manual'].includes(p.action)
        )
          return json(res, 403, { error: 'Utilize a operação de equipamento' });
        if (user.role !== 'admin' && !cashierAllowed(p.action, user))
          return json(res, 403, { error: 'Operação exclusiva do administrador' });
        const approval = p.data && typeof p.data === 'object' ? p.data.approval : undefined;
        if (p.data && typeof p.data === 'object') delete p.data.approval;
        let approvedBy = null;
        if (user.role !== 'admin') {
          const need = approvalNeeded(store.read(), p.action, p.data);
          if (need) {
            if (!approval) return json(res, 403, { error: need, approval: true });
            attempts = attempts.filter((at) => Date.now() - at < 60000);
            if (attempts.length >= 12)
              return json(res, 429, { error: 'Muitas tentativas; aguarde um minuto' });
            attempts.push(Date.now());
            const admin = verifyPassword(store.read(), approval.username, approval.password);
            if (!admin || !['admin', 'manager'].includes(admin.role) || admin.id === user.id)
              return json(res, 403, {
                error: 'Aprovação recusada: credencial de administrador inválida',
                approval: true,
              });
            approvedBy = admin.name;
          }
        }
        if (user.role !== 'admin') p.data = dropCostInput(p.action, p.data);
        const result = store.command(p.action, p.data, (s, a, d) => {
          const moved = s.productMovements.length;
          const out = withCashTerminal(s, user, () =>
            executeCommand(s, a, a === 'finance.servicePayout' ? { ...d, actor: user.name } : d),
          );
          s.events.at(-1).actor = user.name;
          for (let i = moved; i < s.productMovements.length; i++) s.productMovements[i].actor = user.name;
          if (approvedBy) {
            s.events.at(-1).approvedBy = approvedBy;
            out.approvedBy = approvedBy;
          }
          if (a === 'cash.open') out.openedBy = user.name;
          if (a === 'cash.close') out.closedBy = user.name;
          if (a === 'cash.move') out.actor = user.name;
          if (a === 'order.pay' && s.events.at(-1).action === 'order.pay') out.paidBy = user.name;
          return out;
        });
        if (p.action === 'settings.multiCash') lanSessions.clear();
        changed();
        return json(res, 200, { result: user.role === 'admin' ? result : hideCosts(result) });
      }
      // Busca global e paginada de comandas direto no banco (índices), sem baixar o histórico.
      if (path === '/api/admin/audit' && req.method === 'GET' && local && user?.role === 'admin') {
        const all = store.read().events;
        const before = Number(url.searchParams.get('before') || all.length);
        if (!Number.isSafeInteger(before) || before < 0 || before > all.length)
          throw new RuleError('Página inválida');
        const term = (url.searchParams.get('q') || '').toLowerCase().slice(0, 100);
        const rows = [];
        let i = before - 1;
        for (; i >= 0 && rows.length < 100; i--) {
          const e = all[i];
          if (
            !term ||
            [e.action, e.actor, e.entity, e.approvedBy].some((v) =>
              String(v || '')
                .toLowerCase()
                .includes(term),
            )
          )
            rows.push({
              index: i,
              action: e.action,
              at: e.at,
              entity: e.entity,
              actor: e.actor,
              approvedBy: e.approvedBy,
            });
        }
        return json(res, 200, { rows, next: i >= 0 ? i + 1 : null });
      }
      if (path === '/api/admin/diagnostics' && req.method === 'GET' && local && user?.role === 'admin') {
        const s = store.read();
        return json(res, 200, {
          database: 'SQLite',
          orders: store.orderCount(),
          products: s.products.length,
          customers: s.customers.length,
          activeUsers: s.users.filter((u) => u.active).length,
          openShift: s.shifts.some((x) => x.closedAt == null),
          pendingPrint: s.printJobs.filter((j) => ['pending', 'uncertain', 'sending'].includes(j.status))
            .length,
          lan: !!remote?.listening,
          node: process.version,
          platform: process.platform,
          memoryMiB: Math.round(process.memoryUsage().rss / 1048576),
          backupEnabled: s.settings.autoBackup !== false,
          at: Date.now(),
        });
      }
      // Lucro do fiado: contas em aberto de todos os clientes e o extrato completo do cliente pedido.
      if (path === '/api/credit/profit' && req.method === 'GET') {
        if (!local || user?.role !== 'admin')
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        const customer = url.searchParams.get('customer');
        const accounts = {};
        for (const a of store.read().accounts) {
          if (a.category !== 'sale_credit' || a.cancelled) continue;
          const open = a.settlements.reduce((n, x) => n - x.amount, a.amount) > 0;
          if (!open && a.customerId !== customer) continue;
          const order = store.getOrder(a.orderId);
          if (order) accounts[a.id] = creditProfit(order, a);
        }
        return json(res, 200, { accounts });
      }
      if (path === '/api/shift/profit' && req.method === 'GET') {
        if (!local || user?.role !== 'admin')
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        const sales = store.shiftOrders(url.searchParams.get('id') || '').map((o) => saleProfit(o));
        const known = sales.filter((x) => x.known);
        return json(res, 200, {
          sales: sales.length,
          withoutCost: sales.length - known.length,
          profit: known.reduce((n, x) => n + x.profit, 0),
        });
      }
      if (path === '/api/customer/history' && req.method === 'GET' && local && user?.role === 'admin') {
        const id = url.searchParams.get('id');
        if (!store.read().customers.some((c) => c.id === id))
          return json(res, 404, { error: 'Cliente inexistente' });
        const before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
        if (!Number.isSafeInteger(before) || before < 1) throw new RuleError('Página inválida');
        const rows = store.customerOrders(id, before, 51);
        return json(res, 200, {
          orders: customerHistory(rows.slice(0, 50)),
          next: rows.length > 50 ? rows[49].number : null,
        });
      }
      if (path === '/api/orders' && req.method === 'GET') {
        const num = (k) => {
          const v = url.searchParams.get(k);
          return v != null && /^\d{1,9}$/.test(v) ? Number(v) : null;
        };
        const s = store.read();
        const sh = openCashFor(s, terminalFor(s, user));
        const r = store.searchOrders({
          q: url.searchParams.get('q') || '',
          status: url.searchParams.get('status') || 'all',
          limit: num('limit') ?? 30,
          before: num('before'),
          // Caixa enxerga só pedidos abertos e os do turno atual, como em /api/state.
          shiftId: user?.role !== 'admin' ? (sh?.id ?? '') : null,
        });
        const tables = new Map(s.tables.map((t) => [t.id, t.name]));
        const strip = user?.role !== 'admin' ? hideCosts : (o) => o;
        return json(res, 200, {
          orders: r.orders.map((o) => ({
            ...strip(o),
            tableName: o.table ? tables.get(o.table) || null : null,
          })),
          next: r.next,
        });
      }
      if (path === '/api/service/receipt.pdf' && req.method === 'GET') {
        if (!local || user?.role !== 'admin')
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        const s = store.read();
        const p = servicePayouts(s.accounts).find((x) => x.id === url.searchParams.get('id'));
        if (!p) return json(res, 404, { error: 'Repasse não encontrado' });
        return download(
          res,
          await serviceReceipt(p, s.settings.business),
          'application/pdf',
          'repasse-' + p.id + '.pdf',
        );
      }
      if (path === '/api/report' && req.method === 'GET')
        return json(res, 200, { ...reportFor(store.read(), url), canEditCosts: user?.role === 'admin' });
      if (path === '/api/report.pdf' && req.method === 'GET')
        return download(
          res,
          await pdf(reportFor(store.read(), url), selectedSections(url.searchParams.get('sections'))),
          'application/pdf',
          'POSPDV-relatorio.pdf',
        );
      if (path === '/api/report.xlsx' && req.method === 'GET')
        return download(
          res,
          await spreadsheet(reportFor(store.read(), url), selectedSections(url.searchParams.get('sections'))),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'POSPDV-relatorio.xlsx',
        );
      if (path === '/api/backup/status' && req.method === 'GET')
        return json(res, 200, backupStatus(dir, store.read().settings));
      if (path === '/api/backup/automatic' && req.method === 'GET')
        return json(res, 200, backupStatus(dir, store.read().settings));
      if (path === '/api/backup/automatic' && req.method === 'POST') {
        automaticBackup(store, dir, new Date(), true);
        return json(res, 200, backupStatus(dir, store.read().settings));
      }
      if (path === '/api/backup/automatic/file' && req.method === 'GET') {
        const name = url.searchParams.get('name') || '';
        const status = backupStatus(dir);
        if (status.nativeFiles.includes(name))
          return download(res, readFileSync(join(dir, 'backups', name)), 'application/octet-stream', name);
        if (!status.files.includes(name)) return json(res, 404, { error: 'Backup não encontrado' });
        return download(res, readFileSync(join(dir, 'backups', name), 'utf8'), 'application/json', name);
      }
      if (path === '/api/backup' && req.method === 'GET') {
        const data = JSON.stringify(store.exportBackup());
        if (Buffer.byteLength(data) > BACKUP_LIMIT)
          throw new RuleError('Backup excede o limite de restauração');
        return download(res, data, 'application/json', 'POSPDV-backup.json');
      }
      if (path === '/api/restore/native' && req.method === 'POST') {
        if (!local || user?.role !== 'admin')
          return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        const p = await body(req, 4096);
        const files = backupStatus(dir).nativeFiles;
        if (!files.includes(p.name)) throw new RuleError('Cópia SQLite não encontrada');
        let value;
        try {
          value = readNativeSnapshot(join(dir, 'backups', p.name));
        } catch (e) {
          throw new RuleError(sqliteErrorMessage(e) || 'Cópia SQLite inválida ou incompatível: ' + e.message);
        }
        if (p.preview === true)
          return json(res, 200, {
            checksum: value.checksum,
            products: value.state.products.length,
            orders: value.state.orders.length,
            accounts: value.state.accounts.length,
          });
        if (p.confirm !== 'RESTAURAR' || p.checksum !== value.checksum)
          throw new RuleError('Confira novamente a cópia antes de restaurar');
        if (store.read().shifts.some((sh) => sh.closedAt == null))
          throw new RuleError('Feche todos os caixas antes de restaurar');
        if (worker?.busy()) throw new RuleError('Aguarde o fim da impressão');
        const result = store.restoreBackup(value);
        pairings.clear();
        sessions.clear();
        lanSessions.clear();
        terminalSessions.clear();
        changed();
        return json(res, 200, { restored: true, recovery: result.recovery });
      }
      if (path === '/api/restore' && req.method === 'POST') {
        const p = await body(req, BACKUP_LIMIT + 1024);
        if (p.confirm !== 'RESTAURAR') throw new RuleError('Confirmação obrigatória');
        if (worker?.busy()) throw new RuleError('Aguarde o fim do trabalho de impressão antes de restaurar');
        const result = store.restoreBackup(p.backup);
        pairings.clear();
        sessions.clear();
        lanSessions.clear();
        terminalSessions.clear();
        changed();
        return json(res, 200, { restored: true, recovery: result.recovery });
      }
      if (path.startsWith('/api/terminals')) {
        if (user?.role !== 'admin') return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        if (path === '/api/terminals' && req.method === 'GET')
          return json(res, 200, { terminals: terminals.list(), pending: terminals.pending() });
        if (path === '/api/terminals/code' && req.method === 'POST') {
          await body(req);
          await listenTerminals();
          return json(res, 200, await terminals.issue());
        }
        if (path === '/api/terminals/remove' && req.method === 'POST') {
          await terminals.remove((await body(req)).id);
          changed();
          return json(res, 200, { terminals: terminals.list() });
        }
        return json(res, 404, { error: 'Não encontrado' });
      }
      if (path === '/api/lan' && req.method === 'GET')
        return json(res, 200, { ...publicLan(dir), running: !!remote?.listening });
      if (path === '/api/lan' && req.method === 'POST') {
        try {
          return json(res, 200, { ...saveLan(dir, await body(req)), restartRequired: true });
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/lan/certificate' && req.method === 'GET') {
        const c = lanConfig(dir);
        if (!c.cert) return json(res, 404, { error: 'Certificado não gerado' });
        return download(res, c.ca || c.cert, 'application/x-pem-file', 'POSPDV-local.crt');
      }
      if (path === '/api/hardware' && req.method === 'GET') {
        const s = settings(),
          printers = store
            .read()
            .printers.filter((p) => user.role === 'admin' || (p.active && p.purpose === 'receipt'));
        return json(res, 200, {
          ...s,
          printers,
          printer: printers.some((p) => p.active),
          scale: !!s.scalePort,
          drawer:
            local &&
            printers.some((p) => p.active && p.drawer) &&
            (user.role === 'admin' ||
              (s.drawerCashier === true && store.read().shifts.some((x) => x.closedAt == null))),
          scaleStatus: scaleManager.status(),
        });
      }
      if (['/api/hardware/toledo', '/api/hardware/urano'].includes(path) && req.method === 'GET') {
        try {
          const brand = path.split('/').at(-1);
          return download(
            res,
            scaleExport(store.read().products, brand),
            'text/plain; charset=utf-8',
            brand === 'toledo' ? 'ITENSMGV.TXT' : 'PRODUTOS.TXT',
          );
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/ports' && req.method === 'GET') {
        try {
          return json(res, 200, { ports: await listPorts() });
        } catch (e) {
          return json(res, 422, { error: 'Serial: ' + e.message });
        }
      }
      if (path === '/api/hardware/queues' && req.method === 'GET') {
        try {
          return json(res, 200, { queues: await windowsPrinters() });
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/scale/status' && req.method === 'GET')
        return json(res, 200, scaleManager.status());
      if (path === '/api/hardware/scale/connect' && req.method === 'POST') {
        await body(req);
        try {
          return json(res, 200, await scaleManager.connect(scaleConfig()));
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/scale/disconnect' && req.method === 'POST') {
        await body(req);
        try {
          return json(res, 200, await scaleManager.disconnect());
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/weight' && req.method === 'POST') {
        await body(req);
        try {
          return json(res, 200, await scaleManager.capture(scaleConfig()));
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/label' && req.method === 'POST') {
        const p = await body(req),
          s = store.read();
        try {
          return json(res, 200, resolveWeightedLabel(s.products, p.code, s.settings.labelMode || 'weight'));
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/jobs' && req.method === 'GET') {
        const s = store.read(),
          ids = new Set(cashierState(s, user).orders.map((o) => o.id));
        return json(res, 200, {
          jobs: s.printJobs
            .filter((j) => user.role === 'admin' || (j.printer.purpose === 'receipt' && ids.has(j.orderId)))
            .slice(-200)
            .reverse()
            .map(({ text, printer, ...j }) => ({
              ...j,
              printerName: printer.name,
              purpose: printer.purpose,
            })),
        });
      }
      if (path === '/api/hardware/scale/detect' && req.method === 'POST') {
        if (user.role !== 'admin') return json(res, 403, { error: 'Acesso exclusivo do administrador' });
        await body(req);
        try {
          await scaleManager.disconnect();
          const used = store
            .read()
            .printers.filter((p) => p.active && p.transport === 'serial')
            .map((p) => p.path);
          const ports = await listPorts();
          const free = ports.filter((p) => !used.includes(p.path)).length;
          return json(res, 200, { ports: free, ...(await detectScale({ ports, skip: used })) });
        } catch (e) {
          return json(res, 422, { error: e.message });
        }
      }
      if (path === '/api/hardware/receipt' && req.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        const s = store.read();
        const o =
          user.role === 'admin' ? store.getOrder(id) : cashierState(s, user).orders.find((x) => x.id === id);
        if (!o) return json(res, 404, { error: 'Comanda não encontrada' });
        const paper = url.searchParams.get('paper') === '58mm' ? '58mm' : '80mm';
        return json(res, 200, { text: receiptFor(s, o, paper), paper });
      }
      if (path === '/api/hardware/drawer' && req.method === 'POST') {
        const p = await body(req),
          s = store.read();
        if (user.role !== 'admin' && (!s.settings.drawerCashier || !s.shifts.some((x) => x.closedAt == null)))
          return json(res, 403, { error: 'Abertura manual da gaveta não autorizada' });
        const printer =
          s.printers.find((x) => x.id === p.printerId && x.active && x.drawer) ||
          (!p.printerId ? s.printers.find((x) => x.active && x.drawer) : null);
        if (!printer) throw new RuleError('Configure uma gaveta no perfil da impressora');
        const result = store.command('print.drawer', { printerId: printer.id, actor: user.name });
        changed();
        return json(res, 200, { queued: true, id: result.id });
      }
      if (path === '/api/hardware/print' && req.method === 'POST') {
        const p = await body(req);
        // Pedido antigo (fora da memória) volta temporariamente para permitir a reimpressão.
        if (user.role === 'admin' && typeof p?.id === 'string') store.hydrate(p.id);
        const s = store.read(),
          o = s.orders.find((o) => o.id === p?.id);
        if (!o || (user.role !== 'admin' && !cashierState(s, user).orders.some((x) => x.id === o.id)))
          return json(res, 404, { error: 'Comanda não encontrada' });
        if (user.role !== 'admin' && p.reprint && s.settings.reprintCashier !== true)
          return json(res, 403, {
            error: 'A 2ª via exige administrador. Ele pode liberar para o caixa em Equipamentos.',
          });
        const printer =
          s.printers.find((x) => x.id === p.printerId && x.active && x.purpose === 'receipt') ||
          (!p.printerId ? s.printers.find((x) => x.active && x.purpose === 'receipt') : null);
        if (!printer)
          throw new RuleError('Nenhuma impressora de caixa foi encontrada. Verifique Equipamentos.');
        const result = store.command('print.manual', {
          orderId: o.id,
          printerId: printer.id,
          reprint: p.reprint === true,
          reason: p.reason,
        });
        changed();
        return json(res, 200, { queued: true, id: result.id, status: result.status });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método inválido' });
      const file = resolve(root, '.' + decodeURIComponent(path === '/' ? '/index.html' : path));
      if (!file.startsWith(resolve(root) + sep) || !mime[extname(file)])
        return json(res, 404, { error: 'Não encontrado' });
      let stat;
      try {
        stat = statSync(file);
      } catch {
        return json(res, 404, { error: 'Não encontrado' });
      }
      if (!stat.isFile()) return json(res, 404, { error: 'Não encontrado' });
      res.writeHead(200, {
        'Content-Type': mime[extname(file)],
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
      });
      if (req.method === 'HEAD') return res.end();
      createReadStream(file).pipe(res);
    } catch (e) {
      if (!res.headersSent)
        json(
          res,
          e instanceof RuleError
            ? 422
            : Number.isInteger(e.status) && e.status >= 400 && e.status <= 599
              ? e.status
              : 500,
          {
            error: e instanceof RuleError || e.status ? e.message : sqliteErrorMessage(e) || 'Falha interna',
            ...(e.status && typeof e.code === 'string' ? { code: e.code } : {}),
          },
        );
      else res.end();
      if (!(e instanceof RuleError)) console.error(e);
    }
  };
}
if (commercialRequired) {
  const refresh = async () => {
    await commercial.revalidate();
    await terminals.revalidate();
    if (!commercial.status().active) {
      sessions.clear();
      lanSessions.clear();
      terminalSessions.clear();
      pairings.clear();
    }
    changed();
  };
  void refresh();
  setInterval(refresh, 15 * 60 * 1000).unref();
}
function runAutomaticBackup() {
  try {
    automaticBackup(store, dir);
  } catch (e) {
    console.error('Backup automático:', e.message);
  }
}
if (!testMode) {
  setTimeout(runAutomaticBackup, 10000).unref();
  setInterval(runAutomaticBackup, 3600000).unref();
}
const server = createServer(handler());
let remote = null;
hubs.push(
  createRealtime(server, {
    tokens: commercialRequired ? [] : tokens,
    verifyDevice,
    authorizeAdmin: (req) => commercial.status().active && (!localAuth || !!sessions.get(req)),
    initialRevision: store.revision(),
  }),
);
if (cfg.enabled && cfg.cert && cfg.key) {
  remote = createHttps({ cert: cfg.cert, key: cfg.key, minVersion: 'TLSv1.2' }, handler(true));
  hubs.push(
    createRealtime(remote, {
      verifyDevice,
      lan: true,
      secure: true,
      authorizeCashier: (req) => !!lanCashier(req),
      allowAddress: privateAddress,
      initialRevision: store.revision(),
    }),
  );
  remote.on('error', (e) => console.error('LAN TLS:', e.message));
  remote.listen(cfg.port, '0.0.0.0');
}
// Porta própria para os computadores adicionais; abre ao gerar o primeiro código ou se já houver algum.
let terminalServer = null;
function listenTerminals() {
  if (terminalServer) return terminalServer;
  const port = Number((testMode && process.env.POSPDV_TERMINAL_PORT) || TERMINAL_PORT);
  const current = new Promise((resolve, reject) => {
    const server = createHttps({ ...terminals.credentials(), minVersion: 'TLSv1.2' }, handler(true, true));
    server.once('error', (e) => {
      if (terminalServer === current) terminalServer = null;
      reject(
        Object.assign(
          Error(
            e.code === 'EADDRINUSE'
              ? 'Outro programa está usando a porta ' + port + ' deste computador. Feche-o e tente de novo.'
              : 'Não foi possível abrir a rede: ' + e.message,
          ),
          { status: 422 },
        ),
      );
    });
    server.listen(port, '0.0.0.0', () => {
      hubs.push(
        createRealtime(server, {
          secure: true,
          terminal: true,
          verifyDevice,
          lan: true,
          authorizeAdmin: (req) =>
            commercial.status().active && !!terminals.authenticate(req) && !!terminalSessions.get(req),
          allowAddress: privateAddress,
          initialRevision: store.revision(),
        }),
      );
      resolve(server);
    });
  });
  terminalServer = current;
  return current;
}
if (terminals.configured()) listenTerminals().catch((e) => console.error('Segundo computador:', e.message));
worker = queueWorker(store, notify, { canSend: () => commercial.status().active });
async function autoConfigurePrinter() {
  if (process.platform !== 'win32' || store.read().printers.some((p) => p.active && p.purpose === 'receipt'))
    return;
  try {
    // Impressoras virtuais (PDF, XPS, fax) não contam: sobrando uma, é a do caixa.
    const queues = (await windowsPrinters()).filter(
      (q) => !/pdf|xps|onenote|fax|anydesk|teamviewer/i.test(q),
    );
    if (queues.length !== 1) return;
    store.command('printer.save', {
      name: queues[0],
      transport: 'windows',
      queue: queues[0],
      paper: '80mm',
      purpose: 'receipt',
      auto: true,
      active: true,
    });
    console.log('[POSPDV] Impressora Windows detectada automaticamente: ' + queues[0]);
  } catch (e) {
    console.warn('[POSPDV] Não foi possível detectar a impressora automaticamente:', e.message);
  }
}
autoConfigurePrinter()
  .catch((e) => console.warn('[POSPDV] Detecção automática de impressora:', e.message))
  .finally(() => worker.kick().catch((e) => console.error('Fila:', e.message)));
server.listen(Number(process.env.PORT || 3210), '127.0.0.1', () =>
  console.log('POSPDV: http://127.0.0.1:' + server.address().port),
);
function shutdown() {
  worker?.stop();
  scaleManager.disconnect().catch(() => {});
  hubs.forEach((h) => h.close());
  remote?.close();
  terminalServer?.then((s) => (s.close(), s.closeAllConnections())).catch(() => {});
  server.close(() => {
    store.close();
    process.exit(0);
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
