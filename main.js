'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, Menu, Tray, clipboard, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

app.setName('Kubik Launcher');
app.setAppUserModelId('ru.kubik.launcher');

function bgLog(line) {
  try {
    fs.appendFileSync(path.join(USER_DATA, 'bg.log'), new Date().toISOString() + ' ' + line + '\n');
  } catch {}
}

const START_AT = Date.now();
function markTiming(name) {
  if (process.env.KUBIK_TIMING) console.log('[timing]', name, Date.now() - START_AT);
}
markTiming('module-loaded');

const APP_DATA = app.getPath('appData');
const USER_DATA = path.join(APP_DATA, '.KubikLauncher');
const LEGACY_DIRS = [path.join(APP_DATA, 'KubikLauncher'), path.join(APP_DATA, '.kubic-launcher')];
app.setPath('userData', USER_DATA);
app.setPath('sessionData', path.join(USER_DATA, 'cache', 'chromium'));

function writeCrashLog(kind, error) {
  try {
    const detail = error && error.stack ? error.stack : String((error && error.message) || error);
    fs.appendFileSync(
      path.join(USER_DATA, 'launcher-crash.log'),
      `${new Date().toISOString()} [${kind}] ${detail}\n`,
    );
  } catch {
    /* лог не критичен */
  }
}

process.on('uncaughtException', (error) => {
  writeCrashLog('uncaughtException', error);
  console.error('[uncaughtException]', error && error.stack ? error.stack : error);
});
process.on('unhandledRejection', (reason) => {
  writeCrashLog('unhandledRejection', reason);
  console.error('[unhandledRejection]', reason);
});

const paths = require('./src/main/paths');
const store = require('./src/main/store');
const secrets = require('./src/main/secrets');
const { isNetworkError } = require('./src/main/neterr');
const firebaseAuth = require('./src/main/firebase-auth');
const mojang = require('./src/main/mojang');
const instances = require('./src/main/instances');
const importer = require('./src/main/importer');
const launcher = require('./src/main/launch');
const ely = require('./src/main/ely');
const microsoft = require('./src/main/microsoft');
const modrinth = require('./src/main/modrinth');
const translate = require('./src/main/translate');
const javaManager = require('./src/main/java');
const gameOptions = require('./src/main/options');
const crash = require('./src/main/crash');
const diagnose = require('./src/main/diagnose');
const shots = require('./src/main/shots');
const packs = require('./src/main/packs');
const worlds = require('./src/main/worlds');
const serverPing = require('./src/main/servers');
const curseforge = require('./src/main/curseforge');
const packfile = require('./src/main/packfile');
const friends = require('./src/main/friends');
const rpc = require('./src/main/rpc');
const cloud = require('./src/main/cloud');
const updater = require('./src/main/updater');
const skinhub = require('./src/main/skinhub');
const { ensureDir, exists, formatBytes } = require('./src/main/util');

let mainWindow = null;
let tray = null;
let quitting = false;

paths.setConfigDir(USER_DATA);

function moveIfFree(from, to) {
  try {
    if (exists(from) && !exists(to)) fs.renameSync(from, to);
  } catch {
    /* Р СР С‘Р С–РЎР‚Р В°РЎвЂ Р С‘РЎРЏ Р Р…Р Вµ Р С”РЎР‚Р С‘РЎвЂљР С‘РЎвЂЎР Р…Р В° */
  }
}

const CHROMIUM_DIRS = [
  'blob_storage', 'Code Cache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUCache',
  'Local Storage', 'Network', 'Session Storage', 'Shared Dictionary', 'DIPS',
  'Local State', 'Preferences', 'Crashpad',
];

const MIGRATE_ENTRIES = ['versions', 'libraries', 'assets', 'runtime', 'cache', 'logs', 'skins'];

