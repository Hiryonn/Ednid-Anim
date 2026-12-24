'use strict';
const { app, BrowserWindow, ipcMain, dialog, protocol, shell, net, nativeImage } = require('electron');
const ednidLink = require('./src/ednid-link'); // compte, thème, présence, « Reprendre » (launcher Ednid Factory)
let ednid = null;
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { Readable } = require('stream');
const { Worker } = require('worker_threads');
const episodes = require('./src/episodes');
const subs = require('./src/subs');
const online = require('./src/online');
const translate = require('./src/translate');
const frtitles = require('./src/frtitles');
const { titreFr } = require('./src/titres-episodes'); // titres d'épisodes français officiels
const catalog = require('./src/catalog'); // épisodes à télécharger (Releases GitHub, une par animé)
const ratings = require('./src/ratings'); // notes : celles d'AniRate

// Pistes audio multiples (VO / VF) dans les .mkv, et HEVC quand la carte graphique le permet
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');

// AniWatch s'appelait « Ednid Anime » : si ses données existent déjà, on continue à s'en servir
// (bibliothèque, progression, réglages, épisodes téléchargés). Doit précéder le verrou d'instance.
const LEGACY_NAME = 'Ednid Anime';
const legacyUserData = path.join(app.getPath('appData'), LEGACY_NAME);
if (fs.existsSync(legacyUserData)) app.setPath('userData', legacyUserData);
const legacyDocs = path.join(app.getPath('documents'), LEGACY_NAME);
// Mac : dossier Vidéos plutôt que Documents, qu'iCloud peut envoyer en ligne
const docsDir = () => (process.platform === 'darwin' ? path.join(app.getPath('videos'), 'AniWatch')
  : fs.existsSync(legacyDocs) ? legacyDocs : path.join(app.getPath('documents'), 'AniWatch'));

protocol.registerSchemesAsPrivileged([{
  scheme: 'media',
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true },
}]);

let win;
let DATA_DIR, IMG_DIR, THUMB_DIR, SUBS_DIR;
const store = {
  library: { animes: [] },
  progress: {},
  stats: { daily: {}, anime: {}, total: 0 },
  lists: { mylist: [] },
  settings: {
    roots: [], volume: 0.9, muted: false, autoNext: true, autoSkip: { op: false, ed: false, recap: false },
    subLang: 'fr', audioLang: 'ja', subSize: 1, subBg: false, onlineMeta: true, speed: 1,
    catalogRepo: catalog.DEFAULT_REPO, downloadDir: null,
  },
  catalog: { repo: '', fetchedAt: 0, releases: [], error: null },
  ratings: {}, // notes AniRate par id AniList : { score (sur 100), votes }
  translations: {}, // titres français (Wikidata) et résumés traduits, par id AniList
};
const FILES = { library: 'library.json', progress: 'progress.json', stats: 'stats.json', lists: 'lists.json', settings: 'settings.json', catalog: 'catalog.json', translations: 'translations.json', ratings: 'ratings.json' };

/* --------------------------------- Stockage --------------------------------- */
function loadAll() {
  for (const [key, file] of Object.entries(FILES)) {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
      store[key] = key === 'progress' ? v : { ...store[key], ...v };
    } catch { /* premier lancement */ }
  }
  store.settings.autoSkip = { op: false, ed: false, recap: false, ...(store.settings.autoSkip || {}) };
}
const timers = {};
function writeNow(key) {
  clearTimeout(timers[key]);
  delete timers[key];
  const file = path.join(DATA_DIR, FILES[key]);
  fs.writeFileSync(file + '.tmp', JSON.stringify(store[key]));
  fs.renameSync(file + '.tmp', file);
}
function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => writeNow(key), 500);
}
function flushAll() { for (const key of Object.keys(timers)) writeNow(key); }

const hashId = s => crypto.createHash('sha1').update(path.resolve(s).toLowerCase()).digest('hex').slice(0, 16);
const animes = () => store.library.animes;
const animeById = id => animes().find(a => a.id === id);
function findEpisode(epId) {
  for (const a of animes()) for (const s of a.seasons) {
    const i = s.episodes.findIndex(e => e.id === epId);
    if (i >= 0) return { anime: a, season: s, episode: s.episodes[i], index: i };
  }
  return null;
}
const send = (ch, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...args); };

/* ------------------------- Protocole media:// (lecture + avance) ------------------------- */
const MIME = {
  '.mkv': 'video/webm', '.webm': 'video/webm', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
};
const allowedFiles = new Set();
function rebuildAllowed() {
  allowedFiles.clear();
  for (const a of animes()) for (const s of a.seasons) for (const e of s.episodes) if (e.local !== false) allowedFiles.add(path.resolve(e.path).toLowerCase());
}
function isAllowed(p) {
  const n = path.resolve(p);
  for (const dir of [IMG_DIR, THUMB_DIR]) if (n.startsWith(path.resolve(dir) + path.sep)) return true;
  return allowedFiles.has(n.toLowerCase());
}
function registerMediaProtocol() {
  protocol.handle('media', async req => {
    const u = new URL(req.url);
    const p = decodeURIComponent(u.pathname.slice(1));
    if (!isAllowed(p)) return new Response('Forbidden', { status: 403 });
    let st;
    try { st = await fsp.stat(p); } catch { return new Response('Not found', { status: 404 }); }
    const size = st.size;
    const headers = {
      'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    };
    const range = req.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : size - 1;
      if (!m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
      end = Math.min(end, size - 1);
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), {
        status: 206,
        headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(p)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
  });
}

/* ----------------------------- Worker d'analyse MKV ----------------------------- */
let worker = null;
const pending = new Map();
let reqId = 0;
function getWorker() {
  if (worker) return worker;
  const file = path.join(__dirname, 'src', 'mkv-worker.js').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  worker = new Worker(file);
  worker.on('message', msg => {
    const p = pending.get(msg.id);
    if (!p) return;
    if ('progress' in msg) { if (p.onProgress) p.onProgress(msg.progress); return; }
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
  });
  worker.on('error', err => { for (const p of pending.values()) p.reject(err); pending.clear(); worker = null; });
  worker.on('exit', () => { worker = null; });
  return worker;
}
function mkvJob(op, file, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, op, file });
  });
}
const isMkv = p => /\.(mkv|webm|mka)$/i.test(p);

