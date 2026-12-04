// Compresse les épisodes d'un dossier en H.265 (HEVC) avant de les mettre dans le catalogue en ligne.
//   node tools/compresser.js "<dossier de l'animé>" [--rapide] [--crf 24] [--oui]
// Les originaux ne sont JAMAIS modifiés ni supprimés : les fichiers compressés vont dans
// « Documents/AniWatch/À publier/<animé>/ » (Documents/Ednid Anime s'il existe déjà) (ou --sortie <dossier>), nommés S01E01.mp4, S01E02.mp4…
// prêts à joindre à une Release GitHub.
// --rapide : encodage par la carte graphique (AMD, NVIDIA ou Intel), ~6× plus rapide, un peu moins efficace.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const episodes = require('../src/episodes');

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const opt = (f, def) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const dir = args.find((a, i) => !a.startsWith('--') && !['--crf', '--sortie'].includes(args[i - 1]));
const CRF = +opt('--crf', 24);

function findFfmpeg() {
  const tries = [process.env.FFMPEG, 'ffmpeg'];
  const docs = path.join(os.homedir(), 'Documents', 'Ednid Factory', 'Logiciels');
  // ffmpeg livré avec Spot-On (ednid-music) ou un autre logiciel Ednid
  try {
    for (const app of fs.readdirSync(docs)) {
      tries.push(path.join(docs, app, 'resources', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'));
    }
  } catch { /* pas de launcher */ }
  for (const t of tries.filter(Boolean)) {
    const r = spawnSync(t, ['-hide_banner', '-version'], { encoding: 'utf8' });
    if (r.status === 0) return t;
  }
  return null;
}

const CPU = { name: 'libx265 (processeur)', args: ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(CRF), '-x265-params', 'log-level=error'] };
function pickEncoder(ff) {
  if (!flag('--rapide')) return CPU;
  const list = spawnSync(ff, ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout || '';
  const test = enc => spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=1280x720:d=0.2', '-c:v', enc, '-f', 'null', '-'], { encoding: 'utf8' }).status === 0;
  const q = Math.round(CRF + 2);
  if (/hevc_amf/.test(list) && test('hevc_amf')) return { name: 'hevc_amf (carte AMD)', args: ['-c:v', 'hevc_amf', '-quality', 'quality', '-rc', 'qvbr', '-qvbr_quality_level', String(q)] };
  if (/hevc_nvenc/.test(list) && test('hevc_nvenc')) return { name: 'hevc_nvenc (carte NVIDIA)', args: ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-rc', 'vbr', '-cq', String(q), '-b:v', '0'] };
  if (/hevc_qsv/.test(list) && test('hevc_qsv')) return { name: 'hevc_qsv (Intel)', args: ['-c:v', 'hevc_qsv', '-global_quality', String(q)] };
  console.log('Pas d\'encodeur graphique utilisable : encodage par le processeur.');
  return CPU;
}

function audioIsAac(ff, file) {
  const r = spawnSync(ff, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const a = /Stream #\S+: Audio: (\w+)/.exec(r.stderr || '');
  return a && a[1] === 'aac';
}
function duration(ff, file) {
  const r = spawnSync(ff, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr || '');
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0;
}
const mo = b => `${Math.round(b / 1e6)} Mo`;

function encode(ff, enc, src, dst) {
  return new Promise((resolve, reject) => {
    const total = duration(ff, src);
    const a = ['-hide_banner', '-loglevel', 'error', '-stats_period', '2', '-progress', 'pipe:1', '-y', '-i', src,
      '-map', '0:v:0', '-map', '0:a?', ...enc.args, '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p',
      ...(audioIsAac(ff, src) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k']),
      '-map_metadata', '-1', '-movflags', '+faststart', dst + '.part.mp4'];
    const p = spawn(ff, a, { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', d => {
      const m = /out_time_us=(\d+)/.exec(String(d));
      if (m && total) process.stdout.write(`\r   ${Math.min(100, (+m[1] / 1e6 / total) * 100).toFixed(1)} %   `);
    });
    p.on('close', code => {
      process.stdout.write('\r');
      if (code !== 0) { try { fs.unlinkSync(dst + '.part.mp4'); } catch { /* rien */ } return reject(new Error('ffmpeg a échoué (code ' + code + ')')); }
      fs.renameSync(dst + '.part.mp4', dst);
      resolve();
    });
  });
}

const ask = q => new Promise(r => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, a => { rl.close(); r(a.trim()); }); });

(async () => {
  if (!dir || !fs.existsSync(dir)) { console.log('Utilisation : node tools/compresser.js "<dossier de l\'animé>" [--rapide] [--crf 24] [--oui]'); process.exit(1); }
  const ff = findFfmpeg();
  if (!ff) { console.log("ffmpeg introuvable. Installe-le (winget install Gyan.FFmpeg) ou indique son chemin dans la variable FFMPEG."); process.exit(1); }
  const legacy = path.join(os.homedir(), 'Documents', 'Ednid Anime'); // ancien nom d'AniWatch
  const docsDir = fs.existsSync(legacy) ? legacy : path.join(os.homedir(), 'Documents', 'AniWatch');
  // hors du dossier des animés, pour que le logiciel ne les compte pas en double
  const outDir = path.join(opt('--sortie', path.join(docsDir, 'À publier')), path.basename(path.resolve(dir)));
  const files = fs.readdirSync(dir).filter(f => episodes.isVideo(f)).map(f => path.join(dir, f));
  if (!files.length) { console.log('Aucune vidéo dans ce dossier.'); process.exit(1); }
  // numérotation des épisodes (même règle que le logiciel)
  const bySeason = new Map();
  for (const f of files) { const s = episodes.parseEpisodeName(f).season || 1; if (!bySeason.has(s)) bySeason.set(s, []); bySeason.get(s).push(f); }
  const plan = [];
  for (const [s, list] of [...bySeason].sort((a, b) => a[0] - b[0])) {
    for (const e of episodes.orderEpisodes(list)) plan.push({ src: e.path, name: `S${String(s).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}.mp4` });
  }
  console.log(`\n${plan.length} épisode(s) dans « ${dir} »\n`);
  for (const p of plan) console.log(`  ${p.name}  ←  ${path.basename(p.src)}  (${mo(fs.statSync(p.src).size)})`);
  console.log(`\nLes fichiers compressés iront dans « ${outDir} ». Les originaux ne sont pas touchés.`);
  console.log('Vérifie les numéros ci-dessus : renomme les originaux si un épisode est mal placé.');
  if (!flag('--oui') && !/^o(ui)?$/i.test(await ask('Continuer ? (o/n) '))) process.exit(0);
  const enc = pickEncoder(ff);
  console.log(`\nEncodeur : ${enc.name}, qualité ${CRF}\n`);
  fs.mkdirSync(outDir, { recursive: true });
  let before = 0, after = 0;
  for (const p of plan) {
    const dst = path.join(outDir, p.name);
    const size = fs.statSync(p.src).size;
    if (fs.existsSync(dst)) { console.log(`${p.name} : déjà fait`); before += size; after += fs.statSync(dst).size; continue; }
    console.log(`${p.name} : ${path.basename(p.src)}`);
    const t0 = Date.now();
    try { await encode(ff, enc, p.src, dst); } catch (err) { console.log(`   ÉCHEC : ${err.message}`); continue; }
    const out = fs.statSync(dst).size;
    before += size; after += out;
    console.log(`   ${mo(size)} → ${mo(out)} (${Math.round((out / size) * 100)} %) en ${Math.round((Date.now() - t0) / 60000)} min`);
  }
  if (before) console.log(`\nTotal : ${mo(before)} → ${mo(after)} (${Math.round((after / before) * 100)} %)`);
  console.log(`\nÉtape suivante : crée une Release « ${path.basename(dir)} » dans ton dépôt de catalogue et joins-y les fichiers de « ${outDir} ».`);
})();
