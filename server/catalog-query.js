// A single catalog index per server, rebuilt only after a committed product change.
export function catalogIndex(products) {
  const byCode = new Map(products.map((p) => [p.code, p]));
  const rows = products.map((p) => ({
    p,
    text: [p.code, p.name, p.variantName, p.variantOf].filter(Boolean).join(' ').toLowerCase(),
  }));
  const metrics = {
    total: products.length,
    active: products.filter((p) => p.active).length,
    combos: products.filter((p) => p.components.length).length,
    groups: products.filter((p) => p.groups.length).length,
  };
  const brief = (p) => ({
    code: p.code,
    name: p.name,
    station: p.station,
    price: p.price,
    active: p.active,
    saleUnit: p.saleUnit,
    variantOf: p.variantOf,
    variantName: p.variantName,
    variantBaseName: byCode.get(p.variantOf)?.name,
    componentCount: p.components.length,
    groupCount: p.groups.length,
  });
  function query({ q = '', limit = 100, page = 0, active = false, type = 'all', codes, exclude = '' } = {}) {
    if (Array.isArray(codes)) {
      const found = [...new Set(codes.slice(0, 100))]
        .map((code) => byCode.get(code))
        .filter((p) => p && (!active || p.active));
      return { products: found, total: found.length, page: 0 };
    }
    const needle = String(q).trim().toLowerCase();
    const matches = rows.filter(
      ({ p, text }) =>
        (!active || p.active) &&
        p.code !== exclude &&
        text.includes(needle) &&
        (type === 'all' ||
          (type === 'simple' && !p.components.length) ||
          (type === 'combo' && p.components.length) ||
          (type === 'inactive' && !p.active) ||
          (type === 'base' && !p.variantOf) ||
          (type === 'component' && p.active && !p.components.length) ||
          (type === 'promo-weight' && p.active && !p.components.length && p.saleUnit === 'kg') ||
          (type === 'promo-custom' &&
            p.active &&
            !p.components.length &&
            (p.saleUnit || 'un') === 'un' &&
            p.groups.length > 0) ||
          (type === 'promo-unit' &&
            p.active &&
            !p.components.length &&
            (p.saleUnit || 'un') === 'un' &&
            !p.groups.length)),
    );
    limit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 100)));
    page = Math.max(
      0,
      Math.min(Math.max(0, Math.ceil(matches.length / limit) - 1), Math.trunc(Number(page) || 0)),
    );
    return {
      products: matches.slice(page * limit, (page + 1) * limit).map(({ p }) => brief(p)),
      total: matches.length,
      page,
      ...(active ? {} : { metrics }),
    };
  }
  return { query };
}
export function catalogParams(params, active = false) {
  return {
    q: (params.get('q') || '').slice(0, 200),
    page: params.get('page'),
    limit: params.get('limit'),
    active: active || params.get('active') === '1',
    type: [
      'all',
      'simple',
      'combo',
      'inactive',
      'base',
      'component',
      'promo-weight',
      'promo-custom',
      'promo-unit',
    ].includes(params.get('type'))
      ? params.get('type')
      : 'all',
    exclude: params.get('exclude') || '',
    ...(params.has('code') ? { codes: params.getAll('code') } : {}),
  };
}
