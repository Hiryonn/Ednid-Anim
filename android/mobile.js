'use strict';
// AniWatch sur téléphone : onglets en bas, lecteur au doigt, touche Retour d'Android.
(() => {
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const icons = {
    home: '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>',
    browse: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    mylist: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/>',
    stats: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
  };
  const nav = document.querySelector('.nav');
  for (const b of nav.querySelectorAll('.nav-link')) b.insertAdjacentHTML('afterbegin', svg(icons[b.dataset.go] || ''));
  document.querySelector('#topbar').after(nav);

  const player = document.getElementById('player');
  const video = document.getElementById('video');

  // Un appui montre ou cache les commandes ; deux appuis à gauche ou à droite sautent 10 secondes
  let tapTimer = null;
  let shown = false;
  player.addEventListener('pointerdown', () => { shown = !player.classList.contains('idle'); }, true);
  video.addEventListener('click', (e) => {
    e.stopImmediatePropagation();
    if (Player.menu) { Player.closeMenu(); return; }
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
      const left = e.clientX < innerWidth / 2;
      Player.seekBy(left ? -10 : 10);
      return;
    }
    const was = shown;
    tapTimer = setTimeout(() => {
      tapTimer = null;
      if (was && !video.paused) player.classList.add('idle');
      else Player.wake();
    }, 260);
  }, true);
  video.addEventListener('dblclick', (e) => e.stopImmediatePropagation(), true);

  // Barre de progression : le doigt fait ce que faisait la souris
  const bar = document.getElementById('pProgress');
  const mouse = (type, e, target) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
  bar.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    bar.setPointerCapture(e.pointerId);
    mouse('mousemove', e, bar);
    mouse('mousedown', e, bar);
  });
  bar.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse' && Player.dragging) mouse('mousemove', e, bar); });
  for (const type of ['pointerup', 'pointercancel']) bar.addEventListener(type, (e) => { if (e.pointerType !== 'mouse' && Player.dragging) mouse('mouseup', e, window); });
  // La souris simulée après un appui ferait un second saut
  bar.addEventListener('touchend', (e) => e.preventDefault());

  // L'épisode s'ouvre en plein écran, téléphone couché
  const open = Player.open;
  Player.open = function (...a) {
    const r = open.apply(this, a);
    if (Player.ep && Player.ep.id === a[0] && !document.fullscreenElement) Player.toggleFullscreen();
    return r;
  };

  // Pas d'explorateur de fichiers à ouvrir depuis une application Android
  const ctx = document.getElementById('ctxMenu');
  new MutationObserver(() => {
    for (const b of ctx.querySelectorAll('button')) if (/^(Ouvrir le dossier|Afficher dans)/.test(b.textContent.trim())) b.remove();
  }).observe(ctx, { childList: true });

  window.ednidRetourPleinEcran = true;
  window.ednidRetour = () => {
    if (document.body.classList.contains('playing')) {
      if (Player.menu) Player.closeMenu();
      else Player.close();
      return true;
    }
    const box = document.querySelector('.modal-back');
    if (box) { box.close(); return true; }
    const menu = document.getElementById('ctxMenu');
    if (!menu.classList.contains('hidden')) { menu.classList.add('hidden'); return true; }
    if (route.name !== 'home') { goBack(); return true; }
    return false;
  };
})();
