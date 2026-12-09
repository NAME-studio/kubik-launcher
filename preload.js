'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = [
  'install:progress',
  'prepare:progress',
  'content:progress',
  'modpack:progress',
  'java:progress',
  'launch:log',
  'launch:state',
  'update:status',
  'friends:update',
  'instances:changed',
];

function invoke(channel, payload) {
  return ipcRenderer.invoke(channel, payload);
}

contextBridge.exposeInMainWorld('api', {
  info: () => invoke('app:info'),
  openExternal: (url) => invoke('app:open-external', { url }),
  secrets: () => invoke('app:secrets'),
  firebaseAuth: () => invoke('app:firebase-auth'),
  openPath: (target) => invoke('app:open-path', { target }),
  copyText: (text) => invoke('app:copy-text', { text }),
  pickFolder: (title) => invoke('app:pick-folder', { title }),
  pickImage: (title) => invoke('app:pick-image', { title }),
  pickImagePath: (file) => invoke('app:pick-image', { file }),
  pickVideo: (title) => invoke('app:pick-video', { title }),
  pickVideoPath: (file) => invoke('app:pick-video', { file }),
  pickInstanceImage: (instanceId, kind) => invoke('app:pick-instance-image', { instanceId, kind }),
  logBg: (line) => invoke('app:bg-log', { line }),
  setAutostart: (enabled) => invoke('app:set-autostart', { enabled }),

  window: {
    minimize: () => invoke('window:minimize'),
    maximize: () => invoke('window:maximize'),
    close: () => invoke('window:close'),
    hide: () => invoke('window:hide'),
    show: () => invoke('window:show'),
  },

  settings: {
    get: () => invoke('settings:get'),
    save: (patch) => invoke('settings:save', patch),
  },

  accounts: {
    list: () => invoke('accounts:list'),
    login: (payload) => invoke('accounts:login', payload),
    local: (username) => invoke('accounts:local', { username }),
    select: (id) => invoke('accounts:select', { id }),
    logout: (id) => invoke('accounts:logout', { id }),
    refresh: () => invoke('accounts:refresh'),
    microsoftStart: () => invoke('accounts:microsoft-start'),
    microsoftPoll: (deviceCode) => invoke('accounts:microsoft-poll', { deviceCode }),
    skin: (id) => invoke('accounts:skin', { id }),
    setSkin: (dataUrl, model) => invoke('accounts:skin-set', { dataUrl, model }),
  },

  versions: {
    manifest: () => invoke('versions:manifest'),
    installed: () => invoke('versions:installed'),
    loaders: (type, mcVersion) => invoke('versions:loaders', { type, mcVersion }),
  },

  instances: {
    list: () => invoke('instances:list'),
    create: (options) => invoke('instances:create', options),
    update: (id, patch) => invoke('instances:update', { id, patch }),
    remove: (id) => invoke('instances:delete', { id }),
    removeMany: (ids) => invoke('instances:delete-many', { ids }),
    restoreTrash: () => invoke('instances:restore-trash'),
    duplicate: (id) => invoke('instances:duplicate', { id }),
    size: (id) => invoke('instances:size', { id }),
    repair: (id) => invoke('instances:repair', { id }),
    openFolder: (id) => invoke('instances:open-folder', { id }),
    exportPack: (id, withSaves) => invoke('instances:export', { id, withSaves }),
    importPack: () => invoke('instances:import'),
    scanImporters: () => invoke('importer:scan'),
    importFolder: (options) => invoke('importer:import', options),
    options: (id) => invoke('instances:options-get', { id }),
    saveOptions: (id, patch) => invoke('instances:options-save', { id, patch }),
  },

  game: {
    install: (instanceId) => invoke('game:install', { instanceId }),
    prepareAll: () => invoke('game:prepare-all'),
    launch: (instanceId, server) => invoke('game:launch', { instanceId, server }),
    stop: (instanceId) => invoke('game:stop', { instanceId }),
    stopAll: () => invoke('game:stop-all'),
    running: (instanceId) => invoke('game:running', { instanceId }),
    diagnose: (logFile, extra) => invoke('game:diagnose', { logFile, extra }),
    diagnoseInstance: (instanceId) => invoke('diagnose:instance', { instanceId }),
    diagnoseLog: (instanceId) => invoke('diagnose:log', { instanceId }),
    diagnoseFile: (file) => invoke('diagnose:file', { file }),
    diagnoseFix: (instanceId, kind) => invoke('diagnose:fix', { instanceId, kind }),
    diagnoseReport: (instanceId) => invoke('diagnose:report', { instanceId }),
    shots: (instanceId) => invoke('shots:list', { instanceId }),
    openShot: (instanceId, name) => invoke('shots:open', { instanceId, name }),
    revealShot: (instanceId, name) => invoke('shots:reveal', { instanceId, name }),
    removeShot: (instanceId, name) => invoke('shots:remove', { instanceId, name }),
    copyLog: (logFile) => invoke('game:copy-log', { logFile }),
  },

  rpc: {
    update: (activity) => invoke('rpc:update', { activity }),
    restart: () => invoke('rpc:restart'),
    status: () => invoke('rpc:status'),
  },

  update: {
    state: () => invoke('update:state'),
    check: () => invoke('update:check'),
    download: () => invoke('update:download'),
    install: () => invoke('update:install'),
    notes: (version) => invoke('update:notes', { version }),
    onStatus: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:status', listener);
      return () => ipcRenderer.removeListener('update:status', listener);
    },
    onPrompt: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:prompt', listener);
      return () => ipcRenderer.removeListener('update:prompt', listener);
    },
  },

  friends: {
    state: () => invoke('friends:state'),
    diagnose: () => invoke('friends:diagnose'),
    regenerate: () => invoke('friends:regenerate'),
    setup: (name, about) => invoke('friends:setup', { name, about }),
    add: (code) => invoke('friends:add', { code }),
    remove: (friendId) => invoke('friends:remove', { friendId }),
    clear: (friendId) => invoke('friends:clear', { friendId }),
    profile: (friendId) => invoke('friends:profile', { friendId }),
    saveProfile: (payload) => invoke('friends:profile-save', payload || {}),
    syncLinked: () => invoke('friends:sync-linked'),
    ensureShared: () => invoke('friends:ensure-shared'),
    leavePack: (packId) => invoke('friends:leave-pack', { packId }),
    deleteShared: (instanceId) => invoke('friends:delete-shared', { instanceId }),
    heartbeat: (status) => invoke('friends:heartbeat', { status }),
    send: (friendId, text, kind, payload) => invoke('friends:send', { friendId, text, kind, payload }),
    messages: (friendId) => invoke('friends:messages', { friendId }),
    read: (friendId) => invoke('friends:read', { friendId }),
    sharePack: (instanceId, friendIds) => invoke('friends:share-pack', { instanceId, friendIds }),
    addPack: (packId) => invoke('friends:add-pack', { packId }),
    syncPack: (packId) => invoke('friends:sync-pack', { packId }),
  },

  servers: {
    list: () => invoke('servers:list'),
    save: (servers) => invoke('servers:save', { servers }),
    ping: (address) => invoke('servers:ping', { address }),
  },

  logs: {
    list: () => invoke('logs:list'),
    read: (file, lines) => invoke('logs:read', { file, lines }),
  },

  skins: {
    profile: (nickname) => invoke('skins:profile', { nickname }),
    data: (nickname) => invoke('skins:data', { nickname }),
    openSite: () => invoke('skins:open-site'),
    save: (dataUrl, suggestedName) => invoke('skins:save', { dataUrl, suggestedName }),
    fetchByNick: (nick) => invoke('skins:fetch', { nick }),
    catalog: (options) => invoke('skins:catalog', options || {}),
    gallery: () => invoke('skins:gallery'),
    gallerySave: (dataUrl, name) => invoke('skins:gallery-save', { dataUrl, name }),
    galleryRemove: (name) => invoke('skins:gallery-remove', { name }),
  },

  content: {
    curseStatus: () => invoke('content:curse-status'),
    curseSearch: (options) => invoke('content:curse-search', options),
    curseProject: (modId) => invoke('content:curse-project', { modId }),
    curseInstall: (instanceId, modId, projectType) => invoke('content:curse-install', { instanceId, modId, projectType }),
    curseModpackInstall: (modId, name) => invoke('content:curse-modpack-install', { modId, name }),
    search: (options) => invoke('content:search', options),
    project: (id) => invoke('content:project', { id }),
    translate: (text, to) => invoke('content:translate', { text, to }),
    versions: (id, gameVersion, loader) => invoke('content:versions', { id, gameVersion, loader }),
    installed: (instanceId) => invoke('content:installed', { instanceId }),
    install: (instanceId, projectId, versionId) => invoke('content:install', { instanceId, projectId, versionId }),
    remove: (instanceId, target, folder) => invoke('content:remove', { instanceId, target, folder }),
    toggle: (instanceId, target, folder) => invoke('content:toggle', { instanceId, target, folder }),
    updates: (instanceId) => invoke('content:updates', { instanceId }),
    updateAll: (instanceId) => invoke('content:update-all', { instanceId }),
    popular: (projectType, limit) => invoke('content:popular', { projectType, limit }),
    installModpack: (projectId, versionId, name) => invoke('content:modpack-install', { projectId, versionId, name }),
  },

  packs: {
    list: (instanceId) => invoke('packs:list', { instanceId }),
    toggle: (instanceId, filename) => invoke('packs:toggle', { instanceId, filename }),
    move: (instanceId, filename, direction) => invoke('packs:move', { instanceId, filename, direction }),
  },

  worlds: {
    list: (instanceId) => invoke('worlds:list', { instanceId }),
    backup: (instanceId, folder) => invoke('worlds:backup', { instanceId, folder }),
    remove: (instanceId, folder) => invoke('worlds:delete', { instanceId, folder }),
    open: (instanceId, folder) => invoke('worlds:open', { instanceId, folder }),
    backups: (instanceId, folder) => invoke('worlds:backups', { instanceId, folder }),
    restore: (instanceId, folder, file) => invoke('worlds:restore', { instanceId, folder, file }),
  },

  java: {
    list: (options) => invoke('java:list', options),
    download: (major) => invoke('java:download', { major }),
  },

  on(event, callback) {
    if (!EVENTS.includes(event)) return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
