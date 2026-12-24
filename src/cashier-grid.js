// Grade de produtos por categoria (ou setor de preparo, quando não há categoria).
import { money } from './api.js';
const PAGE = 60;

export function installGrid({ search, onPick, remember, enabled }) {
  const tabs = document.getElementById('grid-sections');
  const tiles = document.getElementById('grid-products');
  const more = document.getElementById('grid-more');
  let section = '',
    shown = PAGE,
    drawn = '',
    seq = 0;
  function tile(p) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.dataset.product = p.code;
    if (p.image) {
      const img = document.createElement('img');
      img.src = p.image;
      img.alt = '';
      img.loading = 'lazy';
      b.append(img);
    }
    const name = document.createElement('b');
    name.textContent = p.name;
    const price = document.createElement('span');
    price.textContent = money(p.price) + (p.saleUnit === 'kg' ? '/kg' : '');
    b.append(name, price);
    if (p.stockQty === 0) {
      const out = document.createElement('em');
      out.textContent = 'Esgotado';
      b.append(out);
    }
    b.onclick = () => onPick(p);
    return b;
  }
  async function refresh() {
    const mine = ++seq;
    const products = [];
    let sections = [];
    try {
      for (let offset = 0; offset < shown; offset += PAGE) {
        const r = await search({
          browse: true,
          section,
          offset,
          limit: PAGE,
          sections: !offset,
          background: true,
        });
        if (mine !== seq) return;
        if (!offset) sections = r.sections || [];
        products.push(...r.products);
        if (r.products.length < PAGE) break;
      }
    } catch {
      return;
    }
    if (section && !sections.some((s) => s.name === section)) {
      section = '';
      return refresh();
    }
    products.forEach(remember);
    const open = enabled();
    const total = section
      ? sections.find((s) => s.name === section).count
      : sections.reduce((n, s) => n + s.count, 0);
    // Só redesenha quando algo mudou, para não perder o foco nem piscar a cada atualização.
    const state = JSON.stringify([
      section,
      open,
      sections,
      products.map((p) => [p.code, p.name, p.price, p.image, p.stockQty === 0, p.saleUnit]),
    ]);
    if (state === drawn) return;
    drawn = state;
    tabs.replaceChildren(
      ...[{ name: '', count: 0 }, ...sections].map((s) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = s.name || 'Todos';
        b.setAttribute('aria-pressed', String(s.name === section));
        b.onclick = () => {
          section = s.name;
          shown = PAGE;
          tiles.scrollTop = 0;
          void refresh();
        };
        return b;
      }),
    );
    tabs.hidden = sections.length < 2;
    tiles.replaceChildren(...products.map(tile));
    for (const b of tiles.children) b.disabled = !open;
    if (!products.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'Os produtos cadastrados aparecem aqui para venda por toque.';
      tiles.append(p);
    }
    more.hidden = total <= products.length;
    more.textContent = 'Mostrar mais (' + (total - products.length) + ')';
  }
  more.onclick = () => {
    shown += PAGE;
    void refresh();
  };
  return { refresh };
}
