import { WebSocketServer, WebSocket } from 'ws';
import { authenticate } from './waiter.js';
const localAddress = (a) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(a);
const localHost = (h) => /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(h || '');
export function createRealtime(
  server,
  {
    tokens = [],
    initialRevision = 0,
    lan = false,
    secure = false,
    verifyDevice = null,
    authorizeAdmin = () => true,
    authorizeCashier = () => false,
    allowAddress = () => true,
  },
) {
  let revision = initialRevision;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
    clientTracking: true,
  });
  const reject = (socket, status = 403) =>
    socket.end(
      'HTTP/1.1 ' +
        status +
        ' ' +
        (status === 503 ? 'Service Unavailable' : 'Forbidden') +
        '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
    );
  function send(ws, msg) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 65536) {
      ws.terminate();
      return;
    }
    ws.send(JSON.stringify(msg), (err) => {
      if (err) ws.terminate();
    });
  }
  function ready(ws) {
    ws.authorized = true;
    send(ws, { type: 'ready', revision });
  }
  const onUpgrade = (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const path = req.url;
    if (!allowAddress(req.socket.remoteAddress)) return reject(socket);
    if (
      !['/ws/admin', '/ws/waiter', '/ws/kitchen', '/ws/cashier'].includes(path) ||
      req.headers.origin !== (secure ? 'https://' : 'http://') + req.headers.host
    )
      return reject(socket);
    const local = localAddress(req.socket.remoteAddress) && localHost(req.headers.host);
    if (
      (path === '/ws/admin' && (!local || secure || !authorizeAdmin(req))) ||
      (path === '/ws/cashier' && (!secure || !lan || !authorizeCashier(req))) ||
      (path !== '/ws/admin' && path !== '/ws/cashier' && !lan && !local)
    )
      return reject(socket);
    if (wss.clients.size >= 128) return reject(socket, 503);
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, path, req));
  };
  server.on('upgrade', onUpgrade);
  wss.on('connection', (ws, path, req) => {
    ws.authorized = false;
    ws.alive = true;
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => (ws.alive = true));
    const timeout = setTimeout(() => {
      if (!ws.authorized) ws.close(1008, 'Authentication required');
    }, 5000);
    timeout.unref();
    ws.on('close', () => clearTimeout(timeout));
    if (path === '/ws/admin' || path === '/ws/cashier') {
      ws.verify = () => (path === '/ws/admin' ? authorizeAdmin(req) : authorizeCashier(req));
      ready(ws);
      clearTimeout(timeout);
    }
    const role = path === '/ws/kitchen' ? 'kitchen' : 'waiter';
    ws.on('message', (raw, binary) => {
      if (ws.authorized || binary) {
        ws.close(1008, 'Unexpected message');
        return;
      }
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        ws.close(1008, 'Invalid authentication');
        return;
      }
      const identity =
        msg?.type === 'auth' && typeof msg.token === 'string'
          ? verifyDevice?.(msg.token, role) ||
            (role === 'waiter' && !secure && authenticate(tokens, 'Bearer ' + msg.token))
          : null;
      if (!identity) {
        ws.close(1008, 'Invalid credential');
        return;
      }
      ws.verify = () =>
        verifyDevice?.(msg.token, role) ||
        (role === 'waiter' && !secure && authenticate(tokens, 'Bearer ' + msg.token));
      clearTimeout(timeout);
      ready(ws);
    });
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.verify && !ws.verify()) {
        ws.close(1008, 'Credential revoked');
        continue;
      }
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
      if (ws.authorized) send(ws, { type: 'heartbeat', revision });
    }
  }, 15000);
  heartbeat.unref();
  return {
    changed(scopes = null) {
      revision++;
      const msg = { type: 'changed', revision, ...(Array.isArray(scopes) ? { scopes } : {}) };
      for (const ws of wss.clients)
        if (ws.authorized) {
          if (ws.verify && !ws.verify()) ws.close(1008, 'Credential revoked');
          else send(ws, msg);
        }
    },
    close() {
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
