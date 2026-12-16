const { app, BrowserWindow, dialog, Menu, shell, session } = require('electron');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { existsSync, mkdirSync } = require('node:fs');
const { once } = require('node:events');
const { rm } = require('node:fs/promises');
const { ARTISYS_WHATSAPP } = require('../server/announcements-service.cjs');
const { assetsFor, downloadVerified, verifyFile } = require('./update.cjs');
let updating = false;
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
async function startServer() {
  const root = app.getAppPath(),
    runtime = app.isPackaged
      ? join(process.resourcesPath, 'runtime', 'node.exe')
      : process.env.POSPDV_NODE || 'node';
  const data = process.env.POSPDV_DATA_DIR || join(app.getPath('userData'), 'data');
  mkdirSync(data, { recursive: true });
  if (app.isPackaged && !existsSync(runtime)) throw Error('Runtime local ausente');
  child = spawn(runtime, [join(root, 'server', 'index.js')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: '0',
      POSPDV_DATA_DIR: data,
      POSPDV_LAN: '0',
      POSPDV_LOCAL_AUTH: '1',
      POSPDV_COMMERCIAL_REQUIRED: app.isPackaged ? '1' : '0',
      NODE_ENV: app.isPackaged ? 'production' : process.env.NODE_ENV || 'development',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let log = '',
      err = '';
    const timer = setTimeout(() => reject(Error('Servidor local não iniciou: ' + err.slice(-500))), 20000);
    child.stdout.on('data', (b) => {
      log += b;
      const m = log.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.stderr.on('data', (b) => (err += b));
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('Servidor local encerrou: ' + err.slice(-500)));
      if (win && !quitting && !win.isDestroyed())
        dialog.showErrorBox('POSPDV', 'Servidor local encerrado. Reinicie o programa.');
    });
  });
}
function allowed(url) {
  try {
    return new URL(url).origin === base;
  } catch {
    return false;
  }
}
async function launch() {
  base = await startServer();
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    show: false,
    title: 'POSPDV',
    backgroundColor: '#252525',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!allowed(url)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Única saída externa: o WhatsApp fixo da ArtiSys, aberto pelo botão "Tenho interesse".
    if (url.startsWith('https://wa.me/' + ARTISYS_WHATSAPP + '?')) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return url === 'about:blank'
      ? {
          action: 'allow',
          overrideBrowserWindowOptions: {
            webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
          },
        }
      : { action: 'deny' };
  });
  win.once('ready-to-show', () => win.show());
  await win.loadURL(base + '/index.html');
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'POSPDV',
        submenu: [
          { label: 'Verificar atualizações', click: () => update(true) },
          {
            label: 'Abrir pasta de dados',
            click: () => shell.openPath(process.env.POSPDV_DATA_DIR || join(app.getPath('userData'), 'data')),
          },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { label: 'Visualização', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }] },
    ]),
  );
  if (process.argv.includes('--smoke-test')) {
    const r = await fetch(base + '/api/commercial/status');
    if (!r.ok) throw Error('API falhou');
    const data = await r.json();
    if (!data.required || data.active) throw Error('Ativação comercial não obrigatória');
    child?.kill();
    app.exit(0);
    return;
  }
  if (!process.argv.includes('--no-update-check')) setTimeout(() => update(false), 1500);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(launch)
    .catch((e) => {
      dialog.showErrorBox('Falha ao iniciar POSPDV', e.message);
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
