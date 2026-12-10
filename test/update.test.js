import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import update from '../desktop/update.cjs';
test('updater only accepts exact release assets and verified installer bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pospdv-update-'));
  const data = Buffer.from('example installer bytes');
  const sha = createHash('sha256').update(data).digest('hex');
  const name = 'POSPDV-Setup-0.3.0.exe';
  const base = 'https://github.com/nutricionistaalmeidavh-spec/POSPDV/releases/download/v0.3.0/';
  const release = {
    tag_name: 'v0.3.0',
    assets: [
      { name, size: data.length, browser_download_url: base + name },
      { name: 'SHA256SUMS.txt', browser_download_url: base + 'SHA256SUMS.txt' },
    ],
  };
  try {
    const fetcher = async (url) => new Response(url.endsWith('.txt') ? sha + '  ' + name + '\n' : data);
    const file = await update.downloadVerified(release, dir, fetcher);
    assert.deepEqual(readFileSync(file.file), data);
    assert.equal(await update.verifyFile(file.file, sha), true);
    const before = readdirSync(dir).length;
    await assert.rejects(
      update.downloadVerified(
        release,
        dir,
        async (url) => new Response(url.endsWith('.txt') ? '0'.repeat(64) + '  ' + name : data),
      ),
    );
    assert.equal(readdirSync(dir).length, before);
    assert.throws(() => update.assetsFor({ ...release, prerelease: true }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
