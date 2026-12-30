import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { neighbours } from '../server/terminal-link.js';

const root = mkdtempSync(join(tmpdir(), 'pospdv-terminal-'));
const running = new Set();
test.after(async () => {
  for (const child of running)
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const key = join(root, 'key.json');
writeFileSync(key, JSON.stringify(publicKey.export({ format: 'jwk' })));
// Central de mentira com a mesma regra da real: uma licença, um limite, uma vaga por computador.
const central = join(root, 'central.json');
const setCentral = (v) => writeFileSync(central, JSON.stringify({ ...getCentral(), ...v }));
const getCentral = () =>
  existsSync(central) ? JSON.parse(readFileSync(central, 'utf8')) : { max: 1, devices: [], offline: false };
setCentral({});
const preload = join(root, 'central.mjs');
writeFileSync(
  preload,
  `
  import { createPrivateKey, sign } from 'node:crypto';
  import { readFileSync, writeFileSync } from 'node:fs';
  const file = ${JSON.stringify(central)};
  const key = createPrivateKey({ key: ${JSON.stringify(privateKey.export({ format: 'jwk' }))}, format: 'jwk' });
  const entitlement = (installationId) => {
    const payload = { licenseId: 'lic', email: 'dono@example.com', installationId, product: 'POSPDV', kind: 'COMMERCIAL', issuedAt: new Date().toISOString(), expiresAt: null };
    return { payload, signature: sign('sha256', Buffer.from(JSON.stringify(payload)), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
  };
  globalThis.fetch = async (url, init) => {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    const p = init?.body ? JSON.parse(init.body) : {};
    const save = () => writeFileSync(file, JSON.stringify(s));
    const q = new URL(url);
    if (s.offline) throw Error('offline');
    if (q.pathname === '/v1/activation/verify') {
      s.devices.push(p.installationId); save();
      return Response.json({ entitlement: entitlement(p.installationId) });
    }
    if (q.pathname === '/v1/license/status')
      return Response.json({ product: 'POSPDV', active: s.devices.includes(q.searchParams.get('installationId')), expiresAt: null });
    if (q.pathname === '/v1/pospdv/terminals') {
      if (p.licenseId !== 'lic' || !s.devices.includes(p.installationId)) return Response.json({}, { status: 403 });
      if (p.action === 'check') return Response.json({ maxDevices: s.max, used: s.devices.length });
      if (p.action === 'release') { s.devices = s.devices.filter((d) => d !== p.terminalId); save(); return Response.json({ released: true }); }
      if (!s.devices.includes(p.terminalId)) {
        if (s.devices.length >= s.max) return Response.json({}, { status: 409 });
        s.devices.push(p.terminalId); save();
      }
      return Response.json({ entitlement: entitlement(p.terminalId) });
    }
    throw Error('offline');
  };
`,
);
async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}
async function start(script, dir, port, extra = {}) {
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, 'server/' + script], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      POSPDV_COMMERCIAL_REQUIRED: '1',
      POSPDV_TEST_COMMERCIAL_KEY: key,
      POSPDV_TERMINAL_PORT: String(port),
      POSPDV_TERMINAL_HOSTS: '127.0.0.1',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running.add(child);
  let out = '';
  const base = await new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => {
      const m = (out += b).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) resolve(m[0]);
    });
    child.once('exit', (c) => reject(Error('servidor encerrado: ' + c)));
  });
  const call = async (path, data, cookie = '') => {
    const r = await fetch(base + path, {
      redirect: 'manual',
      ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }),
      headers: { Cookie: cookie, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    });
    const text = await r.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: r.status, body, headers: r.headers };
  };
  return {
    base,
    call,
    login: async (username, password) =>
      (await call('/api/auth/login', { username, password })).headers.get('set-cookie')?.split(';')[0],
    async stop() {
      if (child.exitCode === null) {
        child.kill();
        await once(child, 'exit');
      }
      running.delete(child);
    },
  };
}
const folder = (name) => mkdtempSync(join(root, name + '-'));

