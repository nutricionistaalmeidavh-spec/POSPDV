import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { bankBalance } from '../server/finance-advanced.js';
import { parseOfx } from '../src/ofx.js';

test('OFX é idempotente, conciliação é manual e transferência não duplica receita', () => {
  const s = initial();
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  execute(s, 'finance.bankSave', { id: a, name: 'Banco A', type: 'bank', opening: 1000 });
  execute(s, 'finance.bankSave', { id: b, name: 'Banco B', type: 'bank', opening: 0 });
  const raw = '<STMTTRN><DTPOSTED>20270101<TRNAMT>10.00<FITID>1<NAME>Recebimento</STMTTRN>';
  assert.equal(parseOfx(raw)[0].amount, 1000);
  execute(s, 'finance.ofxImport', { bankId: a, raw });
  execute(s, 'finance.ofxImport', { bankId: a, raw });
  assert.equal(s.bankEntries.length, 1);
  assert.equal(bankBalance(s, a), 1000);
  const entry = execute(s, 'finance.create', {
    name: 'Cliente',
    kind: 'receivable',
    category: 'other_income',
    amount: 1000,
    due: '2027-01-01',
    competence: '2027-01-01',
  });
  execute(s, 'finance.reconcile', { id: s.bankEntries[0].id, accountId: entry.id });
  assert.equal(entry.settlements.length, 1);
  assert.equal(bankBalance(s, a), 2000);
  execute(s, 'finance.bankTransfer', {
    id: '33333333-3333-4333-8333-333333333333',
    from: a,
    to: b,
    amount: 500,
    date: '2027-01-01',
    reason: 'Interna',
  });
  assert.equal(bankBalance(s, a), 1500);
  assert.equal(bankBalance(s, b), 500);
  assert.equal(s.accounts.length, 1);
});
test('recorrência indeterminada gera competências sem duplicar', () => {
  const s = initial();
  const id = '11111111-1111-4111-8111-111111111111';
  execute(s, 'finance.recurrenceSave', {
    id,
    name: 'Aluguel',
    kind: 'payable',
    category: 'operating',
    amount: 500,
    start: '2027-01-31',
    competence: '2027-01-01',
  });
  execute(s, 'finance.recurrenceGenerate', { until: '2027-03-31' }, Date.parse('2027-03-31T15:00:00Z'));
  execute(s, 'finance.recurrenceGenerate', { until: '2027-03-31' }, Date.parse('2027-03-31T15:00:00Z'));
  assert.deepEqual(
    s.accounts.map((a) => a.due),
    ['2027-01-31', '2027-02-28', '2027-03-31'],
  );
});
