import { livePage, $, load, act, feedback, button, locked, money } from './ui.js';
import { cents } from './ui-model.js';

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
  if (!Number.isFinite(n) || n <= 0 || Math.abs(n - Math.round(n)) > 1e-7)
    throw Error('Quantidade inválida');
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
async function refresh() {
  snapshot = await load();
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
    const status = { draft: 'Rascunho', received: 'Recebida', cancelled: 'Cancelada' }[p.status];
    const controls = [];
    if (p.status === 'draft') {
      controls.push(
        button('Editar', () => purchase(p)),
        button(
          'Conferir e receber',
          locked(async () => {
            const detail = p.lines
              .map((l) => l.name + ': ' + l.qty / 1000 + ' ' + l.unit + ' · ' + money(l.total))
              .join('\n');
            if (!confirm(detail + '\n\nReceber ' + money(p.total) + ' e gerar conta a pagar?')) return;
            await act('purchase.receive', { id: p.id, expectedUpdatedAt: p.updatedAt });
            await refresh();
            feedback('Compra recebida. Estoque e financeiro atualizados.');
          }),
          'success',
        ),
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
    const detail = p.lines.map((l) => l.name + ' × ' + l.qty / 1000 + ' ' + l.unit).join(', ');
    row(
      $('purchases'),
      p.supplierName + ' · ' + status + ' · ' + money(p.total) + ' · ' + p.due + ' · ' + detail,
      ...controls,
    );
  }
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
livePage(refresh);
