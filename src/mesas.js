import { livePage, $, load, act, feedback, metric, button, locked, money, escape, openCash } from './ui.js';
import { tableView, tableTargets, floorPosition, floorCoordinates } from './ui-model.js';
import { patchHTML, reconcileRows, setFlag, syncOptions } from './dom-patch.js';
let snapshot,
  selected = null,
  mode = 'grid',
  editId = null,
  moveMode = null,
  moveSource = null,
  dragging = false;
const names = { free: 'Livre', occupied: 'Ocupada', reserved: 'Reservada' };
const views = () => {
  const orders = new Map(
    snapshot.orders.filter((o) => o.table && o.status === 'open').map((o) => [o.table, o]),
  );
  return snapshot.tables.map((t) => {
    const order = orders.get(t.id);
    return { ...t, order, status: order ? 'occupied' : t.reserved ? 'reserved' : 'free' };
  });
};
async function refresh(force = false) {
  snapshot = await load('tables', force);
  const old = $('area').value;
  const areas = [...new Set(snapshot.tables.map((t) => t.area))];
  syncOptions(
    $('area'),
    [['', 'Todos os salões'], ...areas.map((a) => [a, a])],
    areas.includes(old) ? old : '',
  );
  render();
}
function detail(t) {
  const d = $('details');
  d.replaceChildren();
  if (!t) {
    d.innerHTML = '<p class="empty">Selecione uma mesa para visualizar a comanda.</p>';
    return;
  }
  d.innerHTML =
    '<h2>' +
    escape(t.name) +
    '</h2><span class="tag ' +
    t.status +
    '">' +
    names[t.status] +
    '</span> <span class="muted">' +
    escape(t.area) +
    '</span><div class="subhead"><h3>Comanda atual</h3></div>';
  const a = document.createElement('div');
  a.className = 'actions';
  const perform = (fn) =>
    locked(async () => {
      await fn();
      await refresh();
    });
  if (t.order) {
    const o = t.order;
    d.insertAdjacentHTML(
      'beforeend',
      (o.closeRequested ? '<p class="tag occupied">Fechamento solicitado</p>' : '') +
        '<p class="muted">#' +
        o.number +
        ' • ' +
        new Date(o.createdAt).toLocaleString('pt-BR') +
        '</p><div class="order-items">' +
        o.items
          .map(
            (i) =>
              '<div class="detail-line"><span>' +
              i.qty +
              '× ' +
              escape(i.name) +
              '</span><b>' +
              money(i.total) +
              '</b></div>',
          )
          .join('') +
        '</div><div class="summary-total">Total da mesa <strong>' +
        money(o.total) +
        '</strong></div>',
    );
    a.append(
      button('Atender / fechar conta', () => openCash(o.id), 'primary'),
      button('Transferir', () => move(t, 'transfer')),
      button('Unir mesas', () => move(t, 'merge')),
      button(
        'Enviar cozinha',
        perform(() => act('order.send', { id: o.id })),
      ),
    );
  } else {
    d.insertAdjacentHTML('beforeend', '<p class="muted">Sem consumo em aberto.</p>');
    a.append(
      button(
        'Abrir comanda',
        locked(async () => {
          const o = await act('order.open', { table: t.id });
          openCash(o.id);
        }),
        'primary',
      ),
      button(
        t.reserved ? 'Liberar reserva' : 'Reservar',
        perform(() => act('table.reserve', { id: t.id, reserved: !t.reserved })),
      ),
    );
  }
  a.append(button('Editar mesa', () => editor(t)));
  d.append(a);
}
function render() {
  if (!snapshot) return;
  const vs = views(),
    area = $('area').value,
    shown = vs.filter((t) => !area || t.area === area);
  patchHTML(
    $('metrics'),
    metric('Mesas livres', vs.filter((t) => t.status === 'free').length) +
      metric('Ocupadas', vs.filter((t) => t.status === 'occupied').length, true) +
      metric('Reservadas', vs.filter((t) => t.status === 'reserved').length) +
      metric('Consumo aberto', money(vs.reduce((s, t) => s + (t.order?.total || 0), 0))),
  );
  setFlag($('tables'), 'hidden', mode !== 'grid');
  setFlag($('floor'), 'hidden', mode !== 'floor');
  setFlag($('floor-tip'), 'hidden', mode !== 'floor');
  setFlag($('empty'), 'hidden', !!shown.length);
  $('grid-tab').classList.toggle('active', mode === 'grid');
  $('floor-tab').classList.toggle('active', mode === 'floor');
  const host = mode === 'grid' ? $('tables') : $('floor');
  const width = host.clientWidth,
    height = host.clientHeight;
  reconcileRows(
    host,
    shown,
    (t) => t.id,
    (t) =>
      JSON.stringify([
        t.id,
        t.name,
        t.area,
        t.status,
        t.x,
        t.y,
        t.order?.closeRequested,
        t.order?.total,
        selected === t.id,
        mode,
        mode === 'floor' ? [width, height] : null,
      ]),
    (t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'table-card ' + t.status;
      b.setAttribute('aria-pressed', String(selected === t.id));
      b.innerHTML =
        '<strong>' +
        escape(t.name) +
        '</strong><span class="tag ' +
        t.status +
        '">' +
        names[t.status] +
        '</span>' +
        (t.order?.closeRequested ? '<span class="tag occupied">Fechamento</span>' : '') +
        '<span class="amount">' +
        (t.order ? money(t.order.total) : '—') +
        '</span>';
      b.onclick = () => {
        if (dragging) return;
        selected = t.id;
        render();
      };
      if (mode === 'floor') {
        const p = floorPosition(t.x, t.y, width, height);
        b.style.left = p.left + 'px';
        b.style.top = p.top + 'px';
        b.onpointerdown = (e) => {
          if (e.button !== 0) return;
          const sx = e.clientX,
            sy = e.clientY;
          let moved = false;
          b.setPointerCapture(e.pointerId);
          b.onpointermove = (ev) => {
            const dx = ev.clientX - sx,
              dy = ev.clientY - sy;
            if (Math.hypot(dx, dy) > 5) moved = true;
            if (!moved) return;
            dragging = true;
            b.style.left = Math.max(0, Math.min(host.clientWidth - b.offsetWidth, p.left + dx)) + 'px';
            b.style.top = Math.max(0, Math.min(host.clientHeight - b.offsetHeight, p.top + dy)) + 'px';
          };
          b.onpointercancel = () => {
            dragging = false;
            b.onpointermove = null;
            b.style.left = p.left + 'px';
            b.style.top = p.top + 'px';
            render();
          };
          b.onpointerup = async () => {
            b.onpointermove = null;
            if (!moved) return;
            const c = floorCoordinates(b.offsetLeft, b.offsetTop, host.clientWidth, host.clientHeight);
            try {
              await act('table.save', { id: t.id, name: t.name, area: t.area, ...c });
              selected = t.id;
              await refresh();
            } catch (e) {
              feedback(e.message, true);
              b.style.left = p.left + 'px';
              b.style.top = p.top + 'px';
              render();
            } finally {
              setTimeout(() => (dragging = false), 0);
            }
          };
        };
      }
      return b;
    },
  );
  const chosen = vs.find((t) => t.id === selected);
  const signature = JSON.stringify(chosen || null);
  if (signature !== detailSignature) {
    detailSignature = signature;
    detail(chosen);
  }
}
let detailSignature;
function editor(t) {
  editId = t?.id || null;
  const f = $('table-form');
  f.reset();
  f.elements.id.readOnly = !!t;
  f.elements.id.value = t?.id || '';
  f.elements.name.value = t?.name || '';
  f.elements.area.value = t?.area || $('area').value || 'Salão';
  f.elements.x.value = (t?.x || 0) / 100;
  f.elements.y.value = (t?.y || 0) / 100;
  $('table-title').textContent = t ? 'Editar mesa' : 'Nova mesa';
  $('editor').showModal();
}
function move(t, kind) {
  moveMode = kind;
  moveSource = t.id;
  const options = tableTargets(t, views(), kind);
  if (!options.length) {
    feedback('Não há mesas elegíveis para esta operação.', true);
    return;
  }
  $('move-title').textContent = kind === 'merge' ? 'Unir mesas' : 'Transferir comanda';
  $('move-info').textContent =
    'Origem: ' +
    t.name +
    '. ' +
    (kind === 'merge'
      ? 'O consumo será unido à comanda de destino.'
      : 'O consumo será movido para uma mesa livre.');
  $('move-form').elements.target.replaceChildren(
    ...options.map((v) => new Option(v.name + ' — ' + v.area, v.id)),
  );
  $('move').showModal();
}
$('table-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  const f = new FormData(e.target),
    id = f.get('id').trim();
  if (!editId && snapshot.tables.some((t) => t.id === id)) throw Error('Código de mesa já existe');
  await act('table.save', {
    id,
    name: f.get('name'),
    area: f.get('area'),
    x: Math.round(Number(f.get('x')) * 100),
    y: Math.round(Number(f.get('y')) * 100),
  });
  selected = id;
  $('editor').close();
  await refresh();
  feedback('Mesa salva.');
});
$('move-form').onsubmit = locked(async (e) => {
  e.preventDefault();
  const to = new FormData(e.target).get('target');
  await act('table.' + moveMode, { from: moveSource, to });
  selected = to;
  $('move').close();
  await refresh();
  feedback('Operação concluída.');
});
$('editor-close').onclick = () => $('editor').close();
$('move-close').onclick = () => $('move').close();
$('new').onclick = () => editor(null);
$('area').onchange = render;
$('grid-tab').onclick = () => {
  mode = 'grid';
  render();
};
$('floor-tab').onclick = () => {
  mode = 'floor';
  render();
};
let resizeFrame;
window.addEventListener('resize', () => {
  if (mode !== 'floor' || dragging || resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = null;
    if (mode === 'floor' && !dragging) render();
  });
});
livePage(refresh, () => !dragging, ['orders', 'tables', 'products', 'customers', 'shifts']);