test('segundo computador: conecta só com o código, respeita a licença e usa os mesmos dados', async () => {
  const port = await freePort();
  const mainDir = folder('principal'),
    dir = folder('segundo');
  let main = await start('index.js', mainDir, port);
  await main.call('/api/commercial/activate', { email: 'dono@example.com', code: '123456' });
  const setup = await main.call('/api/auth/setup', {
    name: 'Dono',
    username: 'dono',
    password: 'senha-do-dono',
  });
  const admin = setup.headers.get('set-cookie').split(';')[0];
  await main.call(
    '/api/command',
    {
      action: 'user.create',
      data: { name: 'Caixa', username: 'caixa', password: 'senha-do-caixa', role: 'cashier' },
    },
    admin,
  );
  const cashier = await main.login('caixa', 'senha-do-caixa');
  assert.equal((await main.call('/api/terminals', undefined, cashier)).status, 403);
  assert.equal((await main.call('/api/terminals/code', {}, cashier)).status, 403);

  // Licença de um computador: nem chega a gerar código.
  const refused = await main.call('/api/terminals/code', {}, admin);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /libera 1 computador\. Para usar em mais um/);

  setCentral({ max: 2 });
  const { body: issued } = await main.call('/api/terminals/code', {}, admin);
  assert.match(issued.code, /^[2-9A-HJKMNP-Z]{6}$/);

  const fresh = await start('index.js', dir, port);
  assert.equal((await fresh.call('/api/terminal/connect', { code: '123' })).status, 422);
  const wrong = issued.code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
  const bad = await fresh.call('/api/terminal/connect', { code: wrong });
  assert.equal(bad.body.code, 'WRONG_CODE');
  assert.equal(existsSync(join(dir, 'terminal.json')), false);
  const typed = issued.code.slice(0, 3).toLowerCase() + ' ' + issued.code.slice(3);
  const paired = await fresh.call('/api/terminal/connect', { code: typed });
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  assert.equal(getCentral().devices.length, 2);
  // Uso único.
  assert.equal((await fresh.call('/api/terminal/connect', { code: issued.code })).body.code, 'NO_CODE');
  await fresh.stop();
  const link = JSON.parse(readFileSync(join(dir, 'terminal.json'), 'utf8'));
  assert.equal(readFileSync(join(mainDir, 'terminals.json'), 'utf8').includes(link.token), false);

  let second = await start('terminal.js', dir, port);
  assert.deepEqual((await second.call('/api/commercial/status')).body, {
    active: true,
    required: false,
    terminal: true,
  });
  assert.equal((await second.call('/index.html')).status, 302);
  assert.equal((await second.call('/login.html')).status, 200);
  assert.equal((await second.call('/api/state')).status, 401);
  const a2 = await second.login('dono', 'senha-do-dono');
  const c2 = await second.login('caixa', 'senha-do-caixa');
  const events = [];
  const ws = new WebSocket(second.base.replace('http', 'ws') + '/ws/admin', {
    origin: second.base,
    headers: { Cookie: a2 },
  });
  ws.on('message', (m) => events.push(JSON.parse(m).type));
  await once(ws, 'message');

  // Venda no segundo aparece no principal e vice-versa.
  await second.call(
    '/api/command',
    {
      action: 'product.save',
      data: { code: '10', name: 'Marmita', price: 2500, stockQty: 10 },
    },
    a2,
  );
  const products = (await main.call('/api/products?codes=10', undefined, admin)).body.products;
  assert.equal(products.length, 1, 'produto criado no segundo não chegou ao principal');
  assert.equal(
    (await main.call('/api/command', { action: 'cash.open', data: { opening: 0 } }, admin)).status,
    200,
  );
  const order = await second.call('/api/command', { action: 'order.open', data: {} }, c2);
  assert.equal(order.status, 200, JSON.stringify(order.body));
  const state = (await main.call('/api/state', undefined, admin)).body;
  assert.ok(state.orders.some((o) => o.id === order.body.result.id));
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(events.includes('ready') && events.includes('changed'), events.join());
  ws.close();

  // O que é só do principal continua só nele.
  for (const [path, data] of [
    ['/api/terminals'],
    ['/api/terminals/code', {}],
    ['/api/restore', { confirm: 'RESTAURAR' }],
    ['/api/lan', { enabled: false, port: 3211 }],
    ['/api/commercial/recovery/request', { email: 'dono@example.com' }],
  ])
    assert.equal((await second.call(path, data, a2)).status, 403, path);
  // Outro site aberto neste computador não consegue usar a ponte.
  const foreign = await fetch(second.base + '/api/command', {
    method: 'POST',
    headers: { Origin: 'http://malicioso.example', 'Content-Type': 'application/json', Cookie: a2 },
    body: '{}',
  });
  assert.equal(foreign.status, 403);
  // Quem está na rede sem credencial não passa da porta.
  const outsider = await new Promise((resolve, reject) =>
    request(
      { host: '127.0.0.1', port, path: '/login.html', ca: link.cert, checkServerIdentity: () => undefined },
      (r) => resolve(r.resume().statusCode),
    )
      .on('error', reject)
      .end(),
  );
  assert.equal(outsider, 403);

  // Balança deste computador: configurada aqui, sem mexer na do principal.
  const scale = {
    path: 'COM7',
    baud: '9600',
    protocol: 'toledo',
    divisor: '1000',
    dataBits: '8',
    stopBits: '1',
    parity: 'none',
  };
  assert.equal((await second.call('/api/hardware', undefined, a2)).body.scale, false);
  assert.equal((await second.call('/api/terminal/scale', scale, c2)).status, 403);
  assert.equal((await second.call('/api/terminal/scale', { ...scale, baud: '7' }, a2)).status, 422);
  assert.equal((await second.call('/api/terminal/scale', scale, a2)).status, 200);
  const hw = (await second.call('/api/hardware', undefined, c2)).body;
  assert.deepEqual([hw.scale, hw.scalePort, hw.terminal], [true, 'COM7', true]);
  assert.equal((await main.call('/api/hardware', undefined, admin)).body.scalePort, '');
  assert.equal((await second.call('/api/hardware/weight', {})).status, 401);

  // Principal desligado: avisa, não perde a ligação e volta sozinho, mesmo sem internet.
  await main.stop();
  const down = await second.call('/index.html');
  assert.equal(down.status, 503);
  assert.match(down.body, /Procurando o computador principal/);
  assert.equal((await second.call('/api/state', undefined, a2)).status, 503);
  setCentral({ offline: true });
  main = await start('index.js', mainDir, port);
  assert.equal((await second.call('/login.html')).status, 200);
  const admin2 = await main.login('dono', 'senha-do-dono');
  const listed = (await main.call('/api/terminals', undefined, admin2)).body.terminals;
  assert.equal(listed.length, 1);
  // Sem internet a vaga não é devolvida, então o computador também não some da lista.
  assert.equal((await main.call('/api/terminals/remove', { id: link.id }, admin2)).status, 503);
  setCentral({ offline: false });

  // Endereço do principal mudou: o segundo procura e acha pelo certificado.
  await second.stop();
  writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ ...link, address: '127.0.0.9' }));
  second = await start('terminal.js', dir, port);
  for (let i = 0; i < 60 && JSON.parse(readFileSync(join(dir, 'terminal.json'))).address !== '127.0.0.1'; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.equal((await second.call('/login.html')).status, 200);

  // Remover libera a vaga e corta o acesso na hora; reconectar reaproveita a identidade.
  assert.equal((await main.call('/api/terminals/remove', { id: link.id }, admin2)).status, 200);
  assert.equal(getCentral().devices.length, 1);
  const cut = await second.call('/index.html');
  assert.equal(cut.status, 403);
  assert.match(cut.body, /desligado do principal/);
  assert.equal((await second.call('/terminal/reset', {})).status, 200);
  await second.stop();
  const again = (await main.call('/api/terminals/code', {}, admin2)).body.code;
  const reborn = await start('index.js', dir, port);
  assert.equal((await reborn.call('/api/terminal/connect', { code: again })).status, 200);
  assert.equal(JSON.parse(readFileSync(join(dir, 'terminal.json'))).id, link.id);
  // Um computador que já é principal não vira segundo por engano.
  assert.equal((await main.call('/api/terminal/connect', { code: again })).status, 409);
});

