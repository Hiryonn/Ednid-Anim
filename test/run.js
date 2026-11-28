// Tests rapides sans Electron : node test/run.js
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const ep = require('../src/episodes');
const subs = require('../src/subs');

let ok = 0;
const t = (name, fn) => { try { fn(); ok++; } catch (e) { console.error('ÉCHEC', name, '\n ', e.message); process.exitCode = 1; } };

const cases = [
  ['[SubsPlease] Sousou no Frieren - 03 (1080p) [ABCD1234].mkv', null, 3],
  ['Frieren S01E07 VOSTFR 1080p.mkv', 1, 7],
  ['Spy x Family - S02E10 - Titre.mp4', 2, 10],
  ['One Piece Episode 1071.mkv', null, 1071],
  ['Kimetsu no Yaiba 2x05.mkv', 2, 5],
  ['[Erai-raws] Jujutsu Kaisen 2nd Season - 23v2 [1080p][Multiple Subtitle].mkv', null, 23],
  ['Naruto 001.mp4', null, 1],
  ['Bocchi the Rock! - 12 [BD 1080p x265 10bit].mkv', null, 12],
  ['Ep. 4 - Le départ.mkv', null, 4],
  ['Cowboy Bebop 1998 - 05.mkv', null, 5],
];
for (const [f, s, e] of cases) t(f, () => { const r = ep.parseEpisodeName(f); assert.strictEqual(r.episode, e, `épisode ${r.episode}`); assert.strictEqual(r.season, s, `saison ${r.season}`); });
t('titre après le numéro', () => assert.strictEqual(ep.parseEpisodeName('Frieren - 03 - Tuer, c\'est facile.mkv').title, "Tuer, c'est facile"));
t('cleanTitle', () => assert.strictEqual(ep.cleanTitle('[SubsPlease] Sousou no Frieren (2023) [1080p] VOSTFR'), 'Sousou no Frieren'));
t('saisons', () => {
  assert.deepStrictEqual(ep.seasonFromFolder('Saison 2'), { num: 2, name: 'Saison 2', special: false });
  assert.strictEqual(ep.seasonFromFolder('S03').num, 3);
  assert.strictEqual(ep.seasonFromFolder('Season 1').num, 1);
  assert.strictEqual(ep.seasonFromFolder('2nd Season').num, 2);
  assert.strictEqual(ep.seasonFromFolder('Films').special, true);
  assert.strictEqual(ep.seasonFromFolder('OAV').special, true);
  assert.strictEqual(ep.seasonFromFolder('Bonus stuff'), null);
});

(async () => {
  // arborescence factice
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ea-'));
  const mk = p => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), ''); };
  mk('Frieren/Saison 1/Frieren - 01.mkv'); mk('Frieren/Saison 1/Frieren - 02.mkv'); mk('Frieren/Saison 1/Frieren - 10.mkv');
  mk('Frieren/Saison 1/Frieren - 01.fr.srt'); mk('Frieren/Saison 1/Subs/Frieren - 02.ass');
  mk('Frieren/Saison 2/Frieren S02E01.mkv'); mk('Frieren/Films/Le film.mp4');
  mk('Spy x Family/S01E02.mp4'); mk('Spy x Family/S01E01.mp4'); mk('Spy x Family/S02E01.mp4');
  mk('Vide/notes.txt');
  const list = await ep.scanRoot(root);
  t('scan : 2 animés', () => assert.deepStrictEqual(list.map(a => path.basename(a.folder)).sort(), ['Frieren', 'Spy x Family']));
  const fr = list.find(a => a.folder.endsWith('Frieren'));
  t('scan : saisons Frieren', () => assert.deepStrictEqual(fr.seasons.map(s => s.name), ['Saison 1', 'Saison 2', 'Films']));
  t('scan : ordre épisodes', () => assert.deepStrictEqual(fr.seasons[0].episodes.map(e => e.episode), [1, 2, 10]));
  const spy = list.find(a => a.folder.endsWith('Spy x Family'));
  t('scan : saisons par nom de fichier', () => assert.deepStrictEqual(spy.seasons.map(s => [s.num, s.episodes.length]), [[1, 2], [2, 1]]));
  const one = await ep.scanRoot(path.join(root, 'Frieren'));
  t('dossier = un seul animé', () => assert.strictEqual(one.length, 1));
  mk('Vidéos/Animés/Railgun/Saison 1/Railgun - 01.mp4');
  const deep = await ep.scanRoot(path.join(root, 'Vidéos'));
  t('dossier choisi trop haut', () => assert.deepStrictEqual(deep.map(a => path.basename(a.folder)), ['Railgun']));
  mk('Téléchargements/Toaru_majutsu_no_index_s1_ep1_vostfr.mp4'); mk('Téléchargements/Toaru_majutsu_no_index_s1_ep2_vostfr.mp4'); mk('Téléchargements/Railgun_ep1.mp4');
  const loose = await ep.scanRoot(path.join(root, 'Téléchargements'));
  t('vidéos en vrac regroupées', () => assert.deepStrictEqual(loose.map(a => [a.title, a.seasons[0].episodes.length]).sort(), [['Railgun', 1], ['Toaru majutsu no index', 2]]));
  t('titre depuis le fichier', () => assert.strictEqual(ep.titleFromFile('Toaru_majutsu_no_index_s1_ep1_vostfr.mp4'), 'Toaru majutsu no index'));
  const sc = await ep.sidecarSubs(fr.seasons[0].episodes[0].path);
  t('sous-titres à côté', () => { assert.strictEqual(sc.length, 1); assert.strictEqual(sc[0].lang, 'fr'); });
  const sc2 = await ep.sidecarSubs(fr.seasons[0].episodes[1].path);
  t('sous-titres dans Subs/', () => assert.strictEqual(sc2.length, 1));

  // sous-titres
  t('srt', () => {
    const r = subs.parseSubtitle('1\r\n00:00:01,500 --> 00:00:03,000\r\nSalut <i>toi</i>\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\n{\\an8}En haut\r\n', 'srt');
    assert.strictEqual(r.cues.length, 2); assert.strictEqual(r.cues[0].start, 1.5); assert.strictEqual(r.cues[1].end, 64.25); assert.strictEqual(r.cues[1].align, 8);
  });
  t('windows-1252', () => assert.strictEqual(subs.decodeText(Buffer.from([0x65, 0x74, 0xe9])), 'eté'));
  t('ass', () => {
    const r = subs.parseSubtitle('[Script Info]\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,48,&H0000FFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,2,10,10,30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Bonjour, toi\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}\n', 'ass');
    assert.strictEqual(r.cues.length, 1); assert.strictEqual(r.cues[0].text, 'Bonjour, toi');
    assert.strictEqual(r.styles.Default.color, 'rgba(255,255,0,1)'); assert.strictEqual(r.styles.Default.bold, true);
    assert.strictEqual(r.playResY, 720);
  });

  // mkv (si un fichier de test existe)
  const mkvFile = process.argv[2];
  if (mkvFile && fs.existsSync(mkvFile)) {
    const mkv = require('../src/mkv');
    const info = mkv.probe(mkvFile);
    t('mkv : pistes', () => assert.ok(info.tracks.length >= 2));
    const s = mkv.extractSubs(mkvFile);
    for (const tr of s.tracks) t('mkv : sous-titres ' + tr.codec, () => { const p = subs.parseSubtitle(tr.text, tr.format); assert.ok(p.cues.length > 0); });
  }
  console.log(`${ok} tests OK${process.exitCode ? ' — avec des échecs' : ''}`);
})();
