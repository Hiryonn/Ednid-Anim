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

module.exports = { setFetch, toFrench, chunks, hash };
