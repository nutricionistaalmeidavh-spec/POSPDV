import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPixPayload, crc16, normalizePixConfig, pixPaymentCents } from '../src/pix.js';
import { execute, initial } from '../server/domain.js';
import { cashierState } from '../server/auth.js';

const config = { type: 'email', key: 'loja@example.com', name: 'Loja São José', city: 'Ribeirão Preto' };
test('Pix local utiliza a parcela exata e checksum BR Code', () => {
  assert.equal(crc16('123456789'), '29B1');
  const amount = pixPaymentCents(2500, [
    { method: 'cash', amount: 1000 },
    { method: 'pix', amount: 1500 },
  ]);
  const payload = buildPixPayload(config, amount, 'POS1');
  assert.match(payload, /540515\.00/);
  assert.equal(payload.slice(-4), crc16(payload.slice(0, -4)));
  assert.throws(() => pixPaymentCents(100, [{ method: 'pix', amount: 99 }]));
  assert.throws(() => normalizePixConfig({ ...config, key: 'bad' }));
});
test('Configuração Pix persiste no estado e pode ser desativada', () => {
  const s = initial();
  execute(s, 'settings.pix', { config });
  assert.deepEqual(cashierState(s).settings.pix, normalizePixConfig(config));
  assert.throws(() => execute(s, 'settings.pix', { config: { ...config, key: 'bad' } }));
  assert.equal(s.settings.pix.key, config.key);
  execute(s, 'settings.pix', { config: null });
  assert.equal(s.settings.pix, null);
});
test('Contas recorrentes não liquidam automaticamente e reenvio não duplica', () => {
  const s = initial();
  const p = {
    kind: 'payable',
    category: 'operating',
    name: 'Aluguel',
    amount: 10000,
    due: '2026-01-31',
    competence: '2026-01-31',
    repeat: 3,
    requestId: '11111111-1111-4111-8111-111111111111',
  };
  execute(s, 'finance.create', p);
  assert.deepEqual(
    s.accounts.map((a) => a.due),
    ['2026-01-31', '2026-02-28', '2026-03-31'],
  );
  assert.ok(s.accounts.every((a) => !a.settlements.length));
  execute(s, 'finance.create', p);
  assert.equal(s.accounts.length, 3);
  assert.throws(() => execute(s, 'finance.create', { ...p, amount: 1 }));
  assert.equal(s.accounts.length, 3);
});

test('Recorrência personalizada aceita valores distintos e edição isolada antes de liquidar', () => {
  const s = initial();
  const p = {
    kind: 'payable',
    category: 'operating',
    name: 'Energia',
    amount: 10000,
    due: '2027-01-10',
    competence: '2027-01-01',
    repeat: 2,
    requestId: '22222222-2222-4222-8222-222222222222',
    schedule: [
      { amount: 10000, due: '2027-01-10', competence: '2027-01-01' },
      { amount: 12500, due: '2027-02-15', competence: '2027-02-01' },
    ],
  };
  execute(s, 'finance.create', p);
  execute(s, 'finance.create', p);
  assert.equal(s.accounts.length, 2);
  assert.equal(s.accounts[1].amount, 12500);
  execute(s, 'finance.editMonth', {
    id: s.accounts[1].id,
    amount: 14000,
    due: '2027-02-20',
    competence: '2027-02-01',
  });
  assert.deepEqual(
    s.accounts.map((a) => a.amount),
    [10000, 14000],
  );
  assert.equal(s.accounts[1].due, '2027-02-20');
  execute(s, 'finance.settle', { id: s.accounts[1].id, amount: 100, method: 'pix' });
  assert.throws(() =>
    execute(s, 'finance.editMonth', {
      id: s.accounts[1].id,
      amount: 100,
      due: '2027-02-20',
      competence: '2027-02-01',
    }),
  );
});
