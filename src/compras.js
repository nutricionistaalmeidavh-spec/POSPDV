import { livePage, $, load, act, feedback, button, locked, money } from './ui.js';
import { cents, brDate } from './ui-model.js';

let snapshot, supplierId, purchaseId;
const localDate = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const milli = (v) => {
  const n = Number(v) * 1000;
  if (!Number.isFinite(n) || n <= 0 || Math.abs(n - Math.round(n)) > 1e-7) throw Error('Quantidade inválida');
  return Math.round(n);
};
function row(root, label, ...actions) {
  const div = document.createElement('div');
  div.className = 'detail-line';
  const span = document.createElement('span');
  span.textContent = label;
  const controls = document.createElement('div');
  controls.className = 'actions';
  controls.append(...actions);
  div.append(span, controls);
  root.append(div);
}
async function refresh(force = false) {
  snapshot = await load('stock', force);
  $('suppliers').replaceChildren();
  $('purchases').replaceChildren();
  for (const s of snapshot.suppliers || []) {
    row(
      $('suppliers'),
      s.name + ' · ' + (s.active ? 'Ativo' : 'Inativo') + (s.phone ? ' · ' + s.phone : ''),
      button('Editar', () => supplier(s)),
    );
  }
  for (const p of [...(snapshot.purchases || [])].reverse()) {
    const status = {
      draft: 'Rascunho',
      partial: 'Recebida parcialmente',
      received: 'Recebida',
      cancelled: 'Cancelada',
    }[p.status];
    const controls = [];
    if (p.status === 'draft') {
      controls.push(
        button('Editar', () => purchase(p)),
        button(
          'Cancelar',
          locked(async () => {
            const reason = prompt('Motivo do cancelamento:');
            if (!reason?.trim()) return;
            await act('purchase.cancel', { id: p.id, reason });
            await refresh();
          }),
          'danger',
        ),
      );
    }
    if (['draft', 'partial'].includes(p.status))
      controls.push(button('Conferir e receber', () => receive(p), 'success'));
    if (p.receipts?.length)
      controls.push(button('Devolver ao fornecedor', () => returnPurchase(p), 'danger'));
    const detail = p.lines.map((l) => l.name + ' × ' + l.qty / 1000 + ' ' + l.unit).join(', ');
    row(
      $('purchases'),
      p.supplierName +
        ' · ' +
        status +
        ' · ' +
        money(p.total) +
        ' · ' +
        brDate(p.due) +
        ' · ' +
        detail +
        (p.migrationWarning ? ' · Revisão de compra antiga: ' + p.migrationWarning : ''),
      ...controls,
    );
  }
}
function receive(p) {
  const dialog = document.createElement('dialog');
  const form = document.createElement('form');
  const title = document.createElement('h2');
  title.textContent = 'Conferir recebimento';
  form.append(title);
  const inputs = [];
  for (const l of p.lines) {
    const received = (p.receipts || []).reduce(
      (n, r) => n + (r.lines.find((x) => x.code === l.code)?.qty || 0),
      0,
    );
    const remaining = l.qty - received;
    if (!remaining) continue;
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = l.name + ' — restante: ' + remaining / 1000 + ' ' + l.unit;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = 0;
    input.max = remaining / 1000;
    input.step = l.unit === 'un' ? 1 : 0.001;
    input.value = remaining / 1000;
    input.required = true;
    inputs.push({ code: l.code, input });
    label.append(input);
    form.append(label);
  }
  const submit = document.createElement('button');
  submit.className = 'btn success';
  submit.textContent = 'Registrar recebimento';
  form.append(
    submit,
    button('Cancelar', () => dialog.close()),
  );
  const receiptId = crypto.randomUUID();
  form.onsubmit = locked(async (event) => {
    event.preventDefault();
    const lines = inputs
      .filter(({ input }) => Number(input.value) > 0)
      .map(({ code, input }) => ({ code, qty: milli(input.value) }));
    if (!lines.length) throw Error('Informe a quantidade recebida');
    await act('purchase.receive', { id: p.id, expectedUpdatedAt: p.updatedAt, receiptId, lines });
    dialog.close();
    await refresh();
    feedback('Recebimento registrado; estoque e financeiro atualizados.');
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
function returnPurchase(p) {
  const dialog = document.createElement('dialog');
  const form = document.createElement('form');
  const title = document.createElement('h2');
  title.textContent = 'Devolução ao fornecedor';
  const receipt = document.createElement('select');
  for (const r of p.receipts)
    receipt.add(new Option(new Date(r.at).toLocaleString('pt-BR') + ' · ' + money(r.total), r.id));
  const list = document.createElement('div');
  let inputs = [];
  function render() {
    list.replaceChildren();
    inputs = [];
    const r = p.receipts.find((x) => x.id === receipt.value);
    for (const l of r.lines) {
      const returned = (p.returns || [])
        .filter((x) => x.receiptId === r.id)
        .reduce((n, x) => n + (x.lines.find((v) => v.code === l.code)?.qty || 0), 0);
      if (l.qty === returned) continue;
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = l.name + ' · máximo ' + (l.qty - returned) / 1000;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = 0;
      input.max = (l.qty - returned) / 1000;
      input.step = l.unit === 'un' ? 1 : 0.001;
      input.value = 0;
      input.required = true;
      inputs.push({ code: l.code, input });
      label.append(input);
      list.append(label);
    }
  }
  receipt.onchange = render;
  const reason = document.createElement('textarea');
  reason.required = true;
  reason.maxLength = 500;
  reason.placeholder = 'Motivo da devolução';
  const submit = document.createElement('button');
  submit.textContent = 'Confirmar devolução';
  submit.className = 'btn danger';
  form.append(
    title,
    receipt,
    list,
    reason,
    submit,
    button('Cancelar', () => dialog.close()),
  );
  render();
  const returnId = crypto.randomUUID();
  form.onsubmit = locked(async (e) => {
    e.preventDefault();
    const lines = inputs
      .filter((x) => Number(x.input.value) > 0)
      .map((x) => ({ code: x.code, qty: milli(x.input.value) }));
    if (!lines.length || !reason.value.trim()) throw Error('Informe quantidade e motivo');
    if (!confirm('Confirmar saída do estoque e ajuste financeiro?')) return;
    await act('purchase.return', {
      id: p.id,
      receiptId: receipt.value,
      returnId,
      lines,
      reason: reason.value,
    });
    dialog.close();
    await refresh();
    feedback('Devolução registrada.');
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
function supplier(s) {
  const f = $('supplier-form');
  f.reset();
  supplierId = s?.id || crypto.randomUUID();
  for (const k of ['name', 'document', 'phone', 'email']) f.elements[k].value = s?.[k] || '';
  f.elements.active.checked = s?.active !== false;
  $('supplier-dialog').showModal();
}
$('supplier-form').onsubmit = locked(async (e) => {
  const f = e.target;
  await act('supplier.save', {
    ...Object.fromEntries(new FormData(f)),
    id: supplierId,
    active: f.elements.active.checked,
  });
  $('supplier-dialog').close();
  await refresh();
  feedback('Fornecedor salvo.');
});
function values() {
  return [...$('purchase-lines').children].map((r) => {
    const get = (name) => r.querySelector('[name="' + name + '"]').value;
    return {
      code: get('code'),
      qty: milli(get('qty')),
      cost: cents(get('cost')),
      lot: get('lot'),
      manufactured: get('manufactured'),
      expires: get('expires'),
    };
  });
}
function total() {
  try {
    $('purchase-total').textContent =
      'Total previsto: ' + money(values().reduce((n, l) => n + Math.round((l.qty * l.cost) / 1000), 0));
  } catch {
    $('purchase-total').textContent = 'Preencha as quantidades e custos.';
  }
}
function addLine(l = {}) {
  const root = $('purchase-lines');
  if (root.children.length >= 100) return;
  const r = document.createElement('div');
  r.className = 'panel';
  r.innerHTML =
    '<div class="formrow"><label class="field">Ingrediente<select name="code" required></select></label>' +
    '<label class="field">Quantidade<input name="qty" type="number" min=".001" step=".001" required /></label>' +
    '<label class="field">Custo unitário (R$)<input name="cost" type="number" min="0" step=".01" required /></label></div>' +
    '<div class="formrow"><label class="field">Lote (opcional)<input name="lot" maxlength="80" /></label>' +
    '<label class="field">Fabricação<input name="manufactured" type="date" /></label>' +
    '<label class="field">Validade<input name="expires" type="date" /></label></div>';
  const code = r.querySelector('[name="code"]');
  code.replaceChildren(...snapshot.ingredients.map((i) => new Option(i.name + ' (' + i.unit + ')', i.code)));
  if (l.code) code.value = l.code;
  r.querySelector('[name="qty"]').value = l.qty ? l.qty / 1000 : '';
  r.querySelector('[name="cost"]').value =
    (l.cost ?? snapshot.ingredients.find((i) => i.code === code.value)?.cost ?? 0) / 100;
  for (const k of ['lot', 'manufactured', 'expires'])
    r.querySelector('[name="' + k + '"]').value = l[k] || '';
  r.append(
    button('Remover ingrediente', () => {
      r.remove();
      total();
    }),
  );
  r.addEventListener('input', total);
  root.append(r);
  total();
}
function purchase(p) {
  const f = $('purchase-form');
  f.reset();
  purchaseId = p?.id || crypto.randomUUID();
  f.elements.supplierId.replaceChildren(
    ...snapshot.suppliers.filter((s) => s.active).map((s) => new Option(s.name, s.id)),
  );
  if (p) f.elements.supplierId.value = p.supplierId;
  f.elements.reference.value = p?.reference || '';
  f.elements.due.value = p?.due || localDate();
  f.elements.competence.value = p?.competence || localDate();
  $('purchase-lines').replaceChildren();
  for (const l of p?.lines || [{}]) addLine(l);
  $('purchase-dialog').showModal();
}
$('purchase-form').onsubmit = locked(async (e) => {
  const f = e.target;
  await act('purchase.save', {
    id: purchaseId,
    supplierId: f.elements.supplierId.value,
    reference: f.elements.reference.value,
    due: f.elements.due.value,
    competence: f.elements.competence.value,
    lines: values(),
  });
  $('purchase-dialog').close();
  await refresh();
  feedback('Rascunho salvo.');
});
$('new-supplier').onclick = () => supplier();
$('new-purchase').onclick = () => {
  if (!snapshot?.suppliers?.some((s) => s.active) || !snapshot.ingredients.length) {
    feedback('Cadastre um fornecedor ativo e um ingrediente antes de comprar.', true);
    return;
  }
  purchase();
};
$('add-line').onclick = () => addLine();
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => $(b.dataset.close).close();
livePage(refresh, () => true, ['ingredients', 'suppliers', 'purchases']);
