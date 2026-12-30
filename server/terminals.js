// Computadores adicionais: lado do caixa principal. Cada um entra com um código mostrado aqui,
// ocupa uma vaga da licença e depois é reconhecido por uma credencial própria.
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { forgeLib } from './lazy.js';

export const TERMINAL_PORT = 3212;
export const CODE_TTL = 15 * 60 * 1000;
const MAX_TRIES = 20;
// Sem 0/O, 1/I/L: o código é lido numa tela e digitado em outra.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const fail = (message, status = 422, code) => Object.assign(Error(message), { status, code });
const hash = (v) => createHash('sha256').update(v).digest('hex');
export const normalizeCode = (v) =>
  String(v || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');
export const codeValid = (v) => v.length === 6 && [...v].every((c) => ALPHABET.includes(c));
// Derivação lenta: quem escutar a rede não consegue testar códigos dentro da validade.
export const codeKey = (code, serverId) =>
  promisify(scrypt)(code, 'pospdv-terminal:' + serverId, 32, { N: 16384, r: 8, p: 1 });
export const proof = (key, side, { nonce, fingerprint, id }) =>
  createHmac('sha256', key).update([side, nonce, fingerprint, id].join('|')).digest('hex');
export const same = (a, b) => {
  const x = Buffer.from(String(a || '')),
    y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
export const terminalIdValid = (v) =>
  typeof v === 'string' && /^terminal-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);

// Certificado só desta ligação; o terminal guarda e aceita apenas ele. As datas são largas para
// um computador com relógio errado não perder a conexão.
function identity() {
  const forge = forgeLib();
  const keys = forge.pki.rsa.generateKeyPair(2048),
    cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + randomBytes(16).toString('hex');
  cert.validity.notBefore = new Date('2020-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2049-12-31T00:00:00Z');
  const name = [{ name: 'commonName', value: 'POSPDV principal' }];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true },
    { name: 'keyUsage', critical: true, keyCertSign: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(keys.privateKey) };
}

export function createTerminals({ dir, commercial, now = Date.now }) {
  const path = join(dir, 'terminals.json');
  let state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  let pending = null;
  let fingerprint = state && new X509Certificate(state.cert).fingerprint256;
  const seen = new Map();
  function save() {
    const tmp = path + '.tmp';
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    renameSync(tmp, path);
  }
  function ensure() {
    if (state) return;
    state = { serverId: randomUUID(), ...identity(), items: [] };
    fingerprint = new X509Certificate(state.cert).fingerprint256;
    save();
  }
  const open = () => {
    if (pending && pending.expires <= now()) pending = null;
    return pending;
  };
  return {
    configured: () => !!state?.items.length,
    credentials: () => (ensure(), { cert: state.cert, key: state.key }),
    hello: () => ({ app: 'POSPDV', server: state.serverId, pairing: !!open() }),
    list: () =>
      (state?.items || []).map(({ id, name, createdAt }) => ({
        id,
        name,
        createdAt,
        lastSeen: seen.get(id) || null,
      })),
    pending: () => (open() ? { code: pending.code, expires: pending.expires } : null),
    async issue() {
      ensure();
      const seats = await commercial.seats();
      if (seats.used >= seats.maxDevices)
        throw fail(
          'Sua licença libera ' +
            seats.maxDevices +
            (seats.maxDevices === 1 ? ' computador' : ' computadores') +
            '. Para usar em mais um, fale com a ArtiSys.',
          409,
          'LICENSE_LIMIT',
        );
      const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      pending = { code, key: await codeKey(code, state.serverId), expires: now() + CODE_TTL, tries: 0 };
      return { code, expires: pending.expires };
    },
    cancel() {
      pending = null;
    },
    async pair(p) {
      const current = open();
      if (!current) throw fail('Código vencido. Gere outro no computador principal.', 403, 'NO_CODE');
      if (
        !terminalIdValid(p?.id) ||
        typeof p.nonce !== 'string' ||
        !/^[a-f0-9]{64}$/.test(p.nonce) ||
        !same(p.proof, proof(current.key, 'terminal', { ...p, fingerprint }))
      ) {
        if (++current.tries >= MAX_TRIES) pending = null;
        throw fail('Código incorreto. Confira no computador principal.', 403, 'WRONG_CODE');
      }
      if (current.busy) throw fail('Conexão em andamento. Aguarde.', 409);
      current.busy = true;
      try {
        const entitlement = await commercial.claimSeat(p.id);
        const token = randomBytes(32).toString('hex');
        const name = String(p.name || '')
          .replace(/[^\p{L}\p{N} ._-]/gu, '')
          .trim()
          .slice(0, 60);
        state.items = state.items.filter((x) => x.id !== p.id);
        state.items.push({
          id: p.id,
          name: name || 'Computador',
          token: hash(token),
          entitlement,
          createdAt: now(),
        });
        save();
        pending = null;
        return { token, proof: proof(current.key, 'principal', { ...p, fingerprint }) };
      } finally {
        current.busy = false;
      }
    },
    authenticate(req) {
      const token = req.headers['x-pospdv-terminal'];
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
      const digest = hash(token);
      const item = state?.items.find((x) => same(x.token, digest));
      if (!item || !commercial.seatValid(item.entitlement, item.id)) return null;
      seen.set(item.id, now());
      return { id: item.id, name: item.name };
    },
    async remove(id) {
      if (!state?.items.some((x) => x.id === id)) throw fail('Computador não encontrado', 404);
      // A vaga volta para a licença antes: sem internet, o computador continua na lista.
      await commercial.releaseSeat(id);
      state.items = state.items.filter((x) => x.id !== id);
      save();
    },
    async revalidate() {
      for (const item of [...(state?.items || [])])
        if (await commercial.seatRevoked(item.id)) {
          state.items = state.items.filter((x) => x.id !== item.id);
          save();
        }
    },
  };
}
