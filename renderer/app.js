'use strict';
/* global api, icon, esc, Player */

const S = { animes: [], progress: {}, stats: { daily: {}, anime: {}, total: 0 }, lists: { mylist: [] }, settings: { roots: [], autoSkip: {} }, version: '', catalog: {}, downloads: { current: null, queue: [] } };
const LANG_FR = { fre: 'Français', fra: 'Français', fr: 'Français', eng: 'Anglais', en: 'Anglais', jpn: 'Japonais', ja: 'Japonais', spa: 'Espagnol', es: 'Espagnol', ger: 'Allemand', deu: 'Allemand', de: 'Allemand', ita: 'Italien', it: 'Italien', por: 'Portugais', pt: 'Portugais', kor: 'Coréen', ko: 'Coréen', chi: 'Chinois', zho: 'Chinois', zh: 'Chinois', rus: 'Russe', ru: 'Russe', ara: 'Arabe', ar: 'Arabe' };
const SHORT_LANG = { fre: 'fr', fra: 'fr', eng: 'en', jpn: 'ja', spa: 'es', ger: 'de', deu: 'de', ita: 'it', por: 'pt', kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru', ara: 'ar' };
const GENRES_FR = { Action: 'Action', Adventure: 'Aventure', Comedy: 'Comédie', Drama: 'Drame', Ecchi: 'Ecchi', Fantasy: 'Fantasy', Horror: 'Horreur', 'Mahou Shoujo': 'Magical girl', Mecha: 'Mecha', Music: 'Musique', Mystery: 'Mystère', Psychological: 'Psychologique', Romance: 'Romance', 'Sci-Fi': 'Science-fiction', 'Slice of Life': 'Tranche de vie', Sports: 'Sport', Supernatural: 'Surnaturel', Thriller: 'Thriller', Hentai: 'Hentai' };
const FORMAT_FR = { TV: 'Série', TV_SHORT: 'Série courte', MOVIE: 'Film', SPECIAL: 'Spécial', OVA: 'OAV', ONA: 'ONA', MUSIC: 'Clip' };
const STATUS_FR = { FINISHED: 'Terminé', RELEASING: 'En cours de diffusion', NOT_YET_RELEASED: 'Pas encore sorti', CANCELLED: 'Annulé', HIATUS: 'En pause' };
const genreFr = g => GENRES_FR[g] || g;

/* ----------------------------------------- Outils ----------------------------------------- */
const $ = s => document.querySelector(s);
const view = () => document.getElementById('view');
const url = p => (p ? api.fileUrl(p) : null);
const bg = p => (p ? `background-image:url(&quot;${esc(api.fileUrl(p))}&quot;)` : '');
function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
const fmtMin = s => (s ? `${Math.max(1, Math.round(s / 60))} min` : '');
function fmtHours(s) {
  s = Math.round(s || 0);
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function hashColor(str, sat = 55, light = 35) {
  let h = 0;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [`hsl(${h % 360} ${sat}% ${light}%)`, `hsl(${(h * 7) % 360} ${sat + 10}% ${light + 12}%)`];
}

function findEp(epId) {
  for (const a of S.animes) for (const s of a.seasons) {
    const i = s.episodes.findIndex(e => e.id === epId);
    if (i >= 0) return { anime: a, season: s, ep: s.episodes[i], index: i };
  }
  return null;
}
const animeById = id => S.animes.find(a => a.id === id);
function flatEps(a) { const out = []; for (const s of a.seasons) for (const ep of s.episodes) out.push({ anime: a, season: s, ep }); return out; }
function nextEpisode(epId) {
  const f = findEp(epId);
  if (!f) return null;
  const list = flatEps(f.anime);
  const i = list.findIndex(x => x.ep.id === epId);
  return list[i + 1] || null;
}
function prevEpisode(epId) {
  const f = findEp(epId);
  if (!f) return null;
  const list = flatEps(f.anime);
  const i = list.findIndex(x => x.ep.id === epId);
  return i > 0 ? list[i - 1] : null;
}
const epCode = (season, ep) => (season.special ? `${season.name} ${ep.number}` : `S${season.num} É${ep.number}`);
const epTitle = ep => ep.metaTitle || ep.fileTitle || `Épisode ${ep.number}`;
const prog = ep => S.progress[ep.id];
const isWatched = ep => !!(prog(ep) && prog(ep).watched);
function epRatio(ep) {
  const p = prog(ep);
  if (!p) return 0;
  if (p.watched) return 1;
  return p.dur ? Math.min(1, p.pos / p.dur) : 0;
}
// Épisode sur le disque, téléchargeable depuis le catalogue, ou supprimé (on garde seulement son aperçu)
const isLocal = ep => ep.local !== false;
const canDownload = ep => !isLocal(ep) && !!ep.remote;
const dlCurrent = id => (S.downloads.current && S.downloads.current.epId === id ? S.downloads.current : null);
const isQueued = id => (S.downloads.queue || []).includes(id);
const fmtSize = b => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} Go` : `${Math.max(1, Math.round((b || 0) / 1e6))} Mo`);
const dlPct = d => (d && d.total ? Math.floor((d.got / d.total) * 100) : 0);
const epCount = a => a.seasons.reduce((n, s) => n + s.episodes.length, 0);
const watchedCount = a => flatEps(a).filter(x => isWatched(x.ep)).length;
const lastActivity = a => Math.max(0, ...flatEps(a).map(x => (prog(x.ep) && prog(x.ep).at) || 0));

// Épisode à regarder ensuite pour un animé
function upNext(a) {
  // les épisodes supprimés du PC et absents du catalogue ne peuvent plus être lus : on les saute
  const all = flatEps(a);
  const list = all.filter(x => isLocal(x.ep) || x.ep.remote);
  if (!list.length) return null;
  const touched = all.filter(x => prog(x.ep) && prog(x.ep).at).sort((x, y) => (prog(y.ep).at || 0) - (prog(x.ep).at || 0));
  if (!touched.length) return { ...list[0], resume: 0, fresh: true };
  const last = touched[0];
  const p = prog(last.ep);
  if (list.includes(last) && !p.watched && p.pos > 15 && (!p.dur || p.pos < p.dur - 30)) return { ...last, resume: p.pos };
  const i = all.findIndex(x => x.ep.id === last.ep.id);
  const after = all.slice(i + 1).find(x => list.includes(x) && !isWatched(x.ep));
  if (after) return { ...after, resume: 0 };
  const any = list.find(x => !isWatched(x.ep));
  if (any) return { ...any, resume: 0 };
  return { ...list[0], resume: 0, done: true };
}
function playLabel(a) {
  const n = upNext(a);
  if (!n) return '';
  if (n.done) return `Revoir ${epCode(n.season, n.ep)}`;
  if (n.fresh) return `Commencer ${epCode(n.season, n.ep)}`;
  if (n.resume) return `Reprendre ${epCode(n.season, n.ep)}`;
  return `Continuer ${epCode(n.season, n.ep)}`;
}
const inList = a => S.lists.mylist.includes(a.id);

/* ------------------------------------------ Cartes ------------------------------------------ */
function posterInner(a) {
  if (a.poster) return '';
  const [c1, c2] = a.meta && a.meta.color ? [a.meta.color, '#141519'] : hashColor(a.title);
  return `<div class="pcard-fallback" style="--c1:${c1};--c2:${c2}">${esc(a.title)}</div>`;
}
function animeMeta(a) {
  const parts = [];
  const n = epCount(a);
  parts.push(plural(n, 'épisode', 'épisodes'));
  const ns = a.seasons.filter(s => !s.special).length;
  if (ns > 1) parts.push(plural(ns, 'saison', 'saisons'));
  return parts.join(' · ');
}
function posterCard(a) {
  const w = watchedCount(a), n = epCount(a);
  const ratio = n ? w / n : 0;
  const badge = n && w === n ? '<span class="pcard-badge done">Terminé</span>' : '';
  const m = a.meta;
  return `<div class="pcard" data-anime="${a.id}">
    <div class="pcard-img" style="${bg(a.poster)}">${posterInner(a)}${badge}
      <div class="pcard-hover">
        <h4>${esc(a.title)}</h4>
        <div class="meta">${esc([m && m.year, m && m.score ? '★ ' + (m.score / 10).toFixed(1) : '', animeMeta(a)].filter(Boolean).join(' · '))}</div>
        <p>${esc((m && m.synopsis) || '')}</p>
        <div class="acts"><button data-play-anime="${a.id}" title="${esc(playLabel(a))}">${icon('play')}</button><button data-toggle-list="${a.id}" title="${inList(a) ? 'Retirer de Ma liste' : 'Ajouter à Ma liste'}">${icon(inList(a) ? 'bookmarkFill' : 'bookmark')}</button><button data-anime-menu="${a.id}" title="Plus">${icon('more')}</button></div>
      </div>
      ${ratio > 0 && ratio < 1 ? `<div class="pcard-progress"><div style="width:${(ratio * 100).toFixed(1)}%"></div></div>` : ''}
    </div>
    <div class="pcard-title">${esc(a.title)}</div>
    <div class="pcard-sub">${esc(animeMeta(a))}</div>
  </div>`;
}
function epCard(x, opts = {}) {
  const { anime: a, season: s, ep } = x;
  const r = epRatio(ep);
  const w = isWatched(ep);
  const p = prog(ep);
  const dur = ep.duration || (p && p.dur) || 0;
  const left = p && !w && p.dur ? Math.max(0, p.dur - p.pos) : 0;
  const local = isLocal(ep);
  const d = dlCurrent(ep.id);
  let state = '';
  if (d || isQueued(ep.id)) state = `<div class="ecard-dl busy" data-dl-prog="${ep.id}"><span>${d ? `${dlPct(d)} %` : 'En attente…'}</span><button class="ecard-dl-x" data-cancel-dl="${ep.id}" title="Annuler">${icon('close')}</button></div>`;
  else if (canDownload(ep)) state = `<button class="ecard-dl" data-dl-ep="${ep.id}" title="Télécharger cet épisode">${icon('download')}<span>${esc(fmtSize(ep.remote.size))}</span></button>`;
  else if (!local) state = '<span class="ecard-gone">Supprimé du PC</span>';
  return `<div class="ecard${w ? ' is-watched' : ''}${local ? '' : ' is-remote'}" data-ep="${ep.id}">
    <div class="ecard-img" data-thumb-ep="${ep.id}" style="${bg(ep.thumb)}">${ep.thumb ? '' : `<div class="ph">${ep.number}</div>`}
      ${local ? `<div class="play-ov">${icon('play')}</div>` : state}
      ${dur ? `<span class="ecard-dur">${opts.continue && left ? fmtMin(left) + ' restantes' : fmtMin(dur)}</span>` : ''}
      ${w ? `<span class="ecard-watched">${icon('check')}Vu</span>` : ''}
      ${r > 0 && r < 1 ? `<div class="ecard-prog"><div style="width:${(r * 100).toFixed(1)}%"></div></div>` : ''}
    </div>
    ${opts.continue ? `<div class="ecard-kicker">${esc(a.title)}</div>` : ''}
    <div class="ecard-title">${esc(epCode(s, ep))} — ${esc(epTitle(ep))}</div>
    ${opts.continue ? '' : `<div class="ecard-sub">${dur ? esc(fmtMin(dur)) : ''}</div>`}
  </div>`;
}
function row(title, items, opts = {}) {
  if (!items.length) return '';
  return `<section class="row"><div class="row-head"><h2 class="row-title">${esc(title)}</h2>${opts.sub ? `<span class="row-sub">${esc(opts.sub)}</span>` : ''}${opts.link ? `<button class="row-link" data-go="${opts.link}">${opts.linkLabel || 'Tout voir'}</button>` : ''}</div>
    <div class="row-scroll-wrap"><button class="row-arrow left off">${icon('chevronLeft')}</button><div class="row-scroll">${items.join('')}</div><button class="row-arrow right">${icon('chevronRight')}</button></div></section>`;
}

/* ------------------------------------------ Navigation ------------------------------------------ */
let route = { name: 'home' };
const backStack = [];
let heroTimer = null;
function go(name, params = {}, push = true) {
  if (push && JSON.stringify(route) !== JSON.stringify({ name, ...params })) backStack.push({ ...route, scroll: view().scrollTop });
  if (backStack.length > 50) backStack.shift();
  route = { name, ...params };
  if (name !== 'search') $('#searchInput').value = '';
  render(true);
}
function goBack() {
  const r = backStack.pop();
  if (!r) return go('home', {}, false);
  const scroll = r.scroll;
  delete r.scroll;
  route = r;
  render(true);
  view().scrollTop = scroll || 0;
}
function render(resetScroll) {
  clearInterval(heroTimer);
  document.querySelectorAll('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.go === route.name));
  const v = view();
  const scroll = v.scrollTop;
  const R = { home: renderHome, browse: renderBrowse, anime: renderAnime, mylist: renderMyList, stats: renderStats, settings: renderSettings, search: renderSearch }[route.name] || renderHome;
  v.innerHTML = R();
  v.scrollTop = resetScroll ? 0 : scroll;
  afterRender();
}
function afterRender() {
  document.querySelectorAll('.row-scroll').forEach(sc => {
    const wrap = sc.parentElement;
    const upd = () => {
      wrap.querySelector('.row-arrow.left').classList.toggle('off', sc.scrollLeft < 10);
      wrap.querySelector('.row-arrow.right').classList.toggle('off', sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 10);
    };
    sc.addEventListener('scroll', upd, { passive: true });
    upd();
  });
  if (route.name === 'home') startHero();
  ThumbGen.scan();
  updateDownloadCards();
}
let softTimer = null;
function softRender() {
  clearTimeout(softTimer);
  softTimer = setTimeout(() => { if (!document.querySelector('.modal-back') && !document.activeElement.closest('.view input, .view select')) render(false); }, 700);
}

/* -------------------------------------------- Accueil -------------------------------------------- */
function emptyLibrary() {
  const hasRoots = S.settings.roots.length > 0;
  return `<div class="empty"><div class="empty-box">
    <div class="empty-mark">${icon('play')}</div>
    <h1>${hasRoots ? 'Aucun animé trouvé' : 'Bienvenue sur AniWatch'}</h1>
    <p>${hasRoots ? "Aucune vidéo n'a été trouvée dans tes dossiers. Vérifie qu'ils sont rangés comme ci-dessous, puis actualise." : 'Choisis le dossier où sont rangés tes animés. Chaque sous-dossier devient un animé, avec ses saisons et ses épisodes.'}</p>
    <div class="tree"><span class="d">Animés/</span><br>&nbsp;├─ <span class="d">Frieren/</span><br>&nbsp;│&nbsp;&nbsp;├─ <span class="d">Saison 1/</span>&nbsp; Frieren - 01.mkv, Frieren - 02.mkv…<br>&nbsp;│&nbsp;&nbsp;├─ <span class="d">Saison 2/</span><br>&nbsp;│&nbsp;&nbsp;└─ <span class="d">Films/</span><br>&nbsp;└─ <span class="d">Spy x Family/</span>&nbsp; S01E01.mp4, S01E02.mp4…</div>
    <div class="hero-actions" style="justify-content:center">
      <button class="btn primary" data-action="add-root">${icon('folder')}Choisir mon dossier d'animés</button>
      <button class="btn outline" data-action="add-files">${icon('play')}Choisir des épisodes</button>
      ${hasRoots ? `<button class="btn outline" data-action="rescan">${icon('refresh')}Actualiser</button>` : ''}
    </div>
    <p class="note" style="margin-top:22px">Dans la fenêtre « Choisir un dossier », les vidéos ne s'affichent pas : c'est normal, ouvre simplement le dossier et valide. Tu peux aussi choisir directement des épisodes, ou glisser-déposer un dossier ou une vidéo dans la fenêtre. Formats : .mkv, .mp4, .webm, .mov — sous-titres .ass, .srt, .vtt (à côté de la vidéo ou intégrés au .mkv).</p>
  </div></div>`;
}

let heroIdx = 0;
let heroList = [];
function heroSlides() {
  const withBanner = S.animes.filter(a => a.banner || a.poster);
  const cont = withBanner.filter(a => lastActivity(a) && upNext(a) && !upNext(a).done).sort((x, y) => lastActivity(y) - lastActivity(x)).slice(0, 2);
  const rest = withBanner.filter(a => !cont.includes(a));
  // ordre stable dans la journée
  const day = new Date().toDateString();
  rest.sort((x, y) => hashColor(x.id + day)[0].localeCompare(hashColor(y.id + day)[0]));
  return [...cont, ...rest].slice(0, 6);
}
function heroSlide(a, on) {
  const m = a.meta || {};
  const n = upNext(a);
  const tags = [m.year, FORMAT_FR[m.format], m.studio].filter(Boolean).map(esc);
  return `<div class="hero-slide${on ? ' on' : ''}">
    ${a.banner ? `<div class="hero-bg" style="${bg(a.banner)}"></div>` : `<div class="hero-bg blur" style="${bg(a.poster)}"></div><div class="hero-poster-side" style="${bg(a.poster)}"></div>`}
    <div class="hero-content">
      <h1 class="hero-title">${esc(a.title)}</h1>
      <div class="tags">${m.score ? `<span class="score">${icon('star')}${(m.score / 10).toFixed(1)}</span><span class="dot"></span>` : ''}${tags.join('<span class="dot"></span>')}${(m.genres || []).length ? `<span class="dot"></span>${esc(m.genres.slice(0, 3).map(genreFr).join(', '))}` : ''}</div>
      <p class="hero-synopsis">${esc(m.synopsis || animeMeta(a))}</p>
      <div class="hero-actions">
        ${n ? `<button class="btn primary" data-play-anime="${a.id}">${icon('play')}${esc(playLabel(a))}</button>` : ''}
        <button class="btn outline square" data-toggle-list="${a.id}" title="${inList(a) ? 'Retirer de Ma liste' : 'Ajouter à Ma liste'}">${icon(inList(a) ? 'bookmarkFill' : 'bookmark')}</button>
        <button class="btn ghost" data-anime="${a.id}">${icon('info')}Plus d'infos</button>
      </div>
    </div>
  </div>`;
}
function startHero() {
  const hero = document.querySelector('.hero');
  if (!hero || heroList.length < 2) return;
  const show = i => {
    heroIdx = (i + heroList.length) % heroList.length;
    hero.querySelectorAll('.hero-slide').forEach((s, k) => s.classList.toggle('on', k === heroIdx));
    hero.querySelectorAll('.hero-dots button').forEach((s, k) => s.classList.toggle('on', k === heroIdx));
  };
  hero.querySelector('.hero-arrow.left').onclick = () => { show(heroIdx - 1); restart(); };
  hero.querySelector('.hero-arrow.right').onclick = () => { show(heroIdx + 1); restart(); };
  hero.querySelectorAll('.hero-dots button').forEach((b, k) => { b.onclick = () => { show(k); restart(); }; });
  const restart = () => { clearInterval(heroTimer); heroTimer = setInterval(() => { if (!document.body.classList.contains('playing') && !hero.matches(':hover')) show(heroIdx + 1); }, 9000); };
  restart();
}

function continueItems() {
  return S.animes.map(a => ({ a, n: upNext(a), t: lastActivity(a) }))
    .filter(x => x.t && x.n && !x.n.done)
    .sort((x, y) => y.t - x.t)
    .map(x => x.n);
}
function renderHome() {
  if (!S.animes.length) return emptyLibrary();
  heroList = heroSlides();
  if (heroIdx >= heroList.length) heroIdx = 0;
  let h = '';
  if (heroList.length) {
    h += `<section class="hero">${heroList.map((a, i) => heroSlide(a, i === heroIdx)).join('')}
      ${heroList.length > 1 ? `<button class="hero-arrow left">${icon('chevronLeft')}</button><button class="hero-arrow right">${icon('chevronRight')}</button><div class="hero-dots">${heroList.map((_, i) => `<button class="${i === heroIdx ? 'on' : ''}"></button>`).join('')}</div>` : ''}
    </section>`;
  }
  h += '<div class="rows">';
  if (!heroList.length) h += '<div style="height:20px"></div>';
  h += row('Continuer à regarder', continueItems().slice(0, 20).map(x => epCard(x, { continue: true })));
  const my = S.lists.mylist.map(animeById).filter(Boolean);
  h += row('Ma liste', my.map(posterCard), { link: 'mylist' });
  const recent = S.animes.slice().sort((x, y) => Math.max(...flatEps(y).map(e => e.ep.addedAt || 0)) - Math.max(...flatEps(x).map(e => e.ep.addedAt || 0))).slice(0, 18);
  if (S.animes.length > 4) h += row('Ajoutés récemment', recent.map(posterCard));
  const fresh = S.animes.filter(a => !lastActivity(a));
  if (fresh.length && fresh.length < S.animes.length) h += row('Pas encore commencés', fresh.slice(0, 20).map(posterCard));
  const genres = {};
  for (const a of S.animes) for (const g of (a.meta && a.meta.genres) || []) (genres[g] = genres[g] || []).push(a);
  Object.entries(genres).filter(([, l]) => l.length >= 3 && l.length < S.animes.length).sort((x, y) => y[1].length - x[1].length).slice(0, 4)
    .forEach(([g, l]) => { h += row(genreFr(g), l.map(posterCard), { link: 'browse', linkLabel: 'Catalogue' }); });
  h += row('Tous tes animés', S.animes.map(posterCard), { sub: plural(S.animes.length, 'animé', 'animés'), link: 'browse' });
  h += '</div>';
  return h;
}

/* ------------------------------------------- Catalogue ------------------------------------------- */
let browseState = { sort: 'az', genre: '' };
function sortAnimes(list, sort) {
  const l = list.slice();
  if (sort === 'az') l.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }));
  else if (sort === 'recent') l.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  else if (sort === 'score') l.sort((a, b) => ((b.meta && b.meta.score) || 0) - ((a.meta && a.meta.score) || 0));
  else if (sort === 'year') l.sort((a, b) => ((b.meta && b.meta.year) || 0) - ((a.meta && a.meta.year) || 0));
  else if (sort === 'watched') l.sort((a, b) => lastActivity(b) - lastActivity(a));
  return l;
}
function renderBrowse() {
  if (!S.animes.length) return emptyLibrary();
  const genres = {};
  for (const a of S.animes) for (const g of (a.meta && a.meta.genres) || []) genres[g] = (genres[g] || 0) + 1;
  const list = sortAnimes(S.animes.filter(a => !browseState.genre || ((a.meta && a.meta.genres) || []).includes(browseState.genre)), browseState.sort);
  return `<div class="page"><h1 class="page-title">Catalogue</h1><p class="page-sub">${plural(list.length, 'animé', 'animés')} · ${plural(list.reduce((n, a) => n + epCount(a), 0), 'épisode', 'épisodes')}</p>
    <div class="toolbar">
      <div class="select"><select id="browseSort">
        ${[['az', 'De A à Z'], ['recent', 'Ajoutés récemment'], ['watched', 'Regardés récemment'], ['score', 'Mieux notés'], ['year', 'Plus récents']].map(([v, l]) => `<option value="${v}"${browseState.sort === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select></div>
      <div class="chips"><button class="chip${!browseState.genre ? ' on' : ''}" data-genre="">Tous</button>${Object.entries(genres).sort((a, b) => b[1] - a[1]).map(([g]) => `<button class="chip${browseState.genre === g ? ' on' : ''}" data-genre="${esc(g)}">${esc(genreFr(g))}</button>`).join('')}</div>
    </div>
    <div class="grid">${list.map(posterCard).join('')}</div></div>`;
}

/* --------------------------------------------- Recherche --------------------------------------------- */
const normq = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function renderSearch() {
  const q = normq(route.q).trim();
  const words = q.split(/\s+/).filter(Boolean);
  const list = S.animes.filter(a => {
    const hay = normq([a.title, a.folderName, a.meta && a.meta.titleRomaji, a.meta && a.meta.titleEnglish, a.meta && a.meta.titleNative, ...((a.meta && a.meta.genres) || []).map(g => g + ' ' + genreFr(g)), a.meta && a.meta.studio].join(' '));
    return words.every(w => hay.includes(w));
  });
  const eps = [];
  if (q.length >= 3) for (const a of S.animes) for (const x of flatEps(a)) if (words.every(w => normq(epTitle(x.ep)).includes(w))) eps.push(x);
  return `<div class="page"><h1 class="page-title">Résultats pour « ${esc(route.q)} »</h1><p class="page-sub">${plural(list.length, 'animé', 'animés')}${eps.length ? ' · ' + plural(eps.length, 'épisode', 'épisodes') : ''}</p>
    ${list.length ? `<div class="grid">${list.map(posterCard).join('')}</div>` : `<div class="mini-empty">${icon('search')}Aucun animé ne correspond.</div>`}
    ${eps.length ? `<h2 class="row-title" style="margin:40px 0 16px">Épisodes</h2><div class="grid-ep">${eps.slice(0, 40).map(x => epCard(x, { continue: true })).join('')}</div>` : ''}
  </div>`;
}

/* --------------------------------------------- Page animé --------------------------------------------- */
const seasonSel = {};
const epOrder = {};
function renderAnime() {
  const a = animeById(route.id);
  if (!a) { route = { name: 'home' }; return renderHome(); }
  const m = a.meta || {};
  const n = upNext(a);
  const sIdx = Math.min(seasonSel[a.id] != null ? seasonSel[a.id] : (n ? a.seasons.indexOf(n.season) : 0), a.seasons.length - 1);
  const season = a.seasons[Math.max(0, sIdx)];
  const w = watchedCount(a), total = epCount(a);
  const alt = [m.titleNative, m.titleEnglish && m.titleEnglish !== a.title ? m.titleEnglish : '', m.titleRomaji && m.titleRomaji !== a.title ? m.titleRomaji : ''].filter(Boolean);
  const tags = [m.year, FORMAT_FR[m.format], STATUS_FR[m.status], m.studio, m.episodes ? `${m.episodes} ép. au total` : ''].filter(Boolean).map(esc);
  const desc = epOrder[a.id] === 'desc';
  const eps = season ? season.episodes.map(ep => ({ anime: a, season, ep })) : [];
  if (desc) eps.reverse();
  return `<section class="series-hero">
      <div class="hero-bg${a.banner ? '' : ' blur'}" style="${bg(a.banner || a.poster)}"></div>
      <div class="series-inner">
        <div class="series-poster" style="${bg(a.poster)}">${posterInner(a)}</div>
        <div class="series-info">
          <h1 class="series-title">${esc(a.title)}</h1>
          ${alt.length ? `<div class="series-alt">${esc(alt.join(' · '))}</div>` : ''}
          <div class="tags">${m.score ? `<span class="score">${icon('star')}${(m.score / 10).toFixed(1)}</span><span class="dot"></span>` : ''}${tags.join('<span class="dot"></span>')}${tags.length ? '<span class="dot"></span>' : ''}<span>${esc(animeMeta(a))}</span>${w ? `<span class="dot"></span><span>${w === total ? 'Terminé' : `${w}/${total} vus`}</span>` : ''}</div>
          ${(m.genres || []).length ? `<div class="genres">${m.genres.map(g => `<span class="genre">${esc(genreFr(g))}</span>`).join('')}</div>` : ''}
          ${m.synopsis ? `<p class="synopsis" id="synopsis">${esc(m.synopsis)}</p><button class="more-link" id="moreSyn">Plus de détails</button>` : (a.meta ? '' : `<p class="note">${!S.settings.onlineMeta ? 'Récupération des fiches désactivée dans les réglages. ' : a.manualMatch && !a.anilistId ? '' : a.metaError ? `Pas de fiche : ${esc(a.metaError)}. ` : a.metaTried ? 'Pas de fiche trouvée pour ce dossier. ' : 'Recherche de la fiche…  '}${S.settings.onlineMeta ? `<span class="link" data-action="retry-meta" data-id="${a.id}">Réessayer</span> · ` : ''}<span class="link" data-action="fix-meta" data-id="${a.id}">Chercher la fiche sur AniList</span></p>`)}
          ${a.meta && a.metaError ? `<p class="note">${esc(a.metaError)} · <span class="link" data-action="retry-meta" data-id="${a.id}">Réessayer</span></p>` : ''}
          <div class="series-actions">
            ${n ? `<button class="btn primary" data-play-anime="${a.id}">${icon('play')}${esc(playLabel(a))}</button>` : ''}
            <button class="btn outline" data-toggle-list="${a.id}">${icon(inList(a) ? 'bookmarkFill' : 'bookmark')}${inList(a) ? 'Dans Ma liste' : 'Ajouter à Ma liste'}</button>
            <button class="btn ghost square" data-anime-menu="${a.id}" title="Plus d'options">${icon('more')}</button>
          </div>
        </div>
      </div>
    </section>
    <div class="series-body">
      <div class="season-bar">
        ${a.seasons.length > 1 ? `<div class="select"><select id="seasonSel">${a.seasons.map((s, i) => `<option value="${i}"${i === sIdx ? ' selected' : ''}>${esc(s.special ? s.name : `${s.name}${s.anilist && s.anilist.title && s.num > 1 ? ' — ' + s.anilist.title : ''}`)} (${s.episodes.length})</option>`).join('')}</select></div>` : `<h3>${esc(season ? season.name : '')}</h3>`}
        <span class="count">${season ? plural(season.episodes.length, 'épisode', 'épisodes') : ''}</span>
        <span class="spacer"></span>
        ${(() => {
          if (!season) return '';
          const todo = season.episodes.filter(canDownload).filter(e => !dlCurrent(e.id) && !isQueued(e.id));
          const watchedHere = season.episodes.filter(e => isLocal(e) && isWatched(e));
          return (todo.length ? `<button class="btn ghost small" data-action="dl-season" data-id="${a.id}" data-season="${sIdx}" title="${esc(fmtSize(todo.reduce((n, e) => n + (e.remote.size || 0), 0)))}">${icon('download')}Tout télécharger (${todo.length})</button>` : '')
            + (watchedHere.length ? `<button class="btn ghost small" data-action="del-watched" data-id="${a.id}" data-season="${sIdx}">${icon('trash')}Supprimer les vus (${watchedHere.length})</button>` : '');
        })()}
        <button class="btn ghost small" data-action="ep-order" data-id="${a.id}">${icon('sort')}${desc ? 'Plus récents' : 'Plus anciens'}</button>
        <button class="btn ghost small" data-action="season-watched" data-id="${a.id}" data-season="${sIdx}">${icon('check')}${season && season.episodes.every(isWatched) ? 'Tout marquer non vu' : 'Tout marquer vu'}</button>
      </div>
      <div class="grid-ep">${eps.map(x => epCard(x)).join('')}</div>
      ${a.skip ? `<p class="note" style="margin-top:30px">Opening noté à la main : à ${fmtTime(a.skip.opStart)}, durée ${a.skip.opLen} s. <span class="link" data-action="skip-modal" data-id="${a.id}">Modifier</span></p>` : ''}
    </div>`;
}

/* --------------------------------------------- Ma liste --------------------------------------------- */
function renderMyList() {
  const tab = route.tab || 'list';
  let body;
  if (tab === 'list') {
    const my = S.lists.mylist.map(animeById).filter(Boolean);
    body = my.length ? `<div class="grid">${my.map(posterCard).join('')}</div>` : `<div class="mini-empty">${icon('bookmark')}Ta liste est vide.<br>Clique sur ${'«'} Ajouter à Ma liste ${'»'} sur un animé pour le retrouver ici.</div>`;
  } else {
    const hist = [];
    for (const a of S.animes) for (const x of flatEps(a)) { const p = prog(x.ep); if (p && p.at && (p.pos > 0 || p.watched)) hist.push({ ...x, at: p.at }); }
    hist.sort((x, y) => y.at - x.at);
    const groups = [];
    for (const x of hist.slice(0, 120)) {
      const d = new Date(x.at);
      const label = d.toDateString() === new Date().toDateString() ? "Aujourd'hui" : d.toDateString() === new Date(Date.now() - 864e5).toDateString() ? 'Hier' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
      groups[groups.length - 1].items.push(x);
    }
    body = groups.length ? groups.map(g => `<h3 style="margin:26px 0 14px;font-size:17px;text-transform:capitalize">${esc(g.label)}</h3><div class="grid-ep">${g.items.map(x => epCard(x, { continue: true })).join('')}</div>`).join('') : `<div class="mini-empty">${icon('clock')}Ton historique est vide pour l'instant.</div>`;
  }
  return `<div class="page"><h1 class="page-title">Ma liste</h1>
    <div class="tabs"><button class="tab${tab === 'list' ? ' on' : ''}" data-tab="list">Ma liste</button><button class="tab${tab === 'history' ? ' on' : ''}" data-tab="history">Historique</button></div>${body}</div>`;
}

/* ----------------------------------------------- Stats ----------------------------------------------- */
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function renderStats() {
  const period = route.period || '30';
  const now = new Date();
  const cutoff = period === 'all' ? '' : dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (+period - 1)));
  const cutoffTs = period === 'all' ? 0 : new Date(now.getFullYear(), now.getMonth(), now.getDate() - (+period - 1)).getTime();
  const perAnime = {};
  let total = 0;
  for (const [d, m] of Object.entries(S.stats.daily || {})) {
    if (d < cutoff) continue;
    for (const [id, s] of Object.entries(m)) { perAnime[id] = (perAnime[id] || 0) + s; total += s; }
  }
  const finished = Object.entries(S.progress).filter(([id, p]) => p.watched && (p.at || 0) >= cutoffTs && findEp(id)).length;
  const watchedAnimes = Object.keys(perAnime).filter(animeById).length;
  const completed = S.animes.filter(a => epCount(a) && watchedCount(a) === epCount(a)).length;
  const top = Object.entries(perAnime).map(([id, s]) => ({ a: animeById(id), s })).filter(x => x.a).sort((x, y) => y.s - x.s).slice(0, 10);
  const maxTop = top.length ? top[0].s : 1;
  const genres = {};
  for (const { a, s } of top.concat(Object.entries(perAnime).map(([id, s]) => ({ a: animeById(id), s })).filter(x => x.a).slice(10))) for (const g of (a.meta && a.meta.genres) || []) genres[g] = (genres[g] || 0) + s;
  const topG = Object.entries(genres).sort((x, y) => y[1] - x[1]).slice(0, 8);
  const maxG = topG.length ? topG[0][1] : 1;

  // activité
  let bars = [];
  if (period === '7' || period === '30') {
    for (let i = +period - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const v = Object.values((S.stats.daily || {})[dayKey(d)] || {}).reduce((x, y) => x + y, 0);
      bars.push({ v, label: period === '7' ? d.toLocaleDateString('fr-FR', { weekday: 'short' }) : (i % 5 === 0 ? String(d.getDate()) : ''), tip: `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} : ${fmtHours(v)}` });
    }
  } else {
    const months = period === '365' ? 12 : Math.min(24, Math.max(6, (() => {
      const keys = Object.keys(S.stats.daily || {}).sort();
      if (!keys.length) return 6;
      const [y, mo] = keys[0].split('-').map(Number);
      return (now.getFullYear() - y) * 12 + now.getMonth() - (mo - 1) + 1;
    })()));
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const pre = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      let v = 0;
      for (const [k, m] of Object.entries(S.stats.daily || {})) if (k.startsWith(pre)) v += Object.values(m).reduce((x, y) => x + y, 0);
      bars.push({ v, label: d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''), tip: `${d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} : ${fmtHours(v)}` });
    }
  }
  const maxBar = Math.max(1, ...bars.map(b => b.v));
  const tabs = [['7', '7 derniers jours'], ['30', '30 derniers jours'], ['365', 'Cette année'], ['all', 'Depuis toujours']];
  return `<div class="page"><h1 class="page-title">Mes stats</h1><p class="page-sub">Seul le temps où la vidéo tourne vraiment est compté.</p>
    <div class="tabs">${tabs.map(([v, l]) => `<button class="tab${period === v ? ' on' : ''}" data-period="${v}">${l}</button>`).join('')}</div>
    <div class="stat-cards">
      <div class="stat-card"><div class="v">${total >= 3600 ? Math.floor(total / 3600) + '<small>h</small> ' + Math.round((total % 3600) / 60) + '<small>min</small>' : Math.round(total / 60) + '<small>min</small>'}</div><div class="l">Temps de visionnage</div></div>
      <div class="stat-card"><div class="v">${finished}</div><div class="l">Épisodes terminés</div></div>
      <div class="stat-card"><div class="v">${watchedAnimes}</div><div class="l">Animés regardés</div></div>
      <div class="stat-card"><div class="v">${completed}<small>/ ${S.animes.length}</small></div><div class="l">Animés finis en tout</div></div>
    </div>
    ${top.length ? `<div class="stat-cols">
      <div><h3>Tes animés les plus regardés</h3>${top.map((x, i) => `<div class="top-item" data-anime="${x.a.id}"><div class="top-rank">${i + 1}</div><div class="top-poster" style="${bg(x.a.poster)}"></div><div class="top-body"><div class="top-name">${esc(x.a.title)}</div><div class="top-bar"><div style="width:${(x.s / maxTop * 100).toFixed(1)}%"></div></div></div><div class="top-val">${fmtHours(x.s)}</div></div>`).join('')}</div>
      <div><h3>Tes genres</h3>${topG.length ? topG.map(([g, s]) => `<div class="genre-item"><div class="gn">${esc(genreFr(g))}</div><div class="gb"><div style="width:${(s / maxG * 100).toFixed(1)}%"></div></div><div class="gv">${fmtHours(s)}</div></div>`).join('') : '<p class="note">Les genres viennent des fiches AniList.</p>'}</div>
    </div>` : `<div class="mini-empty">${icon('chart')}Rien sur cette période. Lance un épisode et reviens ici !</div>`}
    <div class="activity"><h3>Activité</h3><div class="bars">${bars.map(b => `<div class="bar${b.v ? ' has' : ''}" style="height:${(b.v / maxBar * 100).toFixed(1)}%" data-tip="${esc(b.tip)}"><span>${esc(b.label)}</span></div>`).join('')}</div></div>
  </div>`;
}

