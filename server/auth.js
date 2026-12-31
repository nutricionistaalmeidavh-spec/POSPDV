import { randomUUID, randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { permissionGroups, validPermissions, allowedGroup } from '../src/permissions.js';
import { RuleError } from './domain.js';
import { openCashFor, terminalFor } from './cash-context.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const norm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const validUser = (v) => /^[a-z0-9._-]{3,40}$/.test(v);
const validPassword = (p) => typeof p === 'string' && p.length >= 10 && p.length <= 128;
function passwordData(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, passwordHash: scryptSync(password, salt, 64).toString('hex') };
}
export function publicUsers(s) {
  return s.users.map(({ salt, passwordHash, recoveryHash, ...u }) => ({
    ...u,
    recoveryConfigured: !!recoveryHash,
  }));
}
export function verifyPassword(s, username, password) {
  if (typeof password !== 'string' || password.length > 128) return null;
  const u = s.users.find((x) => x.username === norm(username) && x.active);
  if (!u) {
    scryptSync(password, '00000000000000000000000000000000', 64);
    return null;
  }
  const expected = Buffer.from(u.passwordHash, 'hex'),
    actual = scryptSync(password, u.salt, 64);
  return expected.length === 64 && timingSafeEqual(expected, actual) ? u : null;
}
const recoveryHashOf = (code) => createHash('sha256').update(code).digest('hex');
export function verifyRecoveryCode(s, p) {
  check(
    typeof p.code === 'string' && /^[a-f0-9]{48}$/i.test(p.code.trim()) && validPassword(p.password),
    'Código ou senha inválidos',
  );
  const u = s.users.find((x) => x.active && x.username === norm(p.username));
  const actual = Buffer.from(recoveryHashOf(p.code.trim().toLowerCase()), 'hex');
  const expected = Buffer.from(u?.recoveryHash || '0'.repeat(64), 'hex');
  check(
    u?.recoveryHash && expected.length === actual.length && timingSafeEqual(expected, actual),
    'Código ou usuário inválido',
  );
  return u;
}
export function recoverLocal(s, p, now) {
  const u = verifyRecoveryCode(s, p);
  Object.assign(u, passwordData(p.password));
  delete u.recoveryHash;
  u.credentialVersion++;
  s.events.push({ action: 'user.recoverLocal', at: now, entity: u.id, actor: u.name });
  return { id: u.id, recovered: true };
}
export function userOperation(s, a, p, now) {
  if (a === 'user.create') {
    const username = norm(p.username);
    check(
      validUser(username) &&
        validPassword(p.password) &&
        ['admin', 'manager', 'cashier'].includes(p.role) &&
        typeof p.name === 'string' &&
        p.name.trim() &&
        p.name.length <= 120,
      'Usuário inválido: login 3–40 caracteres, senha de 10–128 caracteres',
    );
    check(!s.users.some((u) => u.username === username), 'Login já cadastrado');
    const u = {
      id: randomUUID(),
      username,
      name: p.name.trim(),
      role: p.role,
      active: true,
      createdAt: now,
      credentialVersion: 1,
      ...passwordData(p.password),
    };
    s.users.push(u);
    return publicUsers(s).find((x) => x.id === u.id);
  }
  const u = s.users.find((x) => x.id === p.id);
  check(u, 'Usuário não encontrado');
  if (a === 'user.recoveryGenerate') {
    check(u.active, 'Usuário inativo');
    const code = randomBytes(24).toString('hex');
    u.recoveryHash = recoveryHashOf(code);
    return { id: u.id, code };
  } else if (a === 'user.permissions') {
    check(
      ['cashier', 'manager'].includes(u.role) && (p.permissions === null || validPermissions(p.permissions)),
      'Permissões inválidas',
    );
    if (p.permissions === null) delete u.permissions;
    else u.permissions = [...p.permissions];
    u.catalogAllowed = allowedGroup(u, 'catalog');
    // Sessions resolve the current user on every request, so permissions take effect immediately.
  } else if (a === 'user.password') {
    check(validPassword(p.password), 'Senha deve ter 10–128 caracteres');
    Object.assign(u, passwordData(p.password));
    delete u.recoveryHash;
    u.credentialVersion++;
  } else if (a === 'user.catalogPermission') {
    check(
      ['cashier', 'manager'].includes(u.role) && typeof p.allowed === 'boolean',
      'Permissão de catálogo inválida',
    );
    u.catalogAllowed = p.allowed;
    if (Array.isArray(u.permissions))
      u.permissions = [...u.permissions.filter((k) => k !== 'catalog'), ...(p.allowed ? ['catalog'] : [])];
  } else if (a === 'user.disable') {
    check(
      !s.shifts.some((sh) => sh.closedAt == null && sh.operatorId === u.id && sh.terminalId !== 'legacy'),
      'Feche o caixa deste operador antes de desativá-lo',
    );
    check(
      u.role !== 'admin' || s.users.filter((x) => x.active && x.role === 'admin').length > 1,
      'Não é possível revogar o último administrador',
    );
    u.active = false;
    delete u.recoveryHash;
    u.credentialVersion++;
  } else if (a === 'user.enable') {
    u.active = true;
    u.credentialVersion++;
  } else throw new RuleError('Operação de usuário desconhecida');
  return publicUsers(s).find((x) => x.id === u.id);
}
const cashierActions = new Set([
  'order.open',
  'order.add',
  'order.remove',
  'order.undoRemove',
  'order.transferItem',
  'order.customer',
  'order.card',
  'order.discount',
  'order.waiter',
  'order.service',
  'order.send',
  'order.pay',
  'order.cancel',
  'order.requestClose',
  'order.join',
  'scale.order',
  'table.reserve',
  'table.transfer',
  'table.merge',
  'cash.open',
  'cash.move',
  'cash.close',
  'customer.save',
  'customer.addressSave',
  'customer.addressRemove',
  'delivery.create',
  'delivery.details',
  'delivery.advance',
  'delivery.assign',
  'kds.advance',
  'kds.prioritize',
]);
export const cashierAllowed = (a, user) => {
  if (!cashierActions.has(a) && !permissionGroups.catalog.includes(a)) return false;
  const group = Object.entries(permissionGroups).find(([, actions]) => actions.includes(a))?.[0];
  return !!group && allowedGroup(user, group);
};
// Custos e lucro são do administrador: caixa e garçom recebem produtos e comandas sem esses campos.
export const hideProductCost = ({ cost, ...p }) => ({
  ...p,
  groups: (p.groups || []).map((g) => ({ ...g, options: g.options.map(({ cost, ...a }) => a) })),
});
export const hideItemCost = ({ cost, costKnown, costReady, directCost, consumption, recipeKnown, ...i }) => i;
export const hideCosts = (v) =>
  Array.isArray(v?.items)
    ? { ...v, items: v.items.map(hideItemCost) }
    : v && typeof v === 'object' && Array.isArray(v.groups)
      ? hideProductCost(v)
      : v;
