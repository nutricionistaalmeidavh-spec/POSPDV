import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const offer = {
  id: 'aviso-00000000-0000-4000-8000-000000000001',
  kind: 'OFFER',
  title: 'Oferta de teste',
  body: 'Mensagem',
  popup: true,
  publishedAt: '2026-12-15T10:00:00.000Z',
  endsAt: null,
};
const info = { ...offer, id: offer.id.slice(0, -1) + '2', kind: 'INFO', title: 'Novidade de teste' };

async function start(t, env) {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-avisos-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      CI: '',
      POSPDV_LOCAL_AUTH: '1',
      PORT: '0',
      POSPDV_DATA_DIR: dir,
      ...env,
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
    child.stdout.on('data', (b) => {
      const m = (output += b).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) resolve(m[0]);
    });
    child.once('exit', () => reject(Error('server exited')));
  });
  const post = (path, data, cookie = '') =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    });
  const get = (path, cookie = '') => fetch(base + path, { headers: { Cookie: cookie } });
  const setup = await post('/api/auth/setup', {
    name: 'Admin',
    username: 'admin',
    password: 'password-admin',
  });
  return { post, get, admin: setup.headers.get('set-cookie').split(';')[0] };
}

test('avisos: oferta só para administrador, link fixo e consulta sem dado da loja', async (t) => {
  const requests = [];
  const central = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ announcements: [offer, info] }));
  }).listen(0, '127.0.0.1');
  await once(central, 'listening');
  t.after(() => central.close());
  const { post, get, admin } = await start(t, {
    POSPDV_ANNOUNCEMENTS_ENDPOINT: 'http://127.0.0.1:' + central.address().port,
  });
  assert.equal((await get('/api/announcements')).status, 401);
  const view = await (await get('/api/announcements', admin)).json();
  assert.equal(view.unread, 2);
  assert.equal(view.popupId, offer.id);
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.deepEqual(requests, ['GET /v1/announcements?product=POSPDV&version=' + version + '&first=1']);

  await post(
    '/api/command',
    {
      action: 'user.create',
      data: { name: 'Caixa', username: 'caixa', password: 'password-caixa', role: 'cashier' },
    },
    admin,
  );
  const login = await post('/api/auth/login', { username: 'caixa', password: 'password-caixa' });
  const cashier = login.headers.get('set-cookie').split(';')[0];
  const limited = await (await get('/api/announcements', cashier)).json();
  assert.deepEqual(
    limited.items.map((x) => x.id),
    [info.id],
  );
  assert.equal((await post('/api/announcements/interest', { id: offer.id }, cashier)).status, 404);
  assert.equal((await post('/api/announcements/offers', { enabled: false }, cashier)).status, 404);

  const interest = await (await post('/api/announcements/interest', { id: offer.id }, admin)).json();
  assert.match(interest.url, /^https:\/\/wa\.me\/5516982338805\?text=/);
  assert.equal(interest.unread, 1);
  assert.equal(requests.length, 1, 'POSPDV não envia contagem de uso');
});

test('avisos: sem internet o POSPDV continua respondendo vazio', async (t) => {
  const { get, admin } = await start(t, { POSPDV_ANNOUNCEMENTS_ENDPOINT: 'http://127.0.0.1:1' });
  const view = await (await get('/api/announcements', admin)).json();
  assert.deepEqual(view, { items: [], unread: 0, popupId: null, offersEnabled: true });
});

test('avisos: desktop usa a ponte validada para abrir WhatsApp e o popup não entra na venda', () => {
  const main = readFileSync('desktop/main.cjs', 'utf8');
  assert.equal((main.match(/openExternal\(/g) || []).length, 1);
  assert.match(main, /validExternalLink\(url/);
  assert.match(readFileSync('src/announcements.js', 'utf8'), /await openExternal\(next.url\)/);
  const pages = /POPUP_PAGES = new Set\(\[([^\]]+)\]/.exec(readFileSync('src/announcements.js', 'utf8'))[1];
  assert.doesNotMatch(pages, /index|mesas|comandas|kds|garcom|delivery/);
});
