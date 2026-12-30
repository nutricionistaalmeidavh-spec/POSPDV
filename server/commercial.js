import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const CENTRAL = 'https://pdv-artisys.sistema-artisys.workers.dev';
const PRODUCT = 'POSPDV';
const TERMINALS = '/v1/pospdv/terminals';
const emailOf = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();
const emailValid = (v) => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const codeValid = (v) => typeof v === 'string' && /^\d{6}$/.test(v);
const dateValid = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const error = (message, status = 400) => Object.assign(new Error(message), { status });
function atomic(path, value) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
export function createCommercial({ dir, key, required = false, send = fetch, now = Date.now }) {
  if (!required)
    return {
      status: () => ({ required: false, active: true }),
      revalidate: async () => {},
      seats: async () => ({ maxDevices: Infinity, used: 0 }),
      claimSeat: async () => null,
      releaseSeat: async () => {},
      seatValid: () => true,
      seatRevoked: async () => false,
    };
  const publicKey = createPublicKey({ key, format: 'jwk' });
  if (publicKey.asymmetricKeyType !== 'ec' || key.crv !== 'P-256') throw Error('Chave comercial inválida');
  const idPath = join(dir, 'commercial-installation.json');
  const path = join(dir, 'commercial-entitlement.json');
  let installationId;
  try {
    installationId = JSON.parse(readFileSync(idPath, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    installationId = randomUUID();
    atomic(idPath, installationId);
  }
  if (typeof installationId !== 'string' || !/^[a-f0-9-]{36}$/.test(installationId))
    throw Error('Identidade da instalação inválida');
  let entitlement = null;
  let revoked = false;
  let busy = false;
  function valid(value, id = installationId) {
    const p = value?.payload;
    if (
      !p ||
      p.product !== PRODUCT ||
      p.kind !== 'COMMERCIAL' ||
      p.installationId !== id ||
      typeof p.licenseId !== 'string' ||
      !p.licenseId ||
      !emailValid(emailOf(p.email)) ||
      !dateValid(p.issuedAt) ||
      Date.parse(p.issuedAt) > now() + 300000 ||
      (p.expiresAt !== null && (!dateValid(p.expiresAt) || Date.parse(p.expiresAt) <= now())) ||
      typeof value.signature !== 'string' ||
      !/^[A-Za-z0-9_-]{86}$/.test(value.signature)
    )
      return false;
    try {
      return verify(
        'sha256',
        Buffer.from(JSON.stringify(p)),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(value.signature, 'base64url'),
      );
    } catch {
      return false;
    }
  }
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8'));
    revoked = stored?.revoked === true;
    if (valid(stored)) entitlement = stored;
  } catch {
    // A missing or damaged entitlement requires activation; it never unlocks the installation.
  }
  const status = () => ({
    required: true,
    active: !revoked && valid(entitlement),
    revoked,
  });
  async function remote(route, data) {
    let response;
    try {
      response = await send(CENTRAL + route, {
        method: data ? 'POST' : 'GET',
        headers: data ? { 'content-type': 'application/json' } : {},
        body: data ? JSON.stringify(data) : undefined,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw error('Central indisponível. Confira sua conexão.', 503);
    }
    if (!response.ok)
      throw error(
        response.status >= 500
          ? 'Central temporariamente indisponível.'
          : route === TERMINALS && response.status === 409
            ? 'Sua licença já está em uso em todos os computadores liberados. Para usar em mais um, fale com a ArtiSys.'
            : 'Código ou licença inválidos.',
        response.status >= 500 ? 503 : route === TERMINALS && response.status === 409 ? 409 : 400,
      );
    return response.json();
  }
  async function activate(data) {
    if (status().active || busy) throw error('Ativação já realizada ou em andamento.', 409);
    const email = emailOf(data.email);
    if (!emailValid(email) || !codeValid(data.code)) throw error('Informe e-mail e código de seis dígitos.');
    busy = true;
    try {
      const result = await remote('/v1/activation/verify', {
        email,
        code: data.code,
        product: PRODUCT,
        installationId,
      });
      if (!valid(result.entitlement) || result.entitlement.payload.email !== email)
        throw error('Licença assinada incompatível.', 502);
      atomic(path, result.entitlement);
      entitlement = result.entitlement;
      revoked = false;
      return status();
    } finally {
      busy = false;
    }
  }
  async function revalidate() {
    if (busy) return;
    if (revoked && entitlement) {
      try {
        atomic(path, { revoked: true });
        entitlement = null;
      } catch {}
      return;
    }
    if (!status().active) return;
    busy = true;
    try {
      const q = new URLSearchParams({ product: PRODUCT, installationId });
      const result = await remote('/v1/license/status?' + q);
      if (result.product === PRODUCT && result.active === false && result.expiresAt === null) {
        revoked = true;
        atomic(path, { revoked: true });
        entitlement = null;
      }
    } catch {
      // Network failures preserve the previously verified offline entitlement.
    } finally {
      busy = false;
    }
  }
  function recoveryEmail(data) {
    const email = emailOf(data.email);
    if (!status().active || email !== entitlement.payload.email)
      throw error('Use o e-mail vinculado à licença desta instalação.', 403);
    return email;
  }
  async function requestRecovery(data) {
    const email = recoveryEmail(data);
    const result = await remote('/v1/password-recovery/request', { email, installationId, product: PRODUCT });
    if (result.accepted !== true || result.message) throw error('Envio não confirmado pela Central.', 503);
    return { accepted: true };
  }
  async function verifyRecovery(data) {
    const email = recoveryEmail(data);
    if (!codeValid(data.code)) throw error('Código inválido.');
    const result = await remote('/v1/password-recovery/verify', {
      email,
      installationId,
      product: PRODUCT,
      code: data.code,
    });
    if (result.verified !== true || result.accountEmail !== email || result.installationId !== installationId)
      throw error('Recuperação não confirmada.', 403);
  }
  // Vagas da licença para computadores adicionais. Só o principal, já ativado, fala com a Central.
  function seat(action, terminalId) {
    if (!status().active) throw error('Ative a licença deste computador primeiro.', 403);
    return remote(TERMINALS, {
      installationId,
      licenseId: entitlement.payload.licenseId,
      action,
      ...(terminalId ? { terminalId } : {}),
    });
  }
  const seatValid = (value, id) =>
    status().active && valid(value, id) && value.payload.licenseId === entitlement.payload.licenseId;
  async function seats() {
    const r = await seat('check');
    if (!Number.isInteger(r.maxDevices) || !Number.isInteger(r.used))
      throw error('Resposta inesperada da Central.', 502);
    return { maxDevices: r.maxDevices, used: r.used };
  }
  async function claimSeat(id) {
    const r = await seat('claim', id);
    if (!seatValid(r.entitlement, id)) throw error('Licença assinada incompatível.', 502);
    return r.entitlement;
  }
  async function releaseSeat(id) {
    await seat('release', id);
  }
  async function seatRevoked(id) {
    try {
      const result = await remote(
        '/v1/license/status?' + new URLSearchParams({ product: PRODUCT, installationId: id }),
      );
      return result.product === PRODUCT && result.active === false && result.expiresAt === null;
    } catch {
      return false; // Sem internet, o computador já liberado continua funcionando.
    }
  }
  return {
    status,
    activate,
    revalidate,
    requestRecovery,
    verifyRecovery,
    seats,
    claimSeat,
    releaseSeat,
    seatValid,
    seatRevoked,
  };
}
