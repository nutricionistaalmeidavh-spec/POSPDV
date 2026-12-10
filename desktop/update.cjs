const { createHash } = require('node:crypto');
const { createWriteStream, createReadStream } = require('node:fs');
const { mkdir, mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const REPO = 'nutricionistaalmeidavh-spec/POSPDV';
const MAX_SIZE = 350 * 1024 * 1024;

function assetsFor(release) {
  const tag = release.tag_name;
  if (release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(tag || ''))
    throw Error('Release inválida');
  const name = 'POSPDV-Setup-' + tag.slice(1) + '.exe';
  const base = 'https://github.com/' + REPO + '/releases/download/' + tag + '/';
  const asset = (n) => {
    const a = release.assets?.find((x) => x.name === n && x.browser_download_url === base + n);
    if (!a) throw Error('Arquivo oficial ausente: ' + n);
    return a;
  };
  return { installer: asset(name), checksums: asset('SHA256SUMS.txt') };
}
async function safeFetch(url, send, signal) {
  let current = new URL(url);
  for (let i = 0; i < 5; i++) {
    if (
      current.protocol !== 'https:' ||
      current.username ||
      current.password ||
      !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
        current.hostname,
      )
    )
      throw Error('Destino de atualização não autorizado');
    const response = await send(current.href, { redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.headers.get('location');
      if (!next) throw Error('Redirecionamento inválido');
      current = new URL(next, current);
      continue;
    }
    if (!response.ok || !response.body) throw Error('Download indisponível');
    return response;
  }
  throw Error('Redirecionamentos excessivos');
}
async function downloadVerified(release, root, send = fetch) {
  const { installer, checksums } = assetsFor(release);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(root, 'pospdv-update-'));
  const file = join(dir, installer.name);
  try {
    const signal = AbortSignal.timeout(180000);
    const manifest = await safeFetch(checksums.browser_download_url, send, signal);
    let text = '';
    for await (const chunk of Readable.fromWeb(manifest.body)) {
      text += chunk.toString('utf8');
      if (text.length > 65536) throw Error('Manifesto de checksum grande demais');
    }
    const lines = text
      .split(/\r?\n/)
      .map((line) => /^([a-f0-9]{64}) [ *](.+)$/i.exec(line))
      .filter(Boolean)
      .filter((m) => m[2] === installer.name);
    if (lines.length !== 1) throw Error('Checksum do instalador ausente ou ambíguo');
    const response = await safeFetch(installer.browser_download_url, send, signal);
    let size = 0;
    const digest = createHash('sha256');
    await pipeline(
      Readable.fromWeb(response.body),
      new Transform({
        transform(chunk, encoding, done) {
          size += chunk.length;
          if (size > MAX_SIZE) return done(Error('Instalador acima do limite'));
          digest.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(file, { flags: 'wx', mode: 0o600 }),
    );
    if (
      !size ||
      (Number.isSafeInteger(installer.size) && size !== installer.size) ||
      digest.digest('hex') !== lines[0][1].toLowerCase()
    )
      throw Error('Checksum ou tamanho do instalador não confere');
    return { file, dir, sha256: lines[0][1].toLowerCase() };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}
async function verifyFile(file, expected) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex') === expected;
}
module.exports = { assetsFor, downloadVerified, verifyFile };
