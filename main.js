'use strict';
const { app, BrowserWindow, ipcMain, dialog, globalShortcut, protocol, shell, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { Library } = require('./lib/library');
const { CATEGORIES } = require('./lib/categorizer');
const { Playlists } = require('./lib/playlists');
const { Assistant } = require('./lib/assistant');

let win = null;
let library = null;
let playlists = null;
let assistant = null;
let settings = { libraryPath: '', volume: 0.8, onlineLookup: true };

const userData = () => app.getPath('userData');
const settingsFile = () => path.join(userData(), 'settings.json');

function loadSettings() {
  try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch (_) {}
}
function saveSettings() {
  try {
    fs.mkdirSync(userData(), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (_) {}
}

// Only one copy of the app, so media keys always reach the right window
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}

app.setAppUserModelId('com.trendlinepros.musicplayer');
if (process.env.MUSIC_PLAYER_DATA_DIR) app.setPath('userData', process.env.MUSIC_PLAYER_DATA_DIR);

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: true } }
]);

const MIME = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm',
  '.weba': 'audio/webm', '.wma': 'audio/x-ms-wma'
};

// Streams audio files from the network share with seek (Range) support.
function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url);
      const filePath = decodeURIComponent(url.pathname.slice(1));
      if (!library || !library.isInside(filePath)) return new Response('Forbidden', { status: 403 });
      const stat = await fs.promises.stat(filePath);
      const size = stat.size;
      const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      const range = request.headers.get('range');
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        let start = m && m[1] ? parseInt(m[1], 10) : 0;
        let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
        if (m && !m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
        end = Math.min(end, size - 1);
        if (start >= size || start > end) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
        const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: {
            'Content-Type': type, 'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1)
          }
        });
      }
      const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
      return new Response(Readable.toWeb(stream), {
        status: 200, headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) }
      });
    } catch (e) {
      return new Response('Not found', { status: 404 });
    }
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    backgroundColor: '#0f1115',
    title: 'Music Player',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'src', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.on('closed', () => { win = null; });
}

// ---------- Media keys ----------
function registerMediaKeys() {
  const map = {
    MediaPlayPause: 'playpause',
    MediaNextTrack: 'next',
    MediaPreviousTrack: 'previous',
    MediaStop: 'stop'
  };
  const failed = [];
  for (const [accel, action] of Object.entries(map)) {
    try {
      const ok = globalShortcut.register(accel, () => send('media-key', action));
      if (!ok) failed.push(accel);
    } catch (_) { failed.push(accel); }
  }
  // If another app holds a key, Windows' media controls (navigator.mediaSession in the UI) still handle it.
  return failed;
}

// ---------- Updates ----------
let autoUpdater = null;
function setupUpdater() {
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch (_) { return; }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => send('update-status', { state: 'checking' }));
  autoUpdater.on('update-available', (info) => send('update-status', { state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', (info) => send('update-status', { state: 'none', version: info && info.version }));
  autoUpdater.on('download-progress', (p) => send('update-status', { state: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => send('update-status', { state: 'downloaded', version: info.version }));
  autoUpdater.on('error', (err) => send('update-status', { state: 'error', message: String((err && err.message) || err).split('\n')[0] }));
}

ipcMain.handle('update:check', async () => {
  if (!app.isPackaged || !autoUpdater) {
    send('update-status', { state: 'dev', message: 'Updates work in the installed app only.' });
    return;
  }
  try { await autoUpdater.checkForUpdates(); } catch (e) { send('update-status', { state: 'error', message: e.message }); }
});
ipcMain.handle('update:download', async () => {
  if (!autoUpdater) return;
  try { await autoUpdater.downloadUpdate(); } catch (e) { send('update-status', { state: 'error', message: e.message }); }
});
ipcMain.handle('update:install', () => {
  if (autoUpdater) setImmediate(() => autoUpdater.quitAndInstall(true, true));
});

// ---------- App / library IPC ----------
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  categories: CATEGORIES,
  settings: Object.fromEntries(Object.entries(settings).filter(([k]) => !k.startsWith('deepseekKey')))
}));

ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = ['volume', 'onlineLookup', 'lastCategory'];
  for (const k of allowed) if (k in patch) settings[k] = patch[k];
  saveSettings();
  return Object.fromEntries(Object.entries(settings).filter(([k]) => !k.startsWith('deepseekKey')));
});

ipcMain.handle('library:get', () => library.snapshot());

ipcMain.handle('library:choose', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose your music folder',
    properties: ['openDirectory'],
    defaultPath: settings.libraryPath || undefined
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return r.filePaths[0];
});

ipcMain.handle('library:setPath', async (_e, p) => {
  p = String(p || '').trim().replace(/^"|"$/g, '');
  if (!p) throw new Error('Please enter a folder');
  try {
    const st = await fs.promises.stat(p);
    if (!st.isDirectory()) throw new Error();
  } catch (_) {
    throw new Error('Cannot open that folder. Check the path and that the network share is reachable.');
  }
  settings.libraryPath = p;
  saveSettings();
  library.setRoot(p);
  await library.save();
  return library.snapshot();
});

