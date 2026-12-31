// Segundo computador: mostra o POSPDV do computador principal. Não guarda vendas aqui.
// A tela fala só com este processo, em 127.0.0.1; ele repassa ao principal por TLS e cuida da balança ligada aqui.
import { createServer } from 'node:http';
import { Agent, request } from 'node:https';
import { connect as tls } from 'node:tls';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScaleManager } from './peripherals/scale-manager.js';
import { detectScale, listPorts } from './peripherals/scale.js';
import { createStation } from './station.js';
import { locate, readLink, removeLink, saveLink } from './terminal-link.js';

const dir = process.env.POSPDV_DATA_DIR || resolve(fileURLToPath(new URL('../data', import.meta.url)));
const link = readLink(dir);
const agent = new Agent({ keepAlive: true, maxSockets: 32 });
const secure = { ca: link.cert, checkServerIdentity: () => undefined };
const upstreamHost = () => link.address + ':' + link.port;
const localHost = (h) => /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(h || '');
const json = (res, status, value) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
};

let searching = null;
let lastSearch = 0;
function search() {
  if (searching || Date.now() - lastSearch < 4000) return;
  searching = locate(link)
    .then((address) => {
      if (address && address !== link.address) {
        link.address = address;
        saveLink(dir, link);
      }
    })
    .catch(() => {})
    .finally(() => {
      searching = null;
      lastSearch = Date.now();
    });
}

