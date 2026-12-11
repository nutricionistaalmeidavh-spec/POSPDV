export function applyEntityDelta(previous, packet) {
  if (packet.full) return packet.value;
  if (!previous) throw Error('Snapshot inicial ausente');
  const result = { ...previous, ...packet.fields };
  for (const key of packet.removedFields || []) delete result[key];
  const keyOf = (v) => v?.id ?? v?.code;
  for (const [key, changes] of Object.entries(packet.arrays)) {
    const rows = new Map((previous[key] || []).map((row) => [keyOf(row), row]));
    for (const id of changes.remove) rows.delete(id);
    for (const row of changes.upsert) rows.set(keyOf(row), row);
    result[key] = changes.order ? changes.order.map((id) => rows.get(id)) : [...rows.values()];
  }
  return result;
}
export function snapshotClient() {
  let cursor = '',
    value,
    sequence = 0;
  return {
    async read(url, headers = {}, force = false) {
      const own = ++sequence;
      const path = new URL(url, location.origin);
      path.searchParams.set('compact', '1');
      path.searchParams.set('sync', '1');
      if (cursor && !force) path.searchParams.set('cursor', cursor);
      const base = value;
      const response = await fetch(path, { headers, cache: 'no-store' });
      const packet = await response.json();
      if (!response.ok) return { response, value: packet };
      const next = applyEntityDelta(base, packet);
      if (own === sequence) {
        cursor = packet.cursor;
        value = next;
      }
      return { response, value: own === sequence ? next : value || next };
    },
    reset() {
      sequence++;
      cursor = '';
      value = undefined;
    },
  };
}
