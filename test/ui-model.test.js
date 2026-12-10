import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cents,
  tableView,
  tableTargets,
  floorPosition,
  floorCoordinates,
  filterOrders,
} from '../src/ui-model.js';
test('monetary input converts exact cents and rejects invalid input', () => {
  assert.equal(cents('12,34'), 1234);
  assert.equal(cents('0.1'), 10);
  for (const x of ['', '-1', '1.234', 'NaN', '1e3']) assert.throws(() => cents(x));
});
test('table occupancy and eligible destinations reflect open orders', () => {
  const ts = [
      { id: 'a', reserved: false },
      { id: 'b', reserved: true },
      { id: 'c', reserved: false },
      { id: 'd', reserved: false },
    ],
    os = [
      { id: 'o', table: 'a', status: 'open' },
      { id: 'p', table: 'd', status: 'open' },
      { id: 'q', table: 'c', status: 'paid' },
    ];
  const v = ts.map((t) => tableView(t, os));
  assert.deepEqual(
    v.map((t) => t.status),
    ['occupied', 'reserved', 'free', 'occupied'],
  );
  assert.deepEqual(
    tableTargets(v[0], v, 'transfer').map((t) => t.id),
    ['c'],
  );
  assert.deepEqual(
    tableTargets(v[0], v, 'merge').map((t) => t.id),
    ['d'],
  );
});
test('floor positions stay inside layout and round-trip', () => {
  assert.deepEqual(floorPosition(10000, 10000, 600, 420), { left: 494, top: 335 });
  assert.deepEqual(floorCoordinates(494, 335, 600, 420), { x: 10000, y: 10000 });
  assert.deepEqual(floorCoordinates(-4, 999, 600, 420), { x: 0, y: 10000 });
});
test('command filtering matches table name, customer and status', () => {
  const os = [
    { number: 1, table: 't', status: 'open', customer: 'Ana' },
    { number: 2, status: 'paid', customer: 'Ana' },
  ];
  assert.deepEqual(
    filterOrders(os, 'open', 'mesa 01', [{ id: 't', name: 'Mesa 01' }]).map((o) => o.number),
    [1],
  );
  assert.deepEqual(
    filterOrders(os, 'all', 'ana').map((o) => o.number),
    [2, 1],
  );
});
