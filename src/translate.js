// Résumés en français : AniList ne donne que l'anglais. On traduit une fois avec le service
// de traduction gratuit de Google (sans clé), puis on garde le résultat sur le PC.
// En cas d'échec (hors ligne, service indisponible), le résumé reste en anglais.
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const URL = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fr&dt=t';
const MAX = 4500; // taille d'un morceau envoyé

// petite empreinte du texte d'origine : si AniList change le résumé, on retraduit
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + s.length;
}

// Coupe aux paragraphes, puis aux phrases si un paragraphe est trop long
function chunks(text) {
  const out = [];
  let cur = '';
  const parts = text.split(/(\n+)/);
  for (const p of parts) {
    if ((cur + p).length <= MAX) { cur += p; continue; }
    if (cur) out.push(cur);
    cur = '';
    if (p.length <= MAX) { cur = p; continue; }
    for (const s of p.split(/(?<=[.!?])\s+/)) {
      if ((cur + ' ' + s).length > MAX && cur) { out.push(cur); cur = ''; }
      cur = cur ? cur + ' ' + s : s.slice(0, MAX);
    }
  }
  if (cur) out.push(cur);
  return out;
}

async function translateChunk(text) {
  const res = await fetchImpl(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'q=' + encodeURIComponent(text),
  });
  if (!res.ok) throw new Error('traduction ' + res.status);
  const data = await res.json();
  const lang = data[2];
  return { text: (data[0] || []).map(x => x[0] || '').join(''), lang };
}

/**
 * Traduit `text` en français, avec le cache { [id]: { h, fr } }.
 * Renvoie { fr, cached } ; fr = null si déjà en français ou en cas d'échec.
 */
async function toFrench(cache, id, text) {
  text = String(text || '').trim();
  if (!text) return { fr: null };
  const h = hash(text);
  const hit = cache[id];
  if (hit && hit.h === h) return { fr: hit.fr, cached: true };
  let fr = '';
  let lang = '';
  for (const c of chunks(text)) {
    const r = await translateChunk(c);
    fr += r.text;
    lang = lang || r.lang;
  }
  if (lang === 'fr') fr = null; // déjà en français
  cache[id] = { h, fr };
  return { fr, cached: false };
}

// Rôles de l'équipe les plus courants : traduits à la main (la traduction automatique les rate)
const ROLES = {
  'Original Creator': 'Auteur original', 'Original Story': 'Histoire originale', 'Director': 'Réalisation',
  'Chief Director': 'Réalisation en chef', 'Assistant Director': 'Réalisation adjointe', 'Episode Director': "Réalisation d'épisode",
  'Series Composition': 'Composition de la série', 'Script': 'Scénario', 'Screenplay': 'Scénario',
  'Character Design': 'Character design', 'Original Character Design': 'Character design original',
  'Music': 'Musique', 'Animation Director': "Direction de l'animation", 'Chief Animation Director': "Direction de l'animation en chef",
  'Art Director': 'Direction artistique', 'Sound Director': 'Direction du son', 'Director of Photography': 'Direction de la photographie',
  'Producer': 'Production', 'Executive Producer': 'Production exécutive', 'Animation Producer': "Production de l'animation",
  'Storyboard': 'Storyboard', 'Key Animation': 'Animation clé', 'Main Animator': 'Animateur principal', 'Editing': 'Montage',
  'Color Design': 'Couleurs', '3D Director': 'Direction 3D', 'CG Director': 'Direction CG', 'Background Art': 'Décors',
  'Prop Design': 'Design des accessoires', 'Mechanical Design': 'Design mécanique', 'Monster Design': 'Design des monstres',
  'Theme Song Performance': 'Interprète du générique', 'Theme Song Lyrics': 'Paroles du générique',
  'Theme Song Composition': 'Composition du générique', 'Theme Song Arrangement': 'Arrangement du générique',
  'Insert Song Performance': "Interprète d'une chanson", 'Planning': 'Planification', 'Setting': 'Univers',
  'Action Animation Director': "Direction de l'animation d'action", 'Sub Character Design': 'Character design secondaire',
};
// « Theme Song Performance (OP) » -> « Interprète du générique (début) » ; null si inconnu
function roleFr(role) {
  const m = /^(.*?)\s*(\(([^)]*)\))?$/.exec(String(role || '').trim());
  const base = ROLES[m[1]];
  if (!base) return null;
  if (!m[3]) return base;
  const extra = m[3].replace(/^OP\b/i, 'début').replace(/^ED\b/i, 'fin').replace(/\beps?\b\.?\s*/i, 'ép. ');
  return `${base} (${extra})`;
}

/**
 * Mots courts (thèmes, rôles de l'équipe) traduits en une requête, gardés dans cache['x:' + mot].
 * Renvoie Map mot -> traduction (le mot d'origine si la traduction échoue).
 */
async function terms(cache, words) {
  const out = new Map();
  const todo = [];
  for (const w of new Set(words.map(x => String(x || '').trim()).filter(Boolean))) {
    const known = roleFr(w);
    if (known) out.set(w, known);
    else if (cache['x:' + w]) out.set(w, cache['x:' + w]);
    else todo.push(w);
  }
  for (let i = 0; i < todo.length; i += 60) {
    const part = todo.slice(i, i + 60);
    const r = await translateChunk(part.join('\n'));
    const lines = r.text.split('\n').map(s => s.trim());
    if (lines.length !== part.length) continue;
    part.forEach((w, k) => {
      let fr = lines[k] || w;
      fr = fr.charAt(0).toUpperCase() + fr.slice(1);
      cache['x:' + w] = fr;
      out.set(w, fr);
    });
  }
  return { terms: out, added: todo.length > 0 };
}

module.exports = { setFetch, toFrench, terms, roleFr, chunks, hash };