function page(res, status, { title, text, action }) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>POSPDV</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#262626;font-family:'Segoe UI',system-ui,sans-serif;color:#262626}
main{width:min(460px,90vw);padding:28px;border-radius:12px;background:#fff;box-sizing:border-box}h1{margin:0 0 12px;font-size:24px;color:#b7470a}
p{font-size:16px;line-height:1.5}button{width:100%;min-height:46px;border:0;border-radius:8px;background:#b7470a;color:#fff;font:inherit;font-weight:600;cursor:pointer}
button:focus-visible{outline:3px solid #f2a65a}</style>
<main><h1>${title}</h1><p>${text}</p>${
    action
      ? `<button id="again">Conectar de novo</button><p id="message" role="alert"></p>
<script>document.getElementById('again').onclick=async()=>{const m=document.getElementById('message');
const r=await fetch('/terminal/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
if(!r.ok){m.textContent='Não foi possível reiniciar. Feche e abra o POSPDV.';return}
if(window.pospdvDesktop?.restart)await window.pospdvDesktop.restart();else m.textContent='Feche e abra o POSPDV.'}</script>`
      : '<script>setTimeout(()=>location.reload(),4000)</script>'
  }</main></html>`);
}
const wantsPage = (req) =>
  ['GET', 'HEAD'].includes(req.method) && (req.url === '/' || /\.html(?:[?#]|$)/.test(req.url));
function unavailable(req, res) {
  search();
  if (res.headersSent) return res.destroy();
  if (wantsPage(req))
    return page(res, 503, {
      title: 'Procurando o computador principal',
      text: 'Confira se ele está ligado, na mesma rede e com o POSPDV aberto. Esta tela volta sozinha assim que ele responder.',
    });
  json(res, 503, { error: 'Sem conexão com o computador principal. Nada foi gravado aqui; tente de novo.' });
}
function headersFor(req) {
  const headers = { ...req.headers, host: upstreamHost(), 'x-pospdv-terminal': link.token };
  if (headers.origin) headers.origin = 'https://' + upstreamHost();
  delete headers.connection;
  return headers;
}
function forward(req, res, intercept) {
  const out = request(
    {
      host: link.address,
      port: link.port,
      path: req.url,
      method: req.method,
      headers: headersFor(req),
      agent,
      timeout: 60000,
      ...secure,
    },
    (reply) => {
      if (reply.statusCode === 403 && wantsPage(req)) {
        reply.resume();
        return page(res, 403, {
          title: 'Este computador foi desligado do principal',
          text: 'Para voltar a usar, gere um novo código no computador principal e conecte de novo.',
          action: true,
        });
      }
      if (intercept) return intercept(reply);
      const headers = { ...reply.headers };
      delete headers.connection;
      delete headers['keep-alive'];
      res.writeHead(reply.statusCode, headers);
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    },
  );
  out.on('timeout', () => out.destroy(Error('Tempo esgotado')));
  out.on('error', () => unavailable(req, res));
  res.on('close', () => {
    if (!res.writableFinished) out.destroy();
  });
  req.pipe(out);
}
// Pergunta ao principal em nome de quem está nesta tela.
function ask(req, path) {
  return new Promise((resolve, reject) => {
    const headers = { 'x-pospdv-terminal': link.token };
    if (req.headers.cookie) headers.cookie = req.headers.cookie;
    const out = request(
      { host: link.address, port: link.port, path, headers, agent, timeout: 15000, ...secure },
      (reply) => {
        const chunks = [];
        reply.on('data', (b) => chunks.push(b));
        reply.on('error', reject);
        reply.on('end', () => {
          try {
            resolve({ status: reply.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    out.on('timeout', () => out.destroy(Error('Tempo esgotado')));
    out.on('error', reject);
    out.end();
  });
}

// Balança ligada neste computador. Sem ela, vale a do principal.
const scaleFile = join(dir, 'terminal-balanca.json');
let scale = null;
try {
  scale = existsSync(scaleFile) ? JSON.parse(readFileSync(scaleFile, 'utf8')) : null;
} catch {
  // Arquivo danificado: volta a usar a balança do principal até ser configurada de novo.
}
const scaleManager = createScaleManager();
const scaleFields = () => ({
  scalePort: scale.path,
  scaleBaud: scale.baud,
  scaleProtocol: scale.protocol,
  scaleDivisor: scale.divisor,
  scaleDataBits: scale.dataBits,
  scaleStopBits: scale.stopBits,
  scaleParity: scale.parity,
});
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 8192) throw Error('Requisição grande demais');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
const station = createStation({
  dir,
  scale: scaleManager,
  scaleConfig: () => scale,
  ticket: async (req, id) => {
    const r = await ask(req, '/api/station/ticket?' + new URLSearchParams({ id }));
    if (r.status !== 200)
      throw Object.assign(Error(r.data.error || 'Cupom indisponível'), { status: r.status });
    return r.data;
  },
});
// A leitura contínua roda várias vezes por segundo; a sessão é conferida no principal só de tempos em tempos.
let seen = { cookie: '', user: null, at: 0 };
async function sessionUser(req) {
  const cookie = req.headers.cookie || '';
  if (cookie && seen.cookie === cookie && Date.now() - seen.at < 15000) return seen.user;
  const r = await ask(req, '/api/auth/status');
  if (r.status !== 200) throw Object.assign(Error(r.data.error), { status: r.status });
  seen = { cookie, user: r.data.user || null, at: Date.now() };
  return seen.user;
}
async function hardware(req, res, path) {
  if (path.startsWith('/api/station')) {
    const user = await sessionUser(req);
    if (!user) {
      json(res, 401, { error: 'Entre no POSPDV' });
      return true;
    }
    return station(req, path, {
      admin: user.role === 'admin',
      read: readJson,
      reply: (status, value) => json(res, status, value),
    });
  }
  const local = {
    '/api/hardware': 'GET',
    '/api/hardware/ports': 'GET',
    '/api/hardware/scale/status': 'GET',
    '/api/hardware/weight': 'POST',
    '/api/hardware/scale/connect': 'POST',
    '/api/hardware/scale/disconnect': 'POST',
    '/api/hardware/scale/detect': 'POST',
    '/api/terminal/scale': 'POST',
  };
  if (local[path] !== req.method) return false;
  const setup = ['/api/hardware/scale/detect', '/api/hardware/ports', '/api/terminal/scale'].includes(path);
  if (!scale && !setup && path !== '/api/hardware') return false;
  const session = await ask(req, '/api/auth/status');
  if (session.status !== 200 || !session.data.user) {
    json(res, session.status === 200 ? 401 : session.status, { error: 'Entre no POSPDV' });
    return true;
  }
  if (path === '/api/hardware') {
    const r = await ask(req, path);
    json(
      res,
      r.status,
      r.status === 200
        ? {
            ...r.data,
            terminal: true,
            ...(scale ? { ...scaleFields(), scale: true, scaleStatus: scaleManager.status() } : {}),
          }
        : r.data,
    );
    return true;
  }
  if (setup && session.data.user.role !== 'admin') {
    json(res, 403, { error: 'Acesso exclusivo do administrador' });
    return true;
  }
  try {
    const p = req.method === 'POST' ? await readJson(req) : null;
    if (path === '/api/hardware/ports') json(res, 200, { ports: await listPorts() });
    else if (path === '/api/hardware/scale/status') json(res, 200, scaleManager.status());
    else if (path === '/api/hardware/weight') json(res, 200, await scaleManager.capture(scale));
    else if (path === '/api/hardware/scale/connect') json(res, 200, await scaleManager.connect(scale));
    else if (path === '/api/hardware/scale/disconnect') json(res, 200, await scaleManager.disconnect());
    else if (path === '/api/hardware/scale/detect') {
      await scaleManager.disconnect();
      const ports = await listPorts();
      json(res, 200, { ports: ports.length, ...(await detectScale({ ports })) });
    } else {
      const next = p.path
        ? {
            path: String(p.path),
            baud: Number(p.baud),
            protocol: p.protocol,
            divisor: Number(p.divisor),
            dataBits: Number(p.dataBits),
            stopBits: Number(p.stopBits),
            parity: p.parity,
          }
        : null;
      if (next) scaleManager.validate(next);
      await scaleManager.disconnect();
      writeFileSync(scaleFile + '.tmp', JSON.stringify(next), { mode: 0o600 });
      renameSync(scaleFile + '.tmp', scaleFile);
      scale = next;
      json(res, 200, { saved: true });
    }
  } catch (e) {
    json(res, 422, { error: e.message });
  }
  return true;
}

const server = createServer(async (req, res) => {
  try {
    if (!localHost(req.headers.host)) return json(res, 403, { error: 'Origem inválida' });
    if (!['GET', 'HEAD'].includes(req.method)) {
      const type = /^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '');
      if (req.headers.origin ? req.headers.origin !== 'http://' + req.headers.host : !type)
        return json(res, 403, { error: 'Origem inválida' });
    }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/terminal/reset' && req.method === 'POST') {
      req.resume();
      removeLink(dir);
      return json(res, 200, { ok: true });
    }
    if (path.startsWith('/terminal/')) return json(res, 404, { error: 'Não encontrado' });
    if (await hardware(req, res, path)) return;
    forward(req, res);
  } catch {
    unavailable(req, res);
  }
});
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (!localHost(req.headers.host) || req.headers.origin !== 'http://' + req.headers.host)
    return socket.destroy();
  const out = tls({ host: link.address, port: link.port, ...secure }, () => {
    const headers = headersFor(req);
    headers.connection = 'Upgrade';
    headers.upgrade = 'websocket';
    out.write(
      'GET ' +
        req.url +
        ' HTTP/1.1\r\n' +
        Object.entries(headers)
          .map(([k, v]) => k + ': ' + v)
          .join('\r\n') +
        '\r\n\r\n',
    );
    if (head.length) out.write(head);
    out.pipe(socket);
    socket.pipe(out);
  });
  out.on('error', () => {
    socket.destroy();
    search();
  });
  out.on('close', () => socket.destroy());
  socket.on('close', () => out.destroy());
});
// Procura o principal sem segurar a abertura: a tela já mostra o que está acontecendo.
search();
server.listen(Number(process.env.PORT || 3210), '127.0.0.1', () =>
  console.log('POSPDV: http://127.0.0.1:' + server.address().port),
);
function shutdown() {
  scaleManager.disconnect().catch(() => {});
  agent.destroy();
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
