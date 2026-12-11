import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const folder = 'qa-artifacts/customer-regressions';
for (const [width, height] of [
  [50, 30],
  [58, 30],
  [40, 30],
  [60, 40],
  [45, 28],
]) {
  const file = join(folder, 'etiqueta-' + width + 'x' + height + '.pdf');
  for (let page = 1; page <= 2; page++) {
    const output = execFileSync('pdftotext', ['-f', String(page), '-l', String(page), '-layout', file, '-'], {
      encoding: 'utf8',
    });
    const text = output.replace(/\s+/g, ' ');
    assert.match(text, /Coca Cola 2 litros/, file + ': nome ausente na página ' + page);
    assert.match(text, /R\$\s*17,49/, file + ': preço ausente na página ' + page);
    assert.match(text, /\b00123\b/, file + ': código ausente na página ' + page);
  }
}
console.log('Poppler: nome, preço e código presentes em cada uma das dez etiquetas PDF.');
