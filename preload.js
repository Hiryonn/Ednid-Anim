'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => { const h = (_e, ...a) => fn(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

// Launcher Ednid Factory : compte, thème, présence, « Reprendre », compteurs (src/ednid-link.js)
contextBridge.exposeInMainWorld('ednid', {
  prefs: () => call('ednid:prefs'),
  account: () => call('ednid:account'),
  presence: a => call('ednid:presence', a || null),
  resume: r => call('ednid:resume', r || null),
  stat: (key, amount) => call('ednid:stat', key, amount),
  takeResume: () => call('ednid:take-resume'),
  takeJoin: () => call('ednid:take-join'),
  on: (ch, cb) => {
    if (!['prefs', 'account', 'resume-open', 'join'].includes(ch)) return;
    ipcRenderer.on('ednid:' + ch, (_e, d) => cb(d));
  },
});

contextBridge.exposeInMainWorld('api', {
  fileUrl: p => 'media://local/' + encodeURIComponent(p),
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch { return null; } },

  getState: () => call('state:get'),
  addRoot: () => call('roots:add'),
  addRootPaths: paths => call('roots:addPaths', paths),
  addRootFiles: () => call('roots:addFiles'),
  removeRoot: p => call('roots:remove', p),
  rescan: () => call('library:rescan'),
  setSettings: patch => call('settings:set', patch),

  setProgress: (epId, pos, dur, watched) => call('progress:set', epId, pos, dur, watched),
  markWatched: (ids, watched) => call('progress:mark', ids, watched),
  addStats: (animeId, seconds) => call('stats:add', animeId, seconds),
  resetStats: () => call('stats:reset'),
  toggleList: animeId => call('list:toggle', animeId),

  episodeInfo: epId => call('episode:info', epId),
  skips: (epId, dur) => call('episode:skips', epId, dur),
  listSubs: epId => call('episode:subs', epId),
  loadSub: (epId, key) => call('episode:loadSub', epId, key),
  prefetch: epId => call('episode:prefetch', epId),
  revealEpisode: epId => call('episode:reveal', epId),
  revealAnime: id => call('anime:reveal', id),
  saveThumb: (epId, dataUrl) => call('thumb:save', epId, dataUrl),
  setDuration: (epId, dur) => call('episode:duration', epId, dur),

  searchMeta: q => call('meta:search', q),
  setMeta: (animeId, anilistId) => call('meta:set', animeId, anilistId),
  refreshMeta: animeId => call('meta:refresh', animeId),
  renameAnime: (animeId, title) => call('anime:rename', animeId, title),
  chooseImage: (animeId, kind) => call('anime:image', animeId, kind),
  seasonPosters: animeId => call('anime:posters', animeId),
  setPoster: (animeId, url) => call('anime:setPoster', animeId, url),
  setSkip: (animeId, skip) => call('anime:skip', animeId, skip),

  // catalogue en ligne : télécharger / supprimer des épisodes
  refreshCatalog: () => call('catalog:refresh'),
  setCatalogRepo: repo => call('catalog:setRepo', repo),
  chooseDownloadDir: () => call('catalog:chooseDir'),
  download: ids => call('dl:start', ids),
  cancelDownload: id => call('dl:cancel', id),
  deleteEpisodes: ids => call('episode:delete', ids),
  forgetAnime: id => call('anime:forget', id),
  onDownloadState: fn => on('dl:state', fn),
  onDownloadDone: fn => on('dl:done', fn),
  onCatalogInfo: fn => on('catalog:info', fn),

  onRatings: fn => on('ratings', fn),
  onAnimeUpdated: fn => on('anime:updated', fn),
  onLibraryReplaced: fn => on('library:replaced', fn),
  onScanProgress: fn => on('scan:progress', fn),
  onSubsProgress: fn => on('subs:progress', fn),
});
