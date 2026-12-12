// Fiches d'animés (AniList) et moments à passer (AniSkip).
// Tout est facultatif : sans internet, le logiciel marche avec les noms de dossiers.
'use strict';

const ANILIST = 'https://graphql.anilist.co';
const ANISKIP = 'https://api.aniskip.com/v2/skip-times';

// deux chemins réseau : celui de Chromium (proxy du système) puis celui de Node, au cas où l'un est bloqué
let fetchers = [(...a) => fetch(...a)];
function setFetch(...fns) { fetchers = fns.filter(Boolean); }
const UA = 'AniWatch/1.0 (+https://github.com/Hiryonn/Ednid-Anim)';

async function fetchAny(url, opts = {}, accept = r => r.ok || r.status === 404 || r.status === 429) {
  let lastErr = null, lastRes = null;
  for (const f of fetchers) {
    try {
      const res = await f(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (accept(res)) return res;
      lastRes = res;
    } catch (err) { lastErr = err; }
  }
  if (lastRes) return lastRes;
  const e = new Error(`AniList injoignable (pas d'internet, pare-feu ou antivirus ?) : ${lastErr ? lastErr.message : 'erreur réseau'}`);
  e.network = true;
  throw e;
}
const doFetch = (url, opts) => fetchAny(url, opts);

// AniList limite le nombre de requêtes : une à la fois, espacées.
let chain = Promise.resolve();
let last = 0;
function queued(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, last + 900 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

const FIELDS = `
  id idMal type format status episodes duration season seasonYear genres
  startDate { year }
  title { romaji english native userPreferred }
  synonyms
  description(asHtml: false)
  coverImage { extraLarge large color }
  bannerImage
  studios(isMain: true) { nodes { name } }
  streamingEpisodes { title thumbnail }
  relations { edges { relationType node { id type format } } }
`;

async function gql(query, variables, tries = 3) {
  return queued(async () => {
    const res = await doFetch(ANILIST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429 && tries > 1) {
      const s = parseInt(res.headers.get('retry-after') || '30', 10);
      await new Promise(r => setTimeout(r, Math.min(65, s + 1) * 1000));
      chain = Promise.resolve();
      return gql(query, variables, tries - 1);
    }
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = JSON.parse(text); } catch { /* pas du JSON (page de blocage…) */ }
    const msg = json && json.errors && json.errors[0] && json.errors[0].message;
    if (res.status === 429) throw Object.assign(new Error('AniList : trop de requêtes, réessaie dans une minute'), { network: true });
    if (!json) throw Object.assign(new Error(`AniList a renvoyé une réponse inattendue (HTTP ${res.status})`), { network: true });
    if (!res.ok || json.errors) throw Object.assign(new Error(`AniList${res.status !== 200 ? ` (HTTP ${res.status})` : ''} : ${msg || 'erreur inconnue'}`), { network: res.status >= 403 });
    return json.data;
  });
}

async function search(q, perPage = 10) {
  const d = await gql(`query ($q: String, $n: Int) { Page(perPage: $n) { media(search: $q, type: ANIME, sort: SEARCH_MATCH) { ${FIELDS} } } }`, { q, n: perPage });
  return d.Page.media;
}
async function byId(id) {
  const d = await gql(`query ($id: Int) { Media(id: $id, type: ANIME) { ${FIELDS} } }`, { id });
  return d.Media;
}

/* ----------------------------- Choix du bon résultat ----------------------------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function dice(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const A = grams(a), B = grams(b);
  let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (Math.max(1, a.length - 1) + Math.max(1, b.length - 1));
}
function titlesOf(m) {
  return [m.title.romaji, m.title.english, m.title.native, m.title.userPreferred, ...(m.synonyms || [])].filter(Boolean);
}
function bestMatch(results, query) {
  let best = null, bestScore = -1;
  results.forEach((m, i) => {
    let s = Math.max(...titlesOf(m).map(t => dice(t, query)));
    if (m.format === 'TV') s += 0.08;
    else if (m.format === 'MUSIC') s -= 0.5;
    s -= i * 0.02; // l'ordre d'AniList compte un peu
    if (s > bestScore) { bestScore = s; best = m; }
  });
  return best;
}

// Variantes du nom essayées tour à tour : « To aru » → « Toaru », sans « Saison 2 », premiers mots…
function titleVariants(title) {
  const t = String(title || '').trim();
  const v = [t];
  v.push(t.replace(/\bto\s+aru\b/gi, 'Toaru').replace(/\bto\s+love\b/gi, 'To LOVE'));
  v.push(t.replace(/\b(?:saison|season|part|partie|cour)\s*\d+\b/gi, '').replace(/\b(?:vostfr|vf|integrale|intégrale)\b/gi, '').trim());
  v.push(t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
  const words = t.split(/\s+/);
  if (words.length > 4) v.push(words.slice(0, 4).join(' '));
  return [...new Set(v.filter(x => x && x.length >= 2))];
}
async function findAnime(title) {
  for (const q of titleVariants(title)) {
    const results = await search(q, 10);
    if (results.length) return bestMatch(results, q);
  }
  return null;
}

// Saison N : on suit les « suites » (SEQUEL) au format série depuis la saison 1.
async function findSeason(base, n) {
  let cur = base;
  for (let i = 1; i < n && cur; i++) {
    const edges = (cur.relations && cur.relations.edges) || [];
    const next = edges.find(e => e.relationType === 'SEQUEL' && e.node.type === 'ANIME' && ['TV', 'TV_SHORT', 'ONA'].includes(e.node.format))
      || edges.find(e => e.relationType === 'SEQUEL' && e.node.type === 'ANIME' && e.node.format !== 'MOVIE');
    cur = next ? await byId(next.node.id) : null;
  }
  return cur;
}

// Titres d'épisodes depuis Kitsu (via l'id MyAnimeList) : AniList ne les a pas toujours, et se trompe
// parfois (Railgun S et T y portent les titres de la saison 1). Renvoie { numéro: titre anglais }.
const KITSU = 'https://kitsu.app/api/edge';
async function kitsuTitles(malId) {
  if (!malId) return {};
  const get = async url => {
    const res = await fetchAny(url, { headers: { Accept: 'application/vnd.api+json' }, signal: AbortSignal.timeout(20000) }, r => r.ok);
    if (!res.ok) throw new Error('Kitsu HTTP ' + res.status);
    return res.json();
  };
  const map = await get(`${KITSU}/mappings?filter[externalSite]=myanimelist/anime&filter[externalId]=${+malId}&include=item`);
  const item = map.data && map.data[0] && map.data[0].relationships.item.data;
  if (!item || item.type !== 'anime') return {};
  const out = {};
  let url = `${KITSU}/anime/${item.id}/episodes?page[limit]=20&sort=number&fields[episodes]=number,canonicalTitle,titles`;
  for (let i = 0; url && i < 60; i++) {
    const j = await get(url);
    for (const e of j.data || []) {
      const at = e.attributes || {};
      const t = (at.titles && (at.titles.en_us || at.titles.en || at.titles.en_jp)) || at.canonicalTitle;
      if (at.number && t && !/^episode\s*\d+$/i.test(t)) out[at.number] = t.trim();
    }
    url = j.links && j.links.next;
  }
  return out;
}

// Remonte les préquelles au format série jusqu'à la saison 1 (fiche trouvée sur « Railgun T » → « Railgun »).
async function firstSeason(media) {
  let cur = media;
  for (let i = 0; i < 10 && cur; i++) {
    const edges = (cur.relations && cur.relations.edges) || [];
    const prev = edges.find(e => e.relationType === 'PREQUEL' && e.node.type === 'ANIME' && ['TV', 'TV_SHORT', 'ONA'].includes(e.node.format));
    if (!prev) break;
    cur = await byId(prev.node.id);
  }
  return cur || media;
}

// Affiches de toutes les saisons (et films / OAV) de la même série : on suit les suites et préquelles,
// un niveau de parenté par requête.
async function seasonPosters(startId, max = 30) {
  const seen = new Map();
  let frontier = [startId];
  for (let depth = 0; depth < 10 && frontier.length && seen.size < max; depth++) {
    const d = await gql(`query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) {
      id format seasonYear startDate { year month } title { romaji english userPreferred }
      coverImage { extraLarge large } relations { edges { relationType node { id type format } } } } } }`, { ids: frontier });
    const next = [];
    for (const m of d.Page.media) {
      if (seen.has(m.id)) continue;
      seen.set(m.id, m);
      for (const e of (m.relations && m.relations.edges) || []) {
        if (!['SEQUEL', 'PREQUEL'].includes(e.relationType) || e.node.type !== 'ANIME' || e.node.format === 'MUSIC') continue;
        if (!seen.has(e.node.id) && !next.includes(e.node.id)) next.push(e.node.id);
      }
    }
    frontier = next.slice(0, Math.max(0, max - seen.size));
  }
  return [...seen.values()]
    .map(m => ({
      id: m.id,
      title: m.title.userPreferred || m.title.romaji || m.title.english,
      format: m.format || '',
      year: m.seasonYear || (m.startDate && m.startDate.year) || null,
      order: ((m.startDate && m.startDate.year) || 9999) * 100 + ((m.startDate && m.startDate.month) || 0),
      posterUrl: (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || null,
    }))
    .filter(p => p.posterUrl)
    .sort((x, y) => x.order - y.order || x.id - y.id);
}

/* --------------------------------- Mise en forme --------------------------------- */
function cleanDescription(d) {
  return String(d || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n').replace(/\(Source:[^)]*\)\s*$/i, '').trim();
}
// « Episode 3 - Killing Magic » → { 3: { title, thumbnail } }
function streamingMap(m) {
  const map = {};
  for (const e of m.streamingEpisodes || []) {
    const r = /(?:episode|épisode|ep\.?)\s*(\d+)\s*(?:[-–:]\s*(.*))?$/i.exec(e.title || '');
    if (!r) continue;
    const n = +r[1];
    if (!map[n]) map[n] = { title: (r[2] || '').trim(), thumbnail: e.thumbnail || null };
  }
  return map;
}
// AniList attache parfois à une saison les épisodes d'une autre (Index 1 porte ceux d'Index 3) : en comparant
// avec les titres de Kitsu, on voit que rien ne correspond, et on ignore alors aussi leurs miniatures.
function sameEpisodes(info, titles) {
  const nums = Object.keys(info).filter(n => info[n].title && titles[n]);
  if (nums.length < 3) return true; // pas de quoi juger
  return nums.filter(n => dice(info[n].title, titles[n]) >= 0.5).length >= nums.length * 0.3;
}
function summarize(m) {
  if (!m) return null;
  return {
    id: m.id,
    idMal: m.idMal || null,
    title: m.title.userPreferred || m.title.romaji || m.title.english,
    titleRomaji: m.title.romaji || '',
    titleEnglish: m.title.english || '',
    titleNative: m.title.native || '',
    format: m.format || '',
    status: m.status || '',
    episodes: m.episodes || null,
    duration: m.duration || null,
    year: m.seasonYear || (m.startDate && m.startDate.year) || null,
    season: m.season || '',
    genres: m.genres || [],
    studio: (m.studios && m.studios.nodes && m.studios.nodes[0] && m.studios.nodes[0].name) || '',
    synopsis: cleanDescription(m.description),
    color: (m.coverImage && m.coverImage.color) || null,
    posterUrl: (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || null,
    bannerUrl: m.bannerImage || null,
    episodesInfo: streamingMap(m),
  };
}

/* ------------------------------------ AniSkip ------------------------------------ */
async function skipTimes(malId, episode, length) {
  const types = ['op', 'ed', 'recap', 'mixed-op', 'mixed-ed'].map(t => 'types=' + t).join('&');
  const url = `${ANISKIP}/${malId}/${episode}?${types}&episodeLength=${Math.round(length || 0)}`;
  const res = await doFetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 404) return [];
  const json = await res.json().catch(() => null);
  if (!json || !json.found || !Array.isArray(json.results)) return [];
  return json.results.map(r => {
    const { startTime, endTime } = r.interval;
    const type = r.skipType.replace('mixed-', '');
    return { type, start: startTime, end: endTime, source: 'aniskip' };
  });
}

module.exports = { setFetch, fetchAny, titleVariants, search, byId, findAnime, findSeason, firstSeason, kitsuTitles, seasonPosters, sameEpisodes, summarize, skipTimes, bestMatch, dice };
