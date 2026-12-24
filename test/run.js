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
  t('S00 → saison OAV', () => {
    assert.strictEqual(ep.seasonNum('S00E03.mp4'), 0);
    assert.strictEqual(ep.seasonNum('Railgun - 03.mp4'), 1);
    assert.deepStrictEqual(ep.seasonFromFolder('Saison 0'), { num: 0, name: 'OAV', special: true });
  });
  mk('Railgun OAV/S01E01.mp4'); mk('Railgun OAV/S01E02.mp4'); mk('Railgun OAV/S00E01.mp4'); mk('Railgun OAV/S00E02.mp4'); mk('Railgun OAV/S02E01.mp4');
  const oavList = await ep.scanRoot(path.join(root, 'Railgun OAV'));
  t('scan : S00Exx dans « OAV », après les saisons', () => assert.deepStrictEqual(oavList[0].seasons.map(s => [s.name, s.special, s.episodes.length]), [['Saison 1', false, 2], ['Saison 2', false, 1], ['OAV', true, 2]]));
  fs.rmSync(path.join(root, 'Railgun OAV'), { recursive: true });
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

  // catalogue en ligne (Releases GitHub)
  const cat = require('../src/catalog');
  t('catalogue : adresse du dépôt', () => {
    assert.strictEqual(cat.normRepo('https://github.com/Hiryonn/Ednid-Anime-Episodes.git'), 'Hiryonn/Ednid-Anime-Episodes');
    assert.strictEqual(cat.normRepo('a/b'), 'a/b');
    assert.strictEqual(cat.normRepo('pas un dépôt'), '');
  });
  const rels = cat.parseReleases([
    { name: 'Spy x Family', tag_name: 'spy', assets: [
      { name: 'S01E01.mp4', size: 100, browser_download_url: 'https://x/1' },
      { name: 'S01E03.mp4', size: 300, browser_download_url: 'https://x/3' },
      { name: 'notes.txt', size: 1, browser_download_url: 'https://x/n' }] },
    { name: 'Railgun', tag_name: 'railgun', assets: [{ name: 'S01E01.mp4', label: 'Railgun: Épisode 01.mp4', size: 5, browser_download_url: 'https://x/r1' }] },
    { name: 'Brouillon', draft: true, assets: [{ name: 'S01E01.mp4', browser_download_url: 'https://x/d' }] },
  ]);
  t('catalogue : Releases lues', () => {
    assert.deepStrictEqual(rels.map(r => [r.title, r.assets.length]), [['Spy x Family', 2], ['Railgun', 1]]);
    assert.strictEqual(rels[1].assets[0].file, 'Railgun Épisode 01.mp4');
  });
  const found = await ep.scanRoot(root);
  const remote = cat.mergeCatalog(found, rels, root);
  const spy2 = found.find(a => a.folder.endsWith('Spy x Family'));
  t('catalogue : épisodes ajoutés à un animé local', () => {
    assert.deepStrictEqual(spy2.seasons.map(s => s.episodes.map(e => e.episode)), [[1, 2, 3], [1]]);
    assert.ok(remote.has(path.join(root, 'Spy x Family', 'S01E01.mp4').toLowerCase()));
  });
  t('catalogue : S00Exx en ligne → saison OAV', () => {
    const f2 = [];
    cat.mergeCatalog(f2, cat.parseReleases([{ name: 'Ani', tag_name: 'ani', assets: [
      { name: 'S00E01.mp4', size: 1, browser_download_url: 'https://x/o1' },
      { name: 'S01E01.mp4', size: 1, browser_download_url: 'https://x/a1' }] }]), root);
    assert.deepStrictEqual(f2[0].seasons.map(s => [s.name, s.special, s.episodes.length]), [['Saison 1', false, 1], ['OAV', true, 1]]);
  });
  t('catalogue : animé seulement en ligne', () => {
    const rg = found.find(a => a.folder === path.join(root, 'Railgun'));
    assert.ok(rg && rg.remoteOnly);
    assert.strictEqual(rg.seasons[0].episodes.length, 1);
  });
  t('catalogue : aperçus des épisodes supprimés gardés', () => {
    const e = id => ({ id, number: +id.slice(1), path: id });
    const oldL = [{ id: 'A', folder: path.join(root, 'A'), seasons: [{ key: 's1', num: 1, special: false, episodes: [e('e1'), e('e2')] }] },
      { id: 'B', folder: path.join(root, 'B'), seasons: [{ key: 's1', num: 1, special: false, episodes: [e('e5')] }] }];
    const newL = [{ id: 'A', folder: path.join(root, 'A'), seasons: [{ key: 's1', num: 1, special: false, episodes: [e('e2')] }] }];
    cat.keepGhosts(oldL, newL, id => id === 'e1' || id === 'e5', () => true);
    assert.deepStrictEqual(newL[0].seasons[0].episodes.map(x => [x.id, x.local !== false]), [['e1', false], ['e2', true]]);
    assert.strictEqual(newL[1].id, 'B');
  });

  t('film M01 : catégorie « Films », titre de la Release', () => {
    const f3 = [];
    const [rel] = cat.parseReleases([{ name: 'Index', tag_name: 'i', body: '- S01E01 : Un\r\n- M01 : Le film\r\n', assets: ['M01.mp4', 'S00E01.mp4', 'S01E01.mp4'].map(name => ({ name, size: 1, browser_download_url: 'https://x/' + name })) }]);
    assert.deepStrictEqual(rel.assets.map(a => a.title), ['Le film', undefined, 'Un']);
    cat.mergeCatalog(f3, [rel], root);
    assert.deepStrictEqual(f3[0].seasons.map(s => [s.name, s.special, s.episodes.length]), [['Saison 1', false, 1], ['Films', true, 1], ['OAV', true, 1]]);
  });
  mk('Films2/Index/M01.mp4'); mk('Films2/Index/S01E01.mp4'); mk('Films2/Index/S00E01.mp4');
  const film = await ep.scanRoot(path.join(root, 'Films2'));
  t('film M01 sur le disque : même animé', () => assert.deepStrictEqual(film.map(a => [path.basename(a.folder), a.seasons.map(s => s.name)]), [['Index', ['Saison 1', 'Films', 'OAV']]]));
  t('épisodes AniList d\'une autre saison', () => {
    const online = require('../src/online');
    const info = { 1: { title: 'Unrest' }, 2: { title: 'The Right Seat of God' }, 3: { title: 'The Document of C' } };
    assert.strictEqual(online.sameEpisodes(info, { 1: 'Academy City', 2: 'Innocentius', 3: 'Necessarius' }), false);
    assert.strictEqual(online.sameEpisodes(info, { 1: 'Unrest', 2: 'Right Seat of God', 3: 'Document of C' }), true);
  });
  t('titres français officiels', () => {
    const { titreFr, TITRES } = require('../src/titres-episodes');
    assert.strictEqual(TITRES[104463].length, 12);
    assert.deepStrictEqual([titreFr(186742, 1), titreFr(186742, 10), titreFr(186742, 11)], ['Item', 'Kaede Ibotanokikôji', '']);
    assert.strictEqual(titreFr(104463, 2), 'Necromancer');
    assert.strictEqual(titreFr(104463, 12), 'Ce qui doit être protégé');
    assert.deepStrictEqual([titreFr(104463, 13), titreFr(104463, 0), titreFr(1, 1), titreFr(null, 1)], ['', '', '', '']);
  });
  const ratings = require('../src/ratings');
  const acc = { signedIn: true, supabase: { url: 'https://s/', anonKey: 'k', accessToken: 't' } };
  ratings.setFetch(async () => ({ ok: true, json: async () => [{ media_id: 1, scored: 2, mean: 84.6 }, { media_id: 2, scored: 0, mean: null }] }));
  const notes = await ratings.load(acc, [1, 2, 3]);
  t('notes AniRate', () => assert.deepStrictEqual(notes, { 1: { score: 85, votes: 2 }, 2: { score: null, votes: 0 }, 3: { score: null, votes: 0 } }));
  const none = await ratings.load({ signedIn: false }, [1]);
  t('notes AniRate : sans compte', () => assert.strictEqual(none, null));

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
