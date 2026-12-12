// Reconnaissance des animés, saisons et épisodes à partir des dossiers et des noms de fichiers.
// Convention conseillée :  Animés/<Nom de l'animé>/[S01|Saison 1|Season 1|Films|OAV]/<fichier vidéo>
'use strict';
const path = require('path');
const fsp = require('fs').promises;

const VIDEO_EXT = ['.mkv', '.mp4', '.m4v', '.webm', '.mov', '.avi', '.ts', '.m2ts'];
const SUB_EXT = ['.ass', '.ssa', '.srt', '.vtt'];

const isVideo = f => VIDEO_EXT.includes(path.extname(f).toLowerCase());
const isSub = f => SUB_EXT.includes(path.extname(f).toLowerCase());

const natural = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

/* ------------------------------- Noms propres ------------------------------ */
// « [SubsPlease] Sousou no Frieren (2023) [1080p] » → « Sousou no Frieren »
function cleanTitle(name) {
  let s = String(name);
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ');
  s = s.replace(/\((?:\d{4}|[^)]*(?:1080|720|480|2160|x26[45]|hevc|bluray|bdrip|web|vostfr|vf|multi)[^)]*)\)/gi, ' ');
  s = s.replace(/\b(?:1080p|720p|480p|2160p|4k|x26[45]|h\.?26[45]|hevc|av1|aac|flac|opus|10.?bits?|bd(?:rip)?|blu-?ray|web(?:-?dl|rip)?|vostfr|vf|multi|dual[- ]audio|complete|intégrale|integrale|batch)\b/gi, ' ');
  s = s.replace(/[._]+/g, ' ').replace(/\s+-\s*$/, ' ').replace(/\s{2,}/g, ' ').trim();
  return s || String(name).trim();
}

/* --------------------------------- Saisons -------------------------------- */
// La saison 0 (S00E01, S00E02…) regroupe les OAV et épisodes spéciaux : elle s'appelle « OAV ».
const OAV_NAME = 'OAV';
// Les films (M01, M02…) ont leur propre catégorie, « Films ».
const FILMS = -1;
const seasonFromNum = (num, folder) => (num === FILMS
  ? { num: 0, name: 'Films', special: true, film: true, folder }
  : num === 0
    ? { num: 0, name: OAV_NAME, special: true, folder }
    : { num, name: `Saison ${num}`, special: false, folder });
// Saisons dans l'ordre, puis les catégories à part (Films, OAV…)
const compareSeasons = (a, b) => (a.special - b.special) || (a.num - b.num) || natural.compare(a.name, b.name);
// Numéro de saison d'un fichier : celui de son nom (0 compris), FILMS pour un film, sinon 1.
const seasonNum = file => { const p = parseEpisodeName(file); return p.film ? FILMS : p.season == null ? 1 : p.season; };

// Renvoie { num, name, special } ou null si le dossier ne ressemble pas à une saison.
function seasonFromFolder(name) {
  const n = name.trim();
  let m = /^(?:s|saison|season|staffel|temporada)\s*[-_.]?\s*(\d{1,2})\b/i.exec(n) || /^(\d{1,2})(?:st|nd|rd|th|e|ème|eme)?\s*(?:saison|season)\b/i.exec(n);
  if (m) { const { folder, ...info } = seasonFromNum(parseInt(m[1], 10)); return info; }
  if (/^(?:specials?|spéciaux|speciaux|sp|ova|oav|ona|extras?|bonus)$/i.test(n)) return { num: 0, name: n, special: true };
  if (/^(?:films?|movies?|le film)$/i.test(n)) return { num: 0, name: n, special: true };
  return null;
}

/* --------------------------------- Épisodes ------------------------------- */
// Titres donnés à la main, une ligne par épisode : « S00E01 : Titre », ou « M01 : Titre » pour un film (description d'une Release
// du catalogue, ou fichier titres.txt dans le dossier de l'animé). Renvoie Map « saison x épisode » → titre.
function parseTitleList(text) {
  const out = new Map();
  for (const m of String(text || '').matchAll(/^[ \t]*[-*•]?[ \t]*(?:S(\d{1,2})[ \t]*E(\d{1,4})|M(\d{1,2}))[ \t]*[:\-–—][ \t]*(.+?)[ \t\r]*$/gim)) out.set(m[3] ? `film${+m[3]}` : `${+m[1]}x${+m[2]}`, m[4]);
  return out;
}
function titleFor(list, file) {
  if (!list || !list.size) return '';
  const p = parseEpisodeName(file);
  if (p.film) return list.get(`film${p.episode}`) || '';
  return (p.episode != null && list.get(`${p.season == null ? 1 : p.season}x${p.episode}`)) || '';
}

