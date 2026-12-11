import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

test('commercial HTTP gate and email recovery preserve operational records', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-commercial-http-'));
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const key = join(dir, 'key.json');
  writeFileSync(key, JSON.stringify(publicKey.export({ format: 'jwk' })));
  const preload = join(dir, 'central-fixture.mjs');
  writeFileSync(
    preload,
    `
    import { createPrivateKey, sign } from 'node:crypto';
    const key = createPrivateKey({key:${JSON.stringify(privateKey.export({ format: 'jwk' }))},format:'jwk'});
    globalThis.fetch = async (url, init) => {
      const p = init.body ? JSON.parse(init.body) : {};
      if (String(url).includes('/activation/verify')) {
        if (p.code !== '123456') return Response.json({error:'invalid'},{status:400});
        const payload = {licenseId:'test-license',email:p.email,installationId:p.installationId,product:p.product,kind:'COMMERCIAL',issuedAt:new Date().toISOString(),expiresAt:null};
        const signature=sign('sha256',Buffer.from(JSON.stringify(payload)),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
        return Response.json({entitlement:{payload,signature}});
      }
      if (String(url).includes('/password-recovery/request')) return Response.json({accepted:true});
      if (String(url).includes('/password-recovery/verify')) return p.code==='654321' ? Response.json({verified:true,accountEmail:p.email,installationId:p.installationId}) : Response.json({error:'invalid'},{status:400});
      throw Error('offline');
    };
  `,
  );
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, 'server/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      POSPDV_LOCAL_AUTH: '0',
      POSPDV_COMMERCIAL_REQUIRED: '1',
      POSPDV_TEST_COMMERCIAL_KEY: key,
      PORT: '0',
      POSPDV_DATA_DIR: dir,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('timeout')), 10000);
    child.stdout.on('data', (b) => {
      output += b;
      const m = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('server exited'));
    });
  });
  const post = (path, data, cookie = '') =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    });
  const get = (path, cookie = '') => fetch(base + path, { headers: { Cookie: cookie } });
  assert.equal((await get('/api/state')).status, 403);
  assert.equal((await get('/api/auth/status')).status, 403);
  assert.equal(
    (await post('/api/auth/setup', { name: 'Admin', username: 'admin', password: 'old-password' })).status,
    403,
  );
  const email = 'owner@example.com';
  assert.equal((await post('/api/commercial/activate', { email, code: '123456' })).status, 200);
  assert.equal((await get('/api/state')).status, 401);
  const setup = await post('/api/auth/setup', { name: 'Admin', username: 'admin', password: 'old-password' });
  assert.equal(setup.status, 200);
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  assert.equal(
    (
      await post(
        '/api/command',
        { action: 'product.save', data: { code: 'A', name: 'Açaí', price: 1500 } },
        cookie,
      )
    ).status,
    200,
  );
  assert.equal((await post('/api/commercial/recovery/request', { email: 'wrong@example.com' })).status, 403);
  assert.equal((await post('/api/commercial/recovery/request', { email })).status, 200);
  assert.equal(
    (
      await post('/api/commercial/recovery/verify', {
        email,
        username: 'admin',
        code: '000000',
        password: 'new-password',
      })
    ).status,
    400,
  );
  // A falha de armazenamento deve impedir a troca de senha, não apagar registros ou sessões.
  const backupDir = join(dir, 'recovery-backups');
  writeFileSync(backupDir, 'bloqueio de escrita QA');
  const blocked = await post('/api/commercial/recovery/verify', {
    email,
    username: 'admin',
    code: '654321',
    password: 'new-password',
  });
  assert.notEqual(blocked.status, 200);
  assert.equal((await post('/api/auth/login', { username: 'admin', password: 'old-password' })).status, 200);
  rmSync(backupDir);
  assert.equal(
    (
      await post('/api/commercial/recovery/verify', {
        email,
        username: 'admin',
        code: '654321',
        password: 'new-password',
      })
    ).status,
    200,
  );
  assert.equal(readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).length, 1);
  assert.equal((await get('/api/state', cookie)).status, 401);
  assert.equal((await post('/api/auth/login', { username: 'admin', password: 'old-password' })).status, 401);
  const login = await post('/api/auth/login', { username: 'admin', password: 'new-password' });
  assert.equal(login.status, 200);
  const state = await (await get('/api/state', login.headers.get('set-cookie').split(';')[0])).json();
  assert.equal(state.products[0].name, 'Açaí');
});