ipcMain.handle('library:scan', async () => {
  const result = await library.scan((p) => send('scan-progress', p), { online: settings.onlineLookup !== false });
  return { result, library: library.snapshot() };
});

ipcMain.handle('library:setCategory', async (_e, artist, category) => {
  if (!CATEGORIES.includes(category)) throw new Error('Unknown category');
  await library.setArtistCategory(artist, category);
  return library.snapshot();
});

ipcMain.handle('library:cover', async (_e, filePath) => {
  if (!library.isInside(filePath)) return null;
  try {
    const mm = require('music-metadata');
    const meta = await mm.parseFile(filePath, { duration: false, skipPostHeaders: true });
    const pic = mm.selectCover(meta.common.picture);
    if (!pic) return null;
    let img = nativeImage.createFromBuffer(Buffer.from(pic.data));
    if (img.isEmpty()) return `data:${pic.format};base64,${Buffer.from(pic.data).toString('base64')}`;
    const s = img.getSize();
    if (s.width > 400) img = img.resize({ width: 400 });
    return img.toDataURL();
  } catch (_) { return null; }
});

// ---------- Playlists ----------
const plOut = () => playlists.list();
ipcMain.handle('playlists:list', () => plOut());
ipcMain.handle('playlists:create', (_e, name, tracks) => { const p = playlists.create(name, (tracks || []).filter(t => library.hasTrack(t))); return { playlist: p, playlists: plOut() }; });
ipcMain.handle('playlists:rename', (_e, id, name) => { playlists.rename(id, name); return plOut(); });
ipcMain.handle('playlists:delete', (_e, id) => { playlists.remove(id); return plOut(); });
ipcMain.handle('playlists:add', (_e, id, tracks) => { const r = playlists.addTracks(id, (tracks || []).filter(t => library.hasTrack(t))); return { added: r.added, playlists: plOut() }; });
ipcMain.handle('playlists:remove', (_e, id, tracks) => { playlists.removeTracks(id, tracks || []); return plOut(); });
ipcMain.handle('playlists:reorder', (_e, ids) => { playlists.reorder(ids); return plOut(); });
ipcMain.handle('playlists:set', (_e, id, tracks) => { playlists.setTracks(id, tracks || []); return plOut(); });

// ---------- DeepSeek API key (encrypted with Windows' DPAPI via safeStorage) ----------
function getApiKey() {
  const enc = settings.deepseekKey;
  if (!enc) return null;
  try {
    if (settings.deepseekKeyEncrypted && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'));
    }
    return Buffer.from(enc, 'base64').toString('utf8');
  } catch (_) { return null; }
}
function keyStatus() {
  const k = getApiKey();
  return { hasKey: !!k, masked: k ? (k.length > 10 ? `${k.slice(0, 3)}…${k.slice(-4)}` : '••••') : '' };
}
ipcMain.handle('ai:keyStatus', () => keyStatus());
ipcMain.handle('ai:setKey', (_e, key) => {
  key = String(key || '').trim();
  if (!key) throw new Error('Enter an API key');
  if (safeStorage.isEncryptionAvailable()) {
    settings.deepseekKey = safeStorage.encryptString(key).toString('base64');
    settings.deepseekKeyEncrypted = true;
  } else {
    settings.deepseekKey = Buffer.from(key, 'utf8').toString('base64');
    settings.deepseekKeyEncrypted = false;
  }
  saveSettings();
  return keyStatus();
});
ipcMain.handle('ai:deleteKey', () => {
  delete settings.deepseekKey;
  delete settings.deepseekKeyEncrypted;
  saveSettings();
  return keyStatus();
});
ipcMain.handle('ai:send', async (_e, text) => {
  try {
    const r = await assistant.send(text, (tool) => send('ai-step', tool));
    return { ok: true, reply: r.reply, actions: r.actions, playlists: plOut() };
  } catch (e) {
    return { ok: false, error: e.message, actions: e.actions || [], playlists: plOut() };
  }
});
ipcMain.handle('ai:reset', () => { assistant.reset(); });

ipcMain.handle('library:reveal', (_e, filePath) => {
  if (library.isInside(filePath)) shell.showItemInFolder(filePath);
});

app.whenReady().then(() => {
  loadSettings();
  library = new Library(path.join(userData(), 'library.json')).load();
  if (settings.libraryPath) library.setRoot(settings.libraryPath);
  playlists = new Playlists(path.join(userData(), 'playlists.json')).load();
  assistant = new Assistant({ getKey: getApiKey, library, playlists });
  registerMediaProtocol();
  createWindow();
  registerMediaKeys();
  setupUpdater();
  // quiet check on startup; the button shows a badge if there's something new
  if (app.isPackaged && autoUpdater) {
    setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 4000);
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
