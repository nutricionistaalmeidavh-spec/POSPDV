// Partida do servidor interno: espera, classificação de falhas em linguagem simples e diagnóstico.
// Não depende do Electron, para ser testada com node:test.
const { spawn } = require('node:child_process');
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const os = require('node:os');

const SLOW_MS = 90000;
const LOG_LIMIT = 60000;
const DATA_SAFE = 'Seus dados continuam guardados neste computador.';

// `retry`: vale tentar de novo sozinho uma vez, porque costuma ser passageiro.
const problems = [
  {
    kind: 'newer-data',
    match: /versão mais nova do POSPDV/i,
    message: 'Os dados são de uma versão mais nova do POSPDV',
    detail: 'Instale a versão mais recente do POSPDV por cima desta. ' + DATA_SAFE,
  },
  {
    kind: 'disk-full',
    match: /ENOSPC|disk is full|disk I\/O error/i,
    message: 'O computador está sem espaço ou com falha no disco',
    detail: 'Libere espaço no disco C: e tente de novo. Não apague a pasta do POSPDV.',
  },
  {
    kind: 'database',
    match: /not a database|malformed|Integridade do SQLite/i,
    message: 'O arquivo de dados do POSPDV está danificado',
    detail: 'Não desinstale nem apague nada. Salve o diagnóstico e envie ao suporte para recuperar os dados.',
  },
  {
    kind: 'blocked',
    match: /EPERM|EACCES|EBUSY|database is locked|unable to open database/i,
    message: 'O Windows ou o antivírus bloqueou um arquivo do POSPDV',
    detail:
      'Reinicie o computador e tente de novo. Se continuar, confira se o antivírus colocou o POSPDV em quarentena e libere o programa nele.',
    retry: true,
  },
  {
    kind: 'incomplete',
    match: /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|Cannot find (module|package)|Runtime local ausente|ENOENT/i,
    message: 'A instalação do POSPDV está incompleta',
    detail:
      'Um arquivo do programa está faltando; o antivírus pode ter removido. Execute o instalador de novo, por cima. ' +
      DATA_SAFE,
    retry: true,
  },
];
const unknown = {
  kind: 'unknown',
  message: 'O POSPDV não conseguiu abrir',
  detail: 'Tente de novo. Se continuar, reinicie o computador ou salve o diagnóstico e envie ao suporte.',
  retry: true,
};
function classify(text) {
  const found = problems.find((p) => p.match.test(text || '')) || unknown;
  return { kind: found.kind, message: found.message, detail: found.detail, retry: found.retry === true };
}

function startServer({ command, args, options, onExit }) {
  const startedAt = Date.now();
  let out = '',
    err = '',
    stage = 'carregando arquivos do programa',
    ready = false,
    stopped = false;
  const child = spawn(command, args, { ...options, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise((resolve) => {
    child.once('close', resolve);
    child.once('error', resolve);
  });
  const promise = new Promise((resolve, reject) => {
    const fail = (text) => reject(Object.assign(Error(text), { problem: classify(text) }));
    child.stdout.on('data', (b) => {
      if (ready) return;
      out = (out + b).slice(-4000);
      for (const m of out.matchAll(/POSPDV etapa: (.+)/g)) stage = m[1].trim();
      const m = out.match(/POSPDV: (http:\/\/127\.0\.0\.1:\d+)/);
      if (m) {
        ready = true;
        resolve(m[1]);
      }
    });
    child.stderr.on('data', (b) => (err = (err + b).slice(-12000)));
    child.once('error', (e) => fail((e.code || '') + ' ' + e.message));
    // `close` espera o fim da saída de erro: `exit` pode chegar antes do motivo da falha.
    child.once('close', (code) => {
      if (ready) {
        if (!stopped) onExit?.(code);
      } else fail(err || 'Encerrado com código ' + code);
    });
  });
  promise.catch(() => {});
  return {
    ready: promise,
    child,
    info: () => ({ elapsed: Date.now() - startedAt, stage, error: err.trim() }),
    async stop() {
      stopped = true;
      child.kill();
      await closed;
    },
  };
}

// Devolve `true` se o servidor ficou pronto dentro do prazo. Falha do servidor vira exceção.
async function readyWithin(ready, ms) {
  let timer;
  try {
    return await Promise.race([
      ready.then(() => true),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// O arquivo sai do computador do cliente: remove usuário do Windows e e-mails.
function redact(text) {
  const home = os.homedir();
  let value = String(text);
  for (const h of new Set([home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')]))
    if (h.length > 1) value = value.replaceAll(h, '[pasta do usuário]');
  return value.replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+/g, '[e-mail]');
}
function describe({ version, result, elapsed, stage, error }) {
  const gb = (n) => (n / 1073741824).toFixed(1) + ' GB';
  return redact(
    [
      '=== ' + new Date().toISOString() + ' ===',
      'POSPDV ' + version,
      'Resultado: ' + result,
      'Tempo: ' + (elapsed / 1000).toFixed(1) + ' s',
      'Etapa: ' + stage,
      'Sistema: ' + os.version() + ' ' + os.release() + ' ' + os.arch(),
      'Processador: ' + (os.cpus()[0]?.model || '?').trim() + ' (' + os.cpus().length + ')',
      'Memória: ' + gb(os.totalmem()) + ', livre ' + gb(os.freemem()),
      ...(error ? ['Erro:', error.slice(-6000)] : []),
      '',
      '',
    ].join('\r\n'),
  );
}
// Diagnóstico nunca impede o programa de abrir.
function record(dir, entry) {
  const file = join(dir, 'partida.log');
  try {
    appendFileSync(file, entry, { mode: 0o600 });
    const text = readFileSync(file, 'utf8');
    if (text.length > LOG_LIMIT) {
      const tail = text.slice(-LOG_LIMIT / 2);
      writeFileSync(file, tail.slice(Math.max(0, tail.indexOf('=== '))));
    }
  } catch {}
}
function saveDiagnostics(dir, targets, last = '') {
  let text = last;
  try {
    text = readFileSync(join(dir, 'partida.log'), 'utf8') || last;
  } catch {}
  let error;
  for (const target of targets) {
    const file = join(target, 'POSPDV-diagnostico.txt');
    try {
      writeFileSync(file, '\ufeff' + (text || 'Nenhuma partida registrada.'));
      return file;
    } catch (e) {
      error = e;
    }
  }
  throw error;
}

module.exports = { SLOW_MS, classify, startServer, readyWithin, redact, describe, record, saveDiagnostics };
