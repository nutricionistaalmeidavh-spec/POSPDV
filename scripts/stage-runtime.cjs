const { mkdirSync, copyFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
if (process.platform !== 'win32') throw Error('O instalador Windows deve ser compilado no Windows');
const dir = join(__dirname, '..', 'build-runtime');
mkdirSync(dir, { recursive: true });
copyFileSync(process.execPath, join(dir, 'node.exe'));
console.log('Node ' + process.version + ' empacotado.');

async function commercialKey() {
  const response = await fetch(
    'https://pdv-artisys.sistema-artisys.workers.dev/v1/petshop/public-key',
    { redirect: 'error', signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok) throw Error('Chave pública da Central indisponível');
  const { kty, crv, x, y } = await response.json();
  if (kty !== 'EC' || crv !== 'P-256' || !/^[A-Za-z0-9_-]{43}$/.test(x) || !/^[A-Za-z0-9_-]{43}$/.test(y))
    throw Error('Chave pública inválida');
  writeFileSync(join(__dirname, '..', 'server', 'commercial-key.json'), JSON.stringify({ kty, crv, x, y }));
}
commercialKey().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