/* --------------------------------------------- Réglages --------------------------------------------- */
const sw = (key, on) => `<button class="switch${on ? ' on' : ''}" data-switch="${key}"></button>`;
function renderSettings() {
  const st = S.settings;
  const sel = (key, val, opts) => `<div class="select"><select data-setting="${key}">${opts.map(([v, l]) => `<option value="${v}"${String(val) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select></div>`;
  return `<div class="page settings"><h1 class="page-title">Réglages</h1><p class="page-sub">AniWatch ${esc(S.version)} · Ednid Factory</p>
    <div class="set-group"><h3>Mes dossiers d'animés</h3>
      ${st.roots.map(r => `<div class="folder-row">${icon('folder')}<div class="p" title="${esc(r)}">${esc(r)}</div><button class="btn ghost small" data-remove-root="${esc(r)}">${icon('trash')}Retirer</button></div>`).join('') || '<p class="note" style="padding:10px 0">Aucun dossier pour le moment.</p>'}
      <div style="display:flex;gap:10px;padding:16px 0"><button class="btn primary small" data-action="add-root">${icon('plus')}Ajouter un dossier</button><button class="btn grey small" data-action="add-files">${icon('play')}Ajouter des épisodes</button><button class="btn grey small" data-action="rescan">${icon('refresh')}Actualiser la bibliothèque</button></div>
      <p class="note" style="margin:0 0 16px">Chaque sous-dossier est un animé. Dedans, des dossiers « Saison 1 », « S02 », « Films », « OAV »… ou directement les épisodes. Des vidéos en vrac (ex. Téléchargements) sont regroupées d'après leur nom. Les nouveaux épisodes sont trouvés à chaque démarrage.</p>
    </div>
    ${(() => {
      const c = S.catalog || {};
      const all = S.animes.flatMap(a => flatEps(a).map(x => x.ep));
      const onDisk = all.filter(e => isLocal(e) && e.remote);
      const used = onDisk.reduce((n, e) => n + ((e.probe && e.probe.size) || (e.remote && e.remote.size) || 0), 0);
      return `<div class="set-group"><h3>Épisodes en ligne</h3>
      <p class="note" style="margin:0 0 12px">Les épisodes ne sont pas livrés avec AniWatch : ils sont rangés dans les Releases d'un dépôt GitHub (une Release par animé). Tu télécharges seulement ceux que tu veux regarder, et tu les supprimes du PC une fois vus : la fiche, les miniatures et ta progression restent.</p>
      <div class="set-row"><div class="lbl"><b>Dépôt du catalogue</b><span>${c.error ? `<span style="color:var(--bad,#ff6b6b)">${esc(c.error)}</span>` : c.repo ? `${plural(c.animes || 0, 'animé', 'animés')}, ${plural(c.episodes || 0, 'épisode', 'épisodes')} disponibles` : 'Aucun : seulement tes dossiers. Indique un dépôt (propriétaire/dépôt) pour voir ses épisodes.'}</span></div>
        <div style="display:flex;gap:8px"><input class="field" id="catalogRepo" value="${esc(S.settings.catalogRepo || '')}" placeholder="propriétaire/dépôt" style="width:240px"><button class="btn grey small" data-action="catalog-repo">Valider</button><button class="btn ghost small square" data-action="catalog-refresh" title="Relire le catalogue">${icon('refresh')}</button></div></div>
      <div class="set-row"><div class="lbl"><b>Dossier des téléchargements</b><span title="${esc(c.downloadDir || '')}">${esc(c.downloadDir || '')}${onDisk.length ? ` · ${plural(onDisk.length, 'épisode', 'épisodes')}, ${esc(fmtSize(used))}` : ''}</span></div><button class="btn grey small" data-action="dl-dir">${icon('folder')}Changer</button></div>
    </div>`;
    })()}
    <div class="set-group"><h3>Lecture</h3>
      <div class="set-row"><div class="lbl"><b>Épisode suivant automatique</b><span>Enchaîne sur l'épisode suivant à la fin, avec un compte à rebours.</span></div>${sw('autoNext', st.autoNext !== false)}</div>
      <div class="set-row"><div class="lbl"><b>Passer les openings automatiquement</b><span>Sinon un bouton « Passer l'opening » apparaît.</span></div>${sw('autoSkip.op', st.autoSkip.op)}</div>
      <div class="set-row"><div class="lbl"><b>Passer les génériques de fin automatiquement</b></div>${sw('autoSkip.ed', st.autoSkip.ed)}</div>
      <div class="set-row"><div class="lbl"><b>Passer les résumés automatiquement</b></div>${sw('autoSkip.recap', st.autoSkip.recap)}</div>
      <div class="set-row"><div class="lbl"><b>Langue audio préférée</b><span>Pour les .mkv avec plusieurs pistes (VO / VF).</span></div>${sel('audioLang', st.audioLang, [['ja', 'Japonais (VO)'], ['fr', 'Français (VF)'], ['en', 'Anglais']])}</div>
      <div class="set-row"><div class="lbl"><b>Sous-titres préférés</b><span>En VF, seuls les sous-titres « forcés » (panneaux) sont affichés.</span></div>${sel('subLang', st.subLang, [['fr', 'Français'], ['en', 'Anglais'], ['none', 'Aucun par défaut']])}</div>
      <div class="set-row"><div class="lbl"><b>Taille des sous-titres</b></div>${sel('subSize', st.subSize || 1, [[0.75, 'Petite'], [1, 'Normale'], [1.25, 'Grande'], [1.5, 'Très grande']])}</div>
      <div class="set-row"><div class="lbl"><b>Fond noir derrière les sous-titres</b></div>${sw('subBg', st.subBg)}</div>
    </div>
    <div class="set-group"><h3>Fiches des animés</h3>
      <div class="set-row"><div class="lbl"><b>Récupérer les fiches sur AniList</b><span>Affiches, bannières, résumés, genres, titres et miniatures des épisodes, et moments de l'opening via AniSkip. Demande internet.</span></div>${sw('onlineMeta', st.onlineMeta)}</div>
      <p class="note" style="margin:0 0 16px">Mauvaise fiche ? Sur la page de l'animé, bouton ⋯ → « Corriger la fiche ». Les résumés d'AniList sont en anglais.</p>
    </div>
    <div class="set-group"><h3>Raccourcis du lecteur</h3>
      <div class="shortcuts">
        <span><span class="kbd">Espace</span> <span class="kbd">K</span></span><span>Lecture / pause</span>
        <span><span class="kbd">←</span> <span class="kbd">→</span></span><span>Reculer / avancer de 10 s (Maj : 30 s)</span>
        <span><span class="kbd">↑</span> <span class="kbd">↓</span></span><span>Volume</span>
        <span><span class="kbd">S</span></span><span>Passer l'opening / le générique</span>
        <span><span class="kbd">N</span> <span class="kbd">P</span></span><span>Épisode suivant / précédent</span>
        <span><span class="kbd">C</span></span><span>Sous-titres oui / non</span>
        <span><span class="kbd">F</span></span><span>Plein écran</span>
        <span><span class="kbd">M</span></span><span>Couper le son</span>
        <span><span class="kbd">0</span>–<span class="kbd">9</span></span><span>Aller à 0 %, 10 %… 90 %</span>
        <span><span class="kbd">Échap</span></span><span>Quitter le plein écran / le lecteur</span>
      </div>
    </div>
    <div class="set-group"><h3>Statistiques</h3>
      <div class="set-row"><div class="lbl"><b>Remettre les stats à zéro</b><span>Les épisodes vus et la reprise ne sont pas touchés.</span></div><button class="btn grey small" data-action="reset-stats">Remettre à zéro</button></div>
    </div>
  </div>`;
}

/* --------------------------------------- Fenêtres et menus --------------------------------------- */
function modal(title, body, foot = '') {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-back"><div class="modal"><div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close>${icon('close')}</button></div><div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div></div>`;
  const back = root.firstChild;
  const close = () => { root.innerHTML = ''; };
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  back.querySelectorAll('[data-close]').forEach(b => { b.onclick = close; });
  back.close = close;
  return back;
}
function ctxMenu(x, y, items) {
  const m = document.getElementById('ctxMenu');
  m.innerHTML = items.map(it => it === '-' ? '<div class="sep"></div>' : `<button data-i="${items.indexOf(it)}">${icon(it.icon || 'chevronRight')}${esc(it.label)}</button>`).join('');
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    m.classList.add('hidden');
    items[+b.dataset.i].run();
  };
}
document.addEventListener('mousedown', e => { if (!e.target.closest('#ctxMenu')) $('#ctxMenu').classList.add('hidden'); });

