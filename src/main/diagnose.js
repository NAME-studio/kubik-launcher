'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const zip = require('./zip');
const zipwrite = require('./zipwrite');
const instances = require('./instances');
const store = require('./store');
const { ensureDir } = require('./util');

const MAX_LOG_BYTES = 1024 * 1024;

function gameDir(instanceId) {
  return paths.instanceGameDir(instanceId);
}

function modsDir(instanceId) {
  return path.join(gameDir(instanceId), 'mods');
}

// modId берём только из блоков [[mods]]: в [[dependencies]] тоже есть modId,
// и если их считать, почти каждый мод «дублирует» все свои зависимости.
function readTomlIds(text) {
  const ids = [];
  let inMods = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[[')) {
      inMods = /^\[\[mods\]\]/i.test(line);
      continue;
    }
    if (!inMods) continue;
    const match = line.match(/^modId\s*=\s*["']([^"']+)["']/);
    if (match && !ids.includes(match[1])) ids.push(match[1]);
  }
  return ids;
}

function readJsonId(text) {
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    const id = data && (data.id || data.modid || '');
    return id ? [String(id)] : [];
  } catch {
    return [];
  }
}

function inspectJar(file) {
  const result = { file: path.basename(file), ids: [], nested: [], broken: false };
  let entries = [];
  try {
    entries = zip.list(file);
  } catch (error) {
    result.broken = true;
    result.error = String((error && error.message) || error);
    return result;
  }
  const names = new Set(entries.map((entry) => entry.name));
  try {
    if (names.has('META-INF/mods.toml')) {
      result.ids.push(...readTomlIds(zip.readFile(file, 'META-INF/mods.toml').toString('utf8')));
    }
    if (names.has('fabric.mod.json')) {
      result.ids.push(...readJsonId(zip.readFile(file, 'fabric.mod.json').toString('utf8')));
    }
    if (names.has('quilt.mod.json')) {
      result.ids.push(...readJsonId(zip.readFile(file, 'quilt.mod.json').toString('utf8')));
    }
    if (names.has('META-INF/jarjar/metadata.json')) {
      const meta = zip.readJson(file, 'META-INF/jarjar/metadata.json');
      const jars = (meta && Array.isArray(meta.jars) && meta.jars) || [];
      for (const item of jars) {
        const info = item && item.identifier;
        if (!info || !info.group || !info.artifact) continue;
        const version = String((item.version && (item.version.artifactVersion || item.version.range)) || '');
        result.nested.push({ coord: `${info.group}:${info.artifact}`, version, path: String(item.path || '') });
      }
    }
  } catch {
    result.broken = true;
    result.error = 'не удалось прочитать описание мода внутри jar';
  }
  result.ids = [...new Set(result.ids)];
  return result;
}

function listModFiles(instanceId) {
  const dir = modsDir(instanceId);
  if (!fs.existsSync(dir)) return { jars: [], disabled: [] };
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { jars: [], disabled: [] };
  }
  const jars = [];
  const disabled = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (/\.jar$/i.test(name)) jars.push(path.join(dir, name));
    else if (/\.jar(\.disabled|\.off|\.bak)$/i.test(name)) disabled.push(name);
  }
  return { jars, disabled };
}

