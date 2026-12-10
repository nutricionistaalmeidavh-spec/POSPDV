import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { createStore } from '../server/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticateDevice, deviceState, deviceCommand } from '../server/devices.js';
test('device role and token rotation isolate kitchen and waiter', () => {
  const s = initial();
  const d = execute(s, 'device.save', { name: 'Cozinha', role: 'kitchen' });
  assert.ok(d.token);
  assert.equal(authenticateDevice(s, d.token).role, 'kitchen');
  assert.equal(deviceState(s, 'kitchen').orders, undefined);
  assert.throws(() => deviceCommand(s, 'order.pay', {}, authenticateDevice(s, d.token)));
  const next = execute(s, 'device.rotate', { id: d.id });
  assert.equal(authenticateDevice(s, d.token), null);
  assert.ok(authenticateDevice(s, next.token));
});
test('backup and restore keep a durable recovery snapshot and validate data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-backup-'));
  const s = createStore(join(dir, 'test.sqlite'));
  try {
    s.command('product.save', { code: 'A', name: 'A', price: 100 });
    const backup = s.exportBackup();
    s.command('product.save', { code: 'B', name: 'B', price: 100 });
    assert.throws(() => s.restoreBackup({ state: {} }));
    s.restoreBackup(backup);
    assert.deepEqual(
      s.read().products.map((x) => x.code),
      ['A'],
    );
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