let toastT = null;
function toast(text, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), ms);
}

function animeMenu(a, x, y) {
  ctxMenu(x, y, [
    ...(a.anilistId || a.seasons.some(s => s.anilist && s.anilist.id) ? [{ label: "Choisir l'affiche…", icon: 'image', run: () => posterModal(a) }, '-'] : []),
    { label: inList(a) ? 'Retirer de Ma liste' : 'Ajouter à Ma liste', icon: inList(a) ? 'bookmarkFill' : 'bookmark', run: () => toggleList(a.id) },
    { label: 'Tout marquer comme vu', icon: 'check', run: () => markEps(flatEps(a).map(x => x.ep.id), true) },
    { label: 'Tout marquer comme non vu', icon: 'eyeOff', run: () => markEps(flatEps(a).map(x => x.ep.id), false) },
    { label: 'Ouvrir le dossier', icon: 'folder', run: () => api.revealAnime(a.id) },
    ...(() => {
      const eps = flatEps(a).map(x => x.ep);
      const todo = eps.filter(canDownload);
      const localW = eps.filter(e => isLocal(e) && isWatched(e));
      const localAll = eps.filter(isLocal);
      const ghosts = eps.filter(e => !isLocal(e) && !e.remote);
      const items = [];
      if (todo.length) items.push({ label: `Télécharger tous les épisodes (${todo.length}, ${fmtSize(todo.reduce((n, e) => n + (e.remote.size || 0), 0))})`, icon: 'download', run: () => startDownload(todo.map(e => e.id)) });
      if (localW.length) items.push({ label: `Supprimer du PC les épisodes vus (${localW.length})`, icon: 'trash', run: () => confirmDelete(localW) });
      if (localAll.length) items.push({ label: `Supprimer du PC tous les épisodes (${localAll.length})`, icon: 'trash', run: () => confirmDelete(localAll) });
      if (ghosts.length) items.push({ label: 'Oublier les épisodes supprimés', icon: 'eyeOff', run: () => forgetGhosts(a) });
      return items.length ? ['-', ...items] : [];
    })(),
  ]);
}
function episodeMenu(epId, x, y) {
  const f = findEp(epId);
  if (!f) return;
  const w = isWatched(f.ep);
  const p = prog(f.ep);
  const list = flatEps(f.anime);
  const idx = list.findIndex(z => z.ep.id === epId);
  const ep = f.ep;
  const busy = dlCurrent(epId) || isQueued(epId);
  ctxMenu(x, y, [
    ...(isLocal(ep) ? [
      { label: p && !w && p.pos > 15 ? `Reprendre à ${fmtTime(p.pos)}` : 'Lire', icon: 'play', run: () => Player.open(epId) },
      ...(p && p.pos > 15 && !w ? [{ label: 'Lire depuis le début', icon: 'refresh', run: () => Player.open(epId, { from: 0 }) }] : []),
    ] : busy ? [{ label: 'Annuler le téléchargement', icon: 'close', run: () => api.cancelDownload(epId) }]
      : canDownload(ep) ? [{ label: `Télécharger (${fmtSize(ep.remote.size)})`, icon: 'download', run: () => startDownload([epId]) }] : []),
    '-',
    { label: w ? 'Marquer comme non vu' : 'Marquer comme vu', icon: w ? 'eyeOff' : 'check', run: () => markEps([epId], !w) },
    { label: "Marquer comme vus jusqu'ici", icon: 'check', run: () => markEps(list.slice(0, idx + 1).map(z => z.ep.id), true) },
    ...(isLocal(ep) ? [
      { label: "Afficher dans l'explorateur", icon: 'folder', run: () => api.revealEpisode(epId) },
      { label: 'Supprimer du PC', icon: 'trash', run: () => confirmDelete([ep]) },
    ] : []),
  ]);
}