function scanMods(instanceId) {
  const { jars, disabled } = listModFiles(instanceId);
  const findings = [];
  const inspected = jars.map(inspectJar);

  const broken = inspected.filter((item) => item.broken);
  if (broken.length) {
    findings.push({
      level: 'error',
      title: 'Повреждённые jar',
      detail: broken.map((item) => item.file).join(', '),
      action: 'Удалите эти файлы из папки mods — лаунчер их не загрузит, а игра падает на старте.',
    });
  }

  const byId = new Map();
  for (const item of inspected) {
    for (const id of item.ids) {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(item.file);
    }
  }
  const duplicates = [...byId.entries()].filter(([, files]) => files.length > 1);
  if (duplicates.length) {
    findings.push({
      level: 'error',
      title: 'Дубли модов',
      detail: duplicates.map(([id, files]) => `${id}: ${files.join(', ')}`).join('; '),
      action: 'Оставьте по одному файлу на каждый modId, лишние удалите. Две копии одного мода почти всегда валят игру.',
    });
  }

  // Одна и та же библиотека у нескольких модов — это нормально, пока версия совпадает.
  // Проблема начинается, когда Forge получает разные версии одного артефакта.
  const nestedMap = new Map();
  for (const item of inspected) {
    for (const nested of item.nested) {
      if (!nestedMap.has(nested.coord)) nestedMap.set(nested.coord, new Map());
      const versions = nestedMap.get(nested.coord);
      const version = nested.version || '?';
      if (!versions.has(version)) versions.set(version, []);
      versions.get(version).push(item.file);
    }
  }
  const conflicts = [];
  for (const [coord, versions] of nestedMap) {
    if (versions.size < 2) continue;
    conflicts.push({
      coord,
      versions: [...versions.entries()].map(([version, files]) => ({ version, files })),
    });
  }
  if (conflicts.length) {
    findings.push({
      level: 'warn',
      title: 'Разные версии одной библиотеки',
      detail: conflicts
        .map((item) => `${item.coord}: ${item.versions.map((v) => `${v.version} (${v.files.join(', ')})`).join('; ')}`)
        .join(' | '),
      action: 'Forge возьмёт только одну версию, остальные моды могут падать. Нажмите «Убрать старые копии» — лаунчер оставит самую новую версию и вычистит её из старых jar (оригиналы уйдут в корзину).',
    });
  }

  const instance = instances.readInstance(instanceId) || {};
  const settings = store.getSettings();
  const memory = Number(instance.memoryMB || settings.memoryMB || 4096);
  const modCount = inspected.length;
  if (modCount >= 40 && memory < 4096) {
    findings.push({
      level: 'warn',
      title: 'Мало памяти под такое число модов',
      detail: `Модов: ${modCount}, выделено ${memory} МБ`,
      action: 'Поднимите память сборки до 4096–6144 МБ — при 40+ модах 2048 МБ обычно не хватает.',
    });
  } else if (modCount >= 120 && memory < 6144) {
    findings.push({
      level: 'warn',
      title: 'Мало памяти для большой сборки',
      detail: `Модов: ${modCount}, выделено ${memory} МБ`,
      action: 'Для 120+ модов поставьте 6144–8192 МБ, если в ПК достаточно ОЗУ.',
    });
  }

  if (disabled.length) {
    findings.push({
      level: 'info',
      title: 'Отключённые моды',
      detail: disabled.join(', '),
      action: 'Эти файлы не загружаются. Если мод нужен — верните расширение .jar.',
    });
  }

  return {
    mods: modCount,
    disabled: disabled.length,
    memory,
    findings,
  };
}

function readText(file) {
  try {
    const stat = fs.statSync(file);
    const size = Math.min(stat.size, MAX_LOG_BYTES);
    const fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(size);
    fs.readSync(fd, buffer, 0, size, stat.size - size);
    fs.closeSync(fd);
    return buffer.toString('utf8');
  } catch {
    return '';
  }
}

