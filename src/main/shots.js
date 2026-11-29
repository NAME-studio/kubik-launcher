'use strict';

const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const { ensureDir, exists } = require('./util');

function shotsDir(instanceId) {
  return path.join(paths.instanceGameDir(instanceId), 'screenshots');
}

function toUrl(file) {
  const normalized = file.replace(/\\/g, '/');
  return `file:///${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

function list(instanceId) {
  const dir = shotsDir(instanceId);
  if (!exists(dir)) return [];
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const items = [];
  for (const name of names) {
    if (!/\.(png|jpe?g)$/i.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      items.push({ name, path: full, url: toUrl(full), size: stat.size, modified: stat.mtimeMs });
    } catch {
      continue;
    }
  }
  return items.sort((a, b) => b.modified - a.modified);
}

// Снимок не удаляем насовсем: как и миры, отправляем в корзину лаунчера.
function remove(instanceId, name) {
  const dir = shotsDir(instanceId);
  const target = path.join(dir, path.basename(String(name || '')));
  if (!exists(target)) return false;
  const trash = path.join(paths.root(), 'trash', `shot-${Date.now()}-${path.basename(target)}`);
  ensureDir(path.dirname(trash));
  fs.renameSync(target, trash);
  return true;
}

function fullPath(instanceId, name) {
  const target = path.join(shotsDir(instanceId), path.basename(String(name || '')));
  if (!exists(target)) throw new Error('Скриншот не найден');
  return target;
}

module.exports = { list, remove, fullPath, shotsDir };
