// Plain constants shared by the sandboxed preload and the main process.
// This module must never import zod, Node APIs, or anything from electron so
// the preload can be evaluated with sandbox: true.
export const IPC = {
  playlistResolve: 'playlist:resolve',
  playlistDelete: 'playlist:delete',
  searchStart: 'search:start',
  searchCancel: 'search:cancel',
  matchList: 'match:list',
  matchChoose: 'match:choose',
  downloadEnqueue: 'download:enqueue',
  downloadPause: 'download:pause',
  downloadResume: 'download:resume',
  downloadCancel: 'download:cancel',
  downloadRetry: 'download:retry',
  downloadList: 'download:list',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  sourcesList: 'sources:list',
  sourcesHealth: 'sources:health',
  sourcesToggle: 'sources:toggle',
  libraryList: 'library:list',
  libraryGet: 'library:get',
  libraryExportMissing: 'library:exportMissing',
  shellOpenPath: 'shell:openPath',
  shellChooseDir: 'shell:chooseDir',
  secretsSet: 'secrets:set',
  secretsHas: 'secrets:has',
  secretsClear: 'secrets:clear',
  spotifyConnect: 'spotify:connect',
  spotifyDisconnect: 'spotify:disconnect',
  toolsStatus: 'tools:status',
  toolsRefresh: 'tools:refresh',
  toolsInstall: 'tools:install',
  toolsRemove: 'tools:remove',
  directAccept: 'direct:accept',
  directDetect: 'direct:detect',
  directEnqueue: 'direct:enqueue',
  appInfo: 'app:info',
  logsTail: 'logs:tail'
} as const

export const EVENTS = {
  searchProgress: 'search:progress',
  downloadProgress: 'download:progress',
  libraryChanged: 'library:changed',
  notice: 'app:notice'
} as const