// Catalogue en ligne : les épisodes ne sont pas livrés avec le logiciel.
// Ils sont hébergés dans les Releases d'un dépôt GitHub, une Release par animé :
//   nom de la Release = nom de l'animé (devient le nom du dossier),
//   fichiers joints   = épisodes (ex. S01E01.mp4, S01E02.mp4…), compressés en H.265.
// Chacun télécharge seulement les épisodes qu'il veut, dans son dossier de téléchargement.
'use strict';
const path = require('path');
const episodes = require('./episodes');

// Aucun dépôt par défaut : chacun indique le sien dans Réglages → Épisodes en ligne.
const DEFAULT_REPO = '';

// « owner/repo » ou une adresse github.com/owner/repo → « owner/repo » (sinon '')
function normRepo(s) {
  const m = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(s || '').trim());
  return m ? `${m[1]}/${m[2]}` : '';
}

// Nom de fichier ou de dossier valide sous Windows
function safeName(s) {
  const out = String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s{2,}/g, ' ').trim().replace(/[. ]+$/, '');
  return out.slice(0, 120) || 'Sans titre';
}

// Réponse de l'API GitHub (liste des Releases) → animés du catalogue
function parseReleases(list) {
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || r.draft) continue;
    const title = String(r.name || r.tag_name || '').trim();
    if (!title) continue;
    const titles = episodes.parseTitleList(r.body); // « S00E01 : Titre » dans la description de la Release
    const assets = (r.assets || [])
      .filter(a => a && a.name && episodes.isVideo(a.name) && a.browser_download_url)
      .map(a => {
        // le « label » d'un fichier joint peut porter un plus joli nom que le nom (GitHub remplace espaces et accents)
        const label = a.label && episodes.isVideo(a.label) ? a.label : '';
        const file = safeName(label || a.name);
        return { name: a.name, file, title: episodes.titleFor(titles, file) || undefined, size: a.size || 0, url: a.browser_download_url, updatedAt: a.updated_at || null };
      });
    if (!assets.length) continue;
    out.push({ id: r.id, tag: r.tag_name, title, body: r.body || '', assets });
  }
  return out;
}

const norm = p => path.resolve(p).toLowerCase();
const folderOf = (dlDir, rel) => path.join(dlDir, safeName(rel.title));

// Ajoute aux animés trouvés sur le disque les épisodes du catalogue qui ne sont pas encore téléchargés.
// Renvoie la table chemin (minuscules) → fichier du catalogue, pour marquer chaque épisode.
function mergeCatalog(foundList, releases, dlDir) {
  const remote = new Map();
  if (!dlDir) return remote;
  for (const rel of releases || []) {
    const folder = folderOf(dlDir, rel);
    let f = foundList.find(x => norm(x.folder) === norm(folder) && (!x.key || norm(x.key) === norm(folder)));
    if (!f) { f = { folder, seasons: [], remoteOnly: true }; foundList.push(f); }
    if (!f.title && rel.title !== path.basename(folder)) f.title = rel.title;
    const have = new Set();
    for (const s of f.seasons) for (const e of s.episodes) have.add(norm(e.path));
    const missing = new Map();
    for (const a of rel.assets) {
      const p = path.join(folder, a.file);
      remote.set(norm(p), { url: a.url, size: a.size, name: a.name, release: rel.tag, title: a.title || episodes.titleFor(episodes.parseTitleList(rel.body), a.file) || undefined });
      if (have.has(norm(p))) continue;
      const num = episodes.seasonNum(p);
      if (!missing.has(num)) missing.set(num, []);
      missing.get(num).push(p);
      have.add(norm(p));
    }
    for (const [num, files] of missing) {
      // S00Exx → saison « OAV » (avec un éventuel dossier OAV déjà sur le disque)
      const s = num === 0
        ? f.seasons.find(x => x.special && String(x.name).toLowerCase() === episodes.OAV_NAME.toLowerCase())
        : f.seasons.find(x => !x.special && x.num === num);
      if (s) s.episodes = episodes.orderEpisodes([...s.episodes.map(e => e.path), ...files]);
      else f.seasons.push({ ...episodes.seasonFromNum(num, folder), episodes: episodes.orderEpisodes(files) });
    }
    f.seasons.sort((a, b) => (a.special - b.special) || (a.num - b.num));
  }
  return remote;
}

// Épisodes effacés du disque : on garde leur fiche (miniature, titre, progression) s'ils ont été regardés.
// oldList = bibliothèque d'avant, newList = bibliothèque reconstruite, inRoots(dossier) = dossier encore suivi ?
function keepGhosts(oldList, newList, hasProgress, inRoots) {
  const byId = new Map(newList.map(a => [a.id, a]));
  for (const old of oldList) {
    const cur = byId.get(old.id);
    const watchedEps = [];
    for (const s of old.seasons) for (const e of s.episodes) if (hasProgress(e.id)) watchedEps.push({ s, e });
    if (!watchedEps.length) continue;
    if (!cur) {
      if (!inRoots(old.folder)) continue;
      const ghost = { ...old, seasons: old.seasons.map(s => ({ ...s, episodes: s.episodes.map(e => ({ ...e, local: false, remote: null })) })) };
      newList.push(ghost);
      byId.set(ghost.id, ghost);
      continue;
    }
    const have = new Set();
    for (const s of cur.seasons) for (const e of s.episodes) have.add(e.id);
    for (const { s, e } of watchedEps) {
      if (have.has(e.id)) continue;
      let ns = cur.seasons.find(x => x.key === s.key);
      if (!ns) { ns = { ...s, episodes: [] }; cur.seasons.push(ns); cur.seasons.sort((a, b) => (a.special - b.special) || (a.num - b.num)); }
      ns.episodes.push({ ...e, local: false, remote: null });
      ns.episodes.sort((a, b) => a.number - b.number);
    }
  }
  return newList;
}

module.exports = { DEFAULT_REPO, normRepo, safeName, parseReleases, mergeCatalog, keepGhosts, folderOf };