// Quem não vê custo também não altera: o cadastro mantém o valor anterior.
export function dropCostInput(action, data) {
  if (action !== 'product.save' || !data || typeof data !== 'object') return data;
  const { cost, ...rest } = data;
  if (Array.isArray(rest.groups))
    rest.groups = rest.groups.map((g) =>
      Array.isArray(g?.options)
        ? {
            ...g,
            options: g.options.map((a) => (a && typeof a === 'object' ? (({ cost, ...x }) => x)(a) : a)),
          }
        : g,
    );
  return rest;
}
export function cashierState(s, user) {
  const sh = openCashFor(s, terminalFor(s, user));
  const orders = s.orders.filter((o) => o.status === 'open' || (sh && o.shiftId === sh.id)).map(hideCosts);
  const ids = new Set(orders.map((o) => o.id));
  return {
    products: s.products.map(hideProductCost),
    recipes: allowedGroup(user, 'catalog')
      ? s.recipes.map((r) => ({ code: r.code, items: r.items.map((i) => ({ code: i.code })) }))
      : [],
    tables: s.tables,
    orders,
    tickets: s.tickets.filter((t) => !['delivered', 'cancelled'].includes(t.status) || ids.has(t.orderId)),
    drivers: s.drivers,
    zones: s.zones,
    customers: s.customers,
    shifts: sh ? [sh] : [],
    cashMoves: sh ? s.cashMoves.filter((m) => m.shiftId === sh.id) : [],
    accounts: [],
    devices: s.devices
      .filter((d) => d.active && d.role === 'waiter')
      .map(({ id, name, role }) => ({ id, name, role, active: true })),
    users: [],
    settings: {
      business: s.settings?.business || {},
      pix: s.settings?.pix || null,
      paymentFees: s.settings?.paymentFees || {},
      creditDay: s.settings?.creditDay || null,
      serviceCreditPayout: s.settings?.serviceCreditPayout || 'received',
    },
  };
}
export function createSessions(store, { secure = false } = {}) {
  const sessions = new Map();
  const lifetime = 12 * 3600000;
  const cookie = (req) =>
    (req.headers.cookie || '')
      .split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith('pos_session='))
      ?.slice(12) || '';
  const get = (req) => {
    const token = cookie(req),
      item = sessions.get(token);
    if (!item) return null;
    const u = store
      .read()
      .users.find((x) => x.id === item.id && x.active && x.credentialVersion === item.version);
    if (!u || Date.now() > item.expires) {
      sessions.delete(token);
      return null;
    }
    return u;
  };
  return {
    get,
    issue(res, u) {
      const now = Date.now();
      for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString('hex');
      sessions.set(token, { id: u.id, version: u.credentialVersion, expires: now + lifetime });
      res.setHeader(
        'Set-Cookie',
        'pos_session=' +
          token +
          '; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200' +
          (secure ? '; Secure' : ''),
      );
    },
    logout(req, res) {
      sessions.delete(cookie(req));
      res.setHeader(
        'Set-Cookie',
        'pos_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + (secure ? '; Secure' : ''),
      );
    },
    clear() {
      sessions.clear();
    },
  };
}

// Ações do caixa que exigem aprovação de um administrador (PIN = login + senha do admin).
export const DEFAULT_CASHIER_DISCOUNT_PCT = 10;
export function approvalNeeded(s, action, data) {
  if (action === 'cash.close' && s.settings.cashCloseApproval === true)
    return 'Fechamento exige aprovação do administrador';
  const o = s.orders.findLast((x) => x.id === data?.id);
  if (!o) return null;
  if (action === 'order.discount') {
    const pct = Number.isFinite(s.settings?.cashierDiscountPct)
      ? s.settings.cashierDiscountPct
      : DEFAULT_CASHIER_DISCOUNT_PCT;
    if (Number.isSafeInteger(data.amount) && data.amount * 100 > o.subtotal * pct)
      return 'Desconto acima de ' + pct + '% exige aprovação do administrador';
  }
  if (action === 'order.transferItem' && o.items.some((i) => i.id === data.itemId && i.sent))
    return 'Transferência de item enviado exige aprovação do administrador';
  if (action === 'order.cancel' && o.items.some((i) => i.sent))
    return 'Pedido já enviado à cozinha: cancelamento exige aprovação do administrador';
  return null;
}
