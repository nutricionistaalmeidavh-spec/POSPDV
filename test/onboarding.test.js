import test from 'node:test';
import assert from 'node:assert/strict';
import { guides, availableGuides, normalizeProgress, progressKey } from '../src/onboarding-model.js';

test('administrador vê todos os guias e operador não vê áreas restritas', () => {
  assert.equal(availableGuides({ role: 'admin' }).length, guides.length);
  const cashier = availableGuides({ role: 'cashier' });
  assert.ok(cashier.some((g) => g.id === 'venda'));
  assert.ok(!cashier.some((g) => g.id === 'configuracao'));
  assert.ok(!cashier.some((g) => g.id === 'produto'));
  assert.ok(availableGuides({ role: 'cashier', catalogAllowed: true }).some((g) => g.id === 'produto'));
  assert.deepEqual(availableGuides(null), []);
});

test('progresso inválido ou de guia sem permissão é descartado', () => {
  const allowed = availableGuides({ role: 'cashier' });
  assert.equal(normalizeProgress({ active: 'produto', step: 1 }, allowed).active, null);
  assert.equal(normalizeProgress({ active: 'venda', step: 999 }, allowed).step, 0);
  assert.equal(normalizeProgress({ active: 'venda', step: 1 }, allowed).step, 1);
  assert.equal(normalizeProgress(null, allowed).welcomed, false);
  assert.equal(normalizeProgress({ welcomed: true, hints: false }, allowed).hints, false);
});

test('progresso é separado por usuário local e guia tem etapas válidas', () => {
  assert.notEqual(progressKey({ id: 'a', role: 'admin' }), progressKey({ id: 'b', role: 'admin' }));
  assert.equal(new Set(guides.map((g) => g.id)).size, guides.length);
  for (const guide of guides) {
    assert.ok(guide.steps.length >= 2);
    for (const step of guide.steps) {
      assert.match(step.page, /^[a-z]+\.html$/);
      assert.ok(step.title && step.text);
    }
  }
});
