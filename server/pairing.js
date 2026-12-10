import { randomBytes } from 'node:crypto';
export function createPairings({ now = Date.now, ttl = 5 * 60 * 1000, limit = 100 } = {}) {
  const pending = new Map();
  function prune() {
    for (const [code, item] of pending) if (item.expires <= now()) pending.delete(code);
  }
  return {
    issue(token, role) {
      prune();
      if (pending.size >= limit) throw Error('Muitos pareamentos pendentes; aguarde a expiração');
      if (!['waiter', 'kitchen'].includes(role) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
        throw Error('Credencial inválida');
      const code = randomBytes(32).toString('hex');
      pending.set(code, { token, role, expires: now() + ttl });
      return code;
    },
    consume(code, role, verify) {
      prune();
      const item = pending.get(code);
      if (!item || item.role !== role) return null;
      pending.delete(code);
      if (!verify(item.token, item.role)) return null;
      return item.token;
    },
    clear() {
      pending.clear();
    },
  };
}