// Infos d'un épisode : durée, chapitres, pistes audio et sous-titres (mkv)
async function probeEpisode(ep) {
  let st;
  try { st = await fsp.stat(ep.path); } catch { return ep; }
  if (ep.probe && ep.probe.mtime === st.mtimeMs && ep.probe.size === st.size) return ep;
  const pr = { mtime: st.mtimeMs, size: st.size, duration: 0, chapters: [], audio: [], subtitles: [], video: null };
  if (isMkv(ep.path)) {
    try {
      const info = await mkvJob('probe', ep.path);
      pr.duration = info.duration;
      pr.chapters = info.chapters.map(c => ({ start: c.start, end: c.end, title: c.title }));
      const v = info.tracks.find(t => t.type === 'video');
      pr.video = v ? v.codec : null;
      pr.audio = info.tracks.filter(t => t.type === 'audio').map(t => ({ num: t.num, codec: t.codec, lang: t.lang, name: t.name, default: t.default }));
      pr.subtitles = info.tracks.filter(t => t.type === 'subtitle').map(t => ({ num: t.num, codec: t.codec, lang: t.lang, name: t.name, default: t.default, forced: t.forced }));
    } catch (err) { pr.error = err.message; }
  }
  ep.probe = pr;
  if (pr.duration) ep.duration = pr.duration;
  return ep;
}

/* ------------------------------------ Images ------------------------------------ */
async function download(url, file) {
  const res = await online.fetchAny(url, {}, r => r.ok);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 200) throw new Error('image vide');
  await fsp.writeFile(file, buf);
  return file;
}
const extOf = (url, def = '.jpg') => { const m = /\.(jpe?g|png|webp|gif)(?:$|\?)/i.exec(url || ''); return m ? '.' + m[1].toLowerCase() : def; };

/* ---------------------------------- Bibliothèque --------------------------------- */
function buildAnime(found, old, remote = new Map(), localSet = null) {
  const id = hashId(found.key || found.folder);
  const oldEps = new Map();
  if (old) for (const s of old.seasons) for (const e of s.episodes) oldEps.set(e.id, e);
  const oldSeasons = new Map((old ? old.seasons : []).map(s => [s.key, s]));
  // titres donnés à la main : titres.txt dans le dossier de l'animé (« S00E01 : Titre »)
  let localTitles = null;
  try { localTitles = episodes.parseTitleList(fs.readFileSync(path.join(found.folder, 'titres.txt'), 'utf8')); } catch { /* pas de fichier */ }
  const seasons = found.seasons.map(s => {
    const key = s.film ? 'x:films' : s.special ? 'x:' + path.basename(s.folder).toLowerCase() : 's' + s.num;
    const os = oldSeasons.get(key);
    return {
      key, num: s.num, name: s.name, special: s.special, film: !!s.film,
      anilist: os ? os.anilist : null,
      episodes: s.episodes.map(e => {
        const eid = hashId(e.path);
        const prev = oldEps.get(eid);
        const key = path.resolve(e.path).toLowerCase();
        return {
          id: eid, path: e.path, number: e.episode, fileTitle: e.title || '',
          local: localSet ? localSet.has(key) : true, // false : pas (ou plus) sur le disque
          remote: remote.get(key) || null, // { url, size } : téléchargeable depuis le catalogue
          duration: prev ? prev.duration : 0, probe: prev ? prev.probe : null,
          thumb: prev ? prev.thumb : null, thumbSource: prev ? prev.thumbSource : null,
          metaTitle: (!s.special && os && os.anilist && titreFr(os.anilist.id, e.episode)) || (prev ? prev.metaTitle : undefined),
          relTitle: episodes.titleFor(localTitles, e.path) || (remote.get(key) || {}).title || (prev ? prev.relTitle : undefined) || undefined,
          addedAt: prev ? prev.addedAt : Date.now(),
        };
      }),
    };
  });
  const folderName = path.basename(found.folder);
  return {
    id,
    folder: found.folder,
    folderName,
    title: old ? old.title : (found.title || episodes.cleanTitle(folderName)),
    fileTitle: found.title || null,
    meta: old ? old.meta : null,
    anilistId: old ? old.anilistId : null,
    metaTried: old ? old.metaTried : 0,
    metaError: old ? old.metaError || null : null,
    metaRetryAt: old ? old.metaRetryAt || null : null,
    manualMatch: old ? !!old.manualMatch : false,
    metaV: old ? old.metaV || 0 : 0,
    poster: old ? old.poster : null,
    banner: old ? old.banner : null,
    customPoster: old ? !!old.customPoster : false,
    customBanner: old ? !!old.customBanner : false,
    skip: old ? old.skip || null : null,
    addedAt: old ? old.addedAt : Date.now(),
    seasons,
  };
}

const isInside = (p, dir) => { const rel = path.relative(path.resolve(dir), path.resolve(p)); return !rel.startsWith('..') && !path.isAbsolute(rel); };
const downloadDir = () => store.settings.downloadDir || path.join(docsDir(), 'Animés');

let scanning = null;
async function scanAll() {
  if (scanning) return scanning;
  scanning = (async () => {
    const oldList = animes();
    const oldById = new Map(oldList.map(a => [a.id, a]));
    const out = [];
    const seen = new Set();
    // dossiers suivis + dossier de téléchargement du catalogue
    const dl = downloadDir();
    const roots = store.settings.roots.slice();
    if (dl && !roots.some(r => isInside(dl, r))) roots.push(dl);
    const foundAll = [];
    for (const root of roots) {
      send('scan:progress', { root });
      foundAll.push(...await episodes.scanRoot(root));
    }
    const localSet = new Set();
    for (const f of foundAll) for (const s of f.seasons) for (const e of s.episodes) localSet.add(path.resolve(e.path).toLowerCase());
    const remote = catalog.mergeCatalog(foundAll, store.catalog.releases, dl);
    for (const found of foundAll) {
      const a = buildAnime(found, oldById.get(hashId(found.key || found.folder)), remote, localSet);
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      out.push(a);
    }
    // épisodes regardés puis supprimés : on garde leur aperçu
    catalog.keepGhosts(oldList, out, id => !!store.progress[id], folder => roots.some(r => isInside(folder, r)));
    out.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }));
    store.library.animes = out;
    rebuildAllowed();
    save('library');
    return out;
  })();
  try { return await scanning; } finally { scanning = null; backgroundWork(); }
}

