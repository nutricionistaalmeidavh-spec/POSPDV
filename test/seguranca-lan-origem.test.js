import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { saveLan, publicLan, certificateStatus, VALID_DAYS } from '../server/lan.js';

async function start(t, env) {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-sec-')),
    child = spawn(process.execPath, ['server/index.js'], {
      env: { ...process.env, NODE_ENV: '', PORT: '0', POSPDV_DATA_DIR: dir, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  let errOut = '';
  child.stderr.on('data', (b) => (errOut += b));
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      out += b;
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
  });
  return { base, stderr: () => errOut };
}

test('POSPDV_LOCAL_AUTH=0 fora de teste é ignorado: login continua obrigatório e há aviso', async (t) => {
  const { base, stderr } = await start(t, { POSPDV_LOCAL_AUTH: '0' });
  assert.equal((await fetch(base + '/api/state')).status, 401);
  assert.equal((await (await fetch(base + '/api/auth/status')).json()).required, true);
  assert.match(stderr(), /ignorado/);
});

test('POSPDV_LOCAL_AUTH=0 com NODE_ENV=test desliga o login (somente testes)', async (t) => {
  const { base } = await start(t, { POSPDV_LOCAL_AUTH: '0', NODE_ENV: 'test' });
  assert.equal((await fetch(base + '/api/state')).status, 200);
});

test('POST sem Origin só é aceito como JSON; Origin divergente é recusado', async (t) => {
  const { base } = await start(t, { POSPDV_LOCAL_AUTH: '0', NODE_ENV: 'test' });
  const body = JSON.stringify({ action: 'cash.open', data: { opening: 0 } });
  const form = await fetch(base + '/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body,
  });
  assert.equal(form.status, 403);
  const noType = await fetch(base + '/api/command', { method: 'POST', body });
  assert.equal(noType.status, 403);
  const evil = await fetch(base + '/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
    body,
  });
  assert.equal(evil.status, 403);
  const ok = await fetch(base + '/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body,
  });
  assert.equal(ok.status, 200);
  const same = await fetch(base + '/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ action: 'cash.close', data: { counted: 0 } }),
  });
  assert.equal(same.status, 200);
});

test('certificado gerado vale 825 dias e o status avisa 30 dias antes e quando vence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-cert-'));
  try {
    saveLan(dir, { enabled: false, port: 3211, generate: true });
    const c = publicLan(dir).certificate;
    assert.ok(c.daysLeft >= VALID_DAYS - 1 && c.daysLeft <= VALID_DAYS);
    assert.equal(c.expiringSoon, false);
    assert.equal(c.expired, false);
    const to = Date.parse(c.validTo);
    const cert = JSON.parse(readFileSync(join(dir, 'lan.json'), 'utf8')).cert;
    const soon = certificateStatus(cert, to - 10 * 86400000);
    assert.equal(soon.expiringSoon, true);
    assert.equal(soon.daysLeft, 10);
    const gone = certificateStatus(cert, to + 1000);
    assert.equal(gone.expired, true);
    assert.equal(certificateStatus(null), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