async function metaModal(a) {
  const m = modal('Corriger la fiche', `<p class="note" style="margin-top:0">Dossier : <b>${esc(a.folderName)}</b>. Cherche le bon animé sur AniList (en romaji ou en anglais, ex. « Sousou no Frieren »).</p>
    <div style="display:flex;gap:8px"><input class="field" id="metaQ" value="${esc((a.meta && a.meta.titleRomaji) || a.title)}"><button class="btn primary" id="metaGo">${icon('search')}</button></div>
    <div class="meta-results" id="metaRes"></div>`, `<button class="btn ghost" id="metaNone">Ne pas utiliser de fiche</button><button class="btn grey" data-close>Annuler</button>`);
  const q = m.querySelector('#metaQ');
  const res = m.querySelector('#metaRes');
  const run = async () => {
    res.innerHTML = '<p class="note">Recherche…</p>';
    try {
      const list = await api.searchMeta(q.value);
      res.innerHTML = list.length ? list.map(r => `<button class="meta-res${r.id === a.anilistId ? ' cur' : ''}" data-id="${r.id}"><div class="mp" style="${r.posterUrl ? `background-image:url(&quot;${esc(r.posterUrl)}&quot;)` : ''}"></div><div><b>${esc(r.title)}</b><span>${esc([r.titleEnglish, r.year, FORMAT_FR[r.format] || r.format, r.episodes ? r.episodes + ' ép.' : ''].filter(Boolean).join(' · '))}</span></div></button>`).join('') : '<p class="note">Aucun résultat.</p>';
    } catch (err) { res.innerHTML = `<p class="note">AniList injoignable : ${esc(err.message)}</p>`; }
  };
  m.querySelector('#metaGo').onclick = run;
  q.onkeydown = e => { if (e.key === 'Enter') run(); };
  res.onclick = async e => {
    const b = e.target.closest('.meta-res');
    if (!b) return;
    res.innerHTML = '<p class="note">Téléchargement de la fiche…</p>';
    try { replaceAnime(await api.setMeta(a.id, +b.dataset.id)); m.close(); toast('Fiche mise à jour'); } catch (err) { res.innerHTML = `<p class="note">Erreur : ${esc(err.message)}</p>`; }
  };
  m.querySelector('#metaNone').onclick = async () => { replaceAnime(await api.setMeta(a.id, null)); m.close(); };
  q.select();
  run();
}
// Affiches des différentes saisons de l'animé (fiches AniList liées)
async function posterModal(a) {
  const m = modal("Choisir l'affiche", `<p class="note" style="margin-top:0">Choisis l'affiche d'une des saisons de l'animé.</p><div class="poster-pick" id="posterRes"><p class="note">Recherche des saisons…</p></div>`, `<button class="btn grey" data-close>Annuler</button>`);
  const res = m.querySelector('#posterRes');
  let list = [];
  try { list = await api.seasonPosters(a.id); } catch (err) { res.innerHTML = `<p class="note">AniList injoignable : ${esc(err.message)}</p>`; return; }
  if (!list.length) { res.innerHTML = '<p class="note">Aucune affiche trouvée.</p>'; return; }
  const cur = a.customPoster ? null : a.meta && a.meta.posterUrl;
  res.innerHTML = list.map((p, i) => `<button class="pp${p.posterUrl === cur ? ' cur' : ''}" data-i="${i}" title="${esc(p.title)}"><div class="mp" style="background-image:url(&quot;${esc(p.posterUrl)}&quot;)"></div><b>${esc(p.title)}</b><span>${esc([p.year, FORMAT_FR[p.format] || p.format].filter(Boolean).join(' · '))}</span></button>`).join('');
  res.onclick = async e => {
    const b = e.target.closest('.pp');
    if (!b) return;
    res.style.pointerEvents = 'none';
    res.style.opacity = '.5';
    try { replaceAnime(await api.setPoster(a.id, list[+b.dataset.i].posterUrl)); m.close(); toast('Affiche changée'); }
    catch (err) { res.style.pointerEvents = ''; res.style.opacity = ''; toast("L'affiche n'a pas pu être téléchargée : " + err.message, 4000); }
  };
}
function skipModal(a) {
  const s = a.skip || { opStart: 90, opLen: 90 };
  const m = modal("Régler l'opening à la main", `<p class="note" style="margin-top:0">Utilisé quand l'épisode n'a ni chapitres ni données AniSkip. Le même réglage vaut pour tous les épisodes de l'animé. Astuce : dans le lecteur, menu ⚙ → « L'opening commence maintenant ».</p>
    <div class="form-row"><label>Début de l'opening (min:s)</label><input class="field" id="opStart" value="${fmtTime(s.opStart)}" style="width:120px"></div>
    <div class="form-row"><label>Durée (secondes)</label><input class="field" id="opLen" type="number" min="5" max="600" value="${s.opLen}" style="width:120px"></div>`,
  `${a.skip ? '<button class="btn ghost" id="opDel">Supprimer</button>' : ''}<button class="btn grey" data-close>Annuler</button><button class="btn primary" id="opOk">Enregistrer</button>`);
  m.querySelector('#opOk').onclick = async () => {
    const parts = m.querySelector('#opStart').value.split(':').map(Number);
    const start = parts.reduce((t, x) => t * 60 + (x || 0), 0);
    replaceAnime(await api.setSkip(a.id, { opStart: start, opLen: +m.querySelector('#opLen').value || 90 }));
    m.close();
  };
  const del = m.querySelector('#opDel');
  if (del) del.onclick = async () => { replaceAnime(await api.setSkip(a.id, null)); m.close(); };
}

