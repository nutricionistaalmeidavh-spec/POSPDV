import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import integration from '../desktop/integration.cjs';
const { validExternalLink, preferences } = integration;
const lan = { enabled: true, port: 3211, addresses: ['192.168.1.25'] };

test('desktop: saída externa só permite WhatsApp e cardápio do próprio servidor', () => {
  for (const url of [
    'https://wa.me/5516982338805?text=Interesse',
    'https://wa.me/5581999999999?text=Comprovante%20QA',
    'https://wa.me/5581999999999',
    'https://192.168.1.25:3211/cardapio',
    'https://192.168.1.25:3211/cardapio?mesa=mesa-1',
  ])
    assert.equal(validExternalLink(url, lan), true, url);
  for (const url of [
    'https://wa.me.evil.test/5581999999999',
    'https://wa.me@evil.test/5581999999999',
    'https://user@wa.me/5581999999999',
    'http://wa.me/5581999999999',
    'https://wa.me:444/5581999999999',
    'https://wa.me/5581999999999?redirect=evil',
    'https://wa.me/5581999999999?text=a&text=b',
    'https://wa.me/5581999999999?text=' + 'x'.repeat(2100),
    'file:///C:/Windows/system32/cmd.exe',
    'https://192.168.1.26:3211/cardapio',
    'https://192.168.1.25:9999/cardapio',
    'https://192.168.1.25:3211/api/state',
    'https://192.168.1.25:3211/cardapio?token=secret',
    'https://192.168.1.25:3211/cardapio#foo',
  ])
    assert.equal(validExternalLink(url, lan), false, url);
  assert.equal(validExternalLink('https://192.168.1.25:3211/cardapio', { ...lan, enabled: false }), false);
});

test('desktop: preferências sobrevivem à reinicialização e não aceitam chaves arbitrárias', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-prefs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = preferences(dir);
  for (const key of [
    'pospdv-favorites:admin',
    'pospdv-finance-filter:admin',
    'pospdv:onboarding:v1:user',
    'pospdv-sidebar-collapsed',
    'pospdv-card:configuracoes.html:1',
  ]) {
    assert.equal(first.get(key), null);
    first.set(key, 'QA');
    assert.equal(preferences(dir).get(key), 'QA');
  }
  assert.throws(() => first.set('pospdv-waiter', 'token'));
  assert.throws(() => first.set('__proto__', 'bad'));
  assert.throws(() => first.set('pospdv-favorites:admin', 'x'.repeat(65537)));
});
