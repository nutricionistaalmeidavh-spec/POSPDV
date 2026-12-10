import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { saveLan } from '../server/lan.js';
const out = 'qa-artifacts/demo-populada';
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'pospdv-visual-'));
const portProbe = createServer();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const lanPort = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
saveLan(dir, { enabled: true, port: lanPort, generate: true });
const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: '0', POSPDV_DATA_DIR: dir, POSPDV_LOCAL_AUTH: '1', TZ: 'America/Sao_Paulo' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
const manifest = { captures: [], failures: [], photos: [], seed: {} };
try {
  const base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(Error('Server timeout')), 20000);
    child.stdout.on('data', (b) => {
      buf += b;
      const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once('exit', () => reject(Error('Server exited')));
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: 'pt-BR',
    acceptDownloads: true,
  });
  page.on('pageerror', (e) => manifest.failures.push({ page: page.url(), error: e.message }));
  const shot = async (name, p = page) => {
    await p.waitForTimeout(550);
    await p.screenshot({ path: out + '/' + name + '.png', fullPage: true, animations: 'disabled' });
    manifest.captures.push({
      name,
      url: p.url(),
      horizontalOverflow: await p.locator('body').evaluate((e) => e.scrollWidth > innerWidth + 2),
    });
  };
  const attempt = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      manifest.failures.push({ name, error: e.message });
      console.error(name, e.message);
    }
  };
  await page.goto(base + '/');
  await page.waitForURL(/login\.html/);
  await shot('00-primeiro-acesso');
  await page.fill('#form input[name=name]', 'Mariana Costa');
  await page.fill('#form input[name=username]', 'admin');
  await page.fill('#form input[name=password]', 'Demo-Visual-2026!');
  await page.click('#form button.btn.primary');
  await page.waitForURL((u) => !u.pathname.endsWith('/login.html'));
  const cmd = async (action, data) => {
    const r = await page.request.post(base + '/api/command', { data: { action, data } });
    const j = await r.json();
    assert.equal(r.status(), 200, action + ': ' + JSON.stringify(j));
    return j.result;
  };
  const date = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const products = [
    ['1001', 'Smash Burger Clássico', 2490, 'Chapa', '1568901346375-23c9450c58cd'],
    ['1002', 'Cheeseburger artesanal', 2990, 'Chapa', '1550547660-d9450f859349'],
    ['1003', 'Batata frita crocante', 1690, 'Fritadeira', '1573080496219-bb080dd4f877'],
    ['1004', 'Pizza Margherita', 4990, 'Forno', '1574071318508-1cdbab80d002'],
    ['1005', 'Salada da casa', 2590, 'Cozinha', '1512621776951-a57141f2eefd'],
    ['1006', 'Café espresso', 690, 'Bebidas', '1509042239860-f550ce710b93'],
    ['1007', 'Sorvete artesanal', 1390, 'Sobremesas', '1563805042-7684c019e1cb'],
    ['1008', 'Limonada fresca', 1190, 'Bebidas', '1621263764928-df1444c5e859'],
    ['1009', 'Burger especial da casa', 3690, 'Chapa', '1568901346375-23c9450c58cd'],
    ['1010', 'Pizza individual', 2890, 'Forno', '1574071318508-1cdbab80d002'],
    ['1011', 'Porção grande de fritas', 2490, 'Fritadeira', '1573080496219-bb080dd4f877'],
    ['1012', 'Café especial', 990, 'Bebidas', '1509042239860-f550ce710b93'],
  ];
  const cache = new Map();
  for (const [code, name, price, station, photo] of products) {
    let image = '';
    await attempt('foto ' + name, async () => {
      if (!cache.has(photo)) {
        const url =
          'https://images.unsplash.com/photo-' + photo + '?w=320&h=240&fit=crop&auto=format&fm=jpg&q=65';
        const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
        assert(r.ok, 'Foto HTTP ' + r.status);
        const buffer = Buffer.from(await r.arrayBuffer());
        assert(buffer.length < 45000, 'Foto excede limite de payload');
        cache.set(photo, 'data:image/jpeg;base64,' + buffer.toString('base64'));
        manifest.photos.push({ url, bytes: buffer.length });
      }
      image = cache.get(photo);
    });
    await cmd('product.save', { code, name, price, station, image, shelfLifeDays: 2 });
  }
  const ingredients = [
    ['PAO', 'Pão brioche', 'un', 1000, 140],
    ['CAR', 'Blend bovino', 'kg', 5000, 3290],
    ['QUE', 'Queijo cheddar', 'kg', 1000, 3890],
    ['BAT', 'Batata congelada', 'kg', 5000, 1290],
    ['FAR', 'Farinha especial', 'kg', 3000, 680],
    ['TOM', 'Tomate italiano', 'kg', 1000, 890],
    ['ALF', 'Alface americana', 'kg', 500, 750],
    ['CAF', 'Café em grãos', 'kg', 1000, 6490],
    ['LIM', 'Limão tahiti', 'kg', 2000, 690],
    ['SOR', 'Sorvete de baunilha', 'kg', 1000, 2490],
  ];
  for (const [code, name, unit, min, cost] of ingredients) {
    await cmd('ingredient.save', { code, name, unit, min, cost });
    await cmd('batch.receive', {
      code,
      lot: 'LT-' + code + '-01',
      qty: 100000,
      cost,
      manufactured: date(-2),
      expires: date(7),
    });
    await cmd('batch.receive', {
      code,
      lot: 'LT-' + code + '-02',
      qty: 35000,
      cost,
      manufactured: date(-1),
      expires: date(14),
    });
  }
  const recipes = [
    [
      '1001',
      [
        ['PAO', 1000],
        ['CAR', 160],
        ['QUE', 30],
      ],
    ],
    [
      '1002',
      [
        ['PAO', 1000],
        ['CAR', 180],
        ['QUE', 40],
      ],
    ],
    ['1003', [['BAT', 250]]],
    [
      '1004',
      [
        ['FAR', 300],
        ['TOM', 100],
        ['QUE', 120],
      ],
    ],
    [
      '1005',
      [
        ['ALF', 100],
        ['TOM', 100],
      ],
    ],
    ['1006', [['CAF', 18]]],
    ['1007', [['SOR', 150]]],
    ['1008', [['LIM', 150]]],
  ];
  for (const [code, items] of recipes)
    await cmd('recipe.save', { code, yield: 1, items: items.map(([code, qty]) => ({ code, qty })) });
  for (let i = 1; i <= 16; i++)
    await cmd('table.save', {
      id: 'M' + i,
      name: 'Mesa ' + String(i).padStart(2, '0'),
      x: 20 + ((i - 1) % 4) * 145,
      y: 20 + Math.floor((i - 1) / 4) * 115,
      area: i <= 12 ? 'Salão' : 'Varanda',
    });
  await cmd('table.reserve', { id: 'M13', reserved: true });
  await cmd('table.reserve', { id: 'M15', reserved: true });
  await cmd('cash.open', { opening: 35000 });
  await cmd('cash.move', { kind: 'supply', amount: 15000, reason: 'Troco para o almoço' });
  await cmd('cash.move', { kind: 'withdrawal', amount: 5000, reason: 'Sangria de segurança' });
  const names = [
    'Ana Ribeiro',
    'Bruno Martins',
    'Carolina Santos',
    'Diego Almeida',
    'Elisa Ferreira',
    'Felipe Rocha',
    'Gabriela Lima',
    'Henrique Costa',
    'Isabela Gomes',
    'João Pereira',
    'Luiza Nunes',
    'Marcos Souza',
  ];
  const methods = ['pix', 'credit', 'debit', 'cash'];
  for (let i = 0; i < 48; i++) {
    let o = await cmd('order.open', { channel: i % 4 === 0 ? 'Retirada' : 'Balcão' });
    await cmd('order.customer', { id: o.id, customer: names[i % names.length] });
    for (let j = 0; j < 2 + (i % 3); j++)
      o = await cmd('order.add', {
        id: o.id,
        code: products[(i + j * 3) % products.length][0],
        qty: 1 + (i % 2),
      });
    await cmd('order.pay', { id: o.id, payments: [{ method: methods[i % 4], amount: o.total }] });
  }
  for (let i = 1; i <= 9; i++) {
    let o = await cmd('order.open', { table: 'M' + i });
    await cmd('order.customer', { id: o.id, customer: names[i - 1] });
    for (let j = 0; j < 3; j++)
      o = await cmd('order.add', {
        id: o.id,
        code: products[(i + j * 2) % products.length][0],
        qty: 1 + (j % 2),
        notes: j === 0 ? 'Sem cebola' : '',
      });
    if (i !== 9) await cmd('order.send', { id: o.id });
    if (i === 8) await cmd('order.requestClose', { id: o.id });
  }
  for (let i = 1; i <= 3; i++) {
    await cmd('delivery.driver', {
      id: 'D' + i,
      name: ['Rafael Melo', 'Pedro Ribeiro', 'Camila Dias'][i - 1],
      phone: '(16) 90000-000' + i,
    });
    await cmd('delivery.zone', {
      id: 'Z' + i,
      name: ['Centro', 'Zona Sul', 'Jardim América'][i - 1],
      fee: 400 + i * 150,
    });
  }
  for (let i = 0; i < 7; i++) {
    await attempt('delivery ' + i, async () => {
      let o = await cmd('delivery.create', {
        channel: i === 6 ? 'Retirada' : 'Delivery',
        customer: names[i],
        phone: '(16) 90000-01' + String(i).padStart(2, '0'),
        address: 'Rua Exemplo, ' + (110 + i * 13),
        zone: 'Z' + (1 + (i % 3)),
        driver: 'D' + (1 + (i % 3)),
      });
      for (let j = 0; j < 3; j++)
        o = await cmd('order.add', { id: o.id, code: products[(i + j) % products.length][0], qty: 1 });
      await cmd('order.send', { id: o.id });
      if (i >= 2) await cmd('delivery.advance', { id: o.id, expected: 'received', next: 'preparing' });
      if (i >= 4) await cmd('delivery.advance', { id: o.id, expected: 'preparing', next: 'ready' });
      if (i === 5) await cmd('delivery.advance', { id: o.id, expected: 'ready', next: 'out' });
    });
  }
  for (let i = 0; i < 10; i++) {
    const kind = i % 3 === 0 ? 'receivable' : 'payable';
    await cmd('finance.create', {
      kind,
      name: [
        'Fornecedor de carnes',
        'Distribuidora de bebidas',
        'Energia elétrica',
        'Evento corporativo',
        'Hortifruti',
        'Embalagens',
        'Aluguel comercial',
        'Internet',
        'Pedido de empresa',
        'Manutenção',
      ][i],
      amount: 19000 + i * 12700,
      category: kind === 'payable' ? 'operating' : 'other_income',
      due: date(i - 3),
      competence: date(0),
    });
  }
  const waiter = await cmd('device.save', { name: 'Lucas - Salão', role: 'waiter' });
  const kitchen = await cmd('device.save', { name: 'Terminal Chapa', role: 'kitchen' });
  await cmd('device.save', { name: 'Beatriz - Varanda', role: 'waiter' });
  await cmd('user.create', {
    name: 'Renata Silva',
    username: 'caixa',
    password: 'Demo-Caixa-2026!',
    role: 'cashier',
  });
  const state = async () => await (await page.request.get(base + '/api/state')).json();
  let s = await state();
  const tickets = s.tickets.filter((t) => t.status === 'received').slice(-16);
  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    if (i % 3 !== 0) {
      await cmd('kds.advance', { id: t.id, expected: 'received' });
      if (i % 3 === 2) await cmd('kds.advance', { id: t.id, expected: 'preparing' });
    } else if (i % 2 === 0) await cmd('kds.prioritize', { id: t.id });
  }
  s = await state();
  manifest.seed = Object.fromEntries(
    [
      'products',
      'tables',
      'orders',
      'tickets',
      'ingredients',
      'batches',
      'recipes',
      'accounts',
      'drivers',
      'zones',
      'customers',
      'users',
      'devices',
    ].map((k) => [k, s[k]?.length ?? 0]),
  );
  manifest.seed.productsWithPhotos = s.products.filter((p) => p.image).length;
  const open = async (name) => {
    const r = await page.goto(base + '/' + name + '.html');
    assert(r?.ok(), name + ' HTTP ' + r?.status());
    await page.waitForTimeout(350);
  };
  await open('index');
  await page.locator('#barcode').fill('1001');
  await page.locator('#barcode').press('Enter');
  await page.waitForTimeout(400);
  await page.locator('#barcode').fill('1003');
  await page.locator('#barcode').press('Enter');
  await page.waitForTimeout(400);
  await page.locator('#barcode').fill('1002');
  await page.locator('#barcode').press('Enter');
  await shot('01-frente-caixa-venda');
  for (const [w, h] of [
    [1366, 768],
    [1280, 720],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(300);
    const fit = await page.evaluate(() => ({
      bottom: document.querySelector('.keys .finalizar').getBoundingClientRect().bottom,
      height: document.documentElement.scrollHeight,
    }));
    assert.ok(fit.bottom <= h && fit.height <= h + 2, 'PDV não cabe em ' + w + 'x' + h);
    await shot('01b-frente-caixa-' + w + 'x' + h);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [i, name] of [
    'catalogo',
    'mesas',
    'comandas',
    'kds',
    'estoque',
    'fichas',
    'lotes',
    'delivery',
    'financeiro',
    'relatorios',
    'equipamentos',
    'configuracoes',
  ].entries()) {
    await attempt(name, async () => {
      await open(name);
      await shot(String(i + 2).padStart(2, '0') + '-' + name);
      if (name === 'kds') {
        // Paginação por coluna: a página não cresce com a fila e o total segue no topo.
        assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) <= 900 + 2);
        const rec = page.locator('.c-rec');
        const total = Number(await rec.locator('h2 span').textContent());
        assert.ok(total > 8, 'demo precisa de mais de 8 pedidos recebidos');
        assert.equal(await rec.locator('.ped').count(), 8);
        const first = await rec.locator('.ped').first().getAttribute('data-ticket');
        await rec.getByRole('button', { name: 'Próxima página' }).click();
        assert.match(await rec.locator('.pager span').textContent(), /^9–16 de \d+$/);
        assert.notEqual(await rec.locator('.ped').first().getAttribute('data-ticket'), first);
        await shot('05b-kds-pagina-2');
        await rec.getByRole('button', { name: 'Página anterior' }).click();
        assert.equal(await rec.locator('.ped').first().getAttribute('data-ticket'), first);
      }
      if (name === 'mesas') {
        await page.locator('#floor-tab').click();
        await shot('03b-mesas-planta');
      }
      if (name === 'catalogo') {
        const row = page.getByText('Smash Burger Clássico', { exact: true }).first();
        if (await row.count()) {
          await row.click();
          await shot('02b-catalogo-foto');
        }
      }
    });
  }
  const remoteBase = 'https://127.0.0.1:' + lanPort;
  for (const [name, token] of [
    ['garcom', waiter.token],
    ['cozinha-remota', kitchen.token],
  ])
    await attempt(name, async () => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'pt-BR',
        ignoreHTTPSErrors: true,
      });
      const p = await context.newPage();
      p.on('pageerror', (e) => manifest.failures.push({ page: p.url(), error: e.message }));
      try {
        await p.goto(remoteBase + '/' + name + '.html');
        await shot(name + '-login', p);
        await p.locator('input[name=token]').fill(token);
        await p.locator('#login-form button').click();
        await p.locator('#logout').waitFor({ state: 'visible' });
        await shot(name + '-autenticado', p);
        if (name === 'garcom') {
          await p.setViewportSize({ width: 390, height: 844 });
          await shot('garcom-mobile', p);
        }
      } finally {
        await context.close();
      }
    });
  await page.context().clearCookies();
  await page.goto(base + '/login.html');
  await shot('login');
  console.log(JSON.stringify(manifest, null, 2));
} finally {
  writeFileSync(out + '/manifest.json', JSON.stringify(manifest, null, 2));
  await browser?.close();
  if (child.exitCode === null) {
    child.kill();
    await once(child, 'exit');
  }
  rmSync(dir, { recursive: true, force: true });
}
if (
  manifest.failures.length ||
  manifest.seed.productsWithPhotos !== manifest.seed.products ||
  manifest.captures.some((x) => x.horizontalOverflow)
)
  process.exitCode = 1;
