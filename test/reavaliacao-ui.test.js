import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paginate, KDS_PAGE_SIZE } from '../src/kds-model.js';
import { paymentLabel, PAYMENT_LABELS } from '../src/analytics-model.js';
import { brDate } from '../src/ui-model.js';
import { rows } from '../server/reports.js';

test('KDS pagina cada coluna e corrige páginas fora do intervalo', () => {
  const list = Array.from({ length: 19 }, (_, i) => i + 1);
  assert.equal(KDS_PAGE_SIZE, 8);
  assert.deepEqual(paginate(list, 0), {
    rows: [1, 2, 3, 4, 5, 6, 7, 8],
    page: 0,
    pages: 3,
    total: 19,
    from: 1,
    to: 8,
  });
  assert.deepEqual(paginate(list, 2).rows, [17, 18, 19]);
  assert.equal(paginate(list, 2).to, 19);
  assert.equal(paginate(list, 9).page, 2, 'página além do fim volta para a última');
  assert.equal(paginate(list, -3).page, 0);
  assert.equal(paginate(list, 'x').page, 0);
  assert.deepEqual(paginate([], 4), { rows: [], page: 0, pages: 1, total: 0, from: 0, to: 0 });
  assert.equal(paginate(list.slice(0, 8), 1).page, 0, 'coluna que encolhe volta para a página válida');
});

test('formas de pagamento aparecem em português, inclusive fiado', () => {
  for (const key of ['cash', 'pix', 'credit', 'debit', 'other', 'fiado'])
    assert.ok(PAYMENT_LABELS[key] && paymentLabel(key) !== 'undefined', key);
  assert.equal(paymentLabel('fiado'), 'Fiado');
  assert.equal(paymentLabel('cash'), 'Dinheiro');
  assert.equal(paymentLabel('voucher'), 'voucher');
  assert.equal(paymentLabel(undefined), 'Outros');
});

test('relatório exportado não mostra chaves internas de pagamento', () => {
  const labels = rows({
    netByPayment: { cash: 100, pix: 200, credit: 0, debit: 0, other: 0, fiado: 0 },
  }).map(([name]) => name);
  assert.ok(labels.includes('Líquido Dinheiro (antes de devoluções)'));
  assert.ok(labels.includes('Líquido Fiado (antes de devoluções)'));
  assert.ok(!labels.some((l) => /Líquido (cash|pix|credit|debit|other|fiado|undefined)\b/.test(l)));
  assert.ok(labels.includes('Despesas operacionais (por competência)'));
});

test('datas de vencimento em dd/mm/aaaa', () => {
  assert.equal(brDate('2026-12-16'), '16/12/2026');
  assert.equal(brDate('2026-12-16T10:00:00Z'), '16/12/2026');
  assert.equal(brDate(''), '');
  assert.equal(brDate(null), '');
  assert.equal(brDate('16/12/2026'), '16/12/2026');
});

test('relatórios usam o rótulo comum em vez de mapas locais sem fiado', () => {
  const js = readFileSync(new URL('../src/relatorios.js', import.meta.url), 'utf8');
  assert.ok(!/\{\s*cash:\s*'Dinheiro'/.test(js), 'mapa local de pagamento reapareceu em relatorios.js');
  assert.ok(!/line\(k, money\(v\)\)\)\s*\.join\(''\) \+\s*\(r\.\w+/.test(js));
});