// Déduit saison / numéro d'épisode d'un nom de fichier.
function parseEpisodeName(file) {
  const base = path.basename(file, path.extname(file));
  const film = /^M(\d{1,2})$/i.exec(base.trim());
  if (film) return { season: null, episode: +film[1], title: '', special: true, film: true };
  const special = /\b(?:ova|oav|ona|special|spécial|sp\d+|ncop|nced|creditless)\b/i.test(base);
  let s = base.replace(/\[[^\]]*\]/g, ' ').replace(/\((?:[^)]*(?:1080|720|480|2160|x26[45]|hevc|bluray|web|bits)[^)]*)\)/gi, ' ');
  s = s.replace(/\b(?:1080p|720p|480p|2160p|x26[45]|h\.?26[45]|hevc|av1|10.?bits?|aac(?:2\.0)?|flac|opus|ddp?5\.1)\b/gi, ' ');
  s = s.replace(/[._]+/g, ' ');
  let season = null;
  let episode = null;
  let m;
  if ((m = /\bS(\d{1,2})\s*[-.]?\s*E(\d{1,4})\b/i.exec(s))) { season = +m[1]; episode = +m[2]; }
  else if ((m = /\b(\d{1,2})x(\d{1,3})\b/i.exec(s))) { season = +m[1]; episode = +m[2]; }
  else if ((m = /\b(?:ep|episode|épisode|eps|e)\s*\.?\s*(\d{1,4})(?:v\d)?\b/i.exec(s))) episode = +m[1];
  else if ((m = /\s-\s*(\d{1,4})(?:v\d)?(?:\s|$)/.exec(s))) episode = +m[1];
  else if ((m = /\bsp\s*(\d{1,3})\b/i.exec(s))) episode = +m[1];
  else {
    // dernier nombre isolé qui n'est pas une année
    const nums = [...s.matchAll(/(?:^|\s|#)(\d{1,4})(?:v\d)?(?=\s|$)/g)].map(x => +x[1]).filter(x => !(x >= 1950 && x <= 2100));
    if (nums.length) episode = nums[nums.length - 1];
  }
  // Titre éventuel après le numéro : « Frieren - 03 - Tuer, c'est facile »
  let title = '';
  if ((m = /(?:S\d{1,2}\s*E\d{1,4}|\s-\s*\d{1,4}(?:v\d)?|(?:ep|episode|épisode)\s*\d{1,4})\s*(?:-|–|:)\s*(.+)$/i.exec(s))) title = m[1].trim();
  return { season, episode, title, special };
}

/* ------------------------------ Scan des dossiers ---------------------------- */
// Contenu d'un dossier ; les raccourcis symboliques (liens, jonctions) sont suivis.
async function listDir(dir) {
  let list;
  try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of list) {
    if (!e.isSymbolicLink()) { out.push(e); continue; }
    try {
      const st = await fsp.stat(path.join(dir, e.name));
      out.push({ name: e.name, isFile: () => st.isFile(), isDirectory: () => st.isDirectory() });
    } catch { /* lien cassé */ }
  }
  return out;
}

// « Toaru_majutsu_no_index_s1_ep1_vostfr.mp4 » → « Toaru majutsu no index »
function titleFromFile(file) {
  if (parseEpisodeName(file).film) return ''; // « M01.mp4 » : un film de la série du dossier
  let s = path.basename(file, path.extname(file)).replace(/\[[^\]]*\]/g, ' ').replace(/[._]+/g, ' ');
  s = (' ' + s).split(/\s(?:-\s*)?(?:\d{1,2}x\d{1,3}\b|s\d{1,2}\s*-?\s*(?:e|ep|x)?\s*\d|saison\s*\d|season\s*\d|ep(?:isode|isodes)?\s*\.?\s*\d|épisode\s*\d|e\d{1,4}\b|\d{1,4}(?:v\d)?(?:\s|$)|-\s*\d)/i)[0];
  return cleanTitle(s).replace(/\s+-$/, '').trim();
}
const simpleNorm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

// Toutes les vidéos d'un dossier (récursif, profondeur limitée)
async function videosIn(dir, depth = 3, out = []) {
  for (const e of await listDir(dir)) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) await videosIn(full, depth - 1, out);
    else if (e.isFile() && isVideo(e.name)) out.push(full);
  }
  return out;
}

