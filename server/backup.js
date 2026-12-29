import { availableAt, stockAt, MAIN } from './stock-logistics.js';
import { validPermissions } from '../src/permissions.js';
import { createHash } from 'node:crypto';
import { RuleError } from './domain.js';
const arrays = [
  'products',
  'tables',
  'orders',
  'tickets',
  'events',
  'ingredients',
  'recipes',
  'movements',
  'drivers',
  'zones',
  'customers',
  'shifts',
  'cashMoves',
  'accounts',
  'devices',
  'users',
];
const digest = (s) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
const assert = (v, m) => {
  if (!v) throw new RuleError(m);
};
const num = (v) => Number.isSafeInteger(v) && v >= 0;
export function backup(s) {
  return {
    format: 'POSPDV_BACKUP',
    version: 1,
    createdAt: new Date().toISOString(),
    checksum: digest(s),
    state: s,
  };
}
export function validateBackup(b) {
  assert(
    b?.format === 'POSPDV_BACKUP' && b.version === 1 && b.state && b.checksum === digest(b.state),
    'Arquivo ou checksum inválido',
  );
  const s = b.state;
  assert(
    [3, 4, 5].includes(s.version) &&
      num(s.nextOrder) &&
      s.nextOrder >= 1 &&
      arrays.every((k) => Array.isArray(s[k])) &&
      s.settings &&
      typeof s.settings === 'object' &&
      !Array.isArray(s.settings),
    'Estrutura de backup inválida',
  );
  for (const k of arrays)
    assert(
      s[k].every((v) => v && typeof v === 'object' && !Array.isArray(v)),
      'Registro inválido: ' + k,
    );
  const unique = (a, k) =>
    a.every((x) => typeof x[k] === 'string' && x[k].length) && new Set(a.map((x) => x[k])).size === a.length;
  assert(
    unique(s.products, 'code') &&
      unique(s.tables, 'id') &&
      unique(s.orders, 'id') &&
      unique(s.ingredients, 'code') &&
      unique(s.devices, 'id') &&
      unique(s.accounts, 'id') &&
      unique(s.shifts, 'id'),
    'Chaves inválidas ou duplicadas',
  );
  if (s.recipeVersions !== undefined) {
    assert(
      Array.isArray(s.recipeVersions) &&
        s.recipeVersions.every(
          (r) =>
            r &&
            typeof r.code === 'string' &&
            num(r.version) &&
            r.version > 0 &&
            Number.isFinite(r.yield) &&
            r.yield > 0 &&
            Array.isArray(r.items) &&
            r.items.every((l) => typeof l.code === 'string' && num(l.qty) && l.qty > 0),
        ) &&
        new Set(s.recipeVersions.map((r) => r.code + ':' + r.version)).size === s.recipeVersions.length,
      'Histórico de fichas inválido',
    );
  }
  assert(
    s.products.every(
      (p) =>
        !p.variantOf ||
        (p.variantOf !== p.code &&
          typeof p.variantName === 'string' &&
          p.variantName.trim() &&
          s.products.some((x) => x.code === p.variantOf && !x.variantOf)),
    ),
    'Variante de produto inválida',
  );
  assert(
    s.customers.every(
      (c) =>
        c.addresses === undefined ||
        (Array.isArray(c.addresses) &&
          c.addresses.length <= 30 &&
          unique(c.addresses, 'id') &&
          c.addresses.every(
            (a) =>
              typeof a.label === 'string' &&
              a.label.trim() &&
              typeof a.address === 'string' &&
              a.address.trim(),
          )),
    ),
    'Endereços de cliente inválidos',
  );
  for (const key of ['suppliers', 'purchases']) {
    if (s[key] !== undefined)
      assert(Array.isArray(s[key]) && unique(s[key], 'id'), 'Cadastro comercial inválido: ' + key);
  }
  assert(
    (s.purchases || []).every(
      (p) =>
        ['draft', 'partial', 'received', 'cancelled'].includes(p.status) &&
        (s.suppliers || []).some((v) => v.id === p.supplierId) &&
        num(p.total) &&
        Array.isArray(p.lines) &&
        p.lines.length > 0 &&
        p.lines.every((l) => num(l.qty) && l.qty > 0 && num(l.cost) && num(l.total)) &&
        p.lines.reduce((n, l) => n + l.total, 0) === p.total &&
        (p.status !== 'received' || s.accounts.some((a) => a.id === p.accountId && a.purchaseId === p.id)) &&
        (p.receipts === undefined ||
          (Array.isArray(p.receipts) &&
            unique(p.receipts, 'id') &&
            p.receipts.every(
              (r) =>
                Array.isArray(r.lines) &&
                r.lines.every((l) => num(l.qty) && l.qty > 0 && num(l.total)) &&
                r.lines.reduce((n, l) => n + l.total, 0) === r.total &&
                (r.total === 0 ||
                  s.accounts.some(
                    (a) =>
                      a.id === r.accountId &&
                      a.purchaseId === p.id &&
                      a.amount + (a.purchaseReturnOffset || 0) === r.total,
                  )),
            ) &&
            p.lines.every((l) => {
              const qty = p.receipts.reduce(
                (n, r) => n + (r.lines.find((x) => x.code === l.code)?.qty || 0),
                0,
              );
              return qty <= l.qty && (p.status !== 'received' || qty === l.qty);
            }))),
    ),
    'Compras inválidas',
  );
  for (const key of ['stockLocations', 'stockBins', 'stockTransfers', 'stockReservations']) {
    if (s[key] !== undefined)
      assert(Array.isArray(s[key]) && unique(s[key], 'id'), 'Registro logístico inválido: ' + key);
  }
  if (s.stockLocations) {
    assert(
      s.stockLocations.some((x) => x.id === MAIN && x.active),
      'Estoque principal ausente',
    );
    assert(
      (s.stockBins || []).every(
        (b) =>
          num(b.qty) &&
          b.locationId !== MAIN &&
          s.stockLocations.some((l) => l.id === b.locationId) &&
          s.ingredients.some((i) => i.code === b.code) &&
          (b.batchId === null || s.batches.some((l) => l.id === b.batchId && l.code === b.code)),
      ),
      'Saldo por local inválido',
    );
    assert(
      (s.stockReservations || []).every(
        (r) =>
          num(r.qty) &&
          r.qty > 0 &&
          ['active', 'released'].includes(r.status) &&
          s.stockLocations.some((l) => l.id === r.locationId) &&
          s.ingredients.some((i) => i.code === r.code) &&
          (r.batchId === null || s.batches.some((b) => b.id === r.batchId && b.code === r.code)),
      ),
      'Reserva inválida',
    );
    for (const i of s.ingredients) {
      for (const batchId of [null, ...s.batches.filter((b) => b.code === i.code).map((b) => b.id)]) {
        for (const l of s.stockLocations)
          assert(
            stockAt(s, l.id, i.code, batchId) >= 0 && availableAt(s, l.id, i.code, batchId) >= 0,
            'Reserva ou transferência acima do saldo',
          );
      }
    }
  }
  for (const key of ['bankAccounts', 'bankEntries', 'recurringRules', 'costCenters']) {
    if (s[key] !== undefined)
      assert(Array.isArray(s[key]) && unique(s[key], 'id'), 'Cadastro financeiro inválido: ' + key);
  }
  assert(
    (s.bankEntries || []).every(
      (e) =>
        (s.bankAccounts || []).some((b) => b.id === e.bankId) &&
        Number.isSafeInteger(e.amount) &&
        ['pending', 'confirmed', 'matched'].includes(e.status),
    ),
    'Extrato bancário inválido',
  );
  if (s.saleReturns !== undefined)
    assert(
      Array.isArray(s.saleReturns) &&
        unique(s.saleReturns, 'id') &&
        s.saleReturns.every(
          (r) =>
            s.orders.some((o) => o.id === r.orderId && o.status === 'paid') &&
            num(r.amount) &&
            Array.isArray(r.lines) &&
            r.lines.every((l) => num(l.qtyMilli) && l.qtyMilli > 0 && num(l.amount)) &&
            r.lines.reduce((n, l) => n + l.amount, 0) === r.amount &&
            (!r.refundAccountId || s.accounts.some((a) => a.id === r.refundAccountId && a.returnId === r.id)),
        ),
      'Devoluções de venda inválidas',
    );
  assert(
    s.products.every(
      (p) =>
        num(p.price) &&
        (p.cost === undefined || num(p.cost)) &&
        typeof p.name === 'string' &&
        Array.isArray(p.groups) &&
        Array.isArray(p.components),
    ),
    'Produtos inválidos',
  );
  assert(
    s.orders.every(
      (o) =>
        num(o.number) &&
        o.number < s.nextOrder &&
        ['open', 'paid', 'cancelled', 'merged'].includes(o.status) &&
        Array.isArray(o.items) &&
        Array.isArray(o.payments) &&
        num(o.total) &&
        num(o.subtotal) &&
        num(o.discount) &&
        o.items.every(
          (i) =>
            num(i.total) &&
            Number.isFinite(i.qty) &&
            i.qty > 0 &&
            Array.isArray(i.options) &&
            Array.isArray(i.components),
        ),
    ),
    'Comandas inválidas',
  );
  assert(
    s.ingredients.every((i) => num(i.qty) && num(i.cost) && num(i.min)) &&
      s.accounts.every(
        (a) => num(a.amount) && Array.isArray(a.settlements) && a.settlements.every((x) => num(x.amount)),
      ) &&
      new Set(s.shifts.filter((x) => x.closedAt == null).map((x) => x.terminalId || 'legacy')).size ===
        s.shifts.filter((x) => x.closedAt == null).length,
    'Estoque ou financeiro inválido',
  );
  assert(
    s.users.every(
      (u) =>
        ['admin', 'manager', 'cashier'].includes(u.role) &&
        typeof u.username === 'string' &&
        /^[a-f0-9]{128}$/.test(u.passwordHash) &&
        /^[a-f0-9]{32}$/.test(u.salt) &&
        (u.permissions === undefined || validPermissions(u.permissions)) &&
        (u.recoveryHash === undefined || /^[a-f0-9]{64}$/.test(u.recoveryHash)),
    ) &&
      (!s.users.length || s.users.some((u) => u.role === 'admin' && u.active)),
    'Usuários inválidos',
  );
  assert(
    s.devices.every(
      (d) =>
        ['waiter', 'kitchen'].includes(d.role) && typeof d.hash === 'string' && /^[a-f0-9]{64}$/.test(d.hash),
    ),
    'Credenciais inválidas',
  );
  if (s.productMovements !== undefined)
    assert(
      Array.isArray(s.productMovements) &&
        unique(s.productMovements, 'id') &&
        s.productMovements.every((m) => Number.isSafeInteger(m.delta) && num(m.balance)),
      'Movimentações de produto inválidas',
    );
  if (s.version >= 4) {
    assert(
      ['printers', 'printJobs', 'batches'].every((k) => Array.isArray(s[k])),
      'Periféricos inválidos',
    );
    assert(
      unique(s.printers, 'id') &&
        unique(s.printJobs, 'id') &&
        unique(s.printJobs, 'key') &&
        unique(s.batches, 'id'),
      'Identificadores de periféricos inválidos',
    );
    assert(
      s.batches.every(
        (b) =>
          num(b.qty) &&
          num(b.cost) &&
          s.ingredients.some((i) => i.code === b.code) &&
          typeof b.expires === 'string',
      ) &&
        s.ingredients.every(
          (i) => s.batches.filter((b) => b.code === i.code).reduce((n, b) => n + b.qty, 0) <= i.qty,
        ),
      'Saldo de lotes inválido',
    );
    assert(
      s.printJobs.every(
        (j) =>
          ['pending', 'sending', 'sent', 'uncertain', 'failed', 'resolved'].includes(j.status) &&
          j.printer &&
          typeof j.text === 'string',
      ),
      'Fila inválida',
    );
  }
  const next = structuredClone(s);
  next.undoItems = [];
  // A restauração de uma cópia antiga não deve reativar uma chave de uso único já consumida.
  for (const u of next.users) delete u.recoveryHash;
  for (const o of next.orders || []) delete o.lastRemovedId;
  for (const j of next.printJobs || [])
    if (['pending', 'sending'].includes(j.status)) {
      j.status = 'uncertain';
      j.error = 'Restaurado de backup; confira antes de reenviar';
    }
  return next;
}
