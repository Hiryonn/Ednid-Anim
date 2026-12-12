'use strict';
/* global S, Player, App, findEp, flatEps, epCode, epTitle, icon, EdnidLive, toast */
/* =====================================================================
 *  AniWatch — Regarder ensemble
 *
 *  Le bouton « Regarder ensemble » du lecteur ouvre un salon. Tes amis ont
 *  alors « Regarder avec » (Midcord, salon vocal, launcher) : leur AniWatch
 *  ouvre le même épisode, pris dans LEUR bibliothèque (même fiche AniList, ou
 *  même titre, même saison, même numéro). Lecture, pause, avance et épisode
 *  suivant sont partagés : n'importe qui peut les faire, tout le monde suit.
 * ===================================================================== */

const WT = {
  room: null,
  sid: null,
  host: false,          // j'ai créé le salon
  me: EdnidLive.newId(10),
  name: 'Un ami',
  people: new Map(),    // id -> { name, at }
  applying: false,
  last: null,           // dernier état reçu
  lastAt: 0,
  missing: null,
};
const watchSecret = () => (WT.sid ? 'watch.' + WT.sid : null);

if (window.ednid && window.ednid.account) {
  window.ednid.account().then(a => {
    const u = a && a.signedIn && a.user;
    if (u) WT.name = String(u.displayName || u.username || WT.name).slice(0, 40);
  }).catch(() => {});
}

const normT = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/* Ce qui permet de retrouver l'épisode chez un ami */
function epKey(f) {
  return {
    ani: f.anime.anilistId || null,
    sAni: (f.season.anilist && f.season.anilist.id) || null,
    title: f.anime.title || '',
    season: f.season.special ? 0 : f.season.num,
    special: !!f.season.special,
    film: !!f.season.film,
    num: f.ep.number,
    label: `${f.anime.title} ${epCode(f.season, f.ep)}`,
  };
}
function findByKey(k) {
  if (!k) return null;
  const all = S.animes.flatMap(a => flatEps(a));
  const same = x => !k.special === !x.season.special && !k.film === !x.season.film && x.ep.number === k.num;
  return (k.sAni && all.find(x => x.season.anilist && x.season.anilist.id === k.sAni && x.ep.number === k.num))
    || (k.ani && all.find(x => x.anime.anilistId === k.ani && same(x) && (k.special || x.season.num === k.season)))
    || all.find(x => normT(x.anime.title) === normT(k.title) && same(x) && (k.special || x.season.num === k.season))
    || null;
}

function stateNow(reason) {
  const v = Player.video;
  if (!Player.ctx) return { by: WT.name, none: true, reason };
  return { by: WT.name, ep: epKey(Player.ctx), pos: v.currentTime || 0, playing: !v.paused, reason, t: Date.now() };
}
function send(reason) {
  if (!WT.room || WT.applying) return;
  WT.room.send('state', stateNow(reason));
}

/* ------------------------------ Salon ------------------------------ */
function openRoom(sid, host) {
  closeRoom();
  WT.sid = sid;
  WT.host = host;
  WT.people.clear();
  WT.room = EdnidLive.room('anime-watch-' + sid, {
    onMessage: onMessage,
    onStatus: st => { if (st === 'joined') WT.room.send('hello', { id: WT.me, name: WT.name }); renderTogether(); },
  });
  WT.timer = setInterval(() => {
    WT.room.send('here', { id: WT.me, name: WT.name });
    for (const [id, p] of WT.people) if (Date.now() - p.at > 40000) WT.people.delete(id);
    // l'hôte rattrape les petits décalages
    if (WT.host && Player.ctx && !Player.video.paused) send('sync');
    renderTogether();
  }, 10000);
  refreshPresence();
  renderTogether();
}
function closeRoom() {
  if (!WT.room) return;
  WT.room.send('bye', { id: WT.me, name: WT.name });
  const r = WT.room;
  setTimeout(() => r.close(), 100);
  clearInterval(WT.timer);
  WT.room = null; WT.sid = null; WT.host = false; WT.missing = null;
  WT.people.clear();
  refreshPresence();
  renderTogether();
}

function startTogether() {
  if (WT.room) return;
  openRoom(EdnidLive.newId(), true);
  toast('Regarder ensemble : tes amis ont maintenant « Regarder avec » dans Midcord et le launcher.', 5000);
}
function leaveTogether() {
  closeRoom();
  toast('Tu regardes de nouveau seul.');
}

function onMessage(ev, p) {
  const id = String(p.id || '');
  if (ev === 'hello' || ev === 'here') {
    if (!id || id === WT.me) return;
    const isNew = !WT.people.has(id);
    WT.people.set(id, { name: String(p.name || 'Un ami').slice(0, 40), at: Date.now() });
    if (isNew) { Player.toast(`${WT.people.get(id).name} regarde avec toi`); renderTogether(); }
    if (ev === 'hello') {
      WT.room.send('here', { id: WT.me, name: WT.name }); // je me présente au nouveau
      if (Player.ctx) send('hello');
    }
  } else if (ev === 'bye') {
    const p2 = WT.people.get(id);
    WT.people.delete(id);
    if (p2) Player.toast(`${p2.name} est parti`);
    renderTogether();
  } else if (ev === 'state') {
    applyState(p);
  }
}