// Construit les saisons d'un dossier d'animé.
async function scanAnimeFolder(folder) {
  const entries = await listDir(folder);
  const seasons = new Map(); // clé → { num, name, special, folder, files: [] }
  const put = (key, info, file) => {
    if (!seasons.has(key)) seasons.set(key, { ...info, files: [] });
    seasons.get(key).files.push(file);
  };
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(folder, e.name);
    if (e.isFile() && isVideo(e.name)) {
      const num = seasonNum(full);
      put(num === FILMS ? 'x:films' : num === 0 ? 'x:oav' : `s${num}`, seasonFromNum(num, folder), full);
    } else if (e.isDirectory()) {
      const files = await videosIn(full, 2);
      if (!files.length) continue;
      const info = seasonFromFolder(e.name);
      for (const f of files) {
        if (info && !info.special) put(`s${info.num}`, { ...info, folder: full }, f);
        else put(`x:${e.name.toLowerCase()}`, { num: 0, name: info ? info.name : e.name, special: true, folder: full }, f);
      }
    }
  }
  const list = [...seasons.values()].filter(s => s.files.length);
  list.sort(compareSeasons);
  return list.map(s => ({
    num: s.num,
    name: s.name,
    special: s.special,
    film: s.film,
    folder: s.folder,
    episodes: orderEpisodes(s.files),
  }));
}

function orderEpisodes(files) {
  const eps = files.map(f => ({ path: f, ...parseEpisodeName(f) }));
  eps.sort((a, b) => {
    if (a.episode != null && b.episode != null && a.episode !== b.episode) return a.episode - b.episode;
    if (a.episode != null && b.episode == null) return -1;
    if (a.episode == null && b.episode != null) return 1;
    return natural.compare(path.basename(a.path), path.basename(b.path));
  });
  // numéros manquants ou en double : on numérote dans l'ordre
  const seen = new Set();
  let n = 0;
  for (const e of eps) {
    n++;
    if (e.episode == null || seen.has(e.episode)) e.episode = n;
    seen.add(e.episode);
    n = Math.max(n, e.episode);
  }
  return eps;
}

// Un dossier racine : soit c'est directement un animé (vidéos dedans ou dossiers de saisons),
// soit chaque sous-dossier est un animé.
// Un dossier « ressemble à un animé » s'il contient des vidéos ou des dossiers de saison.
async function inspect(folder) {
  const entries = await listDir(folder);
  const files = entries.filter(e => e.isFile() && isVideo(e.name)).map(e => path.join(folder, e.name));
  const dirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$') && !/^system volume information$/i.test(e.name));
  const seasonDirs = dirs.filter(e => seasonFromFolder(e.name));
  return { files, dirs, seasonDirs };
}

// Vidéos posées en vrac : regroupées par série d'après leur nom de fichier.
function groupLoose(files, folder) {
  const groups = new Map();
  const folderTitle = cleanTitle(path.basename(folder));
  for (const f of files) {
    const t = titleFromFile(f) || folderTitle;
    const k = simpleNorm(t) || simpleNorm(folderTitle);
    if (!groups.has(k)) groups.set(k, { title: t, files: [] });
    groups.get(k).files.push(f);
  }
  return [...groups.values()].map(g => {
    // le dossier porte le nom de la série → on garde le nom du dossier
    const fn = simpleNorm(folderTitle), tn = simpleNorm(g.title);
    const sameAsFolder = groups.size === 1 && (!tn || (fn && (fn.includes(tn) || tn.includes(fn))));
    return { folder, key: groups.size === 1 ? folder : `${folder}#${tn}`, title: sameAsFolder ? null : g.title.charAt(0).toUpperCase() + g.title.slice(1), files: g.files };
  });
}

function seasonsFromLoose(files, folder) {
  const map = new Map();
  for (const f of files) {
    const num = seasonNum(f);
    if (!map.has(num)) map.set(num, []);
    map.get(num).push(f);
  }
  return [...map.entries()].map(([num, fs]) => ({ ...seasonFromNum(num, folder), episodes: orderEpisodes(fs) })).sort(compareSeasons);
}

