// Agent Hub — macOS shell. Runs the local server in-process, shows it in a native
// window, and keeps running from the menu bar so scheduled tasks fire in the background.
import { app, BrowserWindow, Tray, Menu, nativeImage, shell, powerSaveBlocker, powerMonitor, dialog, safeStorage, Notification } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (!app.requestSingleInstanceLock()) app.exit(0);
app.setName('Agent Hub');
// A simple UI doesn't need the GPU: software rendering keeps the GPU helper ~110MB instead of ~350MB.
app.disableHardwareAcceleration();

process.env.DATA_DIR ||= app.getPath('userData');            // ~/Library/Application Support/Agent Hub
process.env.WORKSPACES ||= path.join(os.homedir(), 'AgentHub'); // agents' working folders
process.env.PORT ||= '3131';

let createdOnce = false;
let win = null, tray = null, port = null, quitting = false, blocker = null, awake = null, server = null;

// Hooks the server calls into (see `host()` in server.js).
globalThis.agentHubHost = {
  getLoginItem: () => app.getLoginItemSettings().openAtLogin,
  setLoginItem: on => app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true }),
  reveal: p => shell.openPath(p),
  openPath: p => shell.openPath(p),
  // vault secrets are encrypted with the macOS Keychain-backed key
  encrypt: v => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(v).toString('base64') : null),
  decrypt: v => safeStorage.decryptString(Buffer.from(v, 'base64')),
  notify: (title, body) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: false });
    n.on('click', () => showWindow());
    n.show();
  },
  busy: on => {
    // keep the Mac from sleeping while agents are working
    if (on && blocker == null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (!on && blocker != null) { powerSaveBlocker.stop(blocker); blocker = null; }
    updateTray(on);
  },
  // keep the Mac from idle-sleeping around routines / while listening for events (Settings → keep awake)
  keepAwake: on => {
    if (on && awake == null) awake = powerSaveBlocker.start('prevent-app-suspension');
    if (!on && awake != null) { powerSaveBlocker.stop(awake); awake = null; }
  },
  onBattery: () => { try { return powerMonitor.isOnBatteryPower(); } catch { return false; } },
};

function createWindow(hash) {
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 760, minHeight: 540,
    title: 'Agent Hub',
    backgroundColor: '#000000',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadURL(`http://localhost:${port}/${hash || ''}`);
  win.once('ready-to-show', () => { if (!app.getLoginItemSettings().wasOpenedAsHidden || createdOnce) win?.show(); createdOnce = true; });
  // Closing the window frees its memory (renderer + GPU, ~200MB): agents and routines keep running in the menu bar.
  win.on('close', e => { if (!quitting) { e.preventDefault(); const w = win; win = null; w.destroy(); if (process.platform === 'darwin') app.dock?.hide(); } });
  const me = win; win.on('closed', () => { if (win === me) win = null; });
  win.on('show', () => app.dock?.show());
  const local = u => u.startsWith(`http://localhost:${port}`);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!local(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
}

function showWindow(hash) {
  if (!win) { createWindow(hash); app.dock?.show(); return; }
  if (hash) win.webContents.executeJavaScript(`location.hash=${JSON.stringify(hash)};location.reload()`).catch(() => {});
  win.show(); win.focus();
}

function updateTray(busy) {
  if (!tray) return;
  tray.setToolTip(busy ? 'Agent Hub — סוכנים עובדים' : 'Agent Hub');
  tray.setTitle(busy ? ' ●' : '');
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'פתח את Agent Hub', click: () => showWindow() },
    { label: 'משימה חדשה', accelerator: 'CommandOrControl+K', click: () => showWindow('#') },
    { label: 'משימות מתוזמנות', click: () => showWindow('#schedules') },
    { type: 'separator' },
    { label: 'פתח את תיקיית העבודה', click: () => shell.openPath(process.env.WORKSPACES) },
    { type: 'separator' },
    { label: 'יציאה (עוצר סוכנים ותזמונים)', click: () => { quitting = true; app.quit(); } },
  ]));
  updateTray(false);
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { type: 'separator' }, { label: 'Quit Agent Hub', accelerator: 'Command+Q', click: () => { quitting = true; app.quit(); } }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { try { server?.stopAll(); } catch {} });
app.on('window-all-closed', () => { /* keep running in the menu bar */ });

app.whenReady().then(async () => {
  try {
    server = await import('../server.js');
    port = await server.ready;
  } catch (e) {
    dialog.showErrorBox('Agent Hub', `השרת המקומי לא עלה:\n${e.message}`);
    app.exit(1);
    return;
  }
  buildMenu();
  createTray();
  createWindow();
});
