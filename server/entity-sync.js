import { randomUUID } from 'node:crypto';
// Cursors are opaque and scoped to the authenticated principal and projection.
// Retain bounded snapshots; an expired cursor always returns an authoritative full view.
export function createEntitySync({ maxEntries = 32, maxBytes = 16 * 1024 * 1024 } = {}) {
  const cache = new Map();
  let bytes = 0;
  function remember(owner, value) {
    const serialized = JSON.stringify(value);
    const size = Buffer.byteLength(serialized);
    if (size > maxBytes / 2) return '';
    while (cache.size >= maxEntries || bytes + size > maxBytes) {
      const key = cache.keys().next().value;
      bytes -= cache.get(key).size;
      cache.delete(key);
    }
    const cursor = randomUUID();
    cache.set(cursor, { owner, value: JSON.parse(serialized), size });
    bytes += size;
    return cursor;
  }
  function respond(owner, previousCursor, value) {
    const prior = cache.get(previousCursor);
    const cursor = remember(owner, value);
    if (!prior || prior.owner !== owner || !cursor) return { full: true, cursor, value };
    const fields = {},
      arrays = {};
    const removedFields = Object.keys(prior.value).filter((key) => !Object.hasOwn(value, key));
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const keyOf = (v) => v?.id ?? v?.code;
    for (const [key, next] of Object.entries(value)) {
      const old = prior.value[key];
      if (equal(old, next)) continue;
      if (
        Array.isArray(old) &&
        Array.isArray(next) &&
        [...old, ...next].every((row) => typeof keyOf(row) === 'string' || typeof keyOf(row) === 'number') &&
        new Set(old.map(keyOf)).size === old.length &&
        new Set(next.map(keyOf)).size === next.length
      ) {
        const prev = new Map(old.map((row) => [keyOf(row), row]));
        const current = new Map(next.map((row) => [keyOf(row), row]));
        const upsert = next.filter((row) => !equal(prev.get(keyOf(row)), row));
        const remove = old.map(keyOf).filter((id) => !current.has(id));
        // Ordering is only transmitted when insertion/removal/reordering makes it necessary.
        const natural = [...prev.keys()]
          .filter((id) => current.has(id))
          .concat(upsert.map(keyOf).filter((id) => !prev.has(id)));
        const order = next.map(keyOf);
        arrays[key] = { upsert, remove, ...(!equal(natural, order) ? { order } : {}) };
      } else fields[key] = next;
    }
    return { full: false, cursor, fields, arrays, removedFields };
  }
  return {
    respond,
    clear() {
      cache.clear();
      bytes = 0;
    },
  };
}