// Dossier choisi par l'utilisateur. On accepte :
//  - le dossier d'un animé directement,
//  - un dossier qui contient des animés (un sous-dossier par animé),
//  - un dossier plus haut (« Vidéos » → « Animés » → animés), jusqu'à 3 niveaux,
//  - des vidéos en vrac (ex. Téléchargements), regroupées par nom de série.
async function scanRoot(root, depth = 0) {
  const { files, dirs, seasonDirs } = await inspect(root);
  if (seasonDirs.length) return [{ folder: root, seasons: await scanAnimeFolder(root) }];
  const out = [];
  const animeDirs = [];
  for (const d of dirs) {
    const folder = path.join(root, d.name);
    const sub = await inspect(folder);
    if (sub.files.length || sub.seasonDirs.length) animeDirs.push({ folder, sub });
    else if (depth < 2 && sub.dirs.length) out.push(...await scanRoot(folder, depth + 1)); // dossier de rangement
  }
  if (files.length && !animeDirs.length && !out.length) {
    // dossier d'un animé sans sous-dossiers d'animés : tout ce qui est dedans
    const groups = groupLoose(files, root);
    if (groups.length === 1 && !groups[0].title) return [{ folder: root, seasons: await scanAnimeFolder(root) }];
    for (const g of groups) out.push({ folder: root, key: g.key, title: g.title, seasons: seasonsFromLoose(g.files, root) });
    return out;
  }
  for (const { folder, sub } of animeDirs) {
    if (!sub.dirs.length && !sub.seasonDirs.length) {
      // seulement des vidéos : si leurs noms désignent une autre série que le dossier, on suit les noms
      const groups = groupLoose(sub.files, folder);
      if (groups.length > 1 || groups[0].title) {
        for (const g of groups) out.push({ folder, key: groups.length === 1 ? folder : g.key, title: g.title || cleanTitle(path.basename(folder)), seasons: seasonsFromLoose(g.files, folder) });
        continue;
      }
    }
    const seasons = await scanAnimeFolder(folder);
    if (seasons.length) out.push({ folder, seasons });
  }
  // vidéos en vrac à côté de dossiers d'animés
  for (const g of groupLoose(files, root)) {
    out.push({ folder: root, key: g.key === root ? `${root}#vrac` : g.key, title: g.title || cleanTitle(path.basename(root)), seasons: seasonsFromLoose(g.files, root) });
  }
  return out;
}

// Sous-titres à côté de la vidéo : « Episode 01.srt », « Episode 01.fr.ass », dossier « Subs/ »…
async function sidecarSubs(videoPath) {
  const dir = path.dirname(videoPath);
  const stem = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
  const out = [];
  const look = async (d, loose) => {
    for (const e of await listDir(d)) {
      if (!e.isFile() || !isSub(e.name)) continue;
      const ext = path.extname(e.name);
      const s = path.basename(e.name, ext);
      const sl = s.toLowerCase();
      if (sl !== stem && !sl.startsWith(stem + '.') && !(loose && sl.includes(stem))) continue;
      const tag = s.slice(stem.length).replace(/^[.\s_-]+/, '');
      out.push({ path: path.join(d, e.name), format: ext.slice(1).toLowerCase(), label: tag || ext.slice(1).toUpperCase(), lang: guessLang(tag) });
    }
  };
  await look(dir, false);
  for (const e of await listDir(dir)) {
    if (e.isDirectory() && /^(?:subs?|subtitles?|sous-titres?|vostfr)$/i.test(e.name)) {
      const sub = path.join(dir, e.name);
      await look(sub, true);
      // Subs/<nom de l'épisode>/*.srt
      for (const s of await listDir(sub)) if (s.isDirectory() && s.name.toLowerCase() === stem) {
        for (const f of await listDir(path.join(sub, s.name))) if (f.isFile() && isSub(f.name)) {
          const ext = path.extname(f.name);
          out.push({ path: path.join(sub, s.name, f.name), format: ext.slice(1).toLowerCase(), label: path.basename(f.name, ext), lang: guessLang(f.name) });
        }
      }
    }
  }
  return out;
}

function guessLang(tag) {
  const t = String(tag || '').toLowerCase();
  if (/\b(?:fr|fre|fra|french|français|francais|vostfr)\b/.test(t)) return 'fr';
  if (/\b(?:en|eng|english|anglais)\b/.test(t)) return 'en';
  if (/\b(?:ja|jp|jpn|japanese)\b/.test(t)) return 'ja';
  if (/\b(?:es|spa|spanish)\b/.test(t)) return 'es';
  if (/\b(?:de|ger|deu|german)\b/.test(t)) return 'de';
  return '';
}

module.exports = { parseTitleList, titleFor, OAV_NAME, FILMS, compareSeasons, seasonFromNum, seasonNum, VIDEO_EXT, isVideo, cleanTitle, titleFromFile, seasonFromFolder, parseEpisodeName, scanAnimeFolder, scanRoot, sidecarSubs, guessLang, orderEpisodes };
