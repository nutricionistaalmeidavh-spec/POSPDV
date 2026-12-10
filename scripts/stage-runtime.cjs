const { mkdirSync, copyFileSync } = require('node:fs');
const { join } = require('node:path');
if (process.platform !== 'win32') throw Error('O instalador Windows deve ser compilado no Windows');
const dir = join(__dirname, '..', 'build-runtime');
mkdirSync(dir, { recursive: true });
copyFileSync(process.execPath, join(dir, 'node.exe'));
console.log('Node ' + process.version + ' empacotado.');
