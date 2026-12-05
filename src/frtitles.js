// Titres franÃ§ais officiels : AniList n'en a pas. On les prend dans Wikidata (libellÃ©s franÃ§ais,
// ceux de WikipÃ©dia), reliÃ© Ã  AniList par la propriÃ©tÃ© P8729 Â« identifiant AniList Â».
// Sans titre franÃ§ais connu, l'appli garde le titre anglais (une traduction automatique
// donnerait des titres faux : Â« Mon universitÃ© de hÃ©ros Â»â€¦).
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const ENDPOINT = 'https://query.wikidata.org/sparql?format=json&query=';
const RETRY = 30 * 86400 * 1000; // un animÃ© sans titre franÃ§ais est revÃ©rifiÃ© au bout de 30 jours

// Â« saison 2 de L'Attaque des Titans Â» -> Â« L'Attaque des Titans, saison 2 Â» ; saison 1 : nom seul
function clean(label) {
  let s = String(label || '').trim();
  if (!s) return '';
  let m = /^saison\s+(\d+)\s+(?:de|d')\s*(.+)$/i.exec(s);
  if (m) return m[1] === '1' ? m[2].trim() : `${m[2].trim()}, saison ${m[1]}`;
  m = /^(.+?)[,\sâ€“-]+saison\s+(\d+)$/i.exec(s);
  if (m) return m[2] === '1' ? m[1].trim() : `${m[1].trim()}, saison ${m[2]}`;
  return s;
}

// NumÃ©ro de saison / partie lu dans les titres AniList, pour complÃ©ter le nom de la sÃ©rie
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

async function sparql(q) {
  const res = await fetchImpl(ENDPOINT + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'AniRate (Ednid Factory)' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('wikidata ' + res.status);
  const data = await res.json();
  return (data.results && data.results.bindings) || [];
}

// Â« The Apothecary Diaries Season 3 Â» -> Â« The Apothecary Diaries Â»
function stripSeason(t) {
  return String(t || '')
    .replace(/\s*\(?\b(?:season|saison)\s*\d+\)?/ig, '')
    .replace(/\s*\b\d+(?:st|nd|rd|th)\s+season\b/ig, '')
    .replace(/\s*[-â€“:]?\s*\bpart\s*\d+\b/ig, '')
    .replace(/\s*[-â€“:,]\s*$/, '').trim();
}
const titleCase = s => s.toLowerCase().replace(/(^|[\s\-:'(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

// Noms Ã  chercher pour une fiche sans titre franÃ§ais : le titre sans Â« saison N Â», puis la partie avant Â« : Â»
function nameCandidates(m) {
  const t = (m && m.title) || {};
  const out = [];
  for (const src of [t.english, t.romaji]) {
    const base = stripSeason(src);
    if (!base) continue;
    out.push({ name: base, rest: '' });
    const k = base.indexOf(':');
    if (k > 2) out.push({ name: base.slice(0, k).trim(), rest: base.slice(k + 1).trim() });
  }
  return out;
}

// Titres franÃ§ais trouvÃ©s par le nom anglais (sÃ©ries, mangas, franchises : souvent le seul titre FR connu)
async function byName(list) {
  const names = new Set();
  for (const x of list) for (const c of x.cands) { names.add(c.name); names.add(titleCase(c.name)); }
  if (!names.size) return new Map();
  const lit = s => JSON.stringify(s) + '@en';
  const q = `SELECT ?en ?fr WHERE { VALUES ?en { ${[...names].slice(0, 300).map(lit).join(' ')} }
    ?item rdfs:label|skos:altLabel ?en . ?item wdt:P31 ?type .
    VALUES ?type { wd:Q63952888 wd:Q21198342 wd:Q196600 wd:Q747381 wd:Q1107 wd:Q100269041 wd:Q8274 }
    ?item rdfs:label ?fr FILTER(lang(?fr) = "fr") }`;
  const best = new Map(); // nom en minuscules -> titre franÃ§ais le plus court
  for (const b of await sparql(q)) {
    const k = b.en.value.toLowerCase();
    const fr = clean(b.fr.value);
    if (/\ble film\b|\bfilm\b/i.test(fr)) continue;
    if (!best.has(k) || fr.length < best.get(k).length) best.set(k, fr);
  }
  return best;
}

/**
 * medias = fiches AniList ({ id, title }) ; cache['w2' + id] = { fr, at }.
 * Renvoie { titles: Map id -> titre franÃ§ais, added }.
 */
async function lookup(cache, medias, now = Date.now()) {
  const titles = new Map();
  const todo = [];
  for (const m of medias) {
    if (!m || !m.id) continue;
    const hit = cache['w2' + m.id];
    if (hit && (hit.fr || now - (hit.at || 0) < RETRY)) { if (hit.fr) titles.set(m.id, hit.fr); continue; }
    if (!todo.some(x => x.id === m.id)) todo.push(m);
  }
  for (let i = 0; i < todo.length; i += 80) {
    const part = todo.slice(i, i + 80);
    const q = `SELECT ?id ?fr ?series WHERE { VALUES ?id { ${part.map(m => `"${+m.id}"`).join(' ')} } ?item wdt:P8729 ?id .
      OPTIONAL { ?item rdfs:label ?fr FILTER(lang(?fr) = "fr") }
      OPTIONAL { ?item wdt:P179 ?s . ?s rdfs:label ?series FILTER(lang(?series) = "fr") } }`;
    const rows = new Map();
    for (const b of await sparql(q)) {
      const id = +b.id.value;
      const r = rows.get(id) || {};
      if (b.fr && !r.fr) r.fr = b.fr.value;
      if (b.series && !r.series) r.series = b.series.value;
      rows.set(id, r);
    }
    const found = new Map();
    const rest = [];
    for (const m of part) {
      const fr = pick(rows.get(m.id), m);
      if (fr) found.set(m.id, fr);
      else rest.push({ m, cands: nameCandidates(m) });
    }
    // pas de fiche Wikidata pour cette saison : on cherche la sÃ©rie par son nom
    if (rest.length) {
      const best = await byName(rest).catch(() => new Map());
      for (const { m, cands } of rest) {
        const t = m.title || {};
        for (const c of cands) {
          const fr = best.get(c.name.toLowerCase());
          if (!fr) continue;
          found.set(m.id, fr + (c.rest ? ` : ${c.rest}` : '') + seasonSuffix(t.english, t.romaji));
          break;
        }
      }
    }
    for (const m of part) {
      const fr = found.get(m.id) || '';
      cache['w2' + m.id] = { fr, at: now };
      if (fr) titles.set(m.id, fr);
    }
  }
  return { titles, added: todo.length > 0 };
}

module.exports = { setFetch, lookup, clean, seasonSuffix, pick, stripSeason, nameCandidates };
