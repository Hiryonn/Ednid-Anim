// Notes des animés : toujours celles d'AniRate (moyenne des membres), jamais celles d'AniList.
// Lues avec le compte Ednid du launcher, par la même fonction Supabase qu'AniRate (anirate_community,
// anonyme : voir ednid-factory/supabase/anirate.sql). Sans compte ou hors ligne, on garde les dernières connues.
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const usable = acc => !!(acc && acc.signedIn && acc.supabase && acc.supabase.url && acc.supabase.anonKey && acc.supabase.accessToken);

// ids AniList → { id: { score, votes } } ; score sur 100, null tant que personne n'a noté. null si impossible à lire.
async function load(acc, ids) {
  if (!usable(acc)) return null;
  const list = [...new Set((ids || []).map(Number).filter(n => n > 0))];
  const out = {};
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200);
    let rows;
    try {
      const res = await fetchImpl(`${acc.supabase.url.replace(/\/$/, '')}/rest/v1/rpc/anirate_community`, {
        method: 'POST',
        headers: { apikey: acc.supabase.anonKey, Authorization: `Bearer ${acc.supabase.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ids: part }),
      });
      if (!res.ok) return null;
      rows = await res.json();
    } catch { return null; }
    if (!Array.isArray(rows)) return null;
    for (const id of part) out[id] = { score: null, votes: 0 };
    for (const r of rows) if (r.scored && r.mean != null) out[r.media_id] = { score: Math.round(+r.mean), votes: r.scored };
  }
  return out;
}

module.exports = { setFetch, load };
