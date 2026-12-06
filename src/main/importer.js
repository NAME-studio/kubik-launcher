'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const instances = require('./instances');
const paths = require('./paths');
const { ensureDir } = require('./util');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const HOME = os.homedir();

const LOADER_HINTS = [
  { re: /neoforge/i, type: 'neoforge' },
  { re: /forge/i, type: 'forge' },
  { re: /quilt/i, type: 'quilt' },
  { re: /fabric/i, type: 'fabric' },
];

const SKIP_NAMES = new Set([
  'logs',
  'crash-reports',
  'natives',
  '.cache',
  'cache',
  'downloads',
  'assets',
  'libraries',
  'versions',
  'runtime',
  'backup',
  'backups',
  'webcache2',
  'server-resource-packs',
  'texturepacks',
  'texturepacks-mp-cache',
  'staging',
  'quickPlay',
  'tlLoader',
  'venusfr',
  '.fabric',
  '.mixin.out',
]);

function exists(target) {
  try {
    fs.accessSync(target);
    return true;
  } catch {
    return false;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function loaderOf(value) {
  for (const hint of LOADER_HINTS) if (hint.re.test(String(value || ''))) return hint.type;
  return null;
}

function countMods(dir) {
  try {
    return fs.readdirSync(path.join(dir, 'mods')).filter((name) => name.toLowerCase().endsWith('.jar')).length;
  } catch {
    return 0;
  }
}

function countWorlds(dir) {
  try {
    return fs.readdirSync(path.join(dir, 'saves'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).length;
  } catch {
    return 0;
  }
}

function safeList(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// Prism / MultiMC: instance.cfg + mmc-pack.json
function parsePrism(dir, launcher) {
  const cfg = readText(path.join(dir, 'instance.cfg'));
  const pack = readJson(path.join(dir, 'mmc-pack.json'));
  const nameMatch = cfg.match(/^name=(.+)$/m);
  let mcVersion = null;
  let loader = { type: 'vanilla', version: null };
  const components = (pack && pack.components) || [];
  for (const component of components) {
    if (component.uid === 'net.minecraft') mcVersion = component.version || null;
    if (component.uid && component.uid !== 'net.minecraft') {
      const type = loaderOf(component.uid);
      if (type) loader = { type, version: component.version || null };
    }
  }
  return {
    name: nameMatch ? nameMatch[1].trim() : path.basename(dir),
    mcVersion,
    loader,
    launcher,
  };
}

// CurseForge: manifest.json с minecraft.version и modLoaders
function parseCurse(dir, launcher) {
  const manifest = readJson(path.join(dir, 'manifest.json'));
  if (!manifest || !manifest.minecraft) return null;
  const loaderEntry = (manifest.minecraft.modLoaders || [])[0];
  const raw = loaderEntry && loaderEntry.id ? loaderEntry.id : '';
  const type = loaderOf(raw) || 'vanilla';
  const version = raw ? String(raw).replace(/^[a-z]+-/i, '') : null;
  return {
    name: String(manifest.name || path.basename(dir)),
    mcVersion: manifest.minecraft.version || null,
    loader: type === 'vanilla' ? { type: 'vanilla', version: null } : { type, version },
    launcher,
  };
}

// Modrinth App: profile.json
function parseModrinth(dir, launcher) {
  const profile = readJson(path.join(dir, 'profile.json'));
  if (!profile) return null;
  const type = loaderOf(profile.loader || profile.modloader || '') || 'vanilla';
  return {
    name: String(profile.name || path.basename(dir)),
    mcVersion: profile.game_version || profile.gameVersion || null,
    loader: type === 'vanilla' ? { type: 'vanilla', version: null } : { type, version: profile.loader_version || null },
    launcher,
  };
}

// ATLauncher: instance.json
function parseATLauncher(dir, launcher) {
  const data = readJson(path.join(dir, 'instance.json'));
  if (!data) return null;
  const type = loaderOf(data.modLoader || data.loader || '') || 'vanilla';
  return {
    name: String(data.name || path.basename(dir)),
    mcVersion: data.id || data.minecraftVersion || null,
    loader: type === 'vanilla' ? { type: 'vanilla', version: null } : { type, version: data.modLoaderVersion || null },
    launcher,
  };
}

// TLauncher / ванильный .minecraft: определяем по наличию папок
function parsePlain(dir, launcher) {
  if (!exists(path.join(dir, 'options.txt')) && !exists(path.join(dir, 'mods')) && !exists(path.join(dir, 'saves'))) return null;
  const hasForge = exists(path.join(dir, 'libraries', 'net', 'minecraftforge')) || exists(path.join(dir, 'libraries', 'net', 'neoforged'));
  const hasFabric = exists(path.join(dir, 'libraries', 'net', 'fabricmc'));
  const type = hasForge ? 'forge' : hasFabric ? 'fabric' : 'vanilla';
  return {
    name: launcher === 'TLauncher' ? 'Minecraft (TLauncher)' : 'Minecraft (.minecraft)',
    mcVersion: null,
    loader: { type, version: null },
    launcher,
  };
}

function candidateFrom(dir, launcher, parser) {
  if (!exists(dir)) return null;
  const parsed = parser(dir, launcher);
  if (!parsed) return null;
  return {
    path: dir,
    launcher,
    name: parsed.name,
    mcVersion: parsed.mcVersion,
    loader: parsed.loader,
    mods: countMods(dir),
    worlds: countWorlds(dir),
  };
}

function parseTlVersion(root, dir) {
  const name = path.basename(dir);
  const json = readJson(path.join(dir, `${name}.json`)) || readJson(path.join(dir, 'instance.json'));
  let mcVersion = null;
  let loader = { type: 'vanilla', version: null };
  if (json) {
    const libs = (json.libraries || []).map((lib) => String(lib.name || '')).join(' ');
    const type = loaderOf(libs) || loaderOf(json.id || '');
    if (type) loader = { type, version: null };
    if (json.inheritsFrom) mcVersion = String(json.inheritsFrom);
  }
  if (!mcVersion && /^\d+\.\d+/.test(name)) mcVersion = name;
  return {
    path: root,
    version: name,
    launcher: 'TLauncher',
    name,
    mcVersion,
    loader,
    mods: countMods(root),
    worlds: countWorlds(root),
  };
}

function scan() {
  const result = [];
  const push = (candidate) => {
    if (!candidate) return;
    const key = `${candidate.path}|${candidate.version || ''}`;
    if (!result.some((item) => `${item.path}|${item.version || ''}` === key)) result.push(candidate);
  };

  for (const base of [
    path.join(APPDATA, 'PrismLauncher', 'instances'),
    path.join(LOCALAPPDATA, 'PrismLauncher', 'instances'),
  ]) {
    for (const entry of safeList(base)) {
      if (entry.isDirectory()) push(candidateFrom(path.join(base, entry.name), 'Prism Launcher', parsePrism));
    }
  }

  for (const base of [
    path.join(APPDATA, 'MultiMC', 'instances'),
    path.join(LOCALAPPDATA, 'MultiMC', 'instances'),
  ]) {
    for (const entry of safeList(base)) {
      if (entry.isDirectory()) push(candidateFrom(path.join(base, entry.name), 'MultiMC', parsePrism));
    }
  }

  const curseBase = path.join(HOME, 'curseforge', 'minecraft', 'Instances');
  for (const entry of safeList(curseBase)) {
    if (entry.isDirectory()) push(candidateFrom(path.join(curseBase, entry.name), 'CurseForge', parseCurse));
  }

  const modrinthBase = path.join(APPDATA, 'com.modrinth.theseus', 'profiles');
  for (const entry of safeList(modrinthBase)) {
    if (entry.isDirectory()) push(candidateFrom(path.join(modrinthBase, entry.name), 'Modrinth App', parseModrinth));
  }

  const atBase = path.join(APPDATA, 'ATLauncher', 'Instances');
  for (const entry of safeList(atBase)) {
    if (entry.isDirectory()) push(candidateFrom(path.join(atBase, entry.name), 'ATLauncher', parseATLauncher));
  }

  const tlRoots = [path.join(APPDATA, '.minecraft'), path.join(HOME, 'AppData', 'Roaming', '.minecraft')];
  for (const root of tlRoots) {
    if (!exists(root)) continue;
    const versions = safeList(path.join(root, 'versions')).filter((entry) => entry.isDirectory());
    if (versions.length) {
      for (const version of versions) push(parseTlVersion(root, path.join(root, 'versions', version.name)));
    } else {
      push(candidateFrom(root, 'TLauncher', parsePlain));
    }
  }

  return result;
}

async function copyEntry(from, to) {
  await fs.promises.cp(from, to, {
    recursive: true,
    force: true,
    filter: (src) => !SKIP_NAMES.has(path.basename(src).toLowerCase()),
  });
}

async function importFolder(options = {}) {
  const source = String(options.path || '');
  if (!source || !exists(source)) throw new Error('Папка сборки не найдена');
  const name = String(options.name || path.basename(source) || 'Импорт').slice(0, 40);
  const mcVersion = String(options.mcVersion || '1.21.1');
  const loader = options.loader && options.loader.type ? options.loader : { type: 'vanilla', version: null };
  const instance = instances.createInstance({
    name: `${name} (импорт)`,
    mcVersion,
    loader,
    memoryMB: options.memoryMB,
  });
  const target = paths.instanceGameDir(instance.id);
  ensureDir(target);
  for (const entry of safeList(source)) {
    if (SKIP_NAMES.has(entry.name.toLowerCase())) continue;
    try {
      await copyEntry(path.join(source, entry.name), path.join(target, entry.name));
    } catch {
      /* отдельные файлы могут быть заняты — пропускаем */
    }
  }
  const mods = countMods(target);
  const worlds = countWorlds(target);
  return { instance: instances.readInstance(instance.id) || instance, mods, worlds };
}

module.exports = { scan, importFolder };
