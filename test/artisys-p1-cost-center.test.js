import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { filterAccounts } from '../src/finance-board.js';

test('centro de custo persiste em todas as competências e permite busca', () => {
  const s = initial();
  const p = {
    kind: 'payable',
    name: 'Energia',
    category: 'operating',
    costCenter: 'Cozinha',
    amount: 1000,
    due: '2027-01-31',
    competence: '2027-01-01',
    repeat: 2,
    requestId: '11111111-1111-4111-8111-111111111111',
  };
  execute(s, 'finance.create', p);
  execute(s, 'finance.create', p);
  assert.equal(s.accounts.length, 2);
  assert.ok(s.accounts.every((a) => a.costCenter === 'Cozinha'));
  assert.equal(filterAccounts(s.accounts, { q: 'cozinha' }, '2027-01-01').length, 2);
  assert.throws(() => execute(s, 'finance.create', { ...p, costCenter: 'Bar' }));
  assert.throws(() => execute(s, 'finance.create', { ...p, costCenter: {} }));
});
