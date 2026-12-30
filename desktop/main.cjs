const { app, BrowserWindow, dialog, Menu, shell, session, ipcMain, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { existsSync, mkdirSync, readFileSync, renameSync } = require('node:fs');
const { once } = require('node:events');
const { rm } = require('node:fs/promises');
const { validExternalLink, localAddresses, preferences } = require('./integration.cjs');
const { assetsFor, downloadVerified, verifyFile } = require('./update.cjs');
const {
  SLOW_MS,
  classify,
  startServer,
  readyWithin,
  describe,
  record,
  saveDiagnostics,
} = require('./startup.cjs');
let updating = false;
let dataDir, lanAtStart;
let child,
  win,
  base,
  quitting = false;
const repo = 'nutricionistaalmeidavh-spec/POSPDV';
function versionCompare(a, b) {
  const valid = (v) => /^\d+\.\d+\.\d+$/.test(v);
  if (!valid(a) || !valid(b)) return 0;
  const x = a.split('.').map(Number),
    y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}
async function update(manual = false) {
  if (updating) return;
  updating = true;
  let downloaded;
  let launched = false;
  try {
    const r = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'POSPDV' },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 404) {
      if (manual) await dialog.showMessageBox(win, { message: 'Nenhuma release publicada.' });
      return;
    }
    if (!r.ok) throw Error('GitHub indisponível');
    const release = await r.json(),
      v = String(release.tag_name || '').replace(/^v/, '');
    if (versionCompare(v, app.getVersion()) <= 0) {
      if (manual) await dialog.showMessageBox(win, { message: 'Nenhuma atualização estável encontrada.' });
      return;
    }
    assetsFor(release);
    const response = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Atualização disponível',
      message: 'POSPDV ' + v + ' disponível',
      detail: 'Baixar e verificar o instalador oficial? O programa só será fechado após sua confirmação.',
      buttons: ['Agora não', 'Baixar e verificar'],
      defaultId: 0,
      cancelId: 0,
    });
    if (response.response !== 1) return;
    downloaded = await downloadVerified(release, join(app.getPath('temp'), 'POSPDV'));
    const confirmed = await dialog.showMessageBox(win, {
      type: 'info',
      message: 'Instalador verificado. Instalar agora?',
      detail:
        'Conclua as vendas em andamento e faça um backup antes de continuar. O POSPDV será fechado; a pasta de dados será preservada.',
      buttons: ['Agora não', 'Instalar agora'],
      defaultId: 0,
      cancelId: 0,
    });
    if (confirmed.response !== 1) return;
    if (!(await verifyFile(downloaded.file, downloaded.sha256)))
      throw Error('O instalador foi alterado após a verificação');
    const installer = spawn(downloaded.file, [], { detached: true, stdio: 'ignore', windowsHide: false });
    await once(installer, 'spawn');
    installer.unref();
    launched = true;
    app.quit();
  } catch (e) {
    if (manual || downloaded)
      await dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Não foi possível verificar atualizações.',
        detail: e.message,
      });
  } finally {
    if (downloaded && !launched) await rm(downloaded.dir, { recursive: true, force: true }).catch(() => {});
    updating = false;
  }
}
const smoke = process.argv.includes('--smoke-test');
let splash,
  lastEntry = '';
const dataFolder = () => process.env.POSPDV_DATA_DIR || join(app.getPath('userData'), 'data');
// Segundo computador: mostra o sistema do principal em vez de abrir um banco próprio.
const terminalFile = () => join(dataFolder(), 'terminal.json');
let terminalMode = false;
const manualFile = () =>
  app.isPackaged
    ? join(process.resourcesPath, 'Manual-Instalacao-POSPDV.pdf')
    : join(app.getAppPath(), 'docs', 'manual', 'Manual-Instalacao-POSPDV.pdf');
