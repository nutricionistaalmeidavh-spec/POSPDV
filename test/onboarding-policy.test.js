import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { checkTourPolicy } from '../scripts/onboarding-policy.mjs';
import { guides } from '../src/onboarding-model.js';

const step = (page, text) => ({ page, target: '#new', title: 'Nova ação', text });
const old = [{ id: 'produto', steps: [step('catalogo.html', 'Anterior')] }];
const updated = [{ id: 'produto', steps: [...old[0].steps, step('catalogo.html', 'Nova ação')] }];
const files = ['src/catalogo.js'];
const input = { files, before: old, after: updated, pages: ['catalogo.html', 'mesas.html'] };

test('bloqueia alteração de módulo sem passo novo ou atualizado', () => {
  assert.equal(checkTourPolicy({ ...input, after: old }).length, 1);
  assert.deepEqual(checkTourPolicy(input), []);
});

test('não aceita atualização de guia de outro módulo', () => {
  assert.equal(checkTourPolicy({ ...input, files: ['src/mesas.js'] }).length, 1);
});

test('documentação e testes não exigem guia', () => {
  assert.deepEqual(checkTourPolicy({ ...input, files: ['README.md', 'test/abc.test.js'], after: old }), []);
});

test('exceção específica, justificada e inédita é aceita somente no PR correspondente', () => {
  const exception = { files, reason: 'Correção interna de desempenho sem alterar a operação do usuário.' };
  assert.deepEqual(checkTourPolicy({ ...input, after: old, exceptions: [exception] }), []);
  assert.equal(
    checkTourPolicy({ ...input, after: old, exceptions: [exception], previousExceptions: [exception] })
      .length,
    1,
  );
  assert.ok(checkTourPolicy({ ...input, after: old, exceptions: [{ files, reason: 'N/A' }] }).length);
});

test('rejeita exceção genérica ou para arquivo não alterado', () => {
  for (const path of ['src/*', 'src/mesas.js']) {
    assert.ok(
      checkTourPolicy({
        ...input,
        exceptions: [{ files: [path], reason: 'Correção interna de desempenho sem alteração na operação.' }],
      }).length,
    );
  }
});

test('remoção de etapa não conta como ampliação', () => {
  assert.equal(checkTourPolicy({ ...input, before: updated, after: old }).length, 1);
});

test('política de tour do pull request', async () => {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const base = event.pull_request.base.sha;
  assert.match(base, /^[a-f0-9]{40}$/);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  try {
    git('cat-file', '-e', base + '^{commit}');
  } catch {
    git('fetch', '--no-tags', '--depth=1', 'origin', base);
  }
  const changed = git('diff', '--no-renames', '--name-only', '-z', base, 'HEAD').split('\0').filter(Boolean);
  const previous = (path) => {
    try {
      return git('show', base + ':' + path);
    } catch {
      return null;
    }
  };
  const model = previous('src/onboarding-model.js');
  const before = model
    ? (await import('data:text/javascript;base64,' + Buffer.from(model).toString('base64'))).guides
    : [];
  const exceptionPath = 'docs/onboarding-exceptions.json';
  const exceptions = existsSync(exceptionPath) ? JSON.parse(readFileSync(exceptionPath, 'utf8')) : [];
  const oldExceptions = JSON.parse(previous(exceptionPath) || '[]');
  const pages = git('ls-files', 'src/*.html')
    .split('\n')
    .filter(Boolean)
    .map((p) => p.slice(4));
  const errors = checkTourPolicy({
    files: changed,
    before,
    after: guides,
    pages,
    exceptions,
    previousExceptions: oldExceptions,
  });
  assert.deepEqual(errors, [], errors.join('\n'));
});
