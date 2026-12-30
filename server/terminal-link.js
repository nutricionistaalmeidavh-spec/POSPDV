// Computadores adicionais: lado do segundo computador. Procura o principal na rede local e faz o pareamento.
import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { connect as tcp } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { privateAddress } from './lan.js';
import {
  TERMINAL_PORT,
  codeKey,
  codeValid,
  normalizeCode,
  proof,
  same,
  terminalIdValid,
} from './terminals.js';

const testMode = process.env.NODE_ENV === 'test';
export const linkPort = () => Number((testMode && process.env.POSPDV_TERMINAL_PORT) || TERMINAL_PORT);
const fail = (message, status = 422, code) => Object.assign(Error(message), { status, code });
const toNumber = (ip) => ip.split('.').reduce((n, v) => n * 256 + Number(v), 0);
const toAddress = (n) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');

// Endereços vizinhos de cada placa de rede. Redes muito grandes ficam na faixa /24 do próprio computador.
export function neighbours(interfaces = networkInterfaces()) {
  const found = new Set();
  for (const x of Object.values(interfaces).flat()) {
    if (!x || x.internal || x.family !== 'IPv4' || !privateAddress(x.address)) continue;
    const own = toNumber(x.address);
    const size = Math.min(1024, 2 ** 32 - toNumber(x.netmask));
    const span = 2 ** 32 - toNumber(x.netmask) > 1024 ? 256 : size;
    const first = own - (own % span);
    for (let n = first + 1; n < first + span - 1; n++) if (n !== own) found.add(toAddress(n));
  }
  return [...found];
}
const reachable = (host, port, timeout = 1200) =>
  new Promise((resolve) => {
    const socket = tcp({ host, port });
    const end = (ok) => (socket.destroy(), resolve(ok));
    socket.setTimeout(timeout, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
async function scan(port) {
  const hosts =
    testMode && process.env.POSPDV_TERMINAL_HOSTS
      ? process.env.POSPDV_TERMINAL_HOSTS.split(',')
      : neighbours();
  const open = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 96 }, async () => {
      while (next < hosts.length) {
        const host = hosts[next++];
        if (await reachable(host, port)) open.push(host);
      }
    }),
  );
  return open;
}
// Sem `cert`, aceita qualquer certificado: só serve para se apresentar; o código confirma quem é quem.
function call({ address, port, cert }, path, data) {
  return new Promise((resolve, reject) => {
    const body = data === undefined ? null : JSON.stringify(data);
    let peer = '';
    const req = request(
      {
        host: address,
        port,
        path,
        method: body ? 'POST' : 'GET',
        headers: body
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          : {},
        agent: false,
        timeout: 8000,
        ...(cert ? { ca: cert, checkServerIdentity: () => undefined } : { rejectUnauthorized: false }),
      },
      (res) => {
        peer = res.socket.getPeerCertificate().raw;
        const chunks = [];
        let size = 0;
        res.on('data', (b) => {
          size += b.length;
          if (size > 65536) req.destroy(Error('Resposta grande demais'));
          else chunks.push(b);
        });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()), peer });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(Error('Tempo esgotado')));
    req.on('error', reject);
    req.end(body || undefined);
  });
}
async function hello(address, port, cert) {
  try {
    const r = await call({ address, port, cert }, '/terminal/hello');
    if (r.status !== 200 || r.data.app !== 'POSPDV' || !/^[a-f0-9-]{36}$/.test(r.data.server)) return null;
    return { address, port, peer: r.peer, ...r.data };
  } catch {
    return null;
  }
}
const file = (dir) => join(dir, 'terminal.json');
export const readLink = (dir) => JSON.parse(readFileSync(file(dir), 'utf8'));
export function saveLink(dir, value) {
  const tmp = file(dir) + '.tmp';
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, file(dir));
}
export const removeLink = (dir) => renameSync(file(dir), join(dir, 'terminal-anterior.json'));

// Reconectar o mesmo computador reaproveita a identidade e, com ela, a vaga da licença.
function identityOf(dir) {
  try {
    const { id } = JSON.parse(readFileSync(join(dir, 'terminal-anterior.json'), 'utf8'));
    if (terminalIdValid(id)) return id;
  } catch {}
  return 'terminal-' + randomUUID();
}

export async function connectTerminal({ dir, code: typed, address }) {
  const code = normalizeCode(typed);
  if (!codeValid(code)) throw fail('Digite o código de 6 letras e números mostrado no computador principal.');
  const port = linkPort();
  let hosts;
  if (address) {
    const ip = String(address).trim();
    if (!privateAddress(ip)) throw fail('Endereço inválido. Use o número mostrado no computador principal.');
    hosts = [ip];
  } else hosts = await scan(port);
  const mains = (await Promise.all(hosts.map((h) => hello(h, port)))).filter(Boolean);
  if (!mains.length)
    throw fail(
      'O computador principal não foi encontrado. Confira se os dois estão na mesma rede, com o POSPDV aberto no principal, e se o Windows dele permitiu o acesso à rede.',
      404,
      'NOT_FOUND',
    );
  let last = null;
  const id = identityOf(dir);
  // Mais de um POSPDV na rede: só o que gerou o código aceita a prova.
  for (const main of mains.filter((m) => m.pairing)) {
    const x = new X509Certificate(main.peer);
    const cert = x.toString();
    const nonce = randomBytes(32).toString('hex');
    const key = await codeKey(code, main.server);
    const facts = { nonce, fingerprint: x.fingerprint256, id };
    let r;
    try {
      r = await call({ address: main.address, port, cert }, '/terminal/pair', {
        id,
        nonce,
        name: hostname(),
        proof: proof(key, 'terminal', facts),
      });
    } catch {
      last ||= fail('A conexão com o computador principal caiu. Tente de novo.', 503);
      continue;
    }
    if (r.status !== 200) {
      const e = fail(r.data.error || 'Conexão recusada.', r.status, r.data.code);
      if (!last || last.code === 'WRONG_CODE') last = e;
      continue;
    }
    if (!same(r.data.proof, proof(key, 'principal', facts)) || !/^[a-f0-9]{64}$/.test(r.data.token))
      throw fail('O computador encontrado não confirmou o código.', 403);
    saveLink(dir, { server: main.server, cert, address: main.address, port, id, token: r.data.token });
    return { connected: true };
  }
  throw last || fail('Gere o código no computador principal e digite aqui.', 403, 'NO_CODE');
}
// O roteador pode trocar o endereço do principal: procura de novo e confirma pelo certificado guardado.
export async function locate(link) {
  const known = await hello(link.address, link.port, link.cert);
  if (known?.server === link.server) return link.address;
  for (const host of await scan(link.port)) {
    const main = await hello(host, link.port, link.cert);
    if (main?.server === link.server) return host;
  }
  return null;
}