const alive = (w) => w && !w.isDestroyed();
const ask = (options) => {
  const parent = alive(win) ? win : alive(splash) ? splash : null;
  const full = { title: 'POSPDV', noLink: true, ...options };
  return parent ? dialog.showMessageBox(parent, full) : dialog.showMessageBox(full);
};
function openSplash() {
  splash = new BrowserWindow({
    width: 460,
    height: 280,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'POSPDV',
    backgroundColor: '#252525',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  splash.removeMenu();
  splash.loadFile(join(__dirname, 'splash.html')).catch(() => {});
}
function log(attempt, result) {
  lastEntry = describe({ version: app.getVersion(), result, ...attempt.info() });
  record(dataFolder(), lastEntry);
}
async function exportDiagnostics() {
  try {
    const file = saveDiagnostics(
      dataFolder(),
      [app.getPath('desktop'), app.getPath('documents'), dataFolder(), app.getPath('temp')],
      lastEntry,
    );
    shell.showItemInFolder(file);
    await ask({
      type: 'info',
      message: 'Diagnóstico salvo',
      detail:
        'Envie este arquivo ao suporte:\n' +
        file +
        '\n\nEle não contém senhas, vendas nem dados de clientes.',
    });
  } catch (e) {
    await ask({ type: 'warning', message: 'Não foi possível salvar o diagnóstico', detail: e.message });
  }
}
function spawnServer() {
  const root = app.getAppPath(),
    runtime = app.isPackaged
      ? join(process.resourcesPath, 'runtime', 'node.exe')
      : process.env.POSPDV_NODE || 'node';
  const data = dataFolder();
  mkdirSync(data, { recursive: true });
  dataDir = data;
  try {
    const cfg = JSON.parse(readFileSync(join(data, 'lan.json'), 'utf8'));
    lanAtStart = { enabled: !!(cfg.enabled && cfg.cert && cfg.key), port: cfg.port };
  } catch {
    lanAtStart = {};
  }
  terminalMode = existsSync(terminalFile());
  if (app.isPackaged && !existsSync(runtime)) throw Error('Runtime local ausente');
  const attempt = startServer({
    command: runtime,
    args: [join(root, 'server', terminalMode ? 'terminal.js' : 'index.js')],
    options: {
      cwd: root,
      env: {
        ...process.env,
        PORT: '0',
        POSPDV_DATA_DIR: data,
        POSPDV_LAN: '0',
        POSPDV_LOCAL_AUTH: '1',
        POSPDV_STARTUP_LOG: '1',
        POSPDV_COMMERCIAL_REQUIRED: app.isPackaged ? '1' : '0',
        NODE_ENV: app.isPackaged ? 'production' : process.env.NODE_ENV || 'development',
      },
    },
    onExit: () => stoppedInUse(attempt),
  });
  child = attempt.child;
  return attempt;
}
async function stoppedInUse(attempt) {
  if (quitting) return;
  log(attempt, 'Servidor interno parou durante o uso');
  if (smoke) return app.exit(1);
  for (;;) {
    const { response } = await ask({
      type: 'error',
      message: 'O POSPDV parou de responder',
      detail: 'As vendas já confirmadas estão salvas. Reinicie o programa para continuar.',
      buttons: ['Reiniciar o POSPDV', 'Salvar diagnóstico', 'Fechar'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 1) {
      await exportDiagnostics();
      continue;
    }
    if (response === 0) app.relaunch();
    return app.exit(0);
  }
}
// Demorar não é falha: o servidor continua trabalhando enquanto a pessoa decide.
async function waitUntilReady(attempt) {
  const slow = (!app.isPackaged && Number(process.env.POSPDV_STARTUP_SLOW_MS)) || SLOW_MS;
  while (!(await readyWithin(attempt.ready, slow))) {
    log(attempt, 'Partida demorada, ainda aguardando');
    if (smoke) throw Error('Servidor local não iniciou no prazo');
    const done = new AbortController();
    const settle = () => done.abort();
    attempt.ready.then(settle, settle);
    const { response } = await ask({
      type: 'info',
      message: 'O POSPDV está demorando para abrir',
      detail:
        'Este computador está lento agora, ou o antivírus está examinando os arquivos. Continue aguardando; se não abrir em alguns minutos, reinicie o computador.',
      buttons: ['Continuar aguardando', 'Tentar de novo', 'Salvar diagnóstico', 'Fechar'],
      defaultId: 0,
      cancelId: 0,
      signal: done.signal,
    });
    if (response === 1) return false;
    if (response === 2) await exportDiagnostics();
    if (response === 3) return null;
  }
  return true;
}
async function boot() {
  openSplash();
  let automatic = true;
  for (;;) {
    let attempt;
    try {
      attempt = spawnServer();
      const state = await waitUntilReady(attempt);
      if (state) {
        base = await attempt.ready;
        log(attempt, 'Aberto');
        break;
      }
      await attempt.stop();
      if (state === null) return app.quit();
      continue;
    } catch (e) {
      if (quitting) return;
      const problem = e.problem || classify((e.code || '') + ' ' + e.message);
      log(
        attempt || { info: () => ({ elapsed: 0, stage: 'antes de iniciar', error: e.message }) },
        'Falhou: ' + problem.kind,
      );
      await attempt?.stop();
      if (automatic && problem.retry) {
        automatic = false;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }
      if (smoke) return app.exit(1);
      if (!(await askRetry(problem))) return app.exit(1);
    }
  }
  await launch();
}
async function askRetry(problem) {
  for (;;) {
    const { response } = await ask({
      type: 'error',
      message: problem.message,
      detail: problem.detail,
      buttons: ['Tentar de novo', 'Salvar diagnóstico', 'Fechar'],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 1) await exportDiagnostics();
    else return response === 0;
  }
}
function allowed(url) {
  try {
    return new URL(url).origin === base;
  } catch {
    return false;
  }
}
function restart() {
  app.relaunch();
  app.quit();
}
async function leaveMain() {
  const { response } = await ask({
    type: 'question',
    message: 'Desconectar do computador principal?',
    detail:
      'Este computador volta à tela inicial. As vendas ficam no principal; lá, remova este computador em Configurações para liberar a vaga da licença.',
    buttons: ['Cancelar', 'Desconectar'],
    defaultId: 0,
    cancelId: 0,
  });
  if (response !== 1) return;
  renameSync(terminalFile(), join(dataFolder(), 'terminal-anterior.json'));
  restart();
}
async function launch() {
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const trusted = (event) =>
    win &&
    !win.isDestroyed() &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    allowed(event.senderFrame.url);
  const prefs = preferences(dataDir);
  ipcMain.handle('pospdv:copy-text', (event, value) => {
    if (!trusted(event) || typeof value !== 'string' || value.length > 2000000)
      throw Error('Cópia não autorizada ou texto muito longo');
    clipboard.writeText(value);
  });
  ipcMain.handle('pospdv:restart', (event) => {
    if (!trusted(event)) throw Error('Reinício não autorizado');
    restart();
  });
  ipcMain.handle('pospdv:open-external', async (event, url) => {
    if (
      !trusted(event) ||
      (!validExternalLink(url) &&
        !validExternalLink(url, { ...lanAtStart, addresses: lanAtStart?.enabled ? localAddresses() : [] }))
    )
      throw Error('Link externo não autorizado');
    await shell.openExternal(new URL(url).href);
  });
  ipcMain.on('pospdv:preference', (event, action, key, value) => {
    try {
      if (!trusted(event)) throw Error('Preferência não autorizada');
      if (action === 'get') event.returnValue = { ok: true, value: prefs.get(key) };
      else if (action === 'set') {
        prefs.set(key, value);
        event.returnValue = { ok: true };
      } else throw Error('Operação inválida');
    } catch (error) {
      event.returnValue = { ok: false, error: error.message };
    }
  });
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    show: false,
    title: 'POSPDV',
    backgroundColor: '#252525',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!allowed(url)) e.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    return url === 'about:blank'
      ? {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
              webSecurity: true,
              preload: undefined,
            },
          },
        }
      : { action: 'deny' };
  });
  win.webContents.on('did-create-window', (popup) => {
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', (event) => event.preventDefault());
  });
  win.once('ready-to-show', () => {
    win.show();
    if (alive(splash)) splash.destroy();
  });
  await win.loadURL(base + '/index.html');
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'POSPDV',
        submenu: [
          { label: 'Verificar atualizações', click: () => update(true) },
          {
            label: 'Abrir pasta de dados',
            click: () => shell.openPath(dataFolder()),
          },
          ...(terminalMode
            ? [{ label: 'Desconectar do computador principal', click: () => leaveMain() }]
            : []),
          { label: 'Manual de instalação', click: () => shell.openPath(manualFile()) },
          { label: 'Salvar diagnóstico para o suporte', click: () => exportDiagnostics() },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { label: 'Visualização', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }] },
    ]),
  );
  if (smoke) {
    const r = await fetch(base + '/api/commercial/status');
    if (!r.ok) throw Error('API falhou');
    const data = await r.json();
    if (!data.required || data.active) throw Error('Ativação comercial não obrigatória');
    quitting = true;
    child?.kill();
    app.exit(0);
    return;
  }
  if (!process.argv.includes('--no-update-check')) setTimeout(() => update(false), 1500);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    // Clicar de novo no atalho durante a abertura traz a tela de espera para a frente.
    const current = alive(win) && win.isVisible() ? win : splash;
    if (alive(current)) {
      if (current.isMinimized()) current.restore();
      current.focus();
    }
  });
  app
    .whenReady()
    .then(boot)
    .catch((e) => {
      if (!smoke && !quitting)
        dialog.showErrorBox(
          'O POSPDV não conseguiu abrir',
          'Reinicie o computador e tente de novo.\n\n' + e.message,
        );
      app.exit(1);
    });
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  quitting = true;
  child?.kill();
});
app.on('quit', () => child?.kill());
process.on('exit', () => child?.kill());
