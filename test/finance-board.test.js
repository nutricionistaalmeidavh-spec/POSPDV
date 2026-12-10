import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAccounts, financeBuckets, projectedFlow } from '../src/finance-board.js';

test('Kanban separa contas sem duplicidade; projeção ignora canceladas e liquidadas', () => {
  const accounts = [
    { id: 'a', name: 'Aluguel', kind: 'payable', amount: 1000, due: '2026-12-01', settlements: [] },
    {
      id: 'b',
      name: 'Cliente',
      kind: 'receivable',
      amount: 3000,
      due: '2026-12-15',
      settlements: [{ amount: 1000 }],
    },
    {
      id: 'c',
      name: 'Energia',
      kind: 'payable',
      amount: 100,
      due: '2026-12-01',
      settlements: [{ amount: 100 }],
    },
    {
      id: 'd',
      name: 'Outra',
      kind: 'payable',
      amount: 900,
      due: '2026-12-20',
      settlements: [],
      cancelled: true,
    },
  ];
  const today = '2026-12-10';
  const groups = financeBuckets(accounts, today);
  assert.deepEqual(
    groups.overdue.map((a) => a.id),
    ['a'],
  );
  assert.deepEqual(
    groups.partial.map((a) => a.id),
    ['b'],
  );
  assert.deepEqual(
    groups.settled.map((a) => a.id),
    ['c'],
  );
  assert.deepEqual(
    groups.cancelled.map((a) => a.id),
    ['d'],
  );
  assert.deepEqual(projectedFlow(accounts), { receivable: 2000, payable: 1000, net: 1000 });
  assert.deepEqual(
    filterAccounts(accounts, { kind: 'receivable', from: today }, today).map((a) => a.id),
    ['b'],
  );
});
