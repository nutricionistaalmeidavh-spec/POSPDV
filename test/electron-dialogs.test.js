import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('interface não usa window.prompt incompatível com Electron', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const name of readdirSync(root).filter((item) => item.endsWith('.js'))) {
    const source = readFileSync(new URL(name, root), 'utf8');
    if (/(?:\bwindow\s*\.\s*)?\bprompt\s*\(/.test(source)) offenders.push(name);
  }
  assert.deepEqual(offenders, []);
});

test('F11 envia a comanda diretamente para a API de impressão', () => {
  const source = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(source, /F11:\s*async/);
  assert.match(source, /F11:[\s\S]{0,250}printReceipt\(/);
  const actions = readFileSync(new URL('../src/receipt-actions.js', import.meta.url), 'utf8');
  assert.match(actions, /hardware\('\/print'/);
  assert.doesNotMatch(source, /F11:[\s\S]{0,250}location\.href\s*=\s*'equipamentos\.html'/);
});
