// Vault Breath: Electron main process.
// Creates the game window, wires the SmartSpectra IPC bridge, and grants
// camera-only access to the bundled local page.
'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, session } = require('electron');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

// The API key lives in .env (git-ignored). It is handed to the local page
// through the file URL's query string and never written anywhere else.
function readApiKey() {
  if (process.env.PRESAGE_API_KEY) return process.env.PRESAGE_API_KEY.trim();
  try {
    const env = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    const m = env.match(/^PRESAGE_API_KEY=(.*)$/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: '#0b0d12',
    title: 'Vault Breath',
    webPreferences: {
      preload: require.resolve('@smartspectra/node-sdk/preload'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  bindSmartSpectraIpc(win);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  const query = { key: readApiKey() };
  if (process.argv.includes('--keyboard')) query.mode = 'keyboard';
  win.loadFile(path.join(__dirname, 'index.html'), { query });
  if (process.env.VAULT_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  if (process.env.VAULT_SELFTEST) selfTest(win, process.env.VAULT_SELFTEST);
}

// Developer self-test (keyboard mode only): breathes along with the dial by
// pressing Space, saves screenshots, then quits. Usage:
//   set VAULT_SELFTEST=out-folder && npx electron . --keyboard
function selfTest(win, outDir) {
  const { guide } = require('./src/logic');
  fs.mkdirSync(outDir, { recursive: true });
  const t0 = Date.now() / 1000;
  let down = false;
  const press = setInterval(() => {
    const want = guide(Date.now() / 1000 - t0 + (win.__clockSkew || 0)) > 0.5;
    if (want !== down) {
      down = want;
      win.webContents.sendInputEvent({ type: down ? 'keyDown' : 'keyUp', keyCode: 'Space' });
    }
  }, 50);
  // The page clock (performance.now) starts at page load; read it once.
  win.webContents.once('did-finish-load', async () => {
    const pageNow = await win.webContents.executeJavaScript('performance.now()/1000');
    win.__clockSkew = pageNow - (Date.now() / 1000 - t0);
  });
  const shots = [8, 25, 50, 95];
  shots.forEach((s, i) => setTimeout(async () => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, `shot-${s}s.png`), img.toPNG());
    if (i === shots.length - 1) { clearInterval(press); app.quit(); }
  }, s * 1000));
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    const types = (details && details.mediaTypes) || [];
    const cameraOnly = types.length === 1 && types[0] === 'video';
    callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