/* ------------------------- Travail de fond : fiches + analyses ------------------------- */
// Un scan remplace tous les objets de la bibliothèque : s'il arrive pendant ce travail, on s'arrête et on
// recommence sur les nouveaux objets (sinon les fiches trouvées ne seraient jamais enregistrées).
let bgRunning = false;
let bgAgain = false;
async function backgroundWork() {
  if (bgRunning) { bgAgain = true; return; }
  bgRunning = true;
  try {
    // 1. fiches AniList manquantes
    if (store.settings.onlineMeta) {
      for (const a of animes().slice()) {
        if (bgAgain) return;
        if (a.meta || (a.metaRetryAt && Date.now() < a.metaRetryAt) || (a.manualMatch && !a.anilistId)) continue;
        await fetchMeta(a).catch(err => {
          a.metaError = err.message;
          a.metaRetryAt = Date.now() + (err.network ? 10 * 60e3 : 24 * 3600e3);
          logLine(`AniList « ${a.title} » : ${err.message}`);
        });
        save('library');
        send('anime:updated', a);
      }
      // fiches faites par une ancienne version : refaites une fois (saisons, titres en français)
      for (const a of animes().slice()) {
        if (bgAgain) return;
        if (!a.anilistId || (a.metaV || 0) >= META_V || (a.metaRetryAt && Date.now() < a.metaRetryAt)) continue;
        try { await applyMeta(a, await online.byId(a.anilistId)); }
        catch (err) { a.metaRetryAt = Date.now() + 10 * 60e3; logLine(`AniList « ${a.title} » : ${err.message}`); continue; }
        save('library');
        send('anime:updated', a);
      }
    }
    // 2. analyse des épisodes (durée, chapitres, pistes)
    refreshRatings();
    for (const a of animes().slice()) {
      if (bgAgain) return;
      let changed = false;
      for (const s of a.seasons) for (const e of s.episodes) {
        const before = e.probe;
        await probeEpisode(e);
        if (e.probe !== before) changed = true;
      }
      if (changed) { save('library'); send('anime:updated', a); }
    }
  } finally {
    bgRunning = false;
    if (bgAgain) { bgAgain = false; backgroundWork(); }
  }
}

// Notes d'AniRate : au démarrage, au retour sur la fenêtre (on vient peut-être de noter) et toutes les 10 min
let ratingsJob = null;
let ratingsAt = 0;
function refreshRatings(minAge = 0) {
  if (ratingsJob || Date.now() - ratingsAt < minAge) return ratingsJob;
  ratingsAt = Date.now();
  ratingsJob = (async () => {
    const ids = animes().map(a => a.anilistId).filter(Boolean);
    const r = ids.length ? await ratings.load(await ednidLink.getAccount(), ids) : null;
    if (!r) return; // pas connecté ou hors ligne : dernières notes connues
    const next = { ...store.ratings, ...r };
    if (JSON.stringify(next) === JSON.stringify(store.ratings)) return;
    store.ratings = next;
    save('ratings');
    send('ratings', next);
  })().catch(err => logLine(`Notes AniRate : ${err.message}`)).finally(() => { ratingsJob = null; });
  return ratingsJob;
}

// 2 : fiche principale = saison 1, titres d'épisodes en français ; 3 : miniatures d'une autre saison écartées. Les fiches plus anciennes sont refaites une fois.
const META_V = 3;
async function applyMeta(a, media) {
  // plusieurs saisons dans le dossier : la fiche principale est celle de la saison 1, même si la recherche
  // (ou un choix à la main) est tombée sur une saison suivante
  if (a.seasons.some(s => !s.special && s.num > 1)) media = await online.firstSeason(media).catch(() => media);
  const m = online.summarize(media);
  a.meta = m;
  a.anilistId = m.id;
  if (!a.customTitle) a.title = m.title || a.title;
  await frenchify(a);
  a.metaTried = Date.now();
  a.metaError = null;
  a.metaRetryAt = null;
  a.metaV = META_V;
  const imgFail = err => { logLine(`Image de « ${a.title} » : ${err.message}`); a.metaError = `Fiche trouvée, mais les images n'ont pas pu être téléchargées : ${err.message}`; };
  if (!a.customPoster && m.posterUrl) {
    a.poster = await download(m.posterUrl, path.join(IMG_DIR, `${a.id}-poster${extOf(m.posterUrl)}`)).catch(err => { imgFail(err); return a.poster; });
  }
  if (!a.customBanner && m.bannerUrl) {
    a.banner = await download(m.bannerUrl, path.join(IMG_DIR, `${a.id}-banner${extOf(m.bannerUrl)}`)).catch(err => { imgFail(err); return a.banner; });
  }
  // fiches de chaque saison (pour les titres d'épisodes, miniatures et AniSkip)
  const seen = new Set();
  for (const s of a.seasons.slice().sort((x, y) => x.num - y.num)) {
    if (s.special) continue;
    let sm = null;
    try { sm = s.num <= 1 ? media : await online.findSeason(media, s.num); } catch { sm = null; }
    let info = sm ? online.summarize(sm).episodesInfo : {};
    // AniList recopie parfois les épisodes de la saison 1 sur les suivantes : on les ignore
    const sig = Object.keys(info).sort().map(k => info[k].title).join('|');
    if (sig && seen.has(sig)) info = {};
    else if (sig) seen.add(sig);
    if (sm && sm.idMal) {
      try {
        const k = await online.kitsuTitles(sm.idMal);
        if (!online.sameEpisodes(info, k)) info = {};
        for (const n of Object.keys(k)) info[n] = { ...(info[n] || { thumbnail: null }), title: k[n] };
      } catch (err) { logLine(`Kitsu « ${a.title} » saison ${s.num} : ${err.message}`); }
    }
    s.anilist = sm ? { id: sm.id, idMal: sm.idMal || null, episodes: sm.episodes || null, title: sm.title.userPreferred || sm.title.romaji, episodesInfo: info } : null;
    await applySeasonEpisodes(a, s);
  }
}