/* --------------------------------------------- Actions --------------------------------------------- */
function replaceAnime(a) {
  if (!a) return;
  const i = S.animes.findIndex(x => x.id === a.id);
  if (i >= 0) S.animes[i] = a; else S.animes.push(a);
  render(false);
}
async function toggleList(id) {
  S.lists = await api.toggleList(id);
  toast(S.lists.mylist.includes(id) ? 'Ajouté à Ma liste' : 'Retiré de Ma liste');
  render(false);
}
async function markEps(ids, watched) {
  S.progress = await api.markWatched(ids, watched);
  render(false);
}
function reportAdded(r) {
  const parts = (r.added || []).map(x => x.count ? `${plural(x.count, 'animé trouvé', 'animés trouvés')} dans « ${x.root.split(/[\\/]/).pop()} »` : `Aucune vidéo trouvée dans « ${x.root.split(/[\\/]/).pop()} »`);
  toast(parts.join(' · ') || `${plural(S.animes.length, 'animé', 'animés')} dans la bibliothèque`, (r.added || []).some(x => !x.count) ? 6000 : 3000);
}
async function addRoot(files) {
  const r = files ? await api.addRootFiles() : await api.addRoot();
  if (!r) return;
  S.settings = r.settings;
  S.animes = r.animes;
  reportAdded(r);
  render(true);
}
async function rescan() {
  toast('Actualisation…');
  const r = await api.rescan();
  S.animes = r.animes;
  toast(`${plural(S.animes.length, 'animé', 'animés')} · ${plural(S.animes.reduce((n, a) => n + epCount(a), 0), 'épisode', 'épisodes')}`);
  render(false);
}
function playAnime(id) {
  const a = animeById(id);
  const n = a && upNext(a);
  if (n) Player.open(n.ep.id, { from: n.resume || 0 });
}