function migrateLegacyLayout() {
  try {
    if (!exists(USER_DATA)) {
      const legacy = LEGACY_DIRS.find((dir) => exists(dir));
      if (legacy) fs.renameSync(legacy, USER_DATA);
    } else {
      const legacy = LEGACY_DIRS.find((dir) => exists(dir));
      if (legacy) {
        for (const entry of MIGRATE_ENTRIES) moveIfFree(path.join(legacy, entry), path.join(USER_DATA, entry));
        moveIfFree(path.join(legacy, 'config.json'), path.join(USER_DATA, 'config.json'));
        moveIfFree(path.join(legacy, 'accounts.json'), path.join(USER_DATA, 'accounts.json'));
        fs.rmSync(legacy, { recursive: true, force: true });
      }
    }
    if (!exists(USER_DATA)) return;
    const dataDir = path.join(USER_DATA, 'data');
    if (exists(dataDir)) {
      for (const entry of fs.readdirSync(dataDir)) {
        if (entry === 'instances') continue;
        moveIfFree(path.join(dataDir, entry), path.join(USER_DATA, entry));
      }
      const versionsDir = ensureDir(path.join(USER_DATA, 'versions'));
      const oldInstances = path.join(dataDir, 'instances');
      if (exists(oldInstances)) {
        for (const entry of fs.readdirSync(oldInstances)) {
          moveIfFree(path.join(oldInstances, entry), path.join(versionsDir, entry));
        }
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    const versionsDir = path.join(USER_DATA, 'versions');
    if (!exists(versionsDir)) return;
    for (const entry of fs.readdirSync(versionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const gameDir = path.join(versionsDir, entry.name, '.minecraft');
      if (!exists(gameDir)) continue;
      for (const child of fs.readdirSync(gameDir)) {
        moveIfFree(path.join(gameDir, child), path.join(versionsDir, entry.name, child));
      }
      fs.rmSync(gameDir, { recursive: true, force: true });
    }
    const marker = path.join(USER_DATA, '.migrated');
    if (!exists(marker)) {
      for (const entry of CHROMIUM_DIRS) {
        const target = path.join(USER_DATA, entry);
        if (exists(target)) fs.rmSync(target, { recursive: true, force: true });
      }
      fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
    }
  } catch (error) {
    console.log('[migrate]', error.message);
  }
}

const GUIDE = [
  'Kubik Launcher РІР‚вЂќ Р С—Р В°Р С—Р С”Р В° Р В»Р В°РЎС“Р Р…РЎвЂЎР ВµРЎР‚Р В°',
  '================================',
  '',
  'versions   РІР‚вЂќ РЎРѓР В±Р С•РЎР‚Р С”Р С‘ Minecraft: Р С”Р В°Р В¶Р Т‘Р В°РЎРЏ Р Р† РЎРѓР Р†Р С•Р ВµР в„– Р С—Р В°Р С—Р С”Р Вµ (Р СР С•Р Т‘РЎвЂ№, resourcepacks,',
  '             shaderpacks, saves, config, instance.json) Р С‘ РЎвЂћР В°Р в„–Р В»РЎвЂ№ Р Р†Р ВµРЎР‚РЎРѓР С‘Р в„– Р С‘Р С–РЎР‚РЎвЂ№.',
  'libraries  РІР‚вЂќ Р С•Р В±РЎвЂ°Р С‘Р Вµ Р В±Р С‘Р В±Р В»Р С‘Р С•РЎвЂљР ВµР С”Р С‘ Р Т‘Р В»РЎРЏ Р Р†РЎРѓР ВµРЎвЂ¦ РЎРѓР В±Р С•РЎР‚Р С•Р С” (РЎРѓР С”Р В°РЎвЂЎР С‘Р Р†Р В°РЎР‹РЎвЂљРЎРѓРЎРЏ Р С•Р Т‘Р С‘Р Р… РЎР‚Р В°Р В·).',
  'assets     РІР‚вЂќ Р В·Р Р†РЎС“Р С”Р С‘, РЎРЏР В·РЎвЂ№Р С”Р С‘ Р С‘ РЎР‚Р ВµРЎРѓРЎС“РЎР‚РЎРѓРЎвЂ№ Minecraft.',
  'runtime    РІР‚вЂќ Java, Р С”Р С•РЎвЂљР С•РЎР‚РЎС“РЎР‹ Р В»Р В°РЎС“Р Р…РЎвЂЎР ВµРЎР‚ РЎРѓР С”Р В°РЎвЂЎР В°Р В» РЎРѓР В°Р С.',
  'cache      РІР‚вЂќ Р Р†РЎР‚Р ВµР СР ВµР Р…Р Р…РЎвЂ№Р Вµ Р В·Р В°Р С–РЎР‚РЎС“Р В·Р С”Р С‘ (Р СР С•Р В¶Р Р…Р С• РЎС“Р Т‘Р В°Р В»РЎРЏРЎвЂљРЎРЉ).',
  'skins      РІР‚вЂќ skins/<id>.png РІР‚вЂќ РЎРѓР С”Р С‘Р Р…РЎвЂ№ Р С•РЎвЂћР В»Р В°Р в„–Р Р…-Р В°Р С”Р С”Р В°РЎС“Р Р…РЎвЂљР С•Р Р†.',
  'logs       РІР‚вЂќ Р В»Р С•Р С–Р С‘ Р В·Р В°Р С—РЎС“РЎРѓР С”Р С•Р Р† Р С‘Р С–РЎР‚РЎвЂ№.',
  'config.json    РІР‚вЂќ Р Р…Р В°РЎРѓРЎвЂљРЎР‚Р С•Р в„–Р С”Р С‘ Р В»Р В°РЎС“Р Р…РЎвЂЎР ВµРЎР‚Р В°.',
  'accounts.json  РІР‚вЂќ Р В°Р С”Р С”Р В°РЎС“Р Р…РЎвЂљРЎвЂ№ (Р Р…Р С‘Р С”, РЎвЂљР С•Р С”Р ВµР Р…РЎвЂ№). Р СњР С‘РЎвЂЎР ВµР С–Р С• РЎС“Р Т‘Р В°Р В»РЎРЏРЎвЂљРЎРЉ Р Р…Р Вµ Р Р…РЎС“Р В¶Р Р…Р С•.',
  '',
  'Р В§РЎвЂљР С•Р В±РЎвЂ№ Р Р…Р В°РЎвЂЎР В°РЎвЂљРЎРЉ: Р С•РЎвЂљР С”РЎР‚Р С•Р в„–РЎвЂљР Вµ Р В»Р В°РЎС“Р Р…РЎвЂЎР ВµРЎР‚, Р Р†РЎвЂ№Р В±Р ВµРЎР‚Р С‘РЎвЂљР Вµ Р Р…Р С‘Р С” Р С‘Р В»Р С‘ Р Р†Р С•Р в„–Р Т‘Р С‘РЎвЂљР Вµ РЎвЂЎР ВµРЎР‚Р ВµР В· Ely.by,',
  'РЎРѓР С•Р В·Р Т‘Р В°Р в„–РЎвЂљР Вµ РЎРѓР В±Р С•РЎР‚Р С”РЎС“ Р С‘ Р Р…Р В°Р В¶Р СР С‘РЎвЂљР Вµ Р’В«Р ВР С–РЎР‚Р В°РЎвЂљРЎРЉР’В».',
].join('\r\n');

function writeGuide(root) {
  try {
    const file = path.join(root, 'README.txt');
    if (!exists(file)) fs.writeFileSync(file, GUIDE, 'utf8');
  } catch {
    /* Р Р…Р Вµ Р С”РЎР‚Р С‘РЎвЂљР С‘РЎвЂЎР Р…Р С• */
  }
}

function initRoot() {
  const settings = store.getSettings();
  const root = settings.root && settings.root.trim() ? settings.root.trim() : USER_DATA;
  paths.setRoot(root);
  for (const dir of [
    paths.versions(),
    paths.libraries(),
    paths.assets(),
    paths.assetsIndexes(),
    paths.assetsObjects(),
    paths.runtime(),
    paths.cache(),
    paths.skins(),
    paths.logs(),
  ]) {
    ensureDir(dir);
  }
  writeGuide(root);
  return root;
}

function emit(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function forgetLastInstance(removedIds) {
  const settings = store.getSettings();
  const removed = Array.isArray(removedIds) ? removedIds : [removedIds];
  if (!settings.lastInstance || !removed.includes(settings.lastInstance)) return;
  const rest = instances.listInstances();
  store.saveSettings({ lastInstance: (rest[0] && rest[0].id) || '' });
}

function wrap(handler) {
  return async (event, ...args) => {
    try {
      const data = await handler(...args);
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: error && error.message ? error.message : String(error),
        logFile: (error && error.logFile) || null,
        code: (error && error.code) || null,
        meta: (error && error.meta) || null,
      };
    }
  };
}

function setTaskbarProgress(value) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.setProgressBar(value);
  } catch {
    /* Р С•Р С”Р Р…Р С• Р СР С•Р С–Р В»Р С• Р В·Р В°Р С”РЎР‚РЎвЂ№РЎвЂљРЎРЉРЎРѓРЎРЏ */
  }
}

function progressFor(instanceId, channel = 'install:progress') {
  let lastEmit = 0;
  return (payload) => {
    const now = Date.now();
    if (now - lastEmit < 100 && payload.percent !== 100) return;
    lastEmit = now;
    const percent = Number(payload.percent);
    if (Number.isFinite(percent)) {
      setTaskbarProgress(percent >= 100 ? -1 : Math.max(0, Math.min(1, percent / 100)));
    }
    emit(channel, { instanceId, ...payload });
  };
}

const iconPath = path.join(__dirname, 'build', 'icon.png');

// Р СњР С•Р СР ВµРЎР‚ Р Р†Р ВµРЎР‚РЎРѓР С‘Р С‘ Р В±Р ВµРЎР‚РЎвЂРЎвЂљРЎРѓРЎРЏ Р С‘Р В· package.json РЎвЂ Р ВµР В»Р С‘Р С”Р С•Р С: Р В±Р ВµРЎвЂљР В° РІР‚вЂќ РЎРЊРЎвЂљР С• РЎРѓРЎС“РЎвЂћРЎвЂћР С‘Р С”РЎРѓ Р Р†Р С‘Р Т‘Р В° 1.3.0-beta.1.
function versionLabel() {
  return app.getVersion();
}

function lastInstance() {
  const settings = store.getSettings();
  const list = instances.listInstances();
  if (!list.length) return null;
  return list.find((item) => item.id === settings.lastInstance) || list[0];
}

async function launchLastFromTray() {
  try {
    const instance = lastInstance();
    const account = store.currentAccount();
    if (!instance || !account) {
      showWindow();
      return;
    }
    await launcher.launch(instance, account, {
      onProgress: () => {},
      onLog: () => {},
      onStarted: () => {},
    });
  } catch (error) {
    console.log('[tray-launch]', error.message);
  }
  showWindow();
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(iconPath);
    tray.setToolTip('Kubik Launcher');
    const instance = lastInstance();
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Р С›РЎвЂљР С”РЎР‚РЎвЂ№РЎвЂљРЎРЉ Kubik Launcher', click: () => showWindow() },
        {
          label: instance ? `Р вЂ”Р В°Р С—РЎС“РЎРѓРЎвЂљР С‘РЎвЂљРЎРЉ Р’В«${instance.name}Р’В»` : 'Р вЂ”Р В°Р С—РЎС“РЎРѓРЎвЂљР С‘РЎвЂљРЎРЉ РЎРѓР В±Р С•РЎР‚Р С”РЎС“',
          enabled: Boolean(instance),
          click: () => launchLastFromTray(),
        },
        { type: 'separator' },
        {
          label: 'Р вЂ™РЎвЂ№РЎвЂ¦Р С•Р Т‘',
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
    tray.on('double-click', () => launchLastFromTray());
  } catch (error) {
    console.log('[tray]', error.message);
  }
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  const shotSize = /^[0-9]+x[0-9]+$/.test(process.env.KUBIK_WINDOW || '') ? process.env.KUBIK_WINDOW.split('x').map(Number) : null;
  const area = screen.getPrimaryDisplay().workAreaSize;
  const maxWidth = Math.max(720, area.width - 40);
  const maxHeight = Math.max(480, area.height - 40);
  const width = Math.min(shotSize ? shotSize[0] : 1440, maxWidth);
  const height = Math.min(shotSize ? shotSize[1] : 900, maxHeight);
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: shotSize ? shotSize[0] : Math.min(1100, maxWidth),
    minHeight: shotSize ? shotSize[1] : Math.min(650, maxHeight),
    center: true,
    show: false,
    frame: false,
    backgroundColor: '#0b0d12',
    title: 'Kubik Launcher',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    markTiming('ready-to-show');
    const settings = store.getSettings();
    const hidden = process.argv.includes('--hidden') && settings.startInTray !== false;
    if (!hidden) mainWindow.show();
    updater.init(mainWindow);
    setTimeout(() => { modrinth.warmCatalog(); mojang.warmManifest(); }, 1500);
    setTimeout(() => {
      updater.promptOnStart(mainWindow).catch(() => {});
    }, 2500);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (quitting) return;
    const settings = store.getSettings();
    const keep = (settings.closeToTray === true && tray) || (settings.hideOnClose === true && launcher.running.size > 0);
    if (keep) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.KUBIK_EVAL) {
    setTimeout(async () => {
      try {
        const result = await mainWindow.webContents.executeJavaScript(process.env.KUBIK_EVAL);
        console.log('[eval]', JSON.stringify(result).slice(0, 400));
      } catch (error) {
        console.log('[eval-error]', error.message);
      }
      await new Promise((resolve) => setTimeout(resolve, Number(process.env.KUBIK_EVAL_DELAY) || 1800));
      if (process.env.KUBIK_SHOT) {
        try {
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(path.join(process.env.KUBIK_SHOT, 'eval.png'), image.toPNG());
        } catch {
          /* ignore */
        }
      }
      setTimeout(() => {
        quitting = true;
        app.quit();
      }, 400);
    }, 3000);
  }

  if (process.env.KUBIK_SHOT && !process.env.KUBIK_EVAL) {
    const dir = process.env.KUBIK_SHOT;
    setTimeout(async () => {
      const routes = [
        'home',
        'instances',
        'versions',
        'skins',
        'mods',
        'modpacks',
        'resourcepacks',
        'shaders',
        'servers',
        'friends',
        'settings',
        'logs',
      ];
      const waitForPaint = async () => {
        const deadline = Date.now() + 45000;
        let previousLength = -1;
        let stableRounds = 0;
        while (Date.now() < deadline) {
          const state = await mainWindow.webContents.executeJavaScript(`(() => {
            const page = document.getElementById('page');
            if (!page) return { ok: false, length: 0, pending: 0, busy: 0 };
            const busy = page.querySelectorAll('.skeleton, .spinner, .loading, .skeleton-card, .shimmer').length;
            const images = Array.from(page.querySelectorAll('img'));
            const pending = images.filter((img) => !img.complete || img.naturalWidth === 0).length;
            const text = page.textContent || '';
            const loading = /Р вЂ”Р В°Р С–РЎР‚РЎС“Р В¶Р В°РЎР‹|Р вЂ”Р В°Р С–РЎР‚РЎС“Р В·Р С”Р В°|Р СџР С•Р Т‘Р С•Р В¶Р Т‘Р С‘РЎвЂљР Вµ|Р ВРЎвЂ°РЎС“|Loading/.test(text);
            return {
              ok: !busy && !pending && !loading,
              length: text.length,
              pending,
              busy,
            };
          })()`);
          if (state.ok && state.length > 0 && state.length === previousLength) {
            stableRounds += 1;
            if (stableRounds >= 2) return state;
          } else {
            stableRounds = 0;
          }
          previousLength = state.length;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        return { ok: false, length: previousLength };
      };
      for (const route of routes) {
        try {
          await mainWindow.webContents.executeJavaScript(`location.hash = '#${route}'`);
          const state = await waitForPaint();
          await new Promise((resolve) => setTimeout(resolve, 1200));
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(path.join(dir, `shot-${route}.png`), image.toPNG());
          console.log('[shot]', route, state.ok ? 'ready' : 'timeout', `${state.length} РЎРѓР С‘Р СР Р†.`);
        } catch (error) {
          console.log('[shot-error]', route, error.message);
        }
      }
      quitting = true;
      app.quit();
    }, 2500);
  }

  if (process.env.KUBIK_SMOKE) {
    const limit = Number(process.env.KUBIK_SMOKE) || 12000;
    mainWindow.webContents.on('console-message', (event, level, message) => {
      console.log(`[renderer:${level}] ${message}`);
    });
    mainWindow.webContents.on('did-fail-load', (event, code, description) => {
      console.log(`[fail-load] ${code} ${description}`);
    });
    mainWindow.webContents.on('render-process-gone', (event, details) => {
      console.log('[render-process-gone]', JSON.stringify(details));
    });
    setTimeout(() => {
      console.log('[smoke] Р В·Р В°Р Р†Р ВµРЎР‚РЎв‚¬Р ВµР Р…Р С‘Р Вµ');
      quitting = true;
      app.quit();
    }, limit);
  }

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function registerIpc() {
  ipcMain.handle('rpc:update', wrap(({ activity }) => rpc.update(activity)));
  ipcMain.handle('rpc:restart', wrap(() => rpc.start()));
  ipcMain.handle('rpc:status', wrap(() => rpc.status()));

  ipcMain.handle('update:state', wrap(() => updater.getState()));
  ipcMain.handle('update:check', wrap(() => updater.check()));
  ipcMain.handle('update:download', wrap(() => updater.download()));
  ipcMain.handle('update:install', wrap(() => updater.install()));
  ipcMain.handle('update:notes', wrap(({ version }) => updater.notes(version)));

  ipcMain.handle('friends:state', wrap(() => friends.state()));
  ipcMain.handle('friends:diagnose', wrap(() => friends.diagnose()));
  ipcMain.handle('friends:regenerate', wrap(() => friends.regenerateCode()));
  ipcMain.handle('friends:setup', wrap(({ name, about }) => friends.setup({ name, about })));
  ipcMain.handle('friends:add', wrap(({ code }) => friends.addFriend(code)));
  ipcMain.handle('friends:remove', wrap(({ friendId }) => friends.removeFriend(friendId)));
  ipcMain.handle('friends:clear', wrap(({ friendId }) => friends.clearChat({ friendId })));
  ipcMain.handle('friends:profile', wrap(({ friendId }) => friends.friendProfile({ friendId })));
  ipcMain.handle('friends:profile-save', wrap((payload) => friends.updateProfile(payload || {})));
  ipcMain.handle('friends:sync-linked', wrap(() => friends.syncLinkedPacks()));
  ipcMain.handle('friends:ensure-shared', wrap(() => friends.ensureSharedInstances()));
  ipcMain.handle('friends:leave-pack', wrap(({ packId }) => friends.leavePack({ packId })));
  ipcMain.handle('friends:delete-shared', wrap(({ instanceId }) => friends.deleteSharedBuild({ instanceId })));
  ipcMain.handle('friends:heartbeat', wrap(({ status }) => friends.heartbeat(status)));
  ipcMain.handle('friends:send', wrap(({ friendId, text, kind, payload }) => friends.send({ friendId, text, kind, payload })));
  ipcMain.handle('friends:messages', wrap(({ friendId }) => friends.messages({ friendId })));
  ipcMain.handle('friends:read', wrap(({ friendId }) => friends.markRead({ friendId })));
  ipcMain.handle(
    'friends:share-pack',
    wrap(({ instanceId, friendIds }) => friends.sharePack({ instanceId, friendIds })),
  );
  ipcMain.handle('friends:add-pack', wrap(({ packId }) => friends.addPack({ packId })));
  ipcMain.handle('friends:sync-pack', wrap(({ packId }) => friends.syncPack({ packId })));

  ipcMain.handle(
    'app:info',
    wrap(() => ({
      version: app.getVersion(),
      versionLabel: versionLabel(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      root: paths.root(),
      configDir: USER_DATA,
      platform: process.platform,
      arch: process.arch,
      osVersion: os.release(),
      totalMemory: os.totalmem(),
      cpuCount: os.cpus().length,
    })),
  );

  ipcMain.handle('app:open-external', wrap(({ url }) => shell.openExternal(url)));
  ipcMain.handle(
    'app:secrets',
    wrap(() => {
      const available = secrets.available();
      const sample = 'kubik-secret';
      const roundTrip = secrets.reveal(secrets.protect(sample)) === sample;
      return { available, roundTrip };
    }),
  );
  ipcMain.handle(
    'app:firebase-auth',
    wrap(async () => {
      // Р С›РЎв‚¬Р С‘Р В±Р С”РЎС“ Р С—РЎР‚Р С•Р В±РЎР‚Р В°РЎРѓРЎвЂ№Р Р†Р В°Р ВµР С РІР‚вЂќ Р С•Р В±РЎвЂРЎР‚РЎвЂљР С”Р В° wrap РЎРѓР В°Р СР В° Р Р†Р ВµРЎР‚Р Р…РЎвЂРЎвЂљ {ok:false,error}, Р В±Р ВµР В· Р Т‘Р Р†Р С•Р в„–Р Р…Р С•Р С–Р С• ok.
      const session = await firebaseAuth.ensureSession();
      return { uid: session.uid || '' };
    }),
  );
  ipcMain.handle(
    'app:set-autostart',
    wrap(({ enabled }) => {
      const on = Boolean(enabled);
      app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: ['--hidden'] });
      store.saveSettings({ autoStart: on });
      return app.getLoginItemSettings().openAtLogin;
    }),
  );
  ipcMain.handle('app:open-path', wrap(({ target }) => shell.openPath(target)));
  ipcMain.handle(
    'app:copy-text',
    wrap(({ text }) => {
      clipboard.writeText(String(text || ''));
      return true;
    }),
  );
  ipcMain.handle(
    'app:pick-folder',
    wrap(async ({ title }) => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: title || 'Р вЂ™РЎвЂ№Р В±Р ВµРЎР‚Р С‘РЎвЂљР Вµ Р С—Р В°Р С—Р С”РЎС“',
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled ? null : result.filePaths[0];
    }),
  );

  ipcMain.handle(
    'app:pick-image',
    wrap(async ({ title, file: forced } = {}) => {
      try {
        bgLog('start forced=' + Boolean(forced));
        let file = forced;

        if (!file) {
          const result = await dialog.showOpenDialog(mainWindow, {
            title: title || 'Р вЂ™РЎвЂ№Р В±Р ВµРЎР‚Р С‘РЎвЂљР Вµ Р С”Р В°РЎР‚РЎвЂљР С‘Р Р…Р С”РЎС“',
            properties: ['openFile'],
            filters: [{ name: 'Р С™Р В°РЎР‚РЎвЂљР С‘Р Р…Р С”Р С‘', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
          });
          bgLog('dialog canceled=' + result.canceled + ' count=' + (result.filePaths || []).length);
          if (result.canceled || !result.filePaths[0]) return null;
          file = result.filePaths[0];
        } else if (!process.env.KUBIK_BG_TEST) {
          throw new Error('Р СћР ВµРЎРѓРЎвЂљР С•Р Р†РЎвЂ№Р в„– Р С—РЎС“РЎвЂљРЎРЉ Р Р†РЎвЂ№Р С”Р В»РЎР‹РЎвЂЎР ВµР Р…');
        }

        bgLog('file ' + file);
        const stat = await fs.promises.stat(file);
        bgLog('size ' + stat.size);
        if (stat.size > 25 * 1024 * 1024) throw new Error('Р С™Р В°РЎР‚РЎвЂљР С‘Р Р…Р С”Р В° Р В±Р С•Р В»РЎРЉРЎв‚¬Р Вµ 25 Р СљР вЂ');

        const ext = path.extname(file).toLowerCase() || '.jpg';
        const target = path.join(USER_DATA, 'background' + ext);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(file, target);

        const url = pathToFileURL(target).href;
        bgLog('copied ok ' + url);
        return { url };
      } catch (error) {
        bgLog('error ' + String((error && error.message) || error));
        throw error;
      }
    }),
  );

  ipcMain.handle(
    'app:pick-video',
    wrap(async ({ title, file: forced } = {}) => {
      try {
        bgLog('video start forced=' + Boolean(forced));
        let file = forced;

        if (!file) {
          const result = await dialog.showOpenDialog(mainWindow, {
            title: title || 'Р вЂ™РЎвЂ№Р В±Р ВµРЎР‚Р С‘РЎвЂљР Вµ Р Р†Р С‘Р Т‘Р ВµР С•',
            properties: ['openFile'],
            filters: [{ name: 'Р вЂ™Р С‘Р Т‘Р ВµР С•', extensions: ['mp4', 'webm', 'ogg', 'mov', 'm4v'] }],
          });
          bgLog('video dialog canceled=' + result.canceled);
          if (result.canceled || !result.filePaths[0]) return null;
          file = result.filePaths[0];
        } else if (!process.env.KUBIK_BG_TEST) {
          throw new Error('Р СћР ВµРЎРѓРЎвЂљР С•Р Р†РЎвЂ№Р в„– Р С—РЎС“РЎвЂљРЎРЉ Р Р†РЎвЂ№Р С”Р В»РЎР‹РЎвЂЎР ВµР Р…');
        }

        const stat = await fs.promises.stat(file);
        if (stat.size > 200 * 1024 * 1024) throw new Error('Р вЂ™Р С‘Р Т‘Р ВµР С• Р В±Р С•Р В»РЎРЉРЎв‚¬Р Вµ 200 Р СљР вЂ');

        const ext = path.extname(file).toLowerCase() || '.mp4';
        const target = path.join(USER_DATA, 'background-video' + ext);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(file, target);
        bgLog('video copied ok');
        return { url: pathToFileURL(target).href };
      } catch (error) {
        bgLog('video error ' + String((error && error.message) || error));
        throw error;
      }
    }),
  );

  ipcMain.handle(
    'app:pick-instance-image',
    wrap(async ({ instanceId, kind } = {}) => {
      if (!instanceId) throw new Error('Р СњР Вµ РЎС“Р С”Р В°Р В·Р В°Р Р…Р В° РЎРѓР В±Р С•РЎР‚Р С”Р В°');

      const result = await dialog.showOpenDialog(mainWindow, {
        title: kind === 'icon' ? 'Р ВР С”Р С•Р Р…Р С”Р В° РЎРѓР В±Р С•РЎР‚Р С”Р С‘' : 'Р С›Р В±Р В»Р С•Р В¶Р С”Р В° РЎРѓР В±Р С•РЎР‚Р С”Р С‘',
        properties: ['openFile'],
        filters: [{ name: 'Р С™Р В°РЎР‚РЎвЂљР С‘Р Р…Р С”Р С‘', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      });
      if (result.canceled || !result.filePaths[0]) return null;

      const file = result.filePaths[0];
      const stat = await fs.promises.stat(file);
      if (stat.size > 15 * 1024 * 1024) throw new Error('Р С™Р В°РЎР‚РЎвЂљР С‘Р Р…Р С”Р В° Р В±Р С•Р В»РЎРЉРЎв‚¬Р Вµ 15 Р СљР вЂ');

      const safeKind = kind === 'icon' ? 'icon' : 'cover';
      const safeId = String(instanceId).replace(/[^\w-]/g, '');
      const ext = path.extname(file).toLowerCase() || '.png';
      const dir = path.join(USER_DATA, 'instance-assets');
      await fs.promises.mkdir(dir, { recursive: true });

      for (const name of await fs.promises.readdir(dir)) {
        if (name.startsWith(safeId + '-' + safeKind + '.')) {
          await fs.promises.unlink(path.join(dir, name)).catch(() => {});
        }
      }

      const target = path.join(dir, safeId + '-' + safeKind + ext);
      await fs.promises.copyFile(file, target);
      return { url: pathToFileURL(target).href };
    }),
  );

  ipcMain.handle('app:bg-log', wrap(async ({ line } = {}) => {
    bgLog('renderer ' + String(line));
    return true;
  }));
  ipcMain.handle('window:minimize', wrap(() => mainWindow && mainWindow.minimize()));
  ipcMain.handle(
    'window:maximize',
    wrap(() => {
      if (!mainWindow) return false;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      return mainWindow.isMaximized();
    }),
  );
  ipcMain.handle('window:close', wrap(() => mainWindow && mainWindow.close()));
  ipcMain.handle('window:hide', wrap(() => mainWindow && mainWindow.hide()));
  ipcMain.handle('window:show', wrap(() => showWindow()));

  ipcMain.handle('settings:get', wrap(() => ({ settings: store.getSettings(), accounts: store.getAccounts() })));
  ipcMain.handle(
    'settings:save',
    wrap((patch) => {
      const previous = store.getSettings();
      if (patch.root !== undefined) {
        store.saveSettings(patch);
        initRoot();
      } else {
        store.saveSettings(patch);
      }
      // Р РЋР СР ВµР Р…Р С‘Р В»Р С‘ Р С—РЎР‚Р С•Р ВµР С”РЎвЂљ Р С‘Р В»Р С‘ Р С”Р В»РЎР‹РЎвЂЎ Firebase РІР‚вЂќ РЎРѓРЎвЂљР В°РЎР‚РЎвЂ№Р в„– РЎвЂљР С•Р С”Р ВµР Р… РЎвЂЎРЎС“Р В¶Р С•Р в„– РЎРѓР ВµРЎРѓРЎРѓР С‘Р С‘ Р В±Р С•Р В»РЎРЉРЎв‚¬Р Вµ Р Р…Р Вµ Р С–Р С•Р Т‘Р С‘РЎвЂљРЎРѓРЎРЏ.
      if (
        (patch.firebaseApiKey !== undefined && patch.firebaseApiKey !== previous.firebaseApiKey) ||
        (patch.firebaseProjectId !== undefined && patch.firebaseProjectId !== previous.firebaseProjectId)
      ) {
        firebaseAuth.reset();
      }
      return store.getSettings();
    }),
  );

  ipcMain.handle(
    'accounts:login',
    wrap(async ({ username, password, twoFactor }) => ely.authenticate(username, password, twoFactor)),
  );
  ipcMain.handle('accounts:local', wrap(({ username }) => ely.offlineAccount(username)));
  ipcMain.handle(
    'accounts:list',
    wrap(() => ({ ...store.getAccounts(), currentAccount: store.currentAccount() })),
  );
  ipcMain.handle('accounts:select', wrap(({ id }) => store.setCurrent(id)));
  ipcMain.handle('accounts:logout', wrap(({ id }) => store.removeAccount(id)));
  ipcMain.handle(
    'accounts:refresh',
    wrap(async () => {
      const account = store.currentAccount();
      if (!account) return null;
      if (account.type === 'microsoft') return microsoft.refresh(account);
      return ely.refresh(account);
    }),
  );
  ipcMain.handle('accounts:microsoft-start', wrap(() => microsoft.startDeviceCode()));
  ipcMain.handle('accounts:microsoft-poll', wrap(({ deviceCode }) => microsoft.pollUntilDone(deviceCode)));
  ipcMain.handle(
    'accounts:skin',
    wrap(({ id }) => {
      const account = id ? store.getAccounts().list.find((a) => a.id === id) : store.currentAccount();
      return ely.accountSkin(account);
    }),
  );
  ipcMain.handle(
    'accounts:skin-set',
    wrap(({ dataUrl, model }) => ely.setLocalSkin(store.currentAccount(), dataUrl, model)),
  );

  ipcMain.handle(
    'versions:manifest',
    wrap(async () => {
      const manifest = await mojang.getManifest();
      return { latest: manifest.latest, versions: manifest.versions };
    }),
  );
  ipcMain.handle('versions:installed', wrap(() => mojang.installedVersions()));
  ipcMain.handle('versions:loaders', wrap(({ type, mcVersion }) => instances.loaderVersions(type, mcVersion)));

  ipcMain.handle('instances:list', wrap(() => instances.listInstances()));
  ipcMain.handle(
    'instances:create',
    wrap((options) => {
      const created = instances.createInstance(options);
      try {
        gameOptions.ensureOnboardingSkipped(created.id);
      } catch {
        /* Р С—РЎР‚Р С•РЎвЂћР С‘Р В»РЎРЉ Р ВµРЎвЂ°РЎвЂ Р Р…Р Вµ РЎРѓР С•Р В·Р Т‘Р В°Р Р… РІР‚вЂќ Р Т‘Р С•Р С—Р С‘РЎв‚¬Р ВµР С Р Р…Р В°РЎРѓРЎвЂљРЎР‚Р С•Р в„–Р С”Р С‘ Р С—РЎР‚Р С‘ Р В·Р В°Р С—РЎС“РЎРѓР С”Р Вµ */
      }
      const globals = store.getSettings().globalOptions;
      if (store.getSettings().syncGameOptions !== false && globals && Object.keys(globals).length) {
        try {
          gameOptions.write(created.id, globals);
        } catch {
          /* Р Р…Р В°РЎРѓРЎвЂљРЎР‚Р С•Р в„–Р С”Р С‘ Р Р…Р Вµ Р С”РЎР‚Р С‘РЎвЂљР С‘РЎвЂЎР Р…РЎвЂ№ Р Т‘Р В»РЎРЏ РЎРѓР С•Р В·Р Т‘Р В°Р Р…Р С‘РЎРЏ */
        }
      }
      return created;
    }),
  );
  ipcMain.handle('instances:update', wrap(({ id, patch }) => instances.updateInstance(id, patch)));
  ipcMain.handle('instances:delete', wrap(async ({ id }) => {
    if (launcher.isRunning(id)) throw new Error('Р РЋР Р…Р В°РЎвЂЎР В°Р В»Р В° Р В·Р В°Р С”РЎР‚Р С•Р в„–РЎвЂљР Вµ Р С‘Р С–РЎР‚РЎС“ РІР‚вЂќ РЎРѓР В±Р С•РЎР‚Р С”Р В° Р В·Р В°Р С—РЎС“РЎвЂ°Р ВµР Р…Р В°');
    const instance = instances.readInstance(id);
    if (instance && instance.sharedPack) {
      try {
        await friends.leavePack({ packId: instance.sharedPack });
      } catch {
        /* Р С•Р В±Р В»Р В°Р С”Р С• Р Р…Р ВµР Т‘Р С•РЎРѓРЎвЂљРЎС“Р С—Р Р…Р С• РІР‚вЂќ РЎС“Р Т‘Р В°Р В»РЎРЏР ВµР С Р В»Р С•Р С”Р В°Р В»РЎРЉР Р…Р С• */
      }
    }
    const removed = instances.deleteInstance(id);
    if (removed) forgetLastInstance([id]);
    return removed;
  }));
  ipcMain.handle('instances:duplicate', wrap(({ id }) => instances.duplicateInstance(id)));
  ipcMain.handle('instances:size', wrap(({ id }) => instances.instanceSize(id)));
  ipcMain.handle(
    'instances:repair',
    wrap(async ({ id }) => {
      const instance = instances.readInstance(id);
      if (!instance) throw new Error('Р РЋР В±Р С•РЎР‚Р С”Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…Р В°');
      const profileVersion = await instances.ensureProfile(instance, () => {});
      const result = await mojang.installVersion(profileVersion, { verify: true });
      return { profileVersion, id: result.id };
    }),
  );
  ipcMain.handle('instances:options-get', wrap(({ id }) => gameOptions.read(id)));
  ipcMain.handle(
    'instances:options-save',
    wrap(({ id, patch }) => {
      const saved = gameOptions.write(id, patch);
      if (store.getSettings().syncGameOptions !== false) {
        const clean = {};
        for (const [key, value] of Object.entries(patch || {})) {
          if (value === undefined || value === null || value === '') continue;
          clean[key] = String(value);
        }
        if (Object.keys(clean).length) {
          store.saveSettings({ globalOptions: { ...(store.getSettings().globalOptions || {}), ...clean } });
          for (const instance of instances.listInstances()) {
            if (instance.id === id) continue;
            try {
              gameOptions.write(instance.id, clean);
            } catch {
              /* РЎРѓР В±Р С•РЎР‚Р С”РЎС“ Р СР С•Р С–Р В»Р С‘ РЎС“Р Т‘Р В°Р В»Р С‘РЎвЂљРЎРЉ РІР‚вЂќ Р С—РЎР‚Р С•Р С—РЎС“РЎРѓР С”Р В°Р ВµР С */
            }
          }
        }
      }
      return saved;
    }),
  );
  ipcMain.handle('instances:open-folder', wrap(({ id }) => shell.openPath(paths.instanceDir(id))));
  ipcMain.handle('worlds:list', wrap(({ instanceId }) => worlds.list(instanceId)));
  ipcMain.handle('worlds:backup', wrap(({ instanceId, folder }) => worlds.backup(instanceId, folder)));
  ipcMain.handle('worlds:delete', wrap(({ instanceId, folder }) => worlds.remove(instanceId, folder)));
  ipcMain.handle('worlds:open', wrap(({ instanceId, folder }) => shell.openPath(worlds.openFolder(instanceId, folder))));
  ipcMain.handle('worlds:backups', wrap(({ instanceId, folder }) => worlds.listBackups(instanceId, folder)));
  ipcMain.handle('worlds:restore', wrap(({ instanceId, folder, file }) => worlds.restore(instanceId, folder, file)));
  ipcMain.handle(
    'instances:export',
    wrap(async ({ id, withSaves }) => {
      const instance = instances.readInstance(id);
      if (!instance) throw new Error('Р РЋР В±Р С•РЎР‚Р С”Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…Р В°');
      const safeName = String(instance.name).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 40) || 'sborka';
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Р В­Р С”РЎРѓР С—Р С•РЎР‚РЎвЂљ РЎРѓР В±Р С•РЎР‚Р С”Р С‘',
        defaultPath: path.join(app.getPath('downloads'), `${safeName}.zip`),
        filters: [{ name: 'Р С’РЎР‚РЎвЂ¦Р С‘Р Р† РЎРѓР В±Р С•РЎР‚Р С”Р С‘', extensions: ['zip'] }],
      });
      if (result.canceled || !result.filePath) return null;
      return instances.exportInstance(id, result.filePath, { withSaves: Boolean(withSaves) });
    }),
  );
  ipcMain.handle(
    'instances:import',
    wrap(async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Р ВР СР С—Р С•РЎР‚РЎвЂљ РЎРѓР В±Р С•РЎР‚Р С”Р С‘ Р С‘Р В»Р С‘ Р СР С•Р Т‘Р С—Р В°Р С”Р В°',
        filters: [{ name: 'Р С’РЎР‚РЎвЂ¦Р С‘Р Р† РЎРѓР В±Р С•РЎР‚Р С”Р С‘ Р С‘Р В»Р С‘ Р СР С•Р Т‘Р С—Р В°Р С”Р В°', extensions: ['zip', 'mrpack'] }],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths.length) return null;
      const file = result.filePaths[0];
      const packed = await packfile.importFile(file, { onProgress: progressFor(null, 'modpack:progress') });
      const instance = packed ? packed.instance : instances.importInstance(file);
      emit('instances:changed', {});
      return instance;
    }),
  );
  ipcMain.handle('importer:scan', wrap(() => importer.scan()));
  ipcMain.handle(
    'importer:import',
    wrap((options) => {
      const result = importer.importFolder(options || {});
      emit('instances:changed', {});
      return result;
    }),
  );

  ipcMain.handle(
    'game:prepare-all',
    wrap(async () => {
      const list = instances.listInstances();
      const results = [];
      for (let index = 0; index < list.length; index += 1) {
        const instance = list[index];
        const base = { index, total: list.length, instanceId: instance.id, name: instance.name };
        emit('prepare:progress', { ...base, phase: 'start' });
        try {
          const versionId = await instances.ensureProfile(instance, progressFor(instance.id));
          results.push({ id: instance.id, name: instance.name, ok: true, versionId });
        } catch (error) {
          results.push({ id: instance.id, name: instance.name, ok: false, error: error.message });
        }
        emit('prepare:progress', { ...base, index: index + 1, phase: 'done', result: results[results.length - 1] });
      }
      return { results };
    }),
  );

  ipcMain.handle(
    'game:install',
    wrap(async ({ instanceId }) => {
      const instance = instances.readInstance(instanceId);
      if (!instance) throw new Error('Р РЋР В±Р С•РЎР‚Р С”Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…Р В°');
      const progress = progressFor(instanceId);
      const versionId = await instances.ensureProfile(instance, progress, { verify: true });
      return { versionId };
    }),
  );

  ipcMain.handle(
    'game:launch',
    wrap(async ({ instanceId, server }) => {
      const instance = instances.readInstance(instanceId);
      if (!instance) throw new Error('Р РЋР В±Р С•РЎР‚Р С”Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…Р В°');
      const extraGameArgs = [];
      if (server) {
        const raw = String(server).trim();
        const [host, port] = raw.split(':');
        if (host) {
          extraGameArgs.push('--server', host, '--port', String(port || 25565));
        }
      }
      const activeIds = [...launcher.running.keys()].filter((id) => id !== instanceId);
      if (activeIds.length) {
        const active = instances.readInstance(activeIds[0]);
        const activeName = active ? active.name : activeIds[0];
        const busy = new Error(`Р Р€Р В¶Р Вµ Р В·Р В°Р С—РЎС“РЎвЂ°Р ВµР Р…Р В° РЎРѓР В±Р С•РЎР‚Р С”Р В° Р’В«${activeName}Р’В». Р вЂ”Р В°Р С”РЎР‚Р С•Р в„–РЎвЂљР Вµ Р ВµРЎвЂ, РЎвЂЎРЎвЂљР С•Р В±РЎвЂ№ Р С‘Р С–РЎР‚Р В°РЎвЂљРЎРЉ Р Р† Р Т‘РЎР‚РЎС“Р С–РЎС“РЎР‹.`);
        busy.code = 'another-running';
        busy.meta = { instanceId: activeIds[0], instanceName: activeName };
        throw busy;
      }
      let account = store.currentAccount();
      if (!account) throw new Error('Р РЋР Р…Р В°РЎвЂЎР В°Р В»Р В° Р Р†РЎвЂ№Р В±Р ВµРЎР‚Р С‘РЎвЂљР Вµ Р В°Р С”Р С”Р В°РЎС“Р Р…РЎвЂљ РІР‚вЂќ Р С•РЎвЂћР В»Р В°Р в„–Р Р…, Ely.by Р С‘Р В»Р С‘ Microsoft');
      const authStart = Date.now();
      let offlineMode = false;
      try {
        if (account.type === 'ely') {
          const valid = await ely.validateCached(account);
          if (!valid) account = await ely.refresh(account);
        } else if (account.type === 'microsoft') {
          account = await microsoft.refresh(account);
        }
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        offlineMode = true;
        emit('launch:log', {
          instanceId,
          text: 'Р СњР ВµРЎвЂљ РЎРѓР Р†РЎРЏР В·Р С‘ РЎРѓ РЎРѓР ВµРЎР‚Р Р†Р ВµРЎР‚Р С•Р С Р Р†РЎвЂ¦Р С•Р Т‘Р В° РІР‚вЂќ Р В·Р В°Р С—РЎС“РЎРѓР С”Р В°РЎР‹ Р Р…Р В° РЎРѓР С•РЎвЂ¦РЎР‚Р В°Р Р…РЎвЂР Р…Р Р…Р С•Р С Р В°Р С”Р С”Р В°РЎС“Р Р…РЎвЂљР Вµ (Р С•РЎвЂћР В»Р В°Р в„–Р Р…).',
          stream: 'stderr',
        });
      }
      console.log('[timing] launch:auth', Date.now() - authStart);
      const settings = store.getSettings();
      emit('launch:state', { instanceId, state: 'preparing' });
      setTaskbarProgress(2);
      let result;
      try {
        result = await launcher.launch(instance, account, {
          extraGameArgs,
          onProgress: progressFor(instanceId),
          onLog: (text, stream) => emit('launch:log', { instanceId, text, stream }),
          onStarted: ({ pid, logFile }) => {
            console.log('[timing] launch:spawn', Date.now() - authStart);
            setTaskbarProgress(-1);
            emit('launch:state', { instanceId, state: 'running', pid, logFile });
            rpc.update({ state: 'game', instanceName: instance.name, startedAt: Date.now() });
          },
          onExit: ({ code, signal, logFile }) => {
            setTaskbarProgress(-1);
            emit('launch:state', { instanceId, state: 'exited', code, signal, logFile });
            rpc.update({ state: 'launcher' });
          },
        });
      } catch (error) {
        setTaskbarProgress(-1);
        if (isNetworkError(error)) {
          const friendly = new Error(
            offlineMode
              ? 'Р СњР ВµРЎвЂљ Р С‘Р Р…РЎвЂљР ВµРЎР‚Р Р…Р ВµРЎвЂљР В°, Р В° РЎвЂЎР В°РЎРѓРЎвЂљРЎРЉ РЎвЂћР В°Р в„–Р В»Р С•Р Р† РЎРѓР В±Р С•РЎР‚Р С”Р С‘ Р ВµРЎвЂ°РЎвЂ Р Р…Р Вµ РЎРѓР С”Р В°РЎвЂЎР В°Р Р…Р В°. Р СџР С•Р Т‘Р С”Р В»РЎР‹РЎвЂЎР С‘РЎвЂљР ВµРЎРѓРЎРЉ Р С” РЎРѓР ВµРЎвЂљР С‘ Р С•Р Т‘Р С‘Р Р… РЎР‚Р В°Р В·, РЎвЂЎРЎвЂљР С•Р В±РЎвЂ№ Р Т‘Р С•Р С”Р В°РЎвЂЎР В°РЎвЂљРЎРЉ РЎвЂћР В°Р в„–Р В»РЎвЂ№.'
              : 'Р СњР ВµРЎвЂљ РЎРѓР Р†РЎРЏР В·Р С‘ РЎРѓ РЎРѓР ВµРЎР‚Р Р†Р ВµРЎР‚Р В°Р СР С‘ Minecraft. Р СџРЎР‚Р С•Р Р†Р ВµРЎР‚РЎРЉРЎвЂљР Вµ Р С‘Р Р…РЎвЂљР ВµРЎР‚Р Р…Р ВµРЎвЂљ Р С‘ Р С—Р С•Р С—РЎР‚Р С•Р В±РЎС“Р в„–РЎвЂљР Вµ РЎРѓР Р…Р С•Р Р†Р В°.',
          );
          friendly.code = 'offline';
          throw friendly;
        }
        throw error;
      }
      if (settings.closeOnLaunch) {
        emit('launch:state', { instanceId, state: 'launcher-hidden' });
        if (mainWindow) mainWindow.hide();
      } else if (settings.minimizeOnLaunch && mainWindow) {
        mainWindow.minimize();
      }
      return { pid: result.pid, logFile: result.logFile };
    }),
  );
  ipcMain.handle('game:stop', wrap(({ instanceId }) => launcher.stop(instanceId)));
  ipcMain.handle(
    'game:stop-all',
    wrap(() => {
      const ids = [...launcher.running.keys()];
      for (const id of ids) launcher.stop(id);
      return { stopped: ids };
    }),
  );
  ipcMain.handle('game:running', wrap(({ instanceId }) => launcher.isRunning(instanceId)));
  ipcMain.handle(
    'game:diagnose',
    wrap(({ logFile, extra }) => crash.diagnose(logFile, extra)),
  );
  ipcMain.handle('diagnose:instance', wrap(({ instanceId }) => diagnose.diagnoseInstance(instanceId)));
  ipcMain.handle('diagnose:log', wrap(({ instanceId }) => diagnose.diagnoseLog(instanceId)));
  ipcMain.handle('diagnose:file', wrap(({ file }) => diagnose.analyzeFile(file)));
  ipcMain.handle('diagnose:fix', wrap(({ instanceId, kind }) => diagnose.applyFix(instanceId, kind)));
  ipcMain.handle('diagnose:report', wrap(({ instanceId }) => {
    const data = diagnose.diagnoseInstance(instanceId);
    const lines = [
      'Kubik Launcher — отчёт диагностики',
      `Сборка: ${instanceId}`,
      `Модов: ${data.mods}, отключено: ${data.disabled}, память: ${data.memory} МБ`,
      `Лог: ${data.logFile || 'нет'}`,
      `Краш-репорт: ${data.crashFile || 'нет'}`,
      '',
    ];
    if (!data.findings.length) {
      lines.push('Проблем не найдено.');
    } else {
      data.findings.forEach((item, index) => {
        lines.push(`${index + 1}. [${item.level}] ${item.title}`);
        if (item.detail) lines.push(`   ${item.detail}`);
        if (item.action) lines.push(`   Что делать: ${item.action}`);
        if (item.mods && item.mods.length) lines.push(`   Моды: ${item.mods.join(', ')}`);
        lines.push('');
      });
    }
    const text = lines.join('\n').trim();
    clipboard.writeText(text);
    return { chars: text.length };
  }));
  ipcMain.handle('shots:list', wrap(({ instanceId }) => shots.list(instanceId)));
  ipcMain.handle('shots:open', wrap(({ instanceId, name }) => shell.openPath(shots.fullPath(instanceId, name))));
  ipcMain.handle('shots:remove', wrap(({ instanceId, name }) => shots.remove(instanceId, name)));
  ipcMain.handle('shots:reveal', wrap(({ instanceId, name }) => shell.showItemInFolder(shots.fullPath(instanceId, name))));
  ipcMain.handle(
    'game:copy-log',
    wrap(({ logFile }) => {
      const target = path.resolve(String(logFile || ''));
      const logsDir = path.resolve(paths.logs());
      if (!target.startsWith(logsDir)) throw new Error('Р В¤Р В°Р в„–Р В» Р В»Р С•Р С–Р В° Р Р†Р Р…Р Вµ Р С—Р В°Р С—Р С”Р С‘ Р В»Р С•Р С–Р С•Р Р†');
      if (!fs.existsSync(target)) throw new Error('Р В¤Р В°Р в„–Р В» Р В»Р С•Р С–Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…');
      const text = fs.readFileSync(target, 'utf8');
      clipboard.writeText(text.slice(-120000));
      return { chars: Math.min(text.length, 120000) };
    }),
  );

  ipcMain.handle('instances:delete-many', wrap(async ({ ids }) => {
    const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
    for (const id of list) {
      if (launcher.isRunning(id)) throw new Error('Р РЋР Р…Р В°РЎвЂЎР В°Р В»Р В° Р В·Р В°Р С”РЎР‚Р С•Р в„–РЎвЂљР Вµ Р С‘Р С–РЎР‚РЎС“ РІР‚вЂќ Р С•Р Т‘Р Р…Р В° Р С‘Р В· РЎРѓР В±Р С•РЎР‚Р С•Р С” Р В·Р В°Р С—РЎС“РЎвЂ°Р ВµР Р…Р В°');
    }
    for (const id of list) {
      const instance = instances.readInstance(id);
      if (instance && instance.sharedPack) {
        try {
          await friends.leavePack({ packId: instance.sharedPack });
        } catch {
          /* Р С•Р В±Р В»Р В°Р С”Р С• Р Р…Р ВµР Т‘Р С•РЎРѓРЎвЂљРЎС“Р С—Р Р…Р С• РІР‚вЂќ РЎС“Р Т‘Р В°Р В»РЎРЏР ВµР С Р В»Р С•Р С”Р В°Р В»РЎРЉР Р…Р С• */
        }
      }
    }
    const result = instances.deleteInstances(list, true);
    if (result.removed.length) forgetLastInstance(result.removed);
    return result;
  }));

  ipcMain.handle('instances:restore-trash', wrap(() => ({ restored: instances.restoreFromTrash() })));

  ipcMain.handle('servers:list', wrap(() => store.getSettings().servers || []));
  ipcMain.handle(
    'servers:save',
    wrap(({ servers }) => {
      const clean = (Array.isArray(servers) ? servers : [])
        .map((item) => ({
          id: String(item.id || ''),
          name: String(item.name || '').trim().slice(0, 60),
          address: String(item.address || '').trim().slice(0, 120),
        }))
        .filter((item) => item.id && item.address);
      return store.saveSettings({ servers: clean }).servers;
    }),
  );
  ipcMain.handle('servers:ping', wrap(({ address }) => serverPing.ping(address)));

  ipcMain.handle(
    'logs:list',
    wrap(() => {
      if (!exists(paths.logs())) return [];
      return fs
        .readdirSync(paths.logs())
        .filter((file) => file.endsWith('.log'))
        .map((file) => {
          const full = path.join(paths.logs(), file);
          const stat = fs.statSync(full);
          return { file, size: stat.size, sizeLabel: formatBytes(stat.size), mtime: stat.mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 40);
    }),
  );
  ipcMain.handle(
    'logs:read',
    wrap(({ file, lines = 400 }) => {
      const full = path.join(paths.logs(), path.basename(file));
      if (!exists(full)) return '';
      const content = fs.readFileSync(full, 'utf8');
      return content.split('\n').slice(-lines).join('\n');
    }),
  );

  ipcMain.handle('skins:profile', wrap(({ nickname }) => ely.skinProfile(nickname)));
  ipcMain.handle(
    'skins:data',
    wrap(async ({ nickname }) => ({
      skin: await ely.skinDataUrl(nickname),
      nickname,
    })),
  );
  ipcMain.handle('skins:open-site', wrap(() => shell.openExternal('https://ely.by/skins')));
  ipcMain.handle('skins:fetch', wrap(({ nick }) => skinhub.fetchByNick(nick)));
  ipcMain.handle('skins:catalog', wrap(({ page, size, refresh }) => skinhub.browse({ page, size, refresh })));
  ipcMain.handle('skins:gallery', wrap(() => skinhub.gallery()));
  ipcMain.handle('skins:gallery-save', wrap(({ dataUrl, name }) => skinhub.saveToGallery({ dataUrl, name })));
  ipcMain.handle('skins:gallery-remove', wrap(({ name }) => skinhub.removeFromGallery({ name })));
  ipcMain.handle(
    'skins:save',
    wrap(async ({ dataUrl, suggestedName }) => {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Р РЋР С•РЎвЂ¦РЎР‚Р В°Р Р…Р С‘РЎвЂљРЎРЉ РЎРѓР С”Р С‘Р Р…',
        defaultPath: path.join(app.getPath('pictures'), suggestedName || 'skin.png'),
        filters: [{ name: 'PNG', extensions: ['png'] }],
      });
      if (result.canceled || !result.filePath) return null;
      const base64 = String(dataUrl).replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
      return result.filePath;
    }),
  );

  ipcMain.handle('content:search', wrap((options) => modrinth.search(options)));
  ipcMain.handle('content:curse-search', wrap((options) => curseforge.search(options)));
  ipcMain.handle('content:curse-status', wrap(() => ({ hasKey: curseforge.hasKey() })));
  ipcMain.handle('content:curse-project', wrap(({ modId }) => curseforge.details(modId)));
  ipcMain.handle(
    'content:curse-install',
    wrap(({ instanceId, modId, projectType }) => {
      const instance = instances.readInstance(instanceId);
      if (!instance) throw new Error('Р РЋР В±Р С•РЎР‚Р С”Р В° Р Р…Р Вµ Р Р…Р В°Р в„–Р Т‘Р ВµР Р…Р В°');
      const loader = instance.loader && instance.loader.type !== 'vanilla' ? instance.loader.type : null;
      return curseforge.install(instanceId, modId, {
        projectType,
        gameVersion: instance.mcVersion,
        loader: projectType === 'mod' ? loader : null,
      });
    }),
  );
  ipcMain.handle('content:project', wrap(({ id }) => modrinth.getProject(id)));
  ipcMain.handle(
    'content:translate',
    wrap(({ text, from, to }) => translate.translate(text, { from, to: to || 'ru' })),
  );
  ipcMain.handle('content:versions', wrap(({ id, gameVersion, loader }) => modrinth.getVersions(id, { gameVersion, loader })));
  ipcMain.handle('content:installed', wrap(({ instanceId }) => modrinth.installed(instanceId)));
  ipcMain.handle(
    'content:install',
    wrap(async ({ instanceId, projectId, versionId }) => {
      const progress = progressFor(instanceId, 'content:progress');
      try {
        return await modrinth.installContent(instanceId, projectId, {
          versionId,
          autoDeps: true,
          onProgress: (payload) => progress({ ...payload, projectId }),
        });
      } catch (error) {
        progress({ stage: 'error', percent: 0, detail: error.message, projectId });
        throw error;
      }
    }),
  );
  ipcMain.handle('content:remove', wrap(({ instanceId, target, folder }) => modrinth.removeContent(instanceId, target, folder)));
  ipcMain.handle('content:toggle', wrap(({ instanceId, target, folder }) => modrinth.toggleContent(instanceId, target, folder)));
  ipcMain.handle('content:updates', wrap(({ instanceId }) => modrinth.updateProjectCheck(instanceId)));
  ipcMain.handle(
    'content:update-all',
    wrap(({ instanceId }) =>
      modrinth.updateAll(instanceId, (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('content:progress', progress);
      }),
    ),
  );
  ipcMain.handle('content:popular', wrap(({ projectType, limit }) => modrinth.popular(projectType, limit)));
  ipcMain.handle('packs:list', wrap(({ instanceId }) => packs.list(instanceId)));
  ipcMain.handle('packs:toggle', wrap(({ instanceId, filename }) => packs.toggle(instanceId, filename)));
  ipcMain.handle('packs:move', wrap(({ instanceId, filename, direction }) => packs.move(instanceId, filename, direction)));
  ipcMain.handle(
    'content:modpack-install',
    wrap(({ projectId, versionId, name }) =>
      modrinth.installModpack(projectId, versionId, {
        name,
        onProgress: progressFor(null, 'modpack:progress'),
      }),
    ),
  );
  ipcMain.handle(
    'content:curse-modpack-install',
    wrap(({ modId, name }) =>
      curseforge.installModpack(modId, {
        name,
        onProgress: progressFor(null, 'modpack:progress'),
      }),
    ),
  );

  ipcMain.handle('java:list', wrap((options) => javaManager.listJava(Boolean(options && options.force))));
  ipcMain.handle(
    'java:download',
    wrap(({ major }) => javaManager.downloadRuntime(major, progressFor(null, 'java:progress'))),
  );
}

