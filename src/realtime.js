// WebSocket is the primary transport for invalidation; HTTP is the authoritative scoped snapshot.
export function startLive({
  refresh,
  token = null,
  role = 'waiter',
  canRefresh = () => true,
  status = () => {},
  fallbackMs = 5000,
  interests = null,
  snapshotRevision = () => null,
  env = globalThis,
}) {
  let socket = null,
    stopped = false,
    ready = false,
    pending = false,
    pendingRevision = null,
    connectedOnce = false,
    working = false,
    revision = null,
    lastMessage = 0,
    retry = 500,
    reconnectTimer = null,
    drainTimer = null,
    authTimer = null;
  const clear = (id) => {
    if (id !== null) env.clearTimeout(id);
  };
  function request(target = null) {
    if (stopped) return;
    pendingRevision = pending
      ? pendingRevision === null || target === null
        ? null
        : Math.max(pendingRevision, target)
      : target;
    pending = true;
    drain();
  }
  function drain() {
    if (stopped || working || !pending) return;
    if (!canRefresh()) {
      if (drainTimer === null)
        drainTimer = env.setTimeout(() => {
          drainTimer = null;
          drain();
        }, 150);
      return;
    }
    clear(drainTimer);
    drainTimer = null;
    const target = pendingRevision;
    pending = false;
    pendingRevision = null;
    if (target !== null && Number.isSafeInteger(snapshotRevision()) && snapshotRevision() >= target) return;
    working = true;
    Promise.resolve()
      .then(() => refresh(target === null))
      .catch(() => {
        if (!stopped) {
          pending = true;
          pendingRevision = null;
          if (drainTimer === null)
            drainTimer = env.setTimeout(() => {
              drainTimer = null;
              drain();
            }, 1000);
        }
      })
      .finally(() => {
        working = false;
        if (pending && drainTimer === null) drain();
      });
  }
  function disconnect() {
    ready = false;
    status('fallback');
    clear(authTimer);
    authTimer = null;
  }
  function schedule() {
    if (stopped || reconnectTimer !== null) return;
    const delay = retry;
    retry = Math.min(15000, retry * 2);
    reconnectTimer = env.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }
  function connect() {
    if (stopped) return;
    disconnect();
    const scheme = env.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url =
      scheme +
      '//' +
      env.location.host +
      (token === null ? (scheme === 'wss:' ? '/ws/cashier' : '/ws/admin') : '/ws/' + role);
    let ws;
    try {
      ws = new env.WebSocket(url);
    } catch {
      schedule();
      return;
    }
    socket = ws;
    authTimer = env.setTimeout(() => {
      if (socket === ws && !ready) ws.close();
    }, 8000);
    ws.onopen = () => {
      if (stopped || socket !== ws) return;
      if (token !== null) ws.send(JSON.stringify({ type: 'auth', token }));
    };
    ws.onmessage = (e) => {
      if (stopped || socket !== ws) return;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!Number.isSafeInteger(m.revision) || !['ready', 'changed', 'heartbeat'].includes(m.type)) return;
      lastMessage = Date.now();
      if (m.type === 'ready') {
        clear(authTimer);
        authTimer = null;
        ready = true;
        retry = 500;
        revision = m.revision;
        status('live');
        request(connectedOnce ? null : m.revision);
        connectedOnce = true;
      } else if (ready && m.revision !== revision) {
        const contiguous = m.revision === revision + 1;
        revision = m.revision;
        // Unknown scopes, revision gaps and heartbeats always recover a full snapshot.
        if (
          contiguous &&
          m.type === 'changed' &&
          Array.isArray(m.scopes) &&
          interests &&
          !m.scopes.some(
            (key) => interests.includes(key) || ['settings', 'users', 'devices', 'version'].includes(key),
          )
        )
          return;
        request(contiguous && m.type === 'changed' ? m.revision : null);
      }
    };
    ws.onerror = () => {
      if (socket === ws) ws.close();
    };
    ws.onclose = (e) => {
      if (socket !== ws || stopped) return;
      socket = null;
      disconnect();
      request();
      if (e.code === 1008 && token !== null) {
        status('unauthorized');
        stop();
        return;
      }
      schedule();
    };
  }
  const fallback = env.setInterval(() => {
    if (!ready) request();
    else if (Date.now() - lastMessage > 35000) socket?.close();
  }, fallbackMs);
  function stop() {
    if (stopped) return;
    stopped = true;
    clear(reconnectTimer);
    clear(drainTimer);
    clear(authTimer);
    env.clearInterval(fallback);
    if (socket) {
      const s = socket;
      socket = null;
      s.close();
    }
  }
  request();
  connect();
  return { stop, request };
}