/* ------------------------------ Téléchargement / suppression ------------------------------ */
function replaceMany(list) {
  for (const a of list || []) { const i = S.animes.findIndex(x => x.id === a.id); if (i >= 0) S.animes[i] = a; }
}
async function startDownload(ids) {
  S.downloads = await api.download(ids);
  toast(ids.length > 1 ? `${ids.length} épisodes ajoutés aux téléchargements` : 'Téléchargement lancé');
  render(false);
}
// Un épisode pas encore téléchargé : on propose de le télécharger au lieu de le lire
function askDownload(f) {
  const ep = f.ep;
  const busy = dlCurrent(ep.id) || isQueued(ep.id);
  if (busy) return toast(`Téléchargement en cours : ${dlPct(dlCurrent(ep.id))} %`);
  if (!ep.remote) return toast("Cet épisode a été supprimé du PC et n'est pas dans le catalogue en ligne.", 4000);
  const rest = f.season.episodes.filter(e => e.id !== ep.id && e.number > ep.number && canDownload(e) && !dlCurrent(e.id) && !isQueued(e.id));
  const m = modal('Épisode à télécharger', `<p style="margin-top:0"><b>${esc(f.anime.title)} — ${esc(epCode(f.season, ep))}</b><br>${esc(epTitle(ep))}</p>
    <p class="note">Pour le regarder, télécharge-le d'abord (${esc(fmtSize(ep.remote.size))}). Une fois vu, tu pourras le supprimer du PC : sa miniature et ta progression restent.</p>`,
  `<button class="btn grey" data-close>Annuler</button>${rest.length ? `<button class="btn outline" id="dlRest">${icon('download')}Celui-ci et les ${rest.length} suivants</button>` : ''}<button class="btn primary" id="dlOne">${icon('download')}Télécharger</button>`);
  m.querySelector('#dlOne').onclick = () => { m.close(); startDownload([ep.id]); };
  const r = m.querySelector('#dlRest');
  if (r) r.onclick = () => { m.close(); startDownload([ep.id, ...rest.map(e => e.id)]); };
}
function confirmDelete(eps) {
  const list = eps.filter(isLocal);
  if (!list.length) return;
  const others = list.filter(e => !e.remote).length;
  const size = list.reduce((n, e) => n + ((e.probe && e.probe.size) || 0), 0);
  const m = modal(list.length > 1 ? `Supprimer ${list.length} épisodes du PC ?` : 'Supprimer cet épisode du PC ?',
    `<p style="margin-top:0">${size ? `Cela libère environ <b>${esc(fmtSize(size))}</b>. ` : ''}La miniature, le titre et ta progression restent visibles dans AniWatch.</p>
    <p class="note">${others ? `${others === list.length ? 'Ces fichiers ne sont' : `${plural(others, 'fichier n’est', 'fichiers ne sont')}`} pas dans le catalogue en ligne : ils vont à la Corbeille de Windows (vide-la pour libérer la place).` : 'Ces épisodes sont dans le catalogue en ligne : tu pourras les retélécharger quand tu veux.'}</p>`,
    `<button class="btn grey" data-close>Annuler</button><button class="btn primary" id="delOk">${icon('trash')}Supprimer</button>`);
  m.querySelector('#delOk').onclick = async () => {
    m.close();
    if (Player.ep && list.some(e => e.id === Player.ep.id)) Player.close();
    const r = await api.deleteEpisodes(list.map(e => e.id));
    replaceMany(r.animes);
    S.progress = r.progress;
    toast(r.errors.length ? `Pas pu supprimer : ${r.errors.join(' · ')}` : list.length > 1 ? `${list.length} épisodes supprimés du PC` : 'Épisode supprimé du PC', r.errors.length ? 6000 : 2600);
    render(false);
  };
}
async function forgetGhosts(a) {
  const r = await api.forgetAnime(a.id);
  if (!r) return;
  S.animes = r.animes;
  S.progress = r.progress;
  render(false);
}
async function catalogAction(fn, okText) {
  try {
    const r = await fn();
    if (!r) return;
    if (r.settings) S.settings = r.settings;
    if (r.catalog) S.catalog = r.catalog;
    if (r.animes) S.animes = r.animes;
    toast(S.catalog.error ? `Catalogue : ${S.catalog.error}` : okText(), S.catalog.error ? 6000 : 3000);
  } catch (err) { toast(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 5000); }
  render(false);
}
function updateDownloadCards() {
  const d = S.downloads.current;
  document.querySelectorAll('[data-dl-prog]').forEach(el => {
    const id = el.dataset.dlProg;
    const span = el.querySelector('span');
    if (d && d.epId === id) span.textContent = `${dlPct(d)} %`;
  });
  const bar = document.getElementById('dlBar');
  if (bar) {
    const n = (d ? 1 : 0) + (S.downloads.queue || []).length;
    const f = d && findEp(d.epId);
    bar.classList.toggle('hidden', !n);
    if (n) bar.innerHTML = `${icon('download')}<span>${f ? `${esc(f.anime.title)} ${esc(epCode(f.season, f.ep))} · ${dlPct(d)} %` : 'Téléchargements…'}${n > 1 ? ` · ${n - 1} en attente` : ''}</span><button data-cancel-dl="*" title="Tout annuler">${icon('close')}</button>`;
  }
}