test('vaga retirada na Central derruba só o segundo computador', async () => {
  setCentral({ max: 2, devices: [], offline: false });
  const port = await freePort();
  const mainDir = folder('principal'),
    dir = folder('segundo');
  let main = await start('index.js', mainDir, port);
  await main.call('/api/commercial/activate', { email: 'dono@example.com', code: '123456' });
  const admin = (
    await main.call('/api/auth/setup', { name: 'Dono', username: 'dono', password: 'senha-do-dono' })
  ).headers
    .get('set-cookie')
    .split(';')[0];
  const { code } = (await main.call('/api/terminals/code', {}, admin)).body;
  const fresh = await start('index.js', dir, port);
  assert.equal((await fresh.call('/api/terminal/connect', { code })).status, 200);
  await fresh.stop();
  await main.stop();
  setCentral({ devices: getCentral().devices.slice(0, 1) });
  main = await start('index.js', mainDir, port);
  const second = await start('terminal.js', dir, port);
  let status;
  for (let i = 0; i < 50 && status !== 403; i++) {
    status = (await second.call('/login.html')).status;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(status, 403);
  assert.equal((await main.call('/api/commercial/status')).body.active, true);
});

test('códigos errados em excesso cancelam o código', async () => {
  const { createTerminals } = await import('../server/terminals.js');
  const dir = folder('tentativas');
  let at = 1000;
  const t = createTerminals({
    dir,
    now: () => at,
    commercial: { seats: async () => ({ maxDevices: 9, used: 1 }), claimSeat: async () => null },
  });
  await t.issue();
  const guess = { id: 'terminal-11111111-2222-4333-8444-555555555555', nonce: 'a'.repeat(64), proof: 'x' };
  for (let i = 0; i < 20; i++) await assert.rejects(t.pair(guess), { code: 'WRONG_CODE' });
  await assert.rejects(t.pair(guess), { code: 'NO_CODE' });
  await t.issue();
  at += 15 * 60 * 1000;
  assert.equal(t.pending(), null);
  await assert.rejects(t.pair(guess), { code: 'NO_CODE' });
});

test('procura cobre a rede do computador sem varrer redes enormes nem endereços públicos', () => {
  const net = (address, netmask, internal = false) => ({
    x: [{ address, netmask, internal, family: 'IPv4' }],
  });
  const home = neighbours(net('192.168.0.20', '255.255.255.0'));
  assert.equal(home.length, 253);
  assert.ok(home.includes('192.168.0.1') && !home.includes('192.168.0.20'));
  assert.equal(neighbours(net('192.168.4.20', '255.255.252.0')).length, 1021);
  const big = neighbours(net('10.5.6.7', '255.0.0.0'));
  assert.equal(big.length, 253);
  assert.ok(big.every((ip) => ip.startsWith('10.5.6.')));
  assert.equal(neighbours(net('8.8.8.8', '255.255.255.0')).length, 0);
  assert.equal(neighbours(net('127.0.0.1', '255.0.0.0', true)).length, 0);
});
