'use strict';
// Lecteur vidéo plein écran façon Crunchyroll.
const UNSUPPORTED_AUDIO = /^A_(?:AC3|EAC3|DTS|TRUEHD|MLP)/;
const SKIP_LABEL = { op: "Passer l'opening", ed: 'Passer le générique', recap: 'Passer le résumé', preview: "Passer l'aperçu" };
const SKIP_DONE = { op: 'Opening passé', ed: 'Générique passé', recap: 'Résumé passé', preview: 'Aperçu passé' };

const Player = {
  el: null, video: null, subs: null,
  ep: null, ctx: null,
  skips: [], subList: [], subKey: null, audioIdx: 0,
  skipped: new Set(), lastT: 0, watchAcc: 0, lastSave: 0, markedWatched: false,
  nextShown: false, nextCancelled: false, nextTimer: null, idleTimer: null, raf: 0, menu: null,
  hasEnded: false, loadToken: 0,

  init() {
    this.el = document.getElementById('player');
    this.video = document.getElementById('video');
    this.subs = new SubRenderer(document.getElementById('subLayer'), this.video);
    const v = this.video;
    const $ = id => document.getElementById(id);

    $('pBack').onclick = () => this.close();
    $('pPlay').onclick = () => this.toggle();
    $('pBack10').onclick = () => this.seekBy(-10);
    $('pFwd10').onclick = () => this.seekBy(10);
    $('pNext').onclick = () => this.playNext();
    $('pMute').onclick = () => this.setMuted(!v.muted);
    $('pVol').oninput = e => { v.volume = +e.target.value; v.muted = v.volume === 0; this.saveVolume(); };
    $('pFull').onclick = () => this.toggleFullscreen();
    $('pCC').onclick = e => { e.stopPropagation(); this.toggleMenu('cc'); };
    $('pGear').onclick = e => { e.stopPropagation(); this.toggleMenu('gear'); };
    $('skipBtn').onclick = e => { e.stopPropagation(); this.skipCurrent(); };
    $('nextPlay').onclick = () => this.playNext();
    $('nextThumb').onclick = () => this.playNext();
    $('nextCancel').onclick = () => { this.nextCancelled = true; this.hideNext(); };

    v.addEventListener('click', () => { if (this.menu) this.closeMenu(); else this.toggle(true); });
    v.addEventListener('dblclick', () => this.toggleFullscreen());
    v.addEventListener('play', () => this.syncPlay());
    v.addEventListener('pause', () => { this.syncPlay(); this.saveProgress(true); });
    v.addEventListener('waiting', () => $('spinner').classList.remove('hidden'));
    v.addEventListener('playing', () => $('spinner').classList.add('hidden'));
    v.addEventListener('canplay', () => $('spinner').classList.add('hidden'));
    v.addEventListener('loadedmetadata', () => this.onMeta());
    v.addEventListener('ended', () => this.onEnded());
    v.addEventListener('error', () => this.onError());
    v.addEventListener('volumechange', () => this.syncVolume());
    v.addEventListener('progress', () => this.drawBuffer());
    v.addEventListener('timeupdate', () => this.onTime());
    v.addEventListener('ratechange', () => { this.saveSettings({ speed: v.playbackRate }); });

    this.el.addEventListener('mousemove', () => this.wake());
    this.el.addEventListener('mouseleave', () => { if (!v.paused) this.el.classList.add('idle'); });
    document.addEventListener('fullscreenchange', () => {
      document.querySelector('#pFull').innerHTML = icon(document.fullscreenElement ? 'exitFullscreen' : 'fullscreen');
      setTimeout(() => this.subs.layout(), 50);
    });
    window.addEventListener('resize', () => this.subs.layout());
    this.el.addEventListener('click', e => { if (this.menu && !e.target.closest('#pMenu')) this.closeMenu(); });

    this.initProgressBar();
    this.el.addEventListener('keydown', e => this.onKey(e));
    if (window.api.onSubsProgress) window.api.onSubsProgress(({ epId, progress }) => {
      if (this.ep && epId === this.ep.id && this.subLoading) this.toast(`Extraction des sous-titres… ${Math.round(progress * 100)} %`, 1500);
    });
  },

  /* ---------------------------------- Ouverture ---------------------------------- */
  async open(epId, opts = {}) {
    const f = findEp(epId);
    if (!f) return;
    // un épisode du catalogue se télécharge avant d'être regardé
    if (f.ep.local === false) {
      if (this.ep && !this.el.classList.contains('hidden')) {
        this.video.pause();
        this.hideNext();
        document.getElementById('spinner').classList.add('hidden');
        this.showMsg('Épisode pas encore téléchargé', `${epCode(f.season, f.ep)} — ${epTitle(f.ep)} n'est pas sur ton PC.`,
          `<button class="btn grey" onclick="Player.close()">Retour</button>${f.ep.remote ? `<button class="btn primary" onclick="Player.close();App.askDownload('${f.ep.id}')">Télécharger</button>` : ''}`);
      } else App.askDownload(epId);
      return;
    }
    if (this.ep) this.saveProgress(true);
    this.ctx = f;
    this.ep = f.ep;
    const token = ++this.loadToken;
    const v = this.video;
    this.el.classList.remove('hidden');
    document.body.classList.add('playing');
    this.el.focus();
    this.skips = []; this.skipped = new Set(); this.subList = []; this.subKey = null;
    this.markedWatched = !!(S.progress[epId] && S.progress[epId].watched);
    this.nextShown = false; this.nextCancelled = false; this.hasEnded = false;
    this.lastT = 0; this.watchAcc = 0; this.lastSave = Date.now();
    this.hideNext(); this.closeMenu();
    document.getElementById('playerMsg').classList.add('hidden');
    document.getElementById('skipBtn').classList.add('hidden');
    document.getElementById('skipToast').classList.add('hidden');
    document.getElementById('spinner').classList.remove('hidden');
    this.subs.set(null);
    this.subs.setOptions({ size: S.settings.subSize || 1, bg: !!S.settings.subBg });

    document.getElementById('pAnime').textContent = f.anime.title;
    document.getElementById('pEp').textContent = `${epCode(f.season, f.ep)} — ${epTitle(f.ep)}`;
    document.title = `${f.anime.title} · ${epCode(f.season, f.ep)} — AniWatch`;
    App.ednidEpisode(f);
    document.getElementById('pNext').disabled = !nextEpisode(epId);
    document.getElementById('pMarks').innerHTML = '';

    const p = S.progress[epId];
    this.startAt = opts.from != null ? opts.from : (p && !p.watched && p.pos > 15 && (!p.dur || p.pos < p.dur - 30) ? p.pos : 0);
    v.src = api.fileUrl(f.ep.path);
    v.volume = S.settings.volume != null ? S.settings.volume : 0.9;
    v.muted = !!S.settings.muted;
    v.playbackRate = S.settings.speed || 1;
    v.play().catch(() => {});
    this.wake();
    this.syncVolume();
    cancelAnimationFrame(this.raf);
    const loop = () => { this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);

    // infos de l'épisode (pistes, chapitres), sous-titres, moments à passer
    const info = await api.episodeInfo(epId).catch(() => null);
    if (token !== this.loadToken) return;
    if (info) { f.ep.probe = info.probe; if (info.duration) f.ep.duration = info.duration; }
    this.subList = await api.listSubs(epId).catch(() => []);
    if (token !== this.loadToken) return;
    this.pickDefaultSub();
    this.loadSkips();
    const nx = nextEpisode(epId);
    if (nx) setTimeout(() => { if (token === this.loadToken) api.prefetch(nx.ep.id); }, 15000);
  },

  async loadSkips() {
    const token = this.loadToken;
    const dur = this.video.duration || (this.ep && this.ep.duration) || 0;
    const list = await api.skips(this.ep.id, isFinite(dur) ? dur : 0).catch(() => []);
    if (token !== this.loadToken) return;
    this.skips = list;
    this.drawMarks();
  },

  onMeta() {
    const v = this.video;
    if (this.startAt > 0 && this.startAt < v.duration - 5) v.currentTime = this.startAt;
    this.startAt = 0;
    if (this.ep && v.duration && isFinite(v.duration)) {
      api.setDuration(this.ep.id, v.duration);
      if (!this.ep.duration) this.ep.duration = v.duration;
    }
    this.subs.layout();
    this.applyAudioPref();
    this.drawMarks();
    document.getElementById('pDur').textContent = fmtTime(v.duration);
    if (v.videoWidth === 0 && v.videoHeight === 0) this.showMsg('Pas d\'image', "Le son est lu mais la vidéo ne s'affiche pas : son format n'est pas pris en charge par le lecteur. Les vidéos en H.264, H.265 (HEVC), VP9 ou AV1 fonctionnent.");
  },

  close() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.saveProgress(true);
    this.flushStats();
    this.loadToken++;
    cancelAnimationFrame(this.raf);
    clearInterval(this.nextTimer);
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.subs.set(null);
    this.el.classList.add('hidden');
    document.body.classList.remove('playing');
    document.title = 'AniWatch';
    const animeId = this.ctx && this.ctx.anime.id;
    this.ep = null; this.ctx = null;
    if (window.ednid) window.ednid.presence(null);
    App.onPlayerClosed(animeId);
  },

  /* -------------------------------- Boucle d'affichage -------------------------------- */
  frame() {
    const v = this.video;
    this.subs.tick(v.currentTime);
  },

  onTime() {
    const v = this.video;
    const t = v.currentTime, d = v.duration;
    if (!this.ep) return;
    // temps réellement regardé (pas les sauts)
    const dt = t - this.lastT;
    if (!v.paused && !v.seeking && dt > 0 && dt < 2) this.watchAcc += dt / (v.playbackRate || 1);
    this.lastT = t;
    if (this.watchAcc >= 15) this.flushStats();

    document.getElementById('pCur').textContent = fmtTime(t);
    if (!this.dragging) this.drawPlayed(t / (d || 1));

    // « vu » : 90 % ou début du générique de fin
    const ed = this.skips.find(s => s.type === 'ed' && s.start > d * 0.5);
    if (!this.markedWatched && d > 20 && (t >= d * 0.9 || (ed && t >= ed.start))) {
      this.markedWatched = true;
      this.saveProgress(true, true);
    } else if (Date.now() - this.lastSave > 5000) this.saveProgress(false);

    this.updateSkip(t);
    this.updateNext(t, d);
  },

  saveProgress(force, watched) {
    if (!this.ep) return;
    const v = this.video;
    const d = v.duration;
    if (!d || !isFinite(d)) return;
    this.lastSave = Date.now();
    const w = watched === true ? true : this.markedWatched;
    if (w && !(S.progress[this.ep.id] && S.progress[this.ep.id].watched)) App.ednidWatched(this.ctx); // épisode terminé (succès Ednid)
    const pos = this.hasEnded ? 0 : v.currentTime;
    const p = { ...(S.progress[this.ep.id] || {}), pos, dur: d, watched: w, at: Date.now() };
    S.progress[this.ep.id] = p;
    api.setProgress(this.ep.id, pos, d, w);
  },
  flushStats() {
    if (this.watchAcc > 0.5 && this.ctx) api.addStats(this.ctx.anime.id, this.watchAcc);
    if (this.watchAcc >= 1 && window.ednid) window.ednid.stat('anime_seconds', Math.round(this.watchAcc));
    if (this.ctx) App.addLocalStats(this.ctx.anime.id, this.watchAcc);
    this.watchAcc = 0;
  },

  /* ------------------------------------ Contrôles ------------------------------------ */
  toggle(flash) {
    const v = this.video;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    if (flash) this.flash(v.paused ? 'pause' : 'play');
  },
  syncPlay() {
    document.querySelector('#pPlay').innerHTML = icon(this.video.paused ? 'play' : 'pause');
    this.wake();
  },
  seekBy(s) {
    const v = this.video;
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 0.2, v.currentTime + s));
    this.flash(null, (s > 0 ? '+' : '−') + Math.abs(s) + ' s');
    this.wake();
  },
  seekTo(t) {
    const v = this.video;
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 0.2, t));
  },
  setMuted(m) { this.video.muted = m; this.saveVolume(); },
  saveVolume() { this.saveSettings({ volume: this.video.volume, muted: this.video.muted }); },
  saveSettings(patch) {
    Object.assign(S.settings, patch);
    clearTimeout(this._setT);
    this._setT = setTimeout(() => api.setSettings(patch), 300);
  },
  syncVolume() {
    const v = this.video;
    document.getElementById('pVol').value = v.muted ? 0 : v.volume;
    document.querySelector('#pMute').innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : v.volume < 0.5 ? 'volumeLow' : 'volume');
  },
  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else this.el.requestFullscreen().catch(() => {});
  },
  wake() {
    this.el.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.video.paused && !this.menu && !this.dragging) this.el.classList.add('idle');
    }, 2800);
  },
  flash(ic, text) {
    const f = document.getElementById('flash');
    f.innerHTML = ic ? icon(ic) : esc(text || '');
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  },
  toast(text, ms = 2500) { App.toast(text, ms); },
  showMsg(title, text, actions = '') {
    const m = document.getElementById('playerMsg');
    m.innerHTML = `<h3>${esc(title)}</h3><p>${esc(text)}</p>${actions}`;
    m.classList.remove('hidden');
  },
  onError() {
    if (!this.ep) return;
    document.getElementById('spinner').classList.add('hidden');
    const err = this.video.error;
    const codec = this.ep.probe && this.ep.probe.video;
    let text = "Ce fichier n'a pas pu être lu.";
    if (err && err.code === 4) text = `Le format de cette vidéo${codec ? ` (${codec.replace(/^V_/, '')})` : ''} n'est pas pris en charge par le lecteur. Les vidéos en H.264, H.265 (HEVC), VP9 ou AV1 dans un .mkv, .mp4 ou .webm fonctionnent.`;
    else if (err && err.code === 2) text = "Le fichier n'est plus accessible (disque débranché, fichier déplacé ?).";
    this.showMsg('Lecture impossible', text, `<button class="btn primary" onclick="Player.close()">Retour</button>`);
  },

  /* --------------------------------- Barre de progression --------------------------------- */
  initProgressBar() {
    const bar = document.getElementById('pProgress');
    const hover = document.getElementById('pHover');
    const ratio = e => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    bar.addEventListener('mousemove', e => {
      const d = this.video.duration || 0;
      const k = ratio(e);
      const t = k * d;
      const ch = this.chapterAt(t);
      hover.innerHTML = `${fmtTime(t)}${ch ? `<small>${esc(ch)}</small>` : ''}`;
      const r = bar.getBoundingClientRect();
      hover.style.left = Math.max(40, Math.min(r.width - 40, k * r.width)) + 'px';
    });
    bar.addEventListener('mousedown', e => {
      e.preventDefault();
      this.dragging = true;
      bar.classList.add('drag');
      const move = ev => this.drawPlayed(ratio(ev));
      const up = ev => {
        this.dragging = false;
        bar.classList.remove('drag');
        this.seekTo(ratio(ev) * (this.video.duration || 0));
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
      };
      move(e);
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  },
  chapterAt(t) {
    const s = this.skips.find(x => t >= x.start && t < x.end);
    if (s) return { op: 'Opening', ed: 'Générique de fin', recap: 'Résumé', preview: 'Aperçu' }[s.type];
    const chs = (this.ep && this.ep.probe && this.ep.probe.chapters) || [];
    let cur = null;
    for (const c of chs) if (c.start <= t) cur = c;
    return cur && cur.title && !/^(?:chap(?:ter|itre)\s*)?\d+$/i.test(cur.title.trim()) ? cur.title : null;
  },
  drawPlayed(k) {
    const pct = (Math.max(0, Math.min(1, k)) * 100).toFixed(3) + '%';
    document.getElementById('pPlayed').style.width = pct;
    document.getElementById('pKnob').style.left = pct;
  },
  drawBuffer() {
    const v = this.video;
    if (!v.duration || !v.buffered.length) return;
    let end = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 1) end = Math.max(end, v.buffered.end(i));
    document.getElementById('pBuffer').style.width = (end / v.duration * 100).toFixed(2) + '%';
  },
  drawMarks() {
    const d = this.video.duration || (this.ep && this.ep.duration) || 0;
    const box = document.getElementById('pMarks');
    if (!d || !isFinite(d)) { box.innerHTML = ''; return; }
    let h = this.skips.map(s => `<div class="mk" style="left:${(s.start / d * 100).toFixed(3)}%;width:${((s.end - s.start) / d * 100).toFixed(3)}%"></div>`).join('');
    const chs = (this.ep && this.ep.probe && this.ep.probe.chapters) || [];
    h += chs.filter(c => c.start > 1 && c.start < d - 1).map(c => `<div class="chap" style="left:${(c.start / d * 100).toFixed(3)}%"></div>`).join('');
    box.innerHTML = h;
  },

  /* ------------------------------------ Passer ------------------------------------ */
  currentSkip(t) { return this.skips.find(s => t >= s.start && t < s.end - 1); },
  updateSkip(t) {
    const btn = document.getElementById('skipBtn');
    const s = this.nextShown ? null : this.currentSkip(t);
    if (!s) { if (!btn.classList.contains('hidden')) btn.classList.add('hidden'); return; }
    const id = s.type + s.start;
    if (S.settings.autoSkip && S.settings.autoSkip[s.type] && !this.skipped.has(id)) {
      this.skipped.add(id);
      this.doSkip(s, true);
      return;
    }
    const isLastEd = s.type === 'ed' && nextEpisode(this.ep.id) && s.end >= (this.video.duration || 0) - 30;
    const label = isLastEd ? 'Épisode suivant' : SKIP_LABEL[s.type] || 'Passer';
    if (btn.dataset.label !== label) { btn.innerHTML = `${esc(label)} ${icon('skip')}`; btn.dataset.label = label; }
    btn.classList.remove('hidden');
  },
  skipCurrent() {
    const s = this.currentSkip(this.video.currentTime);
    if (s) this.doSkip(s, false);
  },
  doSkip(s, auto) {
    const v = this.video;
    const d = v.duration || 0;
    document.getElementById('skipBtn').classList.add('hidden');
    if (s.type === 'ed' && s.end >= d - 30 && nextEpisode(this.ep.id) && S.settings.autoNext !== false) {
      this.markedWatched = true;
      this.saveProgress(true, true);
      this.playNext();
      return;
    }
    const from = v.currentTime;
    this.seekTo(s.end);
    if (auto) {
      const tst = document.getElementById('skipToast');
      tst.innerHTML = `<span>${esc(SKIP_DONE[s.type] || 'Passé')}</span><button class="btn small ghost" id="undoSkip">Revenir</button>`;
      tst.classList.remove('hidden');
      tst.querySelector('#undoSkip').onclick = () => { this.seekTo(from); tst.classList.add('hidden'); };
      clearTimeout(this._tstT);
      this._tstT = setTimeout(() => tst.classList.add('hidden'), 5000);
    }
  },

  /* --------------------------------- Épisode suivant --------------------------------- */
  updateNext(t, d) {
    if (!d || !isFinite(d) || this.nextCancelled) return;
    const nx = nextEpisode(this.ep.id);
    if (!nx) return;
    const remaining = d - t;
    const show = remaining <= 15;
    if (show && !this.nextShown) this.showNext(nx);
    else if (!show && this.nextShown && remaining > 16) this.hideNext();
    if (this.nextShown) {
      const k = Math.max(0, Math.min(1, 1 - remaining / 15));
      document.getElementById('nextRing').style.strokeDashoffset = (106.8 * (1 - k)).toFixed(1);
    }
  },
  showNext(nx) {
    this.nextShown = true;
    const card = document.getElementById('nextCard');
    document.getElementById('nextTitle').textContent = `${epCode(nx.season, nx.ep)} — ${epTitle(nx.ep)}`;
    document.getElementById('nextKicker').textContent = S.settings.autoNext !== false ? 'Épisode suivant' : 'À suivre';
    const th = document.getElementById('nextThumb');
    th.style.backgroundImage = nx.ep.thumb ? `url("${api.fileUrl(nx.ep.thumb)}")` : '';
    document.getElementById('nextRing').parentElement.style.display = S.settings.autoNext !== false ? '' : 'none';
    card.classList.remove('hidden');
  },
  hideNext() {
    this.nextShown = false;
    document.getElementById('nextCard').classList.add('hidden');
  },
  onEnded() {
    this.hasEnded = true;
    this.markedWatched = true;
    this.saveProgress(true, true);
    this.flushStats();
    const nx = nextEpisode(this.ep.id);
    if (nx && S.settings.autoNext !== false && !this.nextCancelled) this.playNext();
    else if (!nx) this.showMsg('Fin', `Tu as fini ${this.ctx.anime.title} ${this.ctx.season.special ? '' : `(${this.ctx.season.name})`} !`, `<button class="btn primary" onclick="Player.close()">Retour à la fiche</button>`);
  },
  playNext() {
    const nx = nextEpisode(this.ep.id);
    if (!nx) return;
    if (this.video.currentTime > this.video.duration * 0.8) { this.markedWatched = true; this.saveProgress(true, true); }
    this.flushStats();
    this.open(nx.ep.id, { from: 0 });
  },
  playPrev() {
    const pv = prevEpisode(this.ep.id);
    if (pv) { this.flushStats(); this.open(pv.ep.id, { from: 0 }); }
  },

  /* ------------------------------ Sous-titres et audio ------------------------------ */
  pickDefaultSub() {
    const list = this.subList.filter(s => s.supported);
    const pref = S.settings.subLang || 'fr';
    const audioLang = this.audioLang();
    let pick = null;
    const remembered = this.ctx.anime && App.subChoice[this.ctx.anime.id];
    if (remembered === 'off') pick = null;
    else if (remembered) pick = list.find(s => s.label === remembered) || null;
    if (!pick && remembered !== 'off') {
      if (pref !== 'none') {
        const same = list.filter(s => s.lang === pref);
        // VF : seulement les sous-titres « forcés » (panneaux), VO : sous-titres complets
        if (audioLang === pref) pick = same.find(s => s.forced || /forc|sign|panneau/i.test(s.label)) || null;
        else pick = same.find(s => !s.forced && !/forc|sign|panneau/i.test(s.label)) || same[0] || null;
        if (!pick && audioLang !== pref) pick = list.find(s => s.default && !s.forced) || (list.length === 1 ? list[0] : null);
      }
    }
    this.setSub(pick ? pick.key : null, false);
  },
  async setSub(key, remember = true) {
    this.subKey = key;
    if (remember && this.ctx) {
      const s = this.subList.find(x => x.key === key);
      App.subChoice[this.ctx.anime.id] = s ? s.label : 'off';
    }
    if (!key) { this.subs.set(null); this.renderMenu(); return; }
    const token = this.loadToken;
    this.subLoading = true;
    this.renderMenu();
    try {
      const tr = await api.loadSub(this.ep.id, key);
      if (token !== this.loadToken || this.subKey !== key) return;
      this.subs.set(tr);
      if (!tr.cues.length) this.toast('Cette piste de sous-titres est vide.');
    } catch (err) {
      if (token === this.loadToken) this.toast('Sous-titres illisibles : ' + err.message, 4000);
    } finally {
      this.subLoading = false;
      this.renderMenu();
    }
  },
  audioTracks() {
    const v = this.video;
    const meta = (this.ep && this.ep.probe && this.ep.probe.audio) || [];
    const native = v.audioTracks;
    const n = native ? native.length : 0;
    const list = [];
    const count = Math.max(n, meta.length);
    for (let i = 0; i < count; i++) {
      const m = meta[i] || {};
      const nt = native && native[i];
      const lang = (m.lang || (nt && nt.language) || '').toLowerCase();
      const ln = LANG_FR[lang.split('-')[0]] || '';
      list.push({
        index: i, lang: SHORT_LANG[lang.split('-')[0]] || lang,
        label: [m.name, ln && !(m.name || '').toLowerCase().includes(ln.toLowerCase()) ? ln : ''].filter(Boolean).join(' — ') || (nt && nt.label) || `Piste ${i + 1}`,
        codec: m.codec || '', unsupported: UNSUPPORTED_AUDIO.test(m.codec || ''),
        enabled: nt ? nt.enabled : i === 0, selectable: !!nt,
      });
    }
    return list;
  },
  audioLang() {
    const tr = this.audioTracks();
    const cur = tr.find(t => t.enabled) || tr[0];
    return cur ? cur.lang : '';
  },
  applyAudioPref() {
    const tracks = this.audioTracks();
    if (!tracks.length) return;
    const remembered = this.ctx && App.audioChoice[this.ctx.anime.id];
    const pref = remembered || S.settings.audioLang || 'ja';
    const ok = tracks.filter(t => !t.unsupported);
    const pick = ok.find(t => t.lang === pref) || ok.find(t => t.enabled) || ok[0];
    if (pick && pick.selectable) this.setAudio(pick.index, false);
    const cur = this.audioTracks().find(t => t.enabled);
    if (cur && cur.unsupported) this.toast(`Le son de cette piste (${cur.codec.replace(/^A_/, '')}) n'est pas lisible. Choisis une autre piste audio dans le menu CC.`, 6000);
  },
  setAudio(i, remember = true) {
    const native = this.video.audioTracks;
    if (!native || !native[i]) return;
    for (let k = 0; k < native.length; k++) native[k].enabled = k === i;
    const t = this.audioTracks()[i];
    if (remember && this.ctx && t) App.audioChoice[this.ctx.anime.id] = t.lang;
    if (remember) {
      // VF choisie : on bascule les sous-titres en conséquence
      this.pickDefaultSub();
    }
    this.renderMenu();
  },

  /* ------------------------------------- Menus ------------------------------------- */
  toggleMenu(kind) {
    if (this.menu === kind) this.closeMenu();
    else { this.menu = kind; this.renderMenu(); document.getElementById('pMenu').classList.remove('hidden'); }
    this.wake();
  },
  closeMenu() {
    this.menu = null;
    document.getElementById('pMenu').classList.add('hidden');
    document.getElementById('pCC').classList.toggle('on', !!this.subKey);
  },
  renderMenu() {
    document.getElementById('pCC').classList.toggle('on', !!this.subKey);
    if (!this.menu) return;
    const m = document.getElementById('pMenu');
    const ck = on => `<span class="ck">${on ? icon('check') : ''}</span>`;
    let h = '';
    if (this.menu === 'cc') {
      h += '<h4>Sous-titres</h4>';
      h += `<button class="opt" data-sub="">${ck(!this.subKey)}Désactivés</button>`;
      for (const s of this.subList) {
        h += `<button class="opt${s.supported ? '' : ' disabled'}" data-sub="${esc(s.key)}">${ck(this.subKey === s.key)}<span>${esc(s.label)}</span><small>${esc(s.supported ? (this.subLoading && this.subKey === s.key ? 'chargement…' : s.source) : s.note)}</small></button>`;
      }
      if (!this.subList.length) h += '<div class="note" style="padding:4px 18px 10px">Aucun sous-titre trouvé. Mets un fichier .srt ou .ass du même nom que la vidéo dans le dossier.</div>';
      const tracks = this.audioTracks();
      h += '<div class="sep"></div><h4>Audio</h4>';
      if (!tracks.length) h += `<button class="opt disabled">${ck(true)}Piste par défaut</button>`;
      for (const t of tracks) {
        h += `<button class="opt${t.selectable && !t.unsupported ? '' : ' disabled'}" data-audio="${t.index}">${ck(t.enabled)}<span>${esc(t.label)}</span><small>${t.unsupported ? 'non lisible (' + esc(t.codec.replace(/^A_/, '')) + ')' : esc(t.codec.replace(/^A_/, ''))}</small></button>`;
      }
      if (tracks.length > 1 && !tracks.some(t => t.selectable)) h += '<div class="note" style="padding:4px 18px 10px">Le changement de piste audio n\'est pas disponible pour ce fichier.</div>';
      h += '<div class="sep"></div><h4>Décalage des sous-titres</h4>';
      h += `<div class="seg">${[-1, -0.5, -0.1, 0.1, 0.5, 1].map(x => `<button data-delay="${x}">${x > 0 ? '+' : ''}${x} s</button>`).join('')}<button data-delay="0" class="${this.subs.delay === 0 ? 'on' : ''}">Remettre (${this.subs.delay > 0 ? '+' : ''}${this.subs.delay.toFixed(1)} s)</button></div>`;
    } else {
      const sp = this.video.playbackRate;
      h += '<h4>Vitesse</h4><div class="seg">' + [0.5, 0.75, 1, 1.25, 1.5, 2].map(x => `<button data-speed="${x}" class="${sp === x ? 'on' : ''}">${x === 1 ? 'Normale' : x + '×'}</button>`).join('') + '</div>';
      const sz = S.settings.subSize || 1;
      h += '<h4>Taille des sous-titres</h4><div class="seg">' + [[0.75, 'Petite'], [1, 'Normale'], [1.25, 'Grande'], [1.5, 'Très grande']].map(([x, l]) => `<button data-subsize="${x}" class="${sz === x ? 'on' : ''}">${l}</button>`).join('') + '</div>';
      h += `<button class="opt" data-toggle="subBg">${ck(S.settings.subBg)}Fond noir derrière les sous-titres</button>`;
      h += '<div class="sep"></div>';
      h += `<button class="opt" data-toggle="autoNext">${ck(S.settings.autoNext !== false)}Lecture automatique de l'épisode suivant</button>`;
      h += `<button class="opt" data-autoskip="op">${ck(S.settings.autoSkip.op)}Passer les openings automatiquement</button>`;
      h += `<button class="opt" data-autoskip="ed">${ck(S.settings.autoSkip.ed)}Passer les génériques de fin automatiquement</button>`;
      h += `<button class="opt" data-autoskip="recap">${ck(S.settings.autoSkip.recap)}Passer les résumés automatiquement</button>`;
      h += '<div class="sep"></div>';
      const hasOp = this.skips.some(s => s.type === 'op' && s.source !== 'manuel');
      h += `<button class="opt" data-markop="1">${ck(false)}<span>L'opening commence maintenant</span><small>${hasOp ? 'déjà connu' : 'pour cet animé'}</small></button>`;
      if (this.ctx && this.ctx.anime.skip) h += `<button class="opt" data-markop="0">${ck(false)}<span>Oublier l'opening noté à la main</span></button>`;
      h += `<button class="opt" data-reveal="1">${ck(false)}Afficher le fichier dans ${/Mac/.test(navigator.userAgent) ? 'le Finder' : "l'explorateur"}</button>`;
    }
    m.innerHTML = h;
    m.onclick = e => {
      e.stopPropagation();
      const b = e.target.closest('button');
      if (!b) return;
      if ('sub' in b.dataset) this.setSub(b.dataset.sub || null);
      else if ('audio' in b.dataset) this.setAudio(+b.dataset.audio);
      else if ('delay' in b.dataset) { const x = +b.dataset.delay; this.subs.delay = x === 0 ? 0 : Math.round((this.subs.delay + x) * 10) / 10; this.subs.key = ''; this.renderMenu(); }
      else if ('speed' in b.dataset) { this.video.playbackRate = +b.dataset.speed; this.renderMenu(); }
      else if ('subsize' in b.dataset) { this.saveSettings({ subSize: +b.dataset.subsize }); this.subs.setOptions({ size: +b.dataset.subsize }); this.renderMenu(); }
      else if (b.dataset.toggle === 'subBg') { this.saveSettings({ subBg: !S.settings.subBg }); this.subs.setOptions({ bg: S.settings.subBg }); this.renderMenu(); }
      else if (b.dataset.toggle === 'autoNext') { this.saveSettings({ autoNext: S.settings.autoNext === false }); this.renderMenu(); }
      else if (b.dataset.autoskip) { const a = { ...S.settings.autoSkip, [b.dataset.autoskip]: !S.settings.autoSkip[b.dataset.autoskip] }; this.saveSettings({ autoSkip: a }); this.renderMenu(); }
      else if (b.dataset.markop === '1') this.markOpening();
      else if (b.dataset.markop === '0') this.forgetOpening();
      else if (b.dataset.reveal) api.revealEpisode(this.ep.id);
    };
  },
  async markOpening() {
    const a = this.ctx.anime;
    const start = Math.max(0, Math.floor(this.video.currentTime));
    const res = await api.setSkip(a.id, { opStart: start, opLen: (a.skip && a.skip.opLen) || 90 });
    if (res) App.replaceAnime(res);
    this.ctx.anime.skip = res && res.skip;
    this.toast(`Opening noté à ${fmtTime(start)} (1 min 30) pour tous les épisodes de ${a.title}. Durée réglable sur la fiche de l'animé.`, 5000);
    this.closeMenu();
    this.loadSkips();
  },
  async forgetOpening() {
    const res = await api.setSkip(this.ctx.anime.id, null);
    if (res) App.replaceAnime(res);
    this.ctx.anime.skip = null;
    this.closeMenu();
    this.loadSkips();
  },

  /* ------------------------------------- Clavier ------------------------------------- */
  onKey(e) {
    if (e.target.closest('input') && e.target.type !== 'range') return;
    const v = this.video;
    const k = e.key;
    let handled = true;
    if (k === ' ' || k === 'k' || k === 'K') this.toggle(true);
    else if (k === 'ArrowLeft' || k === 'j' || k === 'J') this.seekBy(e.shiftKey ? -30 : -10);
    else if (k === 'ArrowRight' || k === 'l' || k === 'L') this.seekBy(e.shiftKey ? 30 : 10);
    else if (k === 'ArrowUp') { v.muted = false; v.volume = Math.min(1, v.volume + 0.05); this.saveVolume(); this.flash(null, Math.round(v.volume * 100) + ' %'); }
    else if (k === 'ArrowDown') { v.volume = Math.max(0, v.volume - 0.05); this.saveVolume(); this.flash(null, Math.round(v.volume * 100) + ' %'); }
    else if (k === 'f' || k === 'F') this.toggleFullscreen();
    else if (k === 'm' || k === 'M') this.setMuted(!v.muted);
    else if (k === 'n' || k === 'N') this.playNext();
    else if (k === 'p' || k === 'P') this.playPrev();
    else if (k === 's' || k === 'S') this.skipCurrent();
    else if (k === 'c' || k === 'C') {
      if (this.subKey) this.setSub(null);
      else { App.subChoice[this.ctx.anime.id] = undefined; this.pickDefaultSub(); if (!this.subKey) { const f = this.subList.find(s => s.supported); if (f) this.setSub(f.key); } }
    }
    else if (k === 'Escape') { if (this.menu) this.closeMenu(); else if (document.fullscreenElement) document.exitFullscreen(); else this.close(); }
    else if (/^[0-9]$/.test(k) && isFinite(v.duration)) this.seekTo(v.duration * (+k / 10));
    else if (k === ',' && v.paused) v.currentTime = Math.max(0, v.currentTime - 1 / 24);
    else if (k === '.' && v.paused) v.currentTime += 1 / 24;
    else handled = false;
    if (handled) { e.preventDefault(); this.wake(); }
  },
};