/* ------------------------------- Miniatures tirées des épisodes ------------------------------- */
const ThumbGen = {
  queue: [], busy: false, failed: new Set(), video: null,
  scan() {
    if (route.name !== 'anime' && route.name !== 'home' && route.name !== 'mylist' && route.name !== 'search') return;
    document.querySelectorAll('[data-thumb-ep]').forEach(el => {
      const id = el.dataset.thumbEp;
      const f = findEp(id);
      if (f && !f.ep.thumb && isLocal(f.ep) && !this.failed.has(id) && !this.queue.includes(id)) this.queue.push(id);
    });
    this.next();
  },
  async next() {
    if (this.busy || !this.queue.length) return;
    if (document.body.classList.contains('playing')) { setTimeout(() => this.next(), 5000); return; }
    this.busy = true;
    const id = this.queue.shift();
    try {
      const f = findEp(id);
      if (f && !f.ep.thumb && isLocal(f.ep)) {
        const data = await this.grab(f.ep);
        const ep = await api.saveThumb(id, data);
        if (ep && ep.thumb) {
          f.ep.thumb = ep.thumb; f.ep.thumbSource = ep.thumbSource;
          document.querySelectorAll(`[data-thumb-ep="${id}"]`).forEach(el => { el.style.backgroundImage = `url("${api.fileUrl(ep.thumb)}")`; const ph = el.querySelector('.ph'); if (ph) ph.remove(); });
        }
      }
    } catch { this.failed.add(id); }
    this.busy = false;
    setTimeout(() => this.next(), 150);
  },
  grab(ep) {
    return new Promise((resolve, reject) => {
      const v = this.video || (this.video = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', crossOrigin: 'anonymous' }));
      let done = false;
      const end = (err, data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        v.onloadedmetadata = v.onseeked = v.onerror = null;
        v.removeAttribute('src'); v.load();
        if (err) reject(err); else resolve(data);
      };
      const timer = setTimeout(() => end(new Error('trop long')), 12000);
      v.onerror = () => end(new Error('illisible'));
      v.onloadedmetadata = () => {
        const d = v.duration;
        if (!d || !isFinite(d) || !v.videoWidth) return end(new Error('pas de vidéo'));
        v.currentTime = Math.min(Math.max(d * 0.3, 5), d - 1);
      };
      v.onseeked = () => {
        try {
          const c = document.createElement('canvas');
          c.width = 480; c.height = Math.round(480 * v.videoHeight / v.videoWidth) || 270;
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          end(null, c.toDataURL('image/jpeg', 0.8));
        } catch (err) { end(err); }
      };
      v.src = api.fileUrl(ep.path);
    });
  },
};

/* --------------------------------------------- Évènements --------------------------------------------- */
document.addEventListener('click', e => {
  const t = e.target;
  const b = t.closest('button, [data-anime], [data-ep], [data-go], .link');
  if (!b) return;
  if (b.closest('#player') || b.closest('.modal') || b.closest('#ctxMenu')) return;
  const d = b.dataset;
  const arrow = t.closest('.row-arrow');
  if (arrow) { const sc = arrow.parentElement.querySelector('.row-scroll'); sc.scrollBy({ left: (arrow.classList.contains('left') ? -1 : 1) * sc.clientWidth * 0.85 }); return; }
  if (d.playAnime) { e.stopPropagation(); playAnime(d.playAnime); return; }
  if (d.dlEp) { e.stopPropagation(); startDownload([d.dlEp]); return; }
  if (d.cancelDl) { e.stopPropagation(); api.cancelDownload(d.cancelDl === '*' ? null : d.cancelDl).then(s => { S.downloads = s; render(false); }); return; }
  if (d.action === 'dl-season') { const s = animeById(d.id).seasons[+d.season]; startDownload(s.episodes.filter(x => canDownload(x) && !dlCurrent(x.id) && !isQueued(x.id)).map(x => x.id)); return; }
  if (d.action === 'del-watched') { const s = animeById(d.id).seasons[+d.season]; confirmDelete(s.episodes.filter(x => isLocal(x) && isWatched(x))); return; }
  if (d.action === 'catalog-refresh') { toast('Lecture du catalogue…', 8000); catalogAction(() => api.refreshCatalog(), () => `Catalogue : ${plural(S.catalog.animes || 0, 'animé', 'animés')}, ${plural(S.catalog.episodes || 0, 'épisode', 'épisodes')}`); return; }
  if (d.action === 'catalog-repo') { const v = $('#catalogRepo').value; toast('Lecture du catalogue…', 8000); catalogAction(() => api.setCatalogRepo(v), () => (S.catalog.repo ? `Catalogue : ${plural(S.catalog.animes || 0, 'animé', 'animés')}` : 'Catalogue désactivé')); return; }
  if (d.action === 'dl-dir') { catalogAction(() => api.chooseDownloadDir(), () => 'Dossier de téléchargement changé'); return; }
  if (d.toggleList) { e.stopPropagation(); toggleList(d.toggleList); return; }
  if (d.animeMenu) { e.stopPropagation(); const r = b.getBoundingClientRect(); animeMenu(animeById(d.animeMenu), r.left, r.bottom + 4); return; }
  if (d.go) { go(d.go); return; }
  if (d.genre != null && b.classList.contains('chip')) { browseState.genre = d.genre; render(false); return; }
  if (d.tab) { route.tab = d.tab; render(false); return; }
  if (d.period) { route.period = d.period; render(false); return; }
  if (d.removeRoot) { api.removeRoot(d.removeRoot).then(r => { S.settings = r.settings; S.animes = r.animes; render(false); }); return; }
  if (d.switch) {
    const k = d.switch;
    let patch;
    if (k.startsWith('autoSkip.')) { const sub = k.split('.')[1]; patch = { autoSkip: { ...S.settings.autoSkip, [sub]: !S.settings.autoSkip[sub] } }; }
    else patch = { [k]: k === 'autoNext' ? S.settings.autoNext === false : !S.settings[k] };
    Object.assign(S.settings, patch);
    api.setSettings(patch);
    render(false);
    return;
  }
  if (d.action === 'add-root') return void addRoot(false);
  if (d.action === 'add-files') return void addRoot(true);
  if (d.action === 'rescan') return void rescan();
  if (d.action === 'fix-meta') return void metaModal(animeById(d.id));
  if (d.action === 'retry-meta') {
    toast('Recherche de la fiche…', 8000);
    api.refreshMeta(d.id).then(a => { replaceAnime(a); toast(a.meta && !a.metaError ? 'Fiche trouvée' : (a.metaError || 'Pas de fiche trouvée'), 6000); }).catch(err => toast(err.message, 6000));
    return;
  }
  if (d.action === 'skip-modal') return void skipModal(animeById(d.id));
  if (d.action === 'ep-order') { epOrder[d.id] = epOrder[d.id] === 'desc' ? 'asc' : 'desc'; render(false); return; }
  if (d.action === 'season-watched') {
    const a = animeById(d.id);
    const s = a.seasons[+d.season];
    markEps(s.episodes.map(x => x.id), !s.episodes.every(isWatched));
    return;
  }
  if (d.action === 'reset-stats') {
    const m = modal('Remettre les stats à zéro ?', '<p>Le temps de visionnage, les tops et l\'activité seront effacés. Les épisodes vus et la reprise restent.</p>', '<button class="btn grey" data-close>Annuler</button><button class="btn primary" id="rsOk">Remettre à zéro</button>');
    m.querySelector('#rsOk').onclick = async () => { S.stats = await api.resetStats(); m.close(); render(false); };
    return;
  }
  if (b.id === 'moreSyn') { const s = $('#synopsis'); s.classList.toggle('open'); b.textContent = s.classList.contains('open') ? 'Moins de détails' : 'Plus de détails'; return; }
  if (d.ep) { Player.open(d.ep); return; } // pas téléchargé : Player.open propose de le télécharger
  if (d.anime) { go('anime', { id: d.anime }); }
});
document.addEventListener('contextmenu', e => {
  if (e.target.closest('#player')) return;
  const ep = e.target.closest('[data-ep]');
  const an = e.target.closest('[data-anime]');
  if (ep) { e.preventDefault(); episodeMenu(ep.dataset.ep, e.clientX, e.clientY); }
  else if (an) { e.preventDefault(); animeMenu(animeById(an.dataset.anime), e.clientX, e.clientY); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'browseSort') { browseState.sort = t.value; render(false); }
  else if (t.id === 'seasonSel') { seasonSel[route.id] = +t.value; render(false); }
  else if (t.dataset.setting) {
    const k = t.dataset.setting;
    const v = k === 'subSize' ? +t.value : t.value;
    S.settings[k] = v;
    api.setSettings({ [k]: v });
  }
});
let searchT = null;
$('#searchInput').addEventListener('input', e => {
  clearTimeout(searchT);
  const q = e.target.value;
  searchT = setTimeout(() => {
    if (q.trim()) { if (route.name !== 'search') backStack.push({ ...route, scroll: view().scrollTop }); route = { name: 'search', q }; render(true); }
    else if (route.name === 'search') goBack();
  }, 180);
});
document.addEventListener('keydown', e => {
  if (!document.body.classList.contains('playing')) {
    if (e.key === 'Escape') {
      const mb = document.querySelector('.modal-back');
      if (mb) { mb.close(); return; }
      if (!$('#ctxMenu').classList.contains('hidden')) { $('#ctxMenu').classList.add('hidden'); return; }
      if (route.name !== 'home') goBack();
    } else if ((e.key === '/' || (e.ctrlKey && e.key.toLowerCase() === 'f')) && !e.target.closest('input')) { e.preventDefault(); $('#searchInput').focus(); }
    else if (e.key === 'Backspace' && e.altKey) goBack();
  }
});
window.addEventListener('mouseup', e => { if (e.button === 3 && !document.body.classList.contains('playing')) goBack(); });

// glisser-déposer un dossier
let dragN = 0;
window.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragN++; $('#dropHint').classList.remove('hidden'); } });
window.addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) $('#dropHint').classList.add('hidden'); });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', async e => {
  e.preventDefault();
  dragN = 0;
  $('#dropHint').classList.add('hidden');
  const paths = [...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  toast('Analyse du dossier…');
  const r = await api.addRootPaths(paths);
  S.settings = r.settings;
  S.animes = r.animes;
  reportAdded(r);
  render(false);
});

