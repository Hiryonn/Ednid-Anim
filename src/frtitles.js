// Titres français officiels : AniList n'en a pas. On les prend dans Wikidata (libellés français,
// ceux de Wikipédia), relié à AniList par la propriété P8729 « identifiant AniList ».
// Sans titre français connu, l'appli garde le titre anglais (une traduction automatique
// donnerait des titres faux : « Mon université de héros »…).
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const ENDPOINT = 'https://query.wikidata.org/sparql?format=json&query=';
const RETRY = 30 * 86400 * 1000; // un animé sans titre français est revérifié au bout de 30 jours

// « saison 2 de L'Attaque des Titans » -> « L'Attaque des Titans, saison 2 » ; saison 1 : nom seul
function clean(label) {
  let s = String(label || '').trim();
  if (!s) return '';
  let m = /^saison\s+(\d+)\s+(?:de|d')\s*(.+)$/i.exec(s);
  if (m) return m[1] === '1' ? m[2].trim() : `${m[2].trim()}, saison ${m[1]}`;
  m = /^(.+?)[,\s–-]+saison\s+(\d+)$/i.exec(s);
  if (m) return m[2] === '1' ? m[1].trim() : `${m[1].trim()}, saison ${m[2]}`;
  return s;
}

// Numéro de saison / partie lu dans les titres AniList, pour compléter le nom de la série
function seasonSuffix(...titles) {
  const t = titles.filter(Boolean).join(' | ');
  let n = (/\bSeason\s+(\d+)/i.exec(t) || /\b(\d+)(?:st|nd|rd|th)\s+Season/i.exec(t) || /\bSaison\s+(\d+)/i.exec(t) || [])[1];
  const part = (/\bPart\s+(\d+)/i.exec(t) || [])[1];
  let out = '';
  if (n && n !== '1') out += `, saison ${n}`;
  if (part) out += ` (partie ${part})`;
  return out;
}

function pick(row, media) {
  const own = clean(row && row.fr);
  if (own) return own;
  const series = String((row && row.series) || '').trim();
  if (!series) return '';
  const t = (media && media.title) || {};
  return series + seasonSuffix(t.english, t.romaji);
}

/**
 * medias = fiches AniList ({ id, title }) ; cache['w' + id] = { fr, at }.
 * Renvoie { titles: Map id -> titre français, added }.
 */
async function lookup(cache, medias, now = Date.now()) {
  const titles = new Map();
  const todo = [];
  for (const m of medias) {
    if (!m || !m.id) continue;
    const hit = cache['w' + m.id];
    if (hit && (hit.fr || now - (hit.at || 0) < RETRY)) { if (hit.fr) titles.set(m.id, hit.fr); continue; }
    if (!todo.some(x => x.id === m.id)) todo.push(m);
  }
  for (let i = 0; i < todo.length; i += 80) {
    const part = todo.slice(i, i + 80);
    const q = `SELECT ?id ?fr ?series WHERE { VALUES ?id { ${part.map(m => `"${+m.id}"`).join(' ')} } ?item wdt:P8729 ?id .
      OPTIONAL { ?item rdfs:label ?fr FILTER(lang(?fr) = "fr") }
      OPTIONAL { ?item wdt:P179 ?s . ?s rdfs:label ?series FILTER(lang(?series) = "fr") } }`;
    const res = await fetchImpl(ENDPOINT + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'AniRate (Ednid Factory)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('wikidata ' + res.status);
    const data = await res.json();
    const rows = new Map();
    for (const b of (data.results && data.results.bindings) || []) {
      const id = +b.id.value;
      const r = rows.get(id) || {};
      if (b.fr && !r.fr) r.fr = b.fr.value;
      if (b.series && !r.series) r.series = b.series.value;
      rows.set(id, r);
    }
    for (const m of part) {
      const fr = pick(rows.get(m.id), m);
      cache['w' + m.id] = { fr, at: now };
      if (fr) titles.set(m.id, fr);
    }
  }
  return { titles, added: todo.length > 0 };
}

module.exports = { setFetch, lookup, clean, seasonSuffix, pick };
