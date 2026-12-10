// Paginação das colunas do KDS: cada coluna mostra uma página fixa de pedidos
// para a tela não crescer sem limite em horário de pico.
export const KDS_PAGE_SIZE = 8;

export function paginate(rows, page = 0, size = KDS_PAGE_SIZE) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(0, Math.trunc(Number(page) || 0)), pages - 1);
  const start = current * size;
  return {
    rows: rows.slice(start, start + size),
    page: current,
    pages,
    total,
    from: total ? start + 1 : 0,
    to: Math.min(total, start + size),
  };
}
