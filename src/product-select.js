import { queryProducts } from './api.js';
import { syncOptions, setText, setFlag } from './dom-patch.js';

// Bounded native selector, with search and navigation for all products.
// Retains the chosen value even when it lies outside the current page.
export function productSelect(
  select,
  {
    type = 'all',
    active = false,
    cost = false,
    selected = '',
    label = (p) => p.name + ' (' + p.code + ')',
    onChange = () => {},
    error = console.error,
  } = {},
) {
  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.innerHTML =
    '<input type="search" aria-label="Buscar produto por nome ou código" placeholder="Buscar produto" /><button type="button" class="btn" data-prev>Anterior</button><span data-range aria-live="polite"></span><button type="button" class="btn" data-next>Próxima</button>';
  select.after(bar);
  const search = bar.querySelector('input');
  let page = 0,
    seq = 0,
    chosen = selected,
    details = new Map(),
    timer;
  async function refresh() {
    const id = ++seq;
    const data = await queryProducts({ q: search.value, page, type, active, cost });
    if (id !== seq || !select.isConnected) return;
    const rows = [...data.products];
    details = new Map(rows.map((row) => [row.code, row]));
    if (chosen && !rows.some((row) => row.code === chosen)) {
      const prior = (await queryProducts({ codes: [chosen], cost })).products[0];
      if (id !== seq || !select.isConnected) return;
      if (prior) {
        rows.unshift(prior);
        details.set(chosen, prior);
      } else rows.unshift({ code: chosen, name: chosen + ' (indisponível)' });
    }
    page = data.page;
    if (!chosen && rows.length === 1) chosen = rows[0].code;
    syncOptions(select, [['', 'Selecione'], ...rows.map((p) => [p.code, label(p)])], chosen);
    setText(bar.querySelector('[data-range]'), page + 1 + ' / ' + Math.max(1, Math.ceil(data.total / 100)));
    setFlag(bar.querySelector('[data-prev]'), 'disabled', page === 0);
    setFlag(bar.querySelector('[data-next]'), 'disabled', (page + 1) * 100 >= data.total);
    if (chosen) onChange(details.get(chosen), chosen);
  }
  const run = () => refresh().catch(error);
  search.oninput = () => {
    clearTimeout(timer);
    page = 0;
    timer = setTimeout(run, 80);
  };
  bar.querySelector('[data-prev]').onclick = () => {
    page--;
    run();
  };
  bar.querySelector('[data-next]').onclick = () => {
    page++;
    run();
  };
  select.addEventListener('change', () => {
    chosen = select.value;
    onChange(details.get(chosen), chosen);
  });
  return {
    refresh,
    select(code) {
      chosen = code;
      return refresh();
    },
  };
}
