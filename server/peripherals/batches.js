// FEFO adapted to POSPDV's ingredient millesimal ledger; Nexus product batches are not copied into ingredient balances.
import { randomUUID } from 'node:crypto';
import { availableAt, MAIN } from '../stock-logistics.js';
import { RuleError } from '../domain.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const validDate = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !isNaN(Date.parse(v)) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
export const today = (now) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
const ordered = (s, code) =>
  s.batches
    .filter((b) => b.code === code && b.qty > 0)
    .sort((a, b) => a.expires.localeCompare(b.expires) || a.receivedAt - b.receivedAt);
export function planBatches(s, code, qty, now, allowExpired = false) {
  const ing = s.ingredients.find((i) => i.code === code),
    batches = ordered(s, code);
  const untracked = availableAt(s, MAIN, code, null);
  check(untracked >= 0, 'Saldo de lotes inconsistente');
  let left = qty;
  const allocations = [];
  for (const b of batches.filter((b) => allowExpired || b.expires >= today(now))) {
    const take = Math.min(left, availableAt(s, MAIN, code, b.id));
    if (take > 0) {
      allocations.push({ id: b.id, lot: b.lot, qty: take, cost: b.cost });
      left -= take;
    }
    if (!left) break;
  }
  if (left) {
    const take = Math.min(left, untracked);
    if (take > 0) {
      allocations.push({ id: null, lot: 'Sem lote', qty: take, cost: ing.cost });
      left -= take;
    }
  }
  check(!left, 'Estoque válido insuficiente: ' + ing.name);
  return allocations;
}
export function applyBatches(s, alloc) {
  for (const a of alloc) if (a.id) s.batches.find((b) => b.id === a.id).qty -= a.qty;
}
export function batchOperation(s, a, p, now, move) {
  if (a === 'batch.receive') {
    const ing = s.ingredients.find((i) => i.code === p.code);
    check(
      ing &&
        typeof p.lot === 'string' &&
        p.lot.trim() &&
        p.lot.length <= 80 &&
        Number.isSafeInteger(p.qty) &&
        p.qty > 0 &&
        Number.isSafeInteger(p.cost) &&
        p.cost >= 0 &&
        validDate(p.manufactured) &&
        validDate(p.expires) &&
        p.manufactured <= today(now) &&
        p.expires >= p.manufactured,
      'Lote inválido',
    );
    check(!s.batches.some((b) => b.code === p.code && b.lot === p.lot), 'Lote já cadastrado');
    move('stock.move', {
      code: p.code,
      kind: 'purchase',
      qty: p.qty,
      cost: p.cost,
      reason: 'Entrada lote ' + p.lot,
    });
    let id, tracking;
    do {
      id = randomUUID();
      tracking = 'L' + id.replaceAll('-', '').slice(0, 12).toUpperCase();
    } while (s.batches.some((b) => b.tracking === tracking));
    const b = {
      id,
      tracking,
      code: p.code,
      lot: p.lot,
      qty: p.qty,
      cost: p.cost,
      manufactured: p.manufactured,
      expires: p.expires,
      receivedAt: now,
    };
    s.batches.push(b);
    return b;
  }
  if (a === 'batch.discard') {
    const b = s.batches.find((x) => x.id === p.id);
    check(
      b &&
        Number.isSafeInteger(p.qty) &&
        p.qty > 0 &&
        p.qty <= availableAt(s, MAIN, b.code, b.id) &&
        typeof p.reason === 'string' &&
        p.reason.trim() &&
        p.reason.length <= 400,
      'Descarte inválido',
    );
    b.qty -= p.qty;
    const i = s.ingredients.find((x) => x.code === b.code);
    i.qty -= p.qty;
    s.movements.push({
      id: randomUUID(),
      code: b.code,
      kind: 'waste',
      delta: -p.qty,
      reason: p.reason,
      at: now,
      balance: i.qty,
      unitCost: b.cost,
      lot: b.lot,
      batchId: b.id,
    });
    return b;
  }
  throw new RuleError('Operação de lote desconhecida');
}