function latestLog(instanceId) {
  const dir = path.join(gameDir(instanceId), 'logs');
  for (const name of ['latest.log', 'debug.log']) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function latestCrash(instanceId) {
  const dir = path.join(gameDir(instanceId), 'crash-reports');
  if (!fs.existsSync(dir)) return null;
  try {
    const files = fs
      .readdirSync(dir)
      .filter((name) => /\.txt$/i.test(name))
      .map((name) => ({ name, time: fs.statSync(path.join(dir, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    return files.length ? path.join(dir, files[0].name) : null;
  } catch {
    return null;
  }
}

function modIdsIn(line) {
  const ids = [];
  const patterns = [/mod[ _-]?id\s*[:=]?\s*['"]?([a-z0-9_.-]{3,})/gi, /'([a-z0-9_.-]{3,20})'/g];
  for (const re of patterns) {
    let match = re.exec(line);
    while (match) {
      const id = match[1].toLowerCase();
      if (!/^(the|and|for|with|mod|mods|file|line|error|warn|info|java|main|minecraft)$/.test(id)) ids.push(id);
      match = re.exec(line);
    }
  }
  return [...new Set(ids)];
}

const LOG_RULES = [
  {
    level: 'error',
    re: /zip END header not found|Invalid or corrupt jarfile|not a valid mod file|Mod file .* is not a valid mod|Failed to load mod file/i,
    title: 'Один из jar в папке mods повреждён',
    action: 'Нажмите «Проверить сборку» — она покажет имя битого файла. Его нужно удалить или скачать заново: с обрезанным архивом игра не запустится.',
  },
  {
    level: 'error',
    re: /UnionFileSystem\$UncheckedIOException|securejarhandler.*ZipException|ZipException: .*invalid LOC header|invalid distance too far back/i,
    title: 'ModLauncher не смог открыть jar',
    action: 'Почти всегда это битый или недокачанный jar. Проверьте папку mods через «Проверить сборку» и перекачайте помеченный файл.',
  },
  {
    level: 'error',
    re: /OutOfMemoryError|Java heap space|GC overhead limit exceeded|Could not reserve enough space/i,
    title: 'Игра упёрлась в память',
    action: 'Увеличьте память сборки (Настройки сборки → Память): 4096–6144 МБ для 60+ модов, 8192 МБ для 150+. Если ОЗУ мало — уменьшите прогрузку чанков и уберите тяжёлые моды.',
  },
  {
    level: 'error',
    re: /Missing or unsupported mandatory dependencies|Mod ID: .* requires|requires .* which is missing/i,
    title: 'Не хватает мода-зависимости',
    action: 'В логе ниже перечислены modId, которых не хватает. Установите эти моды нужной версии или удалите мод, который их требует.',
  },
  {
    level: 'error',
    re: /Duplicate mods?|DuplicateModsFoundException|Found duplicate mod/i,
    title: 'Установлены две копии одного мода',
    action: 'Удалите лишний jar из папки mods — «Проверить сборку» покажет, какие файлы совпадают.',
  },
  {
    level: 'error',
    re: /Registry entry not present|Failed to create registry entry|Registry remapping failed/i,
    title: 'Ошибка реестра: скорее всего дубль библиотеки',
    action: 'Обычно это две копии одной библиотеки (Registrate, Flywheel, GeckoLib) внутри разных модов. Обновите один из модов или удалите его.',
  },
  {
    level: 'error',
    re: /Mixin apply failed|MixinTransformerError|mixin\.injection|InvalidInjectionException/i,
    title: 'Конфликт Mixin между модами',
    action: 'Два мода меняют один и тот же код. Уберите один из них или обновите: в строке лога есть имя мода с mixin.',
  },
  {
    level: 'error',
    re: /UnsupportedClassVersionError|class file version .* is not supported|Unsupported major\.minor version/i,
    title: 'Не та версия Java',
    action: 'Сборке нужна другая Java (обычно 17, 21 или 25). Поставьте в настройках сборки «Автоматически» — лаунчер подберёт и скачает нужную.',
  },
  {
    level: 'error',
    re: /NoSuchMethodError|NoClassDefFoundError|ClassNotFoundException|AbstractMethodError|IllegalAccessError/i,
    title: 'Мод собран под другую версию игры или загрузчика',
    action: 'Проверьте версии: чаще всего виноват мод, добавленный последним. Удалите его и запустите снова.',
  },
  {
    level: 'warn',
    re: /GLFW error|Failed to create window|Pixel format not accelerated|Could not create GL context|WGL: Failed|EXCEPTION_ACCESS_VIOLATION|0xc0000005/i,
    title: 'Проблема с видеодрайвером',
    action: 'Обновите драйвер видеокарты. Если стоят шейдеры (Iris/OptiFine) — попробуйте без них. На ноутбуке включите дискретную видеокарту для Java.',
  },
  {
    level: 'warn',
    re: /Couldn'?t download|Failed to download|UnknownHostException|SSLHandshakeException|SocketTimeoutException/i,
    title: 'Сеть при запуске',
    action: 'Игра не смогла скачать файлы. Проверьте интернет и повторите запуск.',
  },
  {
    level: 'warn',
    re: /corrupt(ed)? (world|chunk|level)|Level is corrupted|Chunk file at .* is missing/i,
    title: 'Повреждён мир',
    action: 'Сделайте копию мира (Сборки → Миры → копия) и попробуйте другой мир. Битый регион можно удалить — потеряется только участок.',
  },
];

function analyzeLogText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const findings = [];
  for (const rule of LOG_RULES) {
    const hits = lines.filter((line) => rule.re.test(line));
    if (!hits.length) continue;
    const ids = new Set();
    for (const line of hits.slice(0, 20)) {
      for (const id of modIdsIn(line)) ids.add(id);
    }
    findings.push({
      level: rule.level,
      title: rule.title,
      detail: hits[0].trim().slice(0, 300),
      action: rule.action,
      mods: [...ids].slice(0, 8),
      matches: hits.length,
    });
  }
  if (!findings.length) {
    const candidates = lines.filter((line) => /Exception|Caused by|FATAL|\bERR\b|\bERROR\b/i.test(line));
    const errorLine =
      candidates.find((line) => !/\[INFO\]|\/INFO\]|ModLauncher running/i.test(line)) || candidates[0];
    if (errorLine) {
      findings.push({
        level: 'unknown',
        title: 'Игра завершилась с ошибкой',
        detail: errorLine.trim().slice(0, 300),
        action: 'Точной причины по шаблонам нет. Нажмите «Проверить сборку» — там проверятся дубли и битые jar.',
        mods: modIdsIn(errorLine).slice(0, 8),
        matches: 1,
      });
    }
  }
  return findings;
}

function analyzeFile(fileName) {
  const full = path.join(paths.logs(), path.basename(String(fileName || '')));
  if (!fs.existsSync(full)) throw new Error('Лог не найден');
  const findings = analyzeLogText(readText(full));
  return { file: path.basename(full), findings };
}

function diagnoseLog(instanceId) {
  const logFile = latestLog(instanceId);
  const crashFile = latestCrash(instanceId);
  const text = `${logFile ? readText(logFile) : ''}\n${crashFile ? readText(crashFile) : ''}`;
  const findings = analyzeLogText(text);
  return {
    logFile: logFile ? path.basename(logFile) : null,
    crashFile: crashFile ? path.basename(crashFile) : null,
    findings,
  };
}

function diagnoseInstance(instanceId) {
  const scan = scanMods(instanceId);
  const log = diagnoseLog(instanceId);
  const findings = [...log.findings, ...scan.findings];
  return {
    instanceId,
    mods: scan.mods,
    disabled: scan.disabled,
    memory: scan.memory,
    logFile: log.logFile,
    crashFile: log.crashFile,
    findings,
    ok: !findings.some((item) => item.level === 'error'),
  };
}

function moveToTrash(file) {
  const target = path.join(paths.root(), 'trash', `mod-${Date.now()}-${path.basename(file)}`);
  ensureDir(path.dirname(target));
  fs.renameSync(file, target);
  return path.basename(target);
}

// Удаление битых jar: файл не читается как архив и всё равно не загрузится.
function fixBroken(instanceId) {
  const { jars } = listModFiles(instanceId);
  const moved = [];
  for (const file of jars) {
    if (!inspectJar(file).broken) continue;
    try {
      moveToTrash(file);
      moved.push(path.basename(file));
    } catch {
      /* файл занят игрой или антивирусом — пропускаем */
    }
  }
  return { moved, count: moved.length };
}

// Дубли: на каждый modId оставляем один файл, остальные в корзину лаунчера.
function fixDuplicates(instanceId) {
  const { jars } = listModFiles(instanceId);
  const inspected = jars.map(inspectJar).filter((item) => !item.broken);
  const byId = new Map();
  for (const item of inspected) {
    for (const id of item.ids) {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(item.file);
    }
  }
  const moved = [];
  const dir = modsDir(instanceId);
  for (const [, files] of byId) {
    if (files.length < 2) continue;
    const keep = files.find((file) => !/(duplicate|copy|copia|\(\d\))/i.test(file)) || files[0];
    for (const file of files) {
      if (file === keep) continue;
      try {
        moveToTrash(path.join(dir, file));
        moved.push(file);
      } catch {
        /* ignore */
      }
    }
  }
  return { moved, count: moved.length };
}

function fixMemory(instanceId, memoryMB) {
  const instance = instances.readInstance(instanceId);
  if (!instance) throw new Error('Сборка не найдена');
  const value = Math.max(1024, Math.min(16384, Math.round(Number(memoryMB) || 4096)));
  instance.memoryMB = value;
  instances.writeInstance(instance);
  return { memoryMB: value };
}

function fixDisabled(instanceId) {
  const { disabled } = listModFiles(instanceId);
  const dir = modsDir(instanceId);
  const enabled = [];
  for (const name of disabled) {
    const from = path.join(dir, name);
    const to = path.join(dir, name.replace(/\.(disabled|off|bak)$/i, ''));
    try {
      fs.renameSync(from, to);
      enabled.push(path.basename(to));
    } catch {
      /* ignore */
    }
  }
  return { enabled, count: enabled.length };
}

function versionParts(value) {
  return String(value || '')
    .split(/[^0-9A-Za-z]+/)
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
}

function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = left[i];
    const r = right[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (typeof l === 'number' && typeof r === 'number') {
      if (l !== r) return l > r ? 1 : -1;
      continue;
    }
    const ls = String(l);
    const rs = String(r);
    if (ls !== rs) return ls > rs ? 1 : -1;
  }
  return 0;
}

// Пересобираем jar без вложенной библиотеки: убираем сам файл и его запись в metadata.json.
function stripNestedJar(file, nestedPath, coord) {
  const buffer = fs.readFileSync(file);
  const entries = zip.list(file).filter((entry) => !entry.dir && entry.name !== nestedPath);
  const files = [];
  for (const entry of entries) {
    const data = zip.readFile(file, entry.name, buffer);
    if (!data) continue;
    if (entry.name === 'META-INF/jarjar/metadata.json') {
      let meta = null;
      try {
        meta = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''));
      } catch {
        meta = null;
      }
      if (meta && Array.isArray(meta.jars)) {
        meta.jars = meta.jars.filter((item) => {
          const info = item && item.identifier;
          if (!info) return true;
          return `${info.group}:${info.artifact}` !== coord;
        });
        files.push({ name: entry.name, data: Buffer.from(JSON.stringify(meta, null, 2), 'utf8') });
        continue;
      }
    }
    files.push({ name: entry.name, data });
  }
  const temp = `${file}.tmp`;
  zipwrite.create(temp, files);
  moveToTrash(file);
  fs.renameSync(temp, file);
  return true;
}

function fixNested(instanceId) {
  const { jars } = listModFiles(instanceId);
  const inspected = jars.map(inspectJar).filter((item) => !item.broken);
  const map = new Map();
  for (const item of inspected) {
    for (const nested of item.nested) {
      if (!nested.version || !nested.path) continue;
      if (!map.has(nested.coord)) map.set(nested.coord, []);
      map.get(nested.coord).push({ file: item.file, version: nested.version, path: nested.path });
    }
  }
  const dir = modsDir(instanceId);
  const fixed = [];
  for (const [coord, items] of map) {
    const versions = [...new Set(items.map((entry) => entry.version))];
    if (versions.length < 2) continue;
    const newest = versions.sort(compareVersions)[versions.length - 1];
    for (const entry of items) {
      if (entry.version === newest) continue;
      try {
        stripNestedJar(path.join(dir, entry.file), entry.path, coord);
        fixed.push(`${entry.file} (${coord} ${entry.version})`);
      } catch {
        /* файл занят или повреждён — пропускаем */
      }
    }
  }
  return { fixed, count: fixed.length };
}

function applyFix(instanceId, kind) {
  if (kind === 'broken') return fixBroken(instanceId);
  if (kind === 'duplicates') return fixDuplicates(instanceId);
  if (kind === 'nested') return fixNested(instanceId);
  if (kind === 'memory') {
    const instance = instances.readInstance(instanceId) || {};
    const mods = listModFiles(instanceId).jars.length;
    return fixMemory(instanceId, mods >= 120 ? 6144 : 4096);
  }
  if (kind === 'disabled') return fixDisabled(instanceId);
  throw new Error('Неизвестное действие');
}

module.exports = { diagnoseInstance, diagnoseLog, analyzeLogText, analyzeFile, scanMods, applyFix };
