// Terminal lógico por operador autenticado. O contexto é efêmero e não vem do cliente.
const contexts = new WeakMap();
export function terminalFor(s, user) {
  return s.settings?.multiCash === true ? user?.id || 'local' : 'legacy';
}
export function withCashTerminal(s, user, fn) {
  const prior = contexts.get(s);
  contexts.set(s, { terminal: terminalFor(s, user), operatorId: user?.id || null });
  try {
    return fn();
  } finally {
    if (prior) contexts.set(s, prior);
    else contexts.delete(s);
  }
}
export function cashContext(s) {
  return contexts.get(s) || { terminal: 'legacy', operatorId: null };
}
export function openCashFor(s, terminal) {
  return s.shifts.find((x) => x.closedAt == null && (x.terminalId || 'legacy') === terminal);
}
