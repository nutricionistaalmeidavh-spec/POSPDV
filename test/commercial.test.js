import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommercial } from '../server/commercial.js';

test('commercial activation validates signature, email and product; survives offline and persists revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-license-'));
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = publicKey.export({ format: 'jwk' });
  let mode = 'invalid';
  const send = async (url, init) => {
    if (mode === 'offline') throw Error('offline');
    if (url.includes('/license/status'))
      return Response.json({ product: 'POSPDV', active: false, expiresAt: null });
    const data = JSON.parse(init.body);
    const payload = {
      licenseId: 'license-test',
      email: data.email,
      installationId: data.installationId,
      product: mode === 'invalid' ? 'PETSHOP' : 'POSPDV',
      kind: 'COMMERCIAL',
      issuedAt: new Date().toISOString(),
      expiresAt: null,
    };
    const signature = sign('sha256', Buffer.from(JSON.stringify(payload)), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url');
    return Response.json({ entitlement: { payload, signature } });
  };
  try {
    const options = { dir, key, required: true, send };
    let service = createCommercial(options);
    const input = { email: 'owner@example.com', code: '123456' };
    assert.equal(service.status().active, false);
    await assert.rejects(service.activate(input));
    mode = 'valid';
    await service.activate(input);
    mode = 'offline';
    service = createCommercial(options);
    await service.revalidate();
    assert.equal(service.status().active, true);
    await assert.rejects(service.requestRecovery({ email: 'other@example.com' }));
    mode = 'revoked';
    await service.revalidate();
    assert.equal(service.status().active, false);
    assert.equal(createCommercial(options).status().revoked, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
