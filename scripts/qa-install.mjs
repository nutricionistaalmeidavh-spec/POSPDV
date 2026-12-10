import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { initial, execute } from '../server/domain.js';
import { createStore } from '../server/store.js';

const dir = process.env.POSPDV_DATA_DIR;
if (!dir) throw Error('QA data dir required');
const path = join(dir, 'pos.sqlite');
if (process.argv[2] === 'seed') {
  mkdirSync(dir, { recursive: true });
  const state = initial();
  execute(state, 'user.create', {
    name: 'Administrador antigo',
    username: 'admin',
    password: 'qa-password-1234',
    role: 'admin',
  });
  execute(state, 'product.save', { code: 'OLD', name: 'Açaí artesanal', price: 1500, station: 'Nenhum' });
  execute(state, 'cash.open', { opening: 1000 });
  const order = execute(state, 'order.open', {});
  execute(state, 'order.add', { id: order.id, code: 'OLD', qty: 2 });
  execute(state, 'order.pay', { id: order.id, payments: [{ method: 'pix', amount: 3000 }] });
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE pos_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)');
  db.prepare('INSERT INTO pos_state VALUES(1,?)').run(JSON.stringify(state));
  db.close();
} else if (process.argv[2] === 'verify') {
  const store = createStore(path);
  try {
    const state = store.read();
    assert.equal(state.products[0].name, 'Açaí artesanal');
    assert.equal(state.orders[0].status, 'paid');
    assert.equal(state.orders[0].total, 3000);
    assert.equal(state.users[0].username, 'admin');
    const installation = readFileSync(join(dir, 'commercial-installation.json'), 'utf8');
    const marker = join(dir, 'qa-original-installation.json');
    if (existsSync(marker)) assert.equal(installation, readFileSync(marker, 'utf8'));
    else writeFileSync(marker, installation);
  } finally {
    store.close();
  }
} else throw Error('Use seed or verify');