/* ------------------------------------------- Interface publique ------------------------------------------- */
const App = {
  subChoice: {},
  audioChoice: {},
  toast,
  askDownload(id) { const f = findEp(id); if (f) askDownload(f); },
  replaceAnime: a => { const i = S.animes.findIndex(x => x.id === a.id); if (i >= 0) S.animes[i] = a; },
  addLocalStats(animeId, s) {
    if (!s) return;
    const d = dayKey(new Date());
    S.stats.daily[d] = S.stats.daily[d] || {};
    S.stats.daily[d][animeId] = (S.stats.daily[d][animeId] || 0) + s;
    S.stats.anime[animeId] = (S.stats.anime[animeId] || 0) + s;
    S.stats.total = (S.stats.total || 0) + s;
  },
  // Launcher Ednid Factory : « Regarde Frieren S1 É4 » chez les amis, et carte « Reprendre »
  ednidEpisode(f) {
    if (!window.ednid) return;
    const a = { details: `Regarde ${f.anime.title} ${epCode(f.season, f.ep)}`, state: epTitle(f.ep), startedAt: Date.now() };
    // Regarder ensemble (together.js) : tes amis ont « Regarder avec »
    const secret = typeof watchSecret === 'function' && watchSecret();
    if (secret) a.join = { secret, label: 'Regarder avec' };
    window.ednid.presence(a);
    window.ednid.resume({
      title: f.anime.title,
      subtitle: `${epCode(f.season, f.ep)} · ${epTitle(f.ep)}`,
      imagePath: f.anime.poster || f.ep.thumb || null,
      resume: `anime:${f.anime.id}`,
    });
  },
  // Un épisode vient d'être vu en entier : compteurs pour les succès (« 10 animés terminés »)
  ednidWatched(f) {
    if (!window.ednid || !f) return;
    window.ednid.stat('anime_episodes_completed', 1);
    const others = flatEps(f.anime).filter(x => x.ep.id !== f.ep.id);
    if (others.every(x => isWatched(x.ep))) window.ednid.stat('anime_series_completed', 1);
  },
  ednidOpen(token) {
    const m = /^anime:(.+)$/.exec(token || '');
    if (!m) return;
    if (!animeById(m[1])) return toast('Cet animé n’est plus dans ta bibliothèque.');
    if (Player.ep) Player.close();
    playAnime(m[1]); // reprend là où tu t'étais arrêté (ou l'épisode suivant)
  },
  onPlayerClosed(animeId) {
    if (animeId && route.name !== 'anime' && route.name !== 'home' && route.name !== 'mylist') { /* rien */ }
    render(false);
    setTimeout(() => ThumbGen.next(), 1000);
  },
};

/* ---------------------------------------------- Démarrage ---------------------------------------------- */
(async function start() {
  document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
  $('.search-ico').innerHTML = icon('search');
  Object.assign(S, await api.getState());
  S.settings.autoSkip = S.settings.autoSkip || {};
  Player.init();
  render(true);
  api.onAnimeUpdated(a => {
    const i = S.animes.findIndex(x => x.id === a.id);
    if (i >= 0) S.animes[i] = a; else return;
    if (Player.ctx && Player.ctx.anime.id === a.id) { Player.ctx.anime = a; }
    if (route.name === 'anime' && route.id !== a.id) return;
    softRender();
  });
  api.onLibraryReplaced(list => { S.animes = list; softRender(); });
  // téléchargements : pourcentage mis à jour sur place, nouvelle page quand la file change
  let dlKey = '';
  api.onDownloadState(st => {
    S.downloads = st;
    const key = `${st.current ? st.current.epId : ''}|${st.queue.join(',')}`;
    if (key !== dlKey) { dlKey = key; softRender(); }
    updateDownloadCards();
  });
  api.onDownloadDone(r => {
    const f = findEp(r.epId);
    const name = f ? `${f.anime.title} ${epCode(f.season, f.ep)}` : 'Épisode';
    if (r.error) toast(`${name} : échec du téléchargement (${r.error})`, 6000);
    else if (!r.cancelled) toast(`${name} téléchargé`);
  });
  api.onCatalogInfo(c => { S.catalog = c; if (route.name === 'settings') softRender(); });
  updateDownloadCards();
  // Launcher Ednid Factory : thème commun, compte, « Reprendre »
  if (window.ednid && window.EdnidUI) {
    EdnidUI.init({ accentVars: ['--accent', '--accent2'], accountEl: document.getElementById('ednidAccount') });
    window.ednid.on('resume-open', t => App.ednidOpen(t));
    const tok = await window.ednid.takeResume();
    if (tok) App.ednidOpen(tok);
  }
  S.ready = true;
  window.dispatchEvent(new Event('anime-ready'));
})();