function countInstall() {
  if (store.getSettings().installCounted) return;
  setTimeout(() => {
    cloud
      .bumpInstalls()
      .then((total) => {
        store.saveSettings({ installCounted: true });
        if (process.env.KUBIK_CLOUD_DEBUG) console.log('[stats] installs', total);
      })
      .catch(() => {});
  }, 5000);
}

app.whenReady().then(() => {
  markTiming('ready');
  migrateLegacyLayout();
  markTiming('migrated');
  store.load();
  if (!store.getSettings().launchHideMigrated) {
    store.saveSettings({ closeOnLaunch: false, minimizeOnLaunch: true, launchHideMigrated: true });
  }
  if (store.getSettings().root && /KubikLauncher(\\|\/|$)/i.test(store.getSettings().root)) {
    store.saveSettings({ root: '' });
  }
  initRoot();
  markTiming('root');
  countInstall();
  registerIpc();
  createWindow();
  markTiming('window-created');
  createTray();
  rpc.start();
  friends.startSync(mainWindow, () => {
    const ids = [...launcher.running.keys()];
    if (!ids.length) return { state: 'launcher' };
    const instance = instances.readInstance(ids[0]);
    return { state: 'game', instanceId: ids[0], instanceName: instance ? instance.name : '' };
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });

  setTimeout(() => {
    skinhub.browse({ page: 1, size: 24 }).catch(() => {});
    const settings = store.getSettings();
    const instance = instances.listInstances().find((item) => item.id === settings.lastInstance);
    if (!instance) return;
    const account = store.currentAccount();
    if (!account) return;
    if (account.type === 'ely') ely.validateCached(account).catch(() => {});
    launcher.warm(instance, account).catch(() => {});
  }, 2500);
});

// Р С•Р Т‘Р Р…Р В° Р С”Р С•Р С—Р С‘РЎРЏ Р В»Р В°РЎС“Р Р…РЎвЂЎР ВµРЎР‚Р В°: Р Р†РЎвЂљР С•РЎР‚Р С•Р в„– Р В·Р В°Р С—РЎС“РЎРѓР С” Р С—Р С•Р Т‘Р Р…Р С‘Р СР В°Р ВµРЎвЂљ РЎС“Р В¶Р Вµ Р С•РЎвЂљР С”РЎР‚РЎвЂ№РЎвЂљР С•Р Вµ Р С•Р С”Р Р…Р С•
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on('will-quit', () => {
  try {
    if (tray) {
      tray.destroy();
      tray = null;
    }
  } catch {
    /* ignore */
  }
  try {
    rpc.stop();
  } catch {
    /* ignore */
  }
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return;
  if (store.getSettings().closeToTray === true) return;
  quitting = true;
  app.quit();
});

