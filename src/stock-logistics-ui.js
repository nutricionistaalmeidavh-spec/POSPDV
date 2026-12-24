import { act, button, locked, feedback } from './ui.js';
import { promptDialog } from './dialogs.js';
const MAIN = 'main';
const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
function balance(s, locationId, code, batchId) {
  const bins = (s.stockBins || []).filter((b) => b.code === code && b.batchId === batchId);
  const i = s.ingredients.find((x) => x.code === code);
  const batches = s.batches.filter((b) => b.code === code);
  const physical = batchId
    ? batches.find((b) => b.id === batchId)?.qty || 0
    : i.qty - sum(batches, (b) => b.qty);
  const qty =
    locationId === MAIN
      ? physical - sum(bins, (b) => b.qty)
      : sum(
          bins.filter((b) => b.locationId === locationId),
          (b) => b.qty,
        );
  const reserved = sum(
    (s.stockReservations || []).filter(
      (r) => r.status === 'active' && r.locationId === locationId && r.code === code && r.batchId === batchId,
    ),
    (r) => r.qty,
  );
  return { qty, reserved, available: qty - reserved };
}
async function choose(rows, label, title) {
  if (!rows.length) throw Error('Nenhum registro disponível');
  const raw = await promptDialog(title + '\n' + rows.map((x, i) => i + 1 + ' — ' + label(x)).join('\n'));
  if (!raw) return null;
  const v = rows[Number(raw) - 1];
  if (!v) throw Error('Seleção inválida');
  return v;
}
function row(root, text, ...controls) {
  const r = document.createElement('div');
  r.className = 'detail-line';
  const label = document.createElement('span');
  label.textContent = text;
  r.append(label, ...controls);
  root.append(r);
}
export function renderLogistics(root, s, refresh) {
  root.replaceChildren();
  const h = document.createElement('h2');
  h.textContent = 'Locais de estoque e reservas';
  root.append(h);
  const run = (label, fn) =>
    button(
      label,
      locked(async () => {
        if ((await fn()) === false) return;
        await refresh();
        feedback('Operação registrada.');
      }),
    );
  const locations = (s.stockLocations || []).filter((x) => x.active);
  const localName = (id) => s.stockLocations.find((l) => l.id === id)?.name || id;
  root.append(
    run('Novo local', async () => {
      const name = await promptDialog('Nome do local');
      if (!name) return false;
      await act('location.save', { id: crypto.randomUUID(), name });
    }),
  );
  const perform = async (reserve) => {
    const from = await choose(locations, (l) => l.name, reserve ? 'Local da reserva' : 'Local de origem');
    if (!from) return false;
    const i = await choose(s.ingredients, (x) => x.name, 'Ingrediente');
    if (!i) return false;
    const choices = [{ id: null, lot: 'Sem lote' }, ...s.batches.filter((b) => b.code === i.code)];
    const b = await choose(
      choices,
      (x) => x.lot + ' · livre ' + balance(s, from.id, i.code, x.id).available / 1000,
      'Lote',
    );
    if (!b) return false;
    const raw = await promptDialog('Quantidade em ' + i.unit, '', { inputMode: 'decimal' });
    if (!raw) return false;
    const qty = Number(raw.replace(',', '.')) * 1000;
    if (!Number.isFinite(qty) || qty <= 0 || Math.abs(qty - Math.round(qty)) > 0.000001)
      throw Error('Quantidade inválida');
    const reason = await promptDialog('Motivo / referência');
    if (!reason) return false;
    const p = { id: crypto.randomUUID(), code: i.code, batchId: b.id, qty: Math.round(qty), reason };
    if (reserve) await act('reservation.create', { ...p, locationId: from.id });
    else {
      const to = await choose(
        locations.filter((l) => l.id !== from.id),
        (l) => l.name,
        'Destino',
      );
      if (!to) return false;
      await act('location.transfer', { ...p, from: from.id, to: to.id });
    }
  };
  root.append(
    run('Transferir saldo', () => perform(false)),
    run('Reservar saldo', () => perform(true)),
  );
  for (const l of s.stockLocations || []) {
    row(
      root,
      l.name + (l.active ? '' : ' · Inativo'),
      ...(l.id === MAIN
        ? []
        : [run(l.active ? 'Desativar' : 'Ativar', () => act('location.save', { ...l, active: !l.active }))]),
    );
    for (const i of s.ingredients)
      for (const b of [{ id: null, lot: 'Sem lote' }, ...s.batches.filter((x) => x.code === i.code)]) {
        const n = balance(s, l.id, i.code, b.id);
        if (n.qty)
          row(
            root,
            i.name +
              ' · ' +
              b.lot +
              ' · saldo ' +
              (n.qty / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) +
              ' · reservado ' +
              (n.reserved / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) +
              ' · livre ' +
              (n.available / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) +
              ' ' +
              i.unit,
          );
      }
  }
  for (const r of (s.stockReservations || []).filter((x) => x.status === 'active'))
    row(
      root,
      'Reserva · ' + localName(r.locationId) + ' · ' + r.code + ' · ' + r.qty / 1000 + ' · ' + r.reason,
      run('Liberar', async () => {
        const reason = await promptDialog('Motivo da liberação');
        if (!reason) return false;
        await act('reservation.release', { id: r.id, reason });
      }),
    );
  for (const t of (s.stockTransfers || []).slice(-20).reverse())
    row(
      root,
      'Transferência · ' +
        localName(t.from) +
        ' → ' +
        localName(t.to) +
        ' · ' +
        t.code +
        ' · ' +
        t.qty / 1000,
    );
}