/* ------------------------------ Appliquer ce que fait un ami ------------------------------ */
function withApply(fn) {
  WT.applying = true;
  try { fn(); } finally { clearTimeout(WT.applyT); WT.applyT = setTimeout(() => { WT.applying = false; }, 500); }
}
const LAT = 0.3;
async function applyState(p) {
  WT.last = p; WT.lastAt = Date.now();
  if (p.none || !p.ep) return;
  const f = findByKey(p.ep);
  if (!f) {
    WT.missing = p.ep;
    if (Player.ctx) withApply(() => Player.video.pause());
    renderTogether();
    if (WT.missingShown !== p.ep.label) { WT.missingShown = p.ep.label; toast(`Tu n’as pas ${p.ep.label} dans ta bibliothèque.`, 5000); }
    return;
  }
  WT.missing = null;
  const target = p.pos + (p.playing ? LAT : 0);
  const v = Player.video;
  const sync = () => withApply(() => {
    if (Math.abs(v.currentTime - target) > (p.reason === 'sync' ? 2 : 0.8)) v.currentTime = Math.max(0, target);
    if (p.playing && v.paused) v.play().catch(() => {});
    if (!p.playing && !v.paused) v.pause();
  });
  if (!Player.ep || Player.ep.id !== f.ep.id) {
    withApply(() => {});
    WT.applying = true;
    await Player.open(f.ep.id, { from: target });
    v.addEventListener('loadedmetadata', sync, { once: true });
    if (v.readyState >= 1) sync();
  } else sync();
  if (p.by && p.reason && p.reason !== 'sync' && p.reason !== 'hello') {
    Player.toast({ pause: `${p.by} a mis en pause`, play: `${p.by} a repris`, seek: `${p.by} a avancé à ${fmt(p.pos)}`, open: `${p.by} a lancé ${p.ep.label}` }[p.reason] || '', 2000);
  }
  renderTogether();
}
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ------------------------------ Mes gestes ------------------------------ */
function bindTogether() {
  const v = Player.video;
  v.addEventListener('play', () => send('play'));
  v.addEventListener('pause', () => { if (!v.ended) send('pause'); });
  v.addEventListener('seeked', () => send('seek'));
  // Ouverture d'un épisode (moi, ou épisode suivant automatique)
  const open = Player.open.bind(Player);
  Player.open = async function (epId, opts) {
    const r = await open(epId, opts);
    if (WT.room && !WT.applying) setTimeout(() => send('open'), 300);
    renderTogether();
    return r;
  };
  const close = Player.close.bind(Player);
  Player.close = function () {
    const r = close();
    renderTogether();
    return r;
  };
  // Bouton du lecteur
  const btn = document.createElement('button');
  btn.className = 'p-btn';
  btn.id = 'pTogether';
  btn.innerHTML = icon('users');
  btn.onclick = e => { e.stopPropagation(); WT.room ? leaveTogether() : startTogether(); };
  const cc = document.getElementById('pCC');
  if (cc) cc.parentNode.insertBefore(btn, cc);
  const chip = document.createElement('div');
  chip.id = 'togetherChip';
  chip.className = 'together-chip hidden';
  document.querySelector('.p-top').appendChild(chip);
  renderTogether();
}

/* Présence : « Regarde Frieren S1 É4 » + bouton « Regarder avec » */
function refreshPresence() {
  if (Player.ctx) App.ednidEpisode(Player.ctx);
}

function renderTogether() {
  const btn = document.getElementById('pTogether');
  if (btn) {
    btn.classList.toggle('on', !!WT.room);
    btn.title = WT.room ? 'Arrêter de regarder ensemble' : 'Regarder ensemble (tes amis pourront te rejoindre)';
  }
  const chip = document.getElementById('togetherChip');
  if (!chip) return;
  if (!WT.room) { chip.classList.add('hidden'); return; }
  const names = [...WT.people.values()].map(p => p.name);
  let text = names.length ? `Avec ${names.join(', ')}` : WT.host ? 'En attente de tes amis…' : 'Connexion…';
  if (WT.missing) text = `Tu n’as pas ${WT.missing.label}`;
  chip.innerHTML = `${icon('users')}<span>${text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</span>`;
  chip.classList.remove('hidden');
  chip.classList.toggle('warn', !!WT.missing);
}

/* ------------- Ouvert par « Regarder avec » (Midcord, launcher) ------------- */
function whenAnimeReady(fn) {
  if (S.ready) fn(); else window.addEventListener('anime-ready', fn, { once: true });
}
whenAnimeReady(async () => {
  bindTogether();
  if (!window.ednid || !window.ednid.takeJoin) return;
  window.ednid.on('join', joinTogether);
  const s = await window.ednid.takeJoin();
  if (s) joinTogether(s);
});

function joinTogether(secret) {
  const m = /^watch\.([a-z0-9]{8,32})$/.exec(String(secret || ''));
  if (!m) return;
  if (WT.sid === m[1]) return;
  openRoom(m[1], false);
  toast('Connexion à la séance de ton ami…');
}
