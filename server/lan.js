import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { createSecureContext } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { forgeLib } from './lazy.js';
export function privateAddress(ip) {
  const v = String(ip || '').replace(/^::ffff:/, '');
  if (v === '::1') return true;
  if (isIP(v) !== 4) return false;
  const [a, b] = v.split('.').map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
export function addresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((x) => x && !x.internal && x.family === 'IPv4' && privateAddress(x.address))
    .map((x) => x.address);
}
// 825 dias: limite aceito por Apple/iOS para certificados TLS, inclusive de CA privada.
export const VALID_DAYS = 825;
export const WARN_DAYS = 30;
const file = (d) => join(d, 'lan.json');
export function certificateStatus(cert, now = Date.now()) {
  if (!cert) return null;
  try {
    const x = new X509Certificate(cert),
      validTo = Date.parse(x.validTo);
    const daysLeft = Math.floor((validTo - now) / 86400000);
    return {
      validTo: new Date(validTo).toISOString(),
      daysLeft,
      expired: validTo <= now,
      expiringSoon: validTo > now && daysLeft <= WARN_DAYS,
    };
  } catch {
    return { validTo: null, daysLeft: null, expired: true, expiringSoon: false };
  }
}
export function lanConfig(dir) {
  if (!existsSync(file(dir))) return { enabled: false, port: 3211 };
  return JSON.parse(readFileSync(file(dir), 'utf8'));
}
export function publicLan(dir) {
  const c = lanConfig(dir);
  return {
    enabled: c.enabled,
    port: c.port,
    addresses: addresses(),
    hasCertificate: !!c.cert,
    certificate: certificateStatus(c.cert),
  };
}
export function saveLan(dir, p) {
  if (typeof p.enabled !== 'boolean' || !Number.isInteger(p.port) || p.port < 1024 || p.port > 65535)
    throw Error('Porta LAN inválida');
  const previous = lanConfig(dir);
  let cert = previous.cert,
    key = previous.key,
    ca = previous.ca || previous.cert;
  if (p.generate) {
    const forge = forgeLib();
    const serial = () => '01' + forge.util.bytesToHex(forge.random.getBytesSync(16));
    const dates = (c) => {
      c.validity.notBefore = new Date(Date.now() - 86400000);
      c.validity.notAfter = new Date(Date.now() + VALID_DAYS * 86400000);
    };
    const rootKeys = forge.pki.rsa.generateKeyPair(2048),
      root = forge.pki.createCertificate();
    root.publicKey = rootKeys.publicKey;
    root.serialNumber = serial();
    dates(root);
    const rootAttrs = [{ name: 'commonName', value: 'POSPDV Local CA' }];
    root.setSubject(rootAttrs);
    root.setIssuer(rootAttrs);
    root.setExtensions([
      { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
      { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
      { name: 'subjectKeyIdentifier' },
    ]);
    root.sign(rootKeys.privateKey, forge.md.sha256.create());
    const keys = forge.pki.rsa.generateKeyPair(2048),
      leaf = forge.pki.createCertificate();
    leaf.publicKey = keys.publicKey;
    leaf.serialNumber = serial();
    dates(leaf);
    leaf.setSubject([{ name: 'commonName', value: 'POSPDV local' }]);
    leaf.setIssuer(rootAttrs);
    leaf.setExtensions([
      { name: 'basicConstraints', critical: true, cA: false },
      { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          ...['127.0.0.1', ...addresses()].map((ip) => ({ type: 7, ip })),
        ],
      },
    ]);
    leaf.sign(rootKeys.privateKey, forge.md.sha256.create());
    ca = forge.pki.certificateToPem(root);
    cert = forge.pki.certificateToPem(leaf) + ca;
    key = forge.pki.privateKeyToPem(keys.privateKey);
    // Root private key is never persisted; only the server leaf key is retained.
  }
  if (p.cert || p.key) {
    if (
      typeof p.cert !== 'string' ||
      typeof p.key !== 'string' ||
      p.cert.length > 32000 ||
      p.key.length > 32000
    )
      throw Error('Certificado e chave inválidos');
    cert = p.cert;
    key = p.key;
    ca = p.ca || p.cert;
  }
  if (p.enabled && (!cert || !key)) throw Error('Gere ou importe um certificado antes de habilitar LAN');
  if (cert && key) {
    createSecureContext({ cert, key, minVersion: 'TLSv1.2' });
    const x = new X509Certificate(cert);
    if (Date.parse(x.validTo) <= Date.now() || Date.parse(x.validFrom) > Date.now())
      throw Error('Certificado fora da validade');
  }
  mkdirSync(dir, { recursive: true });
  const tmp = file(dir) + '.tmp';
  writeFileSync(tmp, JSON.stringify({ enabled: p.enabled, port: p.port, cert, key, ca }), { mode: 0o600 });
  renameSync(tmp, file(dir));
  return publicLan(dir);
}
