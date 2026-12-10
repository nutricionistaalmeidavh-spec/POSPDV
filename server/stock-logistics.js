import { randomUUID } from 'node:crypto';
import { RuleError } from './domain.js';
const check = (v, m) => {
  if (!v) throw new RuleError(m);
};
const idOk = (v) => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const text = (v, max = 120) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const qtyOk = (v) => Number.isSafeInteger(v) && v > 0 && v <= 100000000;
export const MAIN = 'main';
export function stockAt(s, location, code, batchId = null) {
  const i = s.ingredients.find((x) => x.code === code);
  if (!i) return 0;
  const bins = (s.stockBins || []).filter((b) => b.code === code && b.batchId === batchId);
  if (location !== MAIN) return bins.filter((b) => b.locationId === location).reduce((n, b) => n + b.qty, 0);
  const batches = s.batches || [];
  const physical =
    batchId === null
      ? i.qty - batches.filter((b) => b.code === code).reduce((n, b) => n + b.qty, 0)
      : batches.find((b) => b.code === code && b.id === batchId)?.qty || 0;
  return physical - bins.reduce((n, b) => n + b.qty, 0);
}
export function availableAt(s, location, code, batchId = null) {
  return (
    stockAt(s, location, code, batchId) -
    (s.stockReservations || [])
      .filter(
        (r) => r.status === 'active' && r.locationId === location && r.code === code && r.batchId === batchId,
      )
      .reduce((n, r) => n + r.qty, 0)
  );
}
function changeBin(s, locationId, code, batchId, delta) {
  if (locationId === MAIN) return;
  const b = s.stockBins.find((x) => x.locationId === locationId && x.code === code && x.batchId === batchId);
  if (b) b.qty += delta;
  else s.stockBins.push({ id: randomUUID(), locationId, code, batchId, qty: delta });
}
export function stockLogistics(s, a, p, now) {
  const location = (id) => {
    const l = s.stockLocations.find((x) => x.id === id && x.active);
    check(l, 'Local indisponível');
    return l;
  };
  if (a === 'location.save') {
    check(idOk(p.id) && text(p.name), 'Local inválido');
    const old = s.stockLocations.find((x) => x.id === p.id);
    check(
      !s.stockLocations.some((x) => x.id !== p.id && x.name.toLowerCase() === p.name.trim().toLowerCase()),
      'Nome já cadastrado',
    );
    if (p.active === false)
      check(
        !s.stockBins.some((b) => b.locationId === p.id && b.qty > 0) &&
          !s.stockReservations.some((r) => r.locationId === p.id && r.status === 'active'),
        'Transfira o saldo e libere reservas primeiro',
      );
    const value = { id: p.id, name: p.name.trim(), active: p.active !== false };
    if (old) Object.assign(old, value);
    else s.stockLocations.push(value);
    return old || value;
  }
  if (a === 'reservation.release') {
    const r = s.stockReservations.find((x) => x.id === p.id);
    check(r && text(p.reason, 500), 'Reserva inválida');
    if (r.status === 'active')
      Object.assign(r, { status: 'released', releaseReason: p.reason.trim(), releasedAt: now });
    return r;
  }
  const batchId = p.batchId ?? null;
  const ing = s.ingredients.find((i) => i.code === p.code);
  check(
    ing &&
      qtyOk(p.qty) &&
      (ing.unit !== 'un' || p.qty % 1000 === 0) &&
      (batchId === null || s.batches.some((b) => b.id === batchId && b.code === p.code)),
    'Ingrediente, lote ou quantidade inválida',
  );
  check(idOk(p.id) && text(p.reason, 500), 'Identificador ou motivo inválido');
  if (a === 'location.transfer') {
    const old = s.stockTransfers.find((x) => x.id === p.id);
    if (old) {
      check(
        old.from === p.from &&
          old.to === p.to &&
          old.code === p.code &&
          old.batchId === batchId &&
          old.qty === p.qty,
        'Transferência divergente',
      );
      return old;
    }
    location(p.from);
    location(p.to);
    check(p.from !== p.to && availableAt(s, p.from, p.code, batchId) >= p.qty, 'Saldo livre insuficiente');
    changeBin(s, p.from, p.code, batchId, -p.qty);
    changeBin(s, p.to, p.code, batchId, p.qty);
    const v = {
      id: p.id,
      from: p.from,
      to: p.to,
      code: p.code,
      batchId,
      qty: p.qty,
      reason: p.reason.trim(),
      at: now,
    };
    s.stockTransfers.push(v);
    return v;
  }
  if (a === 'reservation.create') {
    const old = s.stockReservations.find((x) => x.id === p.id);
    if (old) {
      check(
        old.locationId === p.locationId &&
          old.code === p.code &&
          old.batchId === batchId &&
          old.qty === p.qty,
        'Reserva divergente',
      );
      return old;
    }
    location(p.locationId);
    check(availableAt(s, p.locationId, p.code, batchId) >= p.qty, 'Saldo livre insuficiente');
    const v = {
      id: p.id,
      locationId: p.locationId,
      code: p.code,
      batchId,
      qty: p.qty,
      reason: p.reason.trim(),
      at: now,
      status: 'active',
    };
    s.stockReservations.push(v);
    return v;
  }
  throw new RuleError('Operação logística desconhecida');
}