// Titre français officiel (Wikidata, sinon le titre d'AniList) et résumé traduit en français
async function frenchify(a) {
  const m = a.meta;
  if (!m || !a.anilistId) return false;
  let changed = false;
  try {
    const r = await frtitles.lookup(store.translations, [{ id: a.anilistId, title: { english: m.titleEnglish, romaji: m.titleRomaji } }]);
    const fr = r.titles.get(a.anilistId) || '';
    if ((m.titleFrench || '') !== fr) { m.titleFrench = fr; changed = true; }
    if (r.added) save('translations');
  } catch { /* hors ligne : on réessaiera */ return changed; }
  try {
    const src = m.synopsisEn || m.synopsis;
    if (src) {
      const r = await translate.toFrench(store.translations, a.anilistId, src);
      if (!r.cached) save('translations');
      if (r.fr && m.synopsis !== r.fr) { m.synopsisEn = src; m.synopsis = r.fr; changed = true; }
    }
  } catch { return changed; }
  if (!a.customTitle && m.titleFrench && a.title !== m.titleFrench) { a.title = m.titleFrench; changed = true; }
  m.frAt = Date.now();
  m.frV = 2;
  return changed;
}

// Titres d'épisodes en français : AniList ne les donne qu'en anglais. Une seule traduction par saison,
// gardée dans translations.json ; en cas d'échec on garde l'anglais.
async function episodeTitlesFr(s, info) {
  const nums = Object.keys(info).map(Number).filter(n => info[n].title && !titreFr(s.anilist && s.anilist.id, n)).sort((x, y) => x - y);
  if (!s.anilist || !nums.length) return {};
  const text = nums.map(n => `${n}. ${info[n].title}`).join('\n');
  const out = {};
  try {
    const r = await translate.toFrench(store.translations, `ep:${s.anilist.id}`, text);
    if (!r.cached) save('translations');
    for (const line of String(r.fr || '').split('\n')) {
      const mm = /^\s*(\d+)\s*[.)]\s*(.+)$/.exec(line);
      if (mm && info[+mm[1]]) out[+mm[1]] = mm[2].trim();
    }
  } catch { /* hors ligne : titres en anglais */ }
  return out;
}
async function applySeasonEpisodes(a, s) {
  const info = (s.anilist && s.anilist.episodesInfo) || {};
  const nums = s.episodes.map(e => e.number);
  const offset = nums.length ? Math.min(...nums) - 1 : 0;
  const fr = await episodeTitlesFr(s, info);
  for (const e of s.episodes) {
    const n = info[e.number] ? e.number : e.number - offset;
    const i = info[n];
    const officiel = titreFr(s.anilist && s.anilist.id, e.number);
    if (officiel) e.metaTitle = officiel;
    else if (i && i.title) e.metaTitle = fr[n] || i.title;
    else delete e.metaTitle; // pas de titre pour cet épisode sur la fiche : on n'en garde pas un ancien (fiche d'une autre saison)
    if (!(i && i.thumbnail) && e.thumbSource === 'anilist') { e.thumb = null; e.thumbSource = null; } // miniature d'une autre saison
    if (i && i.thumbnail && (!e.thumb || e.thumbSource === 'frame')) {
      e.thumb = await download(i.thumbnail, path.join(THUMB_DIR, `${e.id}-cr${extOf(i.thumbnail)}`)).catch(() => e.thumb);
      if (e.thumb && e.thumb.includes('-cr')) e.thumbSource = 'anilist';
    }
  }
}

async function fetchMeta(a) {
  a.metaTried = Date.now();
  const media = await online.findAnime(a.title || a.folderName);
  if (!media) {
    a.metaError = `Aucun animé trouvé sur AniList pour « ${a.title || a.folderName} »`;
    a.metaRetryAt = Date.now() + 24 * 3600e3;
    logLine(a.metaError);
    return;
  }
  await applyMeta(a, media);
}

// petit journal des erreurs : data/journal.txt
function logLine(text) {
  try {
    const file = path.join(DATA_DIR, 'journal.txt');
    try { if (fs.statSync(file).size > 512 * 1024) fs.renameSync(file, file + '.old'); } catch { /* pas encore de journal */ }
    fs.appendFileSync(file, `${new Date().toISOString()}  ${text}\n`);
  } catch { /* tant pis */ }
}

