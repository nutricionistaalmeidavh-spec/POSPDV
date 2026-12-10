import { $, act, feedback, button, locked, money } from './ui.js';
import { cents } from './ui-model.js';

export function installPromotions(refresh) {
  let state, editing;
  const form = $('promotion-form');
  const fields = form.elements;
  const root = $('promotion-items');
  function eligible() {
    return (state?.products || []).filter(
      (p) =>
        p.active &&
        !p.components?.length &&
        (fields.kind.value === 'weight'
          ? p.saleUnit === 'kg'
          : (p.saleUnit || 'un') === 'un' &&
            (fields.kind.value === 'custom' ? !!p.groups?.length : !p.groups?.length)),
    );
  }
  function line(value = {}) {
    const r = document.createElement('div');
    r.className = 'formrow';
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = 'Produto';
    const select = document.createElement('select');
    select.required = true;
    for (const p of eligible()) select.add(new Option(p.name + ' — ' + money(p.price), p.code));
    if (value.code && !eligible().some((p) => p.code === value.code)) {
      select.add(new Option(value.code + ' (indisponível)', value.code));
    }
    if (value.code) select.value = value.code;
    label.append(select);
    const quantity = document.createElement('label');
    quantity.className = 'field';
    quantity.textContent = 'Quantidade';
    const input = document.createElement('input');
    input.type = 'number';
    input.min =
      fields.kind.value === 'weight'
        ? '.001'
        : fields.kind.value === 'bundle' || fields.days.value.trim()
          ? '1'
          : '2';
    input.max = '1000';
    input.step = fields.kind.value === 'weight' ? '.001' : '1';
    input.required = true;
    input.value = value.qty || Number(input.min);
    quantity.append(input);
    r.append(label, quantity);
    if (fields.kind.value === 'bundle')
      r.append(
        button('Remover', () => {
          if (root.children.length > 2) {
            r.remove();
            margin();
          }
        }),
      );
    root.append(r);
  }
  function resetRows(values) {
    root.replaceChildren();
    const min = fields.kind.value === 'bundle' ? 2 : 1;
    for (const value of values || Array.from({ length: min }, () => ({}))) line(value);
    $('promotion-add-item').hidden = fields.kind.value !== 'bundle';
    margin();
  }
  function editor(rule) {
    fields.kind.value = rule?.kind || 'quantity';
    if (!state?.products?.some((p) => p.active) && !rule) {
      feedback('Cadastre um produto ativo antes de criar promoções.', true);
      return;
    }
    form.reset();
    editing = rule?.id || crypto.randomUUID();
    fields.name.value = rule?.name || '';
    fields.kind.value = rule?.kind || 'quantity';
    fields.price.value = rule ? rule.price / 100 : '';
    fields.active.checked = rule?.active !== false;
    fields.days.value = rule?.schedule?.days.join(',') || '';
    fields.start.value = rule?.schedule?.start || '';
    fields.end.value = rule?.schedule?.end || '';
    fields.priority.value = rule?.priority || 0;
    resetRows(rule?.items);
    $('promotion-dialog').showModal();
  }
  $('promotion-new').onclick = () => editor();
  $('promotion-close').onclick = () => $('promotion-dialog').close();
  $('promotion-add-item').onclick = () => {
    if (fields.kind.value === 'bundle' && root.children.length < 10) {
      line();
      margin();
    }
  };
  fields.kind.onchange = () => resetRows();
  fields.days.oninput = () => {
    for (const r of root.children)
      r.querySelector('input').min =
        fields.kind.value === 'weight'
          ? '.001'
          : fields.kind.value === 'bundle' || fields.days.value.trim()
            ? '1'
            : '2';
  };
  form.addEventListener('input', margin);
  function margin() {
    if (!state) return;
    const rows = [...root.children].map((r) => ({
      code: r.querySelector('select').value,
      qty: Number(r.querySelector('input').value),
    }));
    const cost = rows.reduce((n, r) => n + (state.costs?.[r.code] || 0) * r.qty, 0);
    const revenue =
      Number(fields.price.value) * 100 * (fields.kind.value === 'weight' ? rows[0]?.qty || 0 : 1);
    const known = rows.length && rows.every((r) => (state.costs?.[r.code] || 0) > 0);
    $('promotion-margin').textContent =
      known && revenue > 0
        ? 'Margem estimada do conjunto (antes de taxas): ' + money(Math.round(revenue - cost))
        : 'Margem indisponível sem custo conhecido.';
  }
  form.onsubmit = locked(async () => {
    const rule = {
      id: editing,
      name: fields.name.value,
      kind: fields.kind.value,
      active: fields.active.checked,
      ...(fields.days.value.trim() || fields.start.value || fields.end.value
        ? {
            schedule: {
              days: fields.days.value.split(',').map((x) => (x.trim() === '' ? -1 : Number(x))),
              start: fields.start.value,
              end: fields.end.value,
            },
          }
        : {}),
      priority: Number(fields.priority.value),
      price: cents(fields.price.value),
      items: [...root.children].map((r) => ({
        code: r.querySelector('select').value,
        qty: Number(r.querySelector('input').value),
      })),
    };
    // Releia o estado antes de gravar para não descartar regras criadas em outro terminal.
    const fresh = await refresh(false);
    const current = fresh.settings?.promotions || [];
    await act('settings.promotions', { rules: [...current.filter((v) => v.id !== rule.id), rule] });
    $('promotion-dialog').close();
    await refresh();
    feedback('Promoção salva. Aplica-se às próximas comandas com produtos lançados.');
  });
  return (snapshot) => {
    state = snapshot;
    const list = $('promotion-list');
    list.replaceChildren();
    for (const rule of state.settings?.promotions || []) {
      const div = document.createElement('div');
      div.className = 'detail-line';
      const label = document.createElement('span');
      const products = rule.items.map((i) => {
        const p = state.products.find((p) => p.code === i.code);
        return i.qty + (rule.kind === 'weight' ? ' kg de ' : ' × ') + (p?.name || i.code);
      });
      label.textContent =
        rule.name +
        ' · ' +
        products.join(' + ') +
        ' · ' +
        money(rule.price) +
        (rule.kind === 'weight' ? '/kg' : '') +
        ' · ' +
        (rule.active ? 'Ativa' : 'Inativa') +
        (rule.schedule
          ? ' · ' + rule.schedule.days.join(',') + ' · ' + rule.schedule.start + '–' + rule.schedule.end
          : '');
      div.append(
        label,
        button('Editar', () => editor(rule)),
        button(
          'Excluir',
          locked(async () => {
            if (!confirm('Excluir esta promoção das próximas vendas?')) return;
            const fresh = await refresh(false);
            await act('settings.promotions', {
              rules: (fresh.settings?.promotions || []).filter((v) => v.id !== rule.id),
            });
            await refresh();
            feedback('Promoção excluída.');
          }),
          'danger',
        ),
      );
      list.append(div);
    }
    if (!list.children.length) list.textContent = 'Nenhuma promoção cadastrada.';
  };
}
