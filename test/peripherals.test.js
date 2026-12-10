import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, execute } from '../server/domain.js';
import { parseScaleFrame, stableCapture, decodeWeightedLabel } from '../server/peripherals/scale.js';
import { encodeEAN, eanCheck } from '../src/barcode.js';
test('serial frames reject unstable, negative and overload; two readings are required', () => {
  assert.equal(parseScaleFrame('\x02000425\x03', 'toledo').grams, 425);
  assert.equal(parseScaleFrame('\x02I\x03', 'filizola').stable, false);
  assert.equal(parseScaleFrame('\x02N\x03', 'request').stable, false);
  assert.equal(parseScaleFrame('\x02S\x03', 'request').stable, false);
  const feed = stableCapture();
  assert.equal(feed(parseScaleFrame('0,425 kg', 'stream')), null);
  assert.equal(feed(parseScaleFrame('0,425 kg', 'stream')).grams, 425);
});
test('weighted barcode validates check digit and decodes exact grams', () => {
  const payload = '200123000425',
    code = payload + eanCheck(payload);
  assert.deepEqual(decodeWeightedLabel(code, 'weight'), { productCode: '00123', grams: 425 });
  assert.throws(() => decodeWeightedLabel(payload + ((eanCheck(payload) + 1) % 10), 'weight'));
});
test('production print jobs unique per ticket and receipt per paid order', () => {
  const s = initial();
  execute(s, 'printer.save', {
    name: 'Chapa',
    transport: 'tcp',
    host: '127.0.0.1',
    port: 9100,
    paper: '80mm',
    purpose: 'station',
    station: 'Chapa',
    auto: true,
  });
  execute(s, 'printer.save', {
    name: 'Caixa',
    transport: 'tcp',
    host: '127.0.0.1',
    port: 9100,
    paper: '80mm',
    purpose: 'receipt',
    auto: true,
  });
  execute(s, 'cash.open', { opening: 0 });
  execute(s, 'product.save', { code: 'A', name: 'Lanche', price: 1000, station: 'Chapa' });
  const o = execute(s, 'order.open', {});
  execute(s, 'order.add', { id: o.id, code: 'A', qty: 1 });
  execute(s, 'order.send', { id: o.id });
  execute(s, 'order.send', { id: o.id });
  execute(s, 'order.pay', { id: o.id, payments: [{ method: 'cash', amount: 1000 }] });
  assert.equal(s.printJobs.length, 2);
  assert.equal(new Set(s.printJobs.map((x) => x.key)).size, 2);
});
test('FEFO excludes expired stock and uses earliest valid batch', () => {
  const s = initial(),
    now = Date.parse('2026-12-10T15:00:00Z');
  execute(s, 'ingredient.save', { code: 'I', name: 'Pão', unit: 'un', min: 0, cost: 100 }, now);
  execute(
    s,
    'batch.receive',
    { code: 'I', lot: 'B', qty: 2000, cost: 100, manufactured: '2026-12-09', expires: '2026-12-12' },
    now,
  );
  execute(
    s,
    'batch.receive',
    { code: 'I', lot: 'A', qty: 2000, cost: 100, manufactured: '2026-12-09', expires: '2026-12-11' },
    now,
  );
  execute(s, 'product.save', { code: 'P', name: 'Lanche', price: 1000 }, now);
  execute(s, 'recipe.save', { code: 'P', yield: 1, items: [{ code: 'I', qty: 1000 }] }, now);
  const o = execute(s, 'order.open', {}, now);
  execute(s, 'order.add', { id: o.id, code: 'P', qty: 1 }, now);
  execute(s, 'order.send', { id: o.id }, now);
  assert.equal(s.batches.find((x) => x.lot === 'A').qty, 1000);
  assert.equal(s.batches.find((x) => x.lot === 'B').qty, 2000);
  assert.equal(s.ingredients[0].qty, 3000);
});