/* ------------------------------ Moments à passer ------------------------------ */
const CH_RULES = [
  ['op', /^(?:op\b|opening|intro\b|ncop|ouverture|g[ée]n[ée]rique(?: d'ouverture| de d[ée]but)?$|オープニング)/i],
  ['ed', /^(?:ed\b|ending|outro|credits?|nced|g[ée]n[ée]rique de fin|fin$|エンディング)/i],
  ['recap', /(?:recap|r[ée]sum[ée]|previously|pr[ée]c[ée]demment)/i],
  ['preview', /(?:preview|next episode|aper[çc]u|prochain [ée]pisode|bande.annonce|予告)/i],
];
function skipsFromChapters(chapters, duration) {
  const out = [];
  chapters.forEach((c, i) => {
    const rule = CH_RULES.find(([, re]) => re.test((c.title || '').trim()));
    if (!rule) return;
    const end = chapters[i + 1] ? chapters[i + 1].start : (c.end || duration);
    if (end && end - c.start > 3) out.push({ type: rule[0], start: c.start, end, source: 'chapitres' });
  });
  return out;
}
const skipCache = new Map();
async function getSkips(epId, duration) {
  const f = findEpisode(epId);
  if (!f) return [];
  const { anime, season, episode } = f;
  await probeEpisode(episode).catch(() => {});
  const dur = duration || episode.duration || 0;
  let list = skipsFromChapters((episode.probe && episode.probe.chapters) || [], dur);
  if (!list.length && season.anilist && season.anilist.idMal && store.settings.onlineMeta) {
    const nums = season.episodes.map(e => e.number);
    const offset = (season.anilist.episodes && Math.max(...nums) > season.anilist.episodes) ? Math.min(...nums) - 1 : 0;
    const key = `${season.anilist.idMal}:${episode.number - offset}:${Math.round(dur)}`;
    if (!skipCache.has(key)) skipCache.set(key, online.skipTimes(season.anilist.idMal, episode.number - offset, dur).catch(() => []));
    list = await skipCache.get(key);
  }
  if (!list.some(s => s.type === 'op') && anime.skip && anime.skip.opLen > 0 && anime.skip.opStart != null) {
    list.push({ type: 'op', start: anime.skip.opStart, end: anime.skip.opStart + anime.skip.opLen, source: 'manuel' });
  }
  return list.sort((a, b) => a.start - b.start);
}

/* --------------------------------- Sous-titres --------------------------------- */
const LANG_NAMES = { fre: 'Français', fra: 'Français', fr: 'Français', eng: 'Anglais', en: 'Anglais', jpn: 'Japonais', ja: 'Japonais', spa: 'Espagnol', es: 'Espagnol', ger: 'Allemand', deu: 'Allemand', de: 'Allemand', ita: 'Italien', it: 'Italien', por: 'Portugais', pt: 'Portugais', ara: 'Arabe', ar: 'Arabe', rus: 'Russe', ru: 'Russe', chi: 'Chinois', zho: 'Chinois', kor: 'Coréen' };
const shortLang = l => { const s = String(l || '').toLowerCase().split('-')[0]; return ({ fre: 'fr', fra: 'fr', eng: 'en', jpn: 'ja', spa: 'es', ger: 'de', deu: 'de', ita: 'it', por: 'pt' })[s] || s; };
const langName = l => LANG_NAMES[String(l || '').toLowerCase().split('-')[0]] || '';

async function listSubs(epId) {
  const f = findEpisode(epId);
  if (!f) return [];
  const ep = f.episode;
  await probeEpisode(ep).catch(() => {});
  const out = [];
  for (const s of await episodes.sidecarSubs(ep.path)) {
    out.push({ key: 'file:' + s.path, label: s.lang ? `${langName(s.lang) || s.lang}${s.label && s.label.toLowerCase() !== s.lang ? ' — ' + s.label : ''}` : s.label, lang: s.lang, source: 'fichier', supported: true });
  }
  for (const t of (ep.probe && ep.probe.subtitles) || []) {
    const ok = /^(?:S_TEXT\/(?:ASS|SSA|UTF8|WEBVTT)|S_ASS|S_SSA)$/.test(t.codec);
    const ln = langName(t.lang);
    out.push({
      key: 'mkv:' + t.num,
      label: [t.name, ln && !(t.name || '').toLowerCase().includes(ln.toLowerCase()) ? ln : ''].filter(Boolean).join(' — ') || `Piste ${t.num}`,
      lang: shortLang(t.lang), default: t.default, forced: t.forced, source: 'intégré', supported: ok,
      note: ok ? '' : (/PGS/.test(t.codec) ? 'image (PGS) : non lisible' : /VOBSUB/.test(t.codec) ? 'image (VobSub) : non lisible' : 'format non lisible'),
    });
  }
  return out;
}

const extractJobs = new Map();
async function embeddedSubs(ep) {
  const st = await fsp.stat(ep.path);
  const cache = path.join(SUBS_DIR, ep.id + '.json');
  try {
    const c = JSON.parse(await fsp.readFile(cache, 'utf8'));
    if (c.mtime === st.mtimeMs && c.size === st.size) return c;
  } catch { /* pas encore extrait */ }
  if (!extractJobs.has(ep.id)) {
    extractJobs.set(ep.id, (async () => {
      const r = await mkvJob('subs', ep.path, p => send('subs:progress', { epId: ep.id, progress: p }));
      const c = { mtime: st.mtimeMs, size: st.size, tracks: r.tracks.map(t => ({ num: t.num, format: t.format, text: t.text })) };
      await fsp.writeFile(cache, JSON.stringify(c));
      return c;
    })().finally(() => extractJobs.delete(ep.id)));
  }
  return extractJobs.get(ep.id);
}

async function loadSub(epId, key) {
  const f = findEpisode(epId);
  if (!f) throw new Error('épisode introuvable');
  if (key.startsWith('file:')) {
    const p = key.slice(5);
    const list = await episodes.sidecarSubs(f.episode.path);
    if (!list.some(s => path.resolve(s.path) === path.resolve(p))) throw new Error('fichier non autorisé');
    const text = subs.decodeText(await fsp.readFile(p));
    return subs.parseSubtitle(text, path.extname(p).slice(1));
  }
  if (key.startsWith('mkv:')) {
    const num = parseInt(key.slice(4), 10);
    const c = await embeddedSubs(f.episode);
    const t = c.tracks.find(x => x.num === num);
    if (!t) throw new Error('piste introuvable');
    return subs.parseSubtitle(t.text, t.format);
  }
  throw new Error('sous-titre inconnu');
}

/* ----------------------- Catalogue en ligne et téléchargements ----------------------- */
// Liste des animés et épisodes disponibles : les Releases du dépôt GitHub choisi dans les réglages.
let catalogJob = null;
function refreshCatalog(force) {
  if (catalogJob) return catalogJob;
  catalogJob = (async () => {
    const repo = catalog.normRepo(store.settings.catalogRepo);
    const c = store.catalog;
    if (!repo) { store.catalog = { repo: '', fetchedAt: Date.now(), releases: [], error: null }; save('catalog'); return true; }
    if (!force && c.repo === repo && !c.error && Date.now() - c.fetchedAt < 10 * 60e3) return false;
    try {
      const all = [];
      for (let page = 1; page <= 5; page++) {
        const res = await online.fetchAny(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`,
          { headers: { Accept: 'application/vnd.github+json' } }, r => r.ok || r.status === 404 || r.status === 403);
        if (res.status === 404) throw new Error(`le dépôt « ${repo} » est introuvable (ou privé)`);
        if (res.status === 403) throw new Error('GitHub limite les requêtes pour le moment, réessaie dans une heure');
        if (!res.ok) throw new Error('GitHub a répondu ' + res.status);
        const list = await res.json();
        all.push(...list);
        if (list.length < 100) break;
      }
      store.catalog = { repo, fetchedAt: Date.now(), releases: catalog.parseReleases(all), error: null };
    } catch (err) {
      const msg = err.network ? "GitHub injoignable (pas d'internet ?)" : err.message;
      store.catalog = { ...c, repo, releases: c.repo === repo ? c.releases : [], error: msg, fetchedAt: Date.now() };
      logLine('Catalogue : ' + msg);
    }
    save('catalog');
    return true;
  })().finally(() => { catalogJob = null; });
  return catalogJob;
}
const catalogInfo = () => ({ repo: store.catalog.repo, error: store.catalog.error, fetchedAt: store.catalog.fetchedAt, animes: store.catalog.releases.length, episodes: store.catalog.releases.reduce((n, r) => n + r.assets.length, 0), downloadDir: downloadDir() });

// File d'attente : un épisode à la fois, écrit dans « fichier.part » puis renommé à la fin.
const dlQueue = [];
let dlCur = null;
const dlState = () => ({ current: dlCur ? { epId: dlCur.epId, got: dlCur.got || 0, total: dlCur.total || 0 } : null, queue: dlQueue.map(j => j.epId) });
function queueDownload(epId) {
  const f = findEpisode(epId);
  if (!f || f.episode.local !== false || !f.episode.remote) return;
  if ((dlCur && dlCur.epId === epId) || dlQueue.some(j => j.epId === epId)) return;
  dlQueue.push({ epId });
  send('dl:state', dlState());
  runDownloads();
}
async function runDownloads() {
  if (dlCur) return;
  const job = dlQueue.shift();
  if (!job) return;
  dlCur = job;
  send('dl:state', dlState());
  const f = findEpisode(job.epId);
  const part = f ? f.episode.path + '.part' : null;
  try {
    if (!f || !f.episode.remote) throw new Error("l'épisode n'est plus dans le catalogue");
    const ep = f.episode;
    await fsp.mkdir(path.dirname(ep.path), { recursive: true });
    job.ctrl = new AbortController();
    const res = await net.fetch(ep.remote.url, { signal: job.ctrl.signal });
    if (!res.ok) throw new Error('GitHub a répondu ' + res.status);
    job.total = +res.headers.get('content-length') || ep.remote.size || 0;
    job.got = 0;
    const out = fs.createWriteStream(part);
    let writeErr = null;
    out.on('error', err => { writeErr = err; });
    const reader = res.body.getReader();
    let lastSent = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (writeErr) throw writeErr;
      job.got += value.length;
      if (!out.write(value)) await new Promise(r => out.once('drain', r));
      if (Date.now() - lastSent > 250) { lastSent = Date.now(); send('dl:state', dlState()); }
    }
    await new Promise((resolve, reject) => out.end(err => (err || writeErr ? reject(err || writeErr) : resolve())));
    if (job.total && job.got < job.total) throw new Error('téléchargement incomplet');
    await fsp.rename(part, ep.path);
    ep.local = true;
    ep.addedAt = Date.now();
    rebuildAllowed();
    save('library');
    send('anime:updated', f.anime);
    send('dl:done', { epId: job.epId });
    probeEpisode(ep).then(() => { save('library'); send('anime:updated', f.anime); }).catch(() => {});
  } catch (err) {
    if (part) await fsp.unlink(part).catch(() => {});
    const cancelled = job.ctrl && job.ctrl.signal.aborted;
    if (!cancelled) logLine(`Téléchargement ${f ? path.basename(f.episode.path) : job.epId} : ${err.message}`);
    send('dl:done', { epId: job.epId, error: cancelled ? null : err.message, cancelled });
  } finally {
    dlCur = null;
    send('dl:state', dlState());
    runDownloads();
  }
}
function cancelDownload(epId) {
  const i = dlQueue.findIndex(j => j.epId === epId);
  if (i >= 0) dlQueue.splice(i, 1);
  if (dlCur && (!epId || dlCur.epId === epId) && dlCur.ctrl) dlCur.ctrl.abort();
  if (!epId) dlQueue.length = 0;
  send('dl:state', dlState());
}

// Supprime des épisodes du disque. Ceux du catalogue sont effacés (on peut les retélécharger),
// les autres vont à la Corbeille. La fiche, la miniature et la progression restent.
async function deleteEpisodes(ids) {
  const touched = new Set();
  const errors = [];
  for (const id of ids || []) {
    const f = findEpisode(id);
    if (!f || f.episode.local === false) continue;
    cancelDownload(id);
    try {
      if (f.episode.remote) await fsp.unlink(f.episode.path);
      else await shell.trashItem(f.episode.path);
    } catch (err) {
      if (err.code !== 'ENOENT') { errors.push(`${path.basename(f.episode.path)} : ${err.message}`); continue; }
    }
    await fsp.unlink(path.join(SUBS_DIR, id + '.json')).catch(() => {});
    f.episode.local = false;
    // un épisode hors catalogue jamais lancé n'aurait plus d'aperçu : on note qu'il a existé
    if (!f.episode.remote && !store.progress[id]) { store.progress[id] = { pos: 0, at: 0, deleted: true }; save('progress'); }
    touched.add(f.anime);
  }
  rebuildAllowed();
  save('library');
  return { animes: [...touched], errors, progress: store.progress };
}

/* ------------------------------------ IPC ------------------------------------ */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function registerIpc() {
  ipcMain.handle('state:get', () => ({
    animes: animes(), progress: store.progress, stats: store.stats, lists: store.lists, settings: store.settings, ratings: store.ratings,
    version: app.getVersion(), catalog: catalogInfo(), downloads: dlState(),
  }));

  // Catalogue en ligne, téléchargements, suppression
  ipcMain.handle('catalog:refresh', async () => {
    await refreshCatalog(true);
    return { catalog: catalogInfo(), animes: await scanAll() };
  });
  ipcMain.handle('catalog:setRepo', async (_e, repo) => {
    const r = String(repo || '').trim();
    if (r && !catalog.normRepo(r)) throw new Error('Adresse de dépôt invalide : écris « propriétaire/dépôt »');
    store.settings.catalogRepo = r ? catalog.normRepo(r) : '';
    save('settings');
    await refreshCatalog(true);
    return { settings: store.settings, catalog: catalogInfo(), animes: await scanAll() };
  });
  ipcMain.handle('catalog:chooseDir', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Où ranger les épisodes téléchargés ?', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.settings.downloadDir = r.filePaths[0];
    save('settings');
    return { settings: store.settings, catalog: catalogInfo(), animes: await scanAll() };
  });
  ipcMain.handle('dl:start', (_e, ids) => { for (const id of ids || []) queueDownload(id); return dlState(); });
  ipcMain.handle('dl:cancel', (_e, id) => { cancelDownload(id || null); return dlState(); });
  ipcMain.handle('episode:delete', (_e, ids) => deleteEpisodes(ids));
  // oublie les épisodes supprimés (aperçus) d'un animé
  ipcMain.handle('anime:forget', async (_e, id) => {
    const a = animeById(id);
    if (!a) return null;
    for (const s of a.seasons) for (const e of s.episodes) if (e.local === false && !e.remote) delete store.progress[e.id];
    save('progress');
    return { animes: await scanAll(), progress: store.progress };
  });

  // ajoute des dossiers (ou le dossier de vidéos choisies) et dit combien d'animés ont été trouvés dedans
  async function addRoots(paths) {
    const added = [];
    for (let p of paths || []) {
      let st;
      try { st = await fsp.stat(p); } catch { continue; }
      if (st.isFile()) { if (!episodes.isVideo(p)) continue; p = path.dirname(p); }
      else if (!st.isDirectory()) continue;
      if (!store.settings.roots.some(x => path.resolve(x) === path.resolve(p))) store.settings.roots.push(p);
      if (!added.includes(p)) added.push(p);
    }
    save('settings');
    const list = await scanAll();
    const inRoot = (a, r) => { const rel = path.relative(path.resolve(r), path.resolve(a.folder)); return !rel.startsWith('..') && !path.isAbsolute(rel); };
    return { settings: store.settings, animes: list, added: added.map(r => ({ root: r, count: list.filter(a => inRoot(a, r)).length })) };
  }
  ipcMain.handle('roots:add', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: "Choisis le dossier de tes animés (les vidéos n'apparaissent pas dans cette fenêtre, c'est normal)",
      buttonLabel: 'Choisir ce dossier',
      properties: ['openDirectory', 'multiSelections'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return addRoots(r.filePaths);
  });
  ipcMain.handle('roots:addFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choisis un ou plusieurs épisodes : leur dossier sera ajouté',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Vidéos', extensions: episodes.VIDEO_EXT.map(e => e.slice(1)) }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return addRoots(r.filePaths);
  });
  ipcMain.handle('roots:addPaths', (_e, paths) => addRoots(paths));
  ipcMain.handle('roots:remove', async (_e, p) => {
    store.settings.roots = store.settings.roots.filter(x => x !== p);
    save('settings');
    return { settings: store.settings, animes: await scanAll() };
  });
  ipcMain.handle('library:rescan', async () => ({ animes: await scanAll() }));

  ipcMain.handle('settings:set', (_e, patch) => {
    if (patch && typeof patch === 'object') {
      for (const k of ['volume', 'muted', 'autoNext', 'autoSkip', 'subLang', 'audioLang', 'subSize', 'subBg', 'onlineMeta', 'speed', 'pseudo']) if (k in patch) store.settings[k] = patch[k];
    }
    save('settings');
    if (patch && patch.onlineMeta) backgroundWork();
    return store.settings;
  });

  ipcMain.handle('progress:set', (_e, epId, pos, dur, watched) => {
    if (!findEpisode(epId)) return null;
    const p = store.progress[epId] || {};
    p.pos = Math.max(0, +pos || 0);
    if (dur) p.dur = +dur;
    if (watched != null) p.watched = !!watched;
    p.at = Date.now();
    store.progress[epId] = p;
    save('progress');
    return p;
  });
  ipcMain.handle('progress:mark', (_e, ids, watched) => {
    for (const id of ids || []) {
      if (!findEpisode(id)) continue;
      const p = store.progress[id] || {};
      p.watched = !!watched;
      p.pos = 0;
      p.at = Date.now();
      store.progress[id] = p;
    }
    save('progress');
    return store.progress;
  });

  ipcMain.handle('stats:add', (_e, animeId, seconds) => {
    const s = Math.max(0, Math.min(120, +seconds || 0));
    if (!s || !animeById(animeId)) return;
    const d = today();
    const st = store.stats;
    st.daily[d] = st.daily[d] || {};
    st.daily[d][animeId] = (st.daily[d][animeId] || 0) + s;
    st.anime[animeId] = (st.anime[animeId] || 0) + s;
    st.total = (st.total || 0) + s;
    save('stats');
  });

  ipcMain.handle('list:toggle', (_e, animeId) => {
    const l = store.lists.mylist;
    const i = l.indexOf(animeId);
    if (i >= 0) l.splice(i, 1); else l.unshift(animeId);
    save('lists');
    return store.lists;
  });

  ipcMain.handle('episode:skips', (_e, epId, dur) => getSkips(epId, dur));
  ipcMain.handle('episode:subs', (_e, epId) => listSubs(epId));
  ipcMain.handle('episode:loadSub', (_e, epId, key) => loadSub(epId, key));
  ipcMain.handle('episode:info', async (_e, epId) => {
    const f = findEpisode(epId);
    if (!f) return null;
    await probeEpisode(f.episode).catch(() => {});
    save('library');
    return f.episode;
  });
  // prépare l'épisode suivant pendant qu'on regarde
  ipcMain.handle('episode:prefetch', async (_e, epId) => {
    const f = findEpisode(epId);
    if (!f) return;
    await probeEpisode(f.episode).catch(() => {});
    if (isMkv(f.episode.path) && (f.episode.probe.subtitles || []).length) embeddedSubs(f.episode).catch(() => {});
  });
  ipcMain.handle('episode:reveal', (_e, epId) => { const f = findEpisode(epId); if (f) shell.showItemInFolder(f.episode.path); });
  ipcMain.handle('anime:reveal', (_e, id) => { const a = animeById(id); if (a) shell.openPath(a.folder); });

  ipcMain.handle('thumb:save', async (_e, epId, dataUrl) => {
    const f = findEpisode(epId);
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || '');
    if (!f || !m || f.episode.thumbSource === 'anilist') return f ? f.episode : null;
    const file = path.join(THUMB_DIR, `${epId}-frame.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
    await fsp.writeFile(file, Buffer.from(m[2], 'base64'));
    f.episode.thumb = file;
    f.episode.thumbSource = 'frame';
    save('library');
    return f.episode;
  });
  ipcMain.handle('episode:duration', (_e, epId, dur) => {
    const f = findEpisode(epId);
    if (f && dur > 0 && !f.episode.duration) { f.episode.duration = dur; save('library'); }
  });

  ipcMain.handle('meta:search', async (_e, q) => (await online.search(String(q || '').slice(0, 120), 12)).map(m => {
    const s = online.summarize(m);
    return { id: s.id, title: s.title, titleEnglish: s.titleEnglish, titleNative: s.titleNative, year: s.year, format: s.format, episodes: s.episodes, posterUrl: s.posterUrl };
  }));
  ipcMain.handle('meta:set', async (_e, animeId, anilistId) => {
    const a = animeById(animeId);
    if (!a) return null;
    if (!anilistId) {
      a.meta = null; a.anilistId = null; a.manualMatch = true; a.metaTried = Date.now(); a.title = a.fileTitle || episodes.cleanTitle(a.folderName);
      if (!a.customPoster) a.poster = null;
      if (!a.customBanner) a.banner = null;
      for (const s of a.seasons) { s.anilist = null; for (const e of s.episodes) { delete e.metaTitle; if (e.thumbSource === 'anilist') { e.thumb = null; e.thumbSource = null; } } }
    } else {
      const media = await online.byId(anilistId);
      a.manualMatch = true;
      await applyMeta(a, media);
    }
    save('library');
    return a;
  });
  ipcMain.handle('meta:refresh', async (_e, animeId) => {
    const a = animeById(animeId);
    if (!a) return null;
    try {
      if (a.anilistId) await applyMeta(a, await online.byId(a.anilistId));
      else await fetchMeta(a);
    } catch (err) {
      a.metaError = err.message;
      logLine(`AniList « ${a.title} » : ${err.message}`);
    }
    save('library');
    return a;
  });
  ipcMain.handle('anime:rename', (_e, animeId, title) => {
    const a = animeById(animeId);
    if (!a) return null;
    a.title = String(title || '').trim().slice(0, 200) || a.title;
    a.customTitle = true; // un nom choisi à la main n'est plus remplacé par le titre français
    save('library');
    return a;
  });
  ipcMain.handle('anime:image', async (_e, animeId, kind) => {
    const a = animeById(animeId);
    if (!a || !['poster', 'banner'].includes(kind)) return null;
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'poster' ? "Choisis l'affiche" : 'Choisis la bannière',
      properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const src = r.filePaths[0];
    const dest = path.join(IMG_DIR, `${a.id}-${kind}-perso-${Date.now().toString(36)}${path.extname(src).toLowerCase()}`);
    await fsp.copyFile(src, dest);
    a[kind] = dest;
    a[kind === 'poster' ? 'customPoster' : 'customBanner'] = true;
    save('library');
    return a;
  });
  // « Choisir l'affiche » : affiches des différentes saisons de la série sur AniList
  ipcMain.handle('anime:posters', async (_e, animeId) => {
    const a = animeById(animeId);
    if (!a) return [];
    const startId = a.anilistId || (a.seasons.find(s => s.anilist && s.anilist.id) || {}).anilist?.id;
    if (!startId) return [];
    return online.seasonPosters(startId);
  });
  ipcMain.handle('anime:setPoster', async (_e, animeId, url) => {
    const a = animeById(animeId);
    if (!a || !/^https:\/\/[^/]*anilist\.co\//.test(String(url || ''))) return null;
    const dest = path.join(IMG_DIR, `${a.id}-poster-${Date.now().toString(36)}${extOf(url)}`);
    a.poster = await download(url, dest);
    // l'affiche de la fiche principale reste mise à jour par AniList ; une autre est gardée telle quelle
    a.customPoster = !(a.meta && a.meta.posterUrl === url);
    save('library');
    return a;
  });
  ipcMain.handle('anime:skip', (_e, animeId, skip) => {
    const a = animeById(animeId);
    if (!a) return null;
    a.skip = skip && skip.opLen > 0 ? { opStart: Math.max(0, +skip.opStart || 0), opLen: Math.min(600, +skip.opLen) } : null;
    save('library');
    return a;
  });

  ipcMain.handle('stats:reset', () => { store.stats = { daily: {}, anime: {}, total: 0 }; save('stats'); return store.stats; });
}

/* ------------------------------------ Fenêtre ------------------------------------ */
function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: process.env.EDNID_THEME === 'light' ? '#f4f4f6' : '#000000',
    title: 'AniWatch',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on('focus', () => refreshRatings(60e3));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(?:anilist\.co|myanimelist\.net)\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Une seule fenêtre : un deuxième lancement (ex. « Reprendre » depuis le launcher) revient dans la première
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (ednid) ednid.handleArgv(argv);
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  if (process.platform === 'win32') app.setAppUserModelId('com.ednidfactory.anime');
  online.setFetch((...a) => net.fetch(...a), typeof fetch === 'function' ? (...a) => fetch(...a) : null);
  translate.setFetch((...a) => net.fetch(...a));
  ratings.setFetch((...a) => net.fetch(...a));
  setInterval(() => refreshRatings(), 10 * 60e3);
  frtitles.setFetch((...a) => net.fetch(...a));
  DATA_DIR = path.join(app.getPath('userData'), 'data');
  IMG_DIR = path.join(DATA_DIR, 'images');
  THUMB_DIR = path.join(DATA_DIR, 'miniatures');
  SUBS_DIR = path.join(DATA_DIR, 'sous-titres');
  for (const d of [IMG_DIR, THUMB_DIR, SUBS_DIR]) fs.mkdirSync(d, { recursive: true });
  loadAll();
  rebuildAllowed();
  registerMediaProtocol();
  registerIpc();
  ednid = ednidLink.bindElectron({ ipcMain, getWindow: () => win, nativeImage });
  createWindow();
  // on relit les dossiers au démarrage (nouveaux épisodes téléchargés entre-temps)
  win.webContents.once('did-finish-load', async () => {
    try {
      send('library:replaced', await scanAll());
      // puis le catalogue en ligne (épisodes à télécharger)
      if (await refreshCatalog(false)) send('library:replaced', await scanAll());
      send('catalog:info', catalogInfo());
      // fiches déjà téléchargées : titres et résumés en français (une seule fois)
      for (const a of animes()) {
        if (!a.meta || (a.meta.frAt && a.meta.titleFrench) || (a.meta.frAt || 0) > Date.now() - 7 * 86400e3 && a.meta.frV === 2) continue;
        if (await frenchify(a)) { save('library'); send('anime:updated', a); }
      }
    } catch (err) { console.error('Scan :', err); }
  });
});

app.on('before-quit', flushAll);
app.on('window-all-closed', () => { flushAll(); app.quit(); });
