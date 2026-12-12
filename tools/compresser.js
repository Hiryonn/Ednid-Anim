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
const hms = s => `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')}`;

// Les vidéos téléchargées en streaming (HLS) sont souvent des flux MPEG-TS renommés en .mp4.
// Leur durée affichée est fausse, et quand le téléchargeur a réessayé des morceaux, ceux-ci
// sont collés plusieurs fois à la suite (l'épisode dure alors 3× plus longtemps et se répète
// par blocs de 10 s). On repère les paquets vidéo identiques déjà vus pour ne garder qu'une
// copie de chaque morceau.
function isMpegTs(ff, file) {
  const r = spawnSync(ff, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  return /Input #0, mpegts/.test(r.stderr || '');
}
function findRepeats(ff, file) {
  return new Promise((resolve, reject) => {
    const p = spawn(ff, ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const rl = readline.createInterface({ input: p.stdout });
    let tb = 1 / 90000, last = null, end = 0;
    const seen = new Set(), runs = [];
    rl.on('line', l => {
      if (l.startsWith('#')) { const m = /^#tb 0: (\d+)\/(\d+)/.exec(l); if (m) tb = +m[1] / +m[2]; return; }
      const f = l.split(',').map(s => s.trim());
      if (f.length < 6) return;
      const t = +f[2] * tb, key = f[4] + f[5];
      const isNew = !seen.has(key); seen.add(key);
      end = Math.max(end, t + +f[3] * tb);
      if (!last || last.isNew !== isNew) { last = { isNew, start: t, n: 0 }; runs.push(last); }
      last.n++;
    });
    p.on('error', reject);
    p.on('close', () => {
      // un bloc répété = au moins 2 s de paquets identiques à des paquets déjà vus
      const MIN = 48;
      const keep = [];
      let from = 0;
      runs.forEach((r, i) => {
        if (r.isNew || r.n < MIN) return;
        if (r.start > from) keep.push([from, r.start]);
        from = runs[i + 1] ? runs[i + 1].start : end;
      });
      if (from < end) keep.push([from, end]);
      const unique = keep.reduce((s, [a, b]) => s + b - a, 0);
      resolve({ keep, unique, total: end });
    });
  });
}
// Graphe de filtres qui garde les intervalles « keep » et recolle les timestamps.
function dedupFilter(keep, hasAudio) {
  const n = x => x.toFixed(4);
  const sel = keep.map(([a, b]) => `gte(t,${n(a)})*lt(t,${n(b)})`).join('+');
  // décalage à retirer : somme des trous avant l'intervalle courant
  let removed = 0, prev = 0;
  const steps = keep.map(([a, b], i) => {
    removed += a - (i ? keep[i - 1][1] : 0);
    const term = i === 0 ? n(removed) : `gte(T,${n(a)})*${n(removed - prev)}`;
    prev = removed;
    return term;
  });
  const off = steps.join('+');
  let g = `[0:v:0]select='${sel}',setpts='PTS-(${off})/TB'[v]`;
  if (hasAudio) g += `;\n[0:a:0]aselect='${sel}',asetpts='PTS-(${off})/TB',aresample=async=1:min_hard_comp=0.01:first_pts=0[a]`;
  return g;
}

function encode(ff, enc, src, dst, fix) {
  return new Promise((resolve, reject) => {
    const total = fix ? fix.unique : duration(ff, src);
    const hasAudio = /Stream #\S+: Audio/.test(spawnSync(ff, ['-hide_banner', '-i', src], { encoding: 'utf8' }).stderr || '');
    let maps, audio;
    if (fix && fix.cut) {
      const script = dst + '.filtres.txt';
      fs.writeFileSync(script, dedupFilter(fix.keep, hasAudio));
      maps = ['-filter_complex_script', script, '-map', '[v]', ...(hasAudio ? ['-map', '[a]'] : [])];
      audio = ['-c:a', 'aac', '-b:a', '160k'];
    } else {
      maps = ['-map', '0:v:0', '-map', '0:a?'];
      audio = audioIsAac(ff, src) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k'];
    }
    const a = ['-hide_banner', '-loglevel', 'error', '-stats_period', '2', '-progress', 'pipe:1', '-y', '-i', src,
      ...maps, ...enc.args, '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', ...audio,
      '-map_metadata', '-1', '-movflags', '+faststart', dst + '.part.mp4'];
    const p = spawn(ff, a, { stdio: ['ignore', 'pipe', 'inherit'] });
    p.stdout.on('data', d => {
      const m = /out_time_us=(\d+)/.exec(String(d));
      if (m && total) process.stdout.write(`\r   ${Math.min(100, (+m[1] / 1e6 / total) * 100).toFixed(1)} %   `);
    });
    p.on('close', code => {
      process.stdout.write('\r');
      try { fs.unlinkSync(dst + '.filtres.txt'); } catch { /* rien */ }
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
  for (const f of files) { const s = episodes.seasonNum(f); /* S00Exx (OAV) garde son 0 */ if (!bySeason.has(s)) bySeason.set(s, []); bySeason.get(s).push(f); }
  const plan = [];
  for (const [s, list] of [...bySeason].sort((a, b) => a[0] - b[0])) {
    for (const e of episodes.orderEpisodes(list)) plan.push({ src: e.path, name: s === episodes.FILMS ? `M${String(e.episode).padStart(2, '0')}.mp4` : `S${String(s).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}.mp4` });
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
    let fix = null;
    if (isMpegTs(ff, p.src)) {
      process.stdout.write('   Flux de streaming (MPEG-TS) : recherche des morceaux en double…');
      try {
        fix = await findRepeats(ff, p.src);
        fix.cut = fix.unique < fix.total - 1;
        process.stdout.write('\r' + ' '.repeat(80) + '\r');
        if (fix.cut) console.log(`   Morceaux répétés retirés : ${hms(fix.total)} → ${hms(fix.unique)}`);
      } catch { fix = null; process.stdout.write('\n'); }
    }
    try { await encode(ff, enc, p.src, dst, fix); } catch (err) { console.log(`   ÉCHEC : ${err.message}`); continue; }
    const out = fs.statSync(dst).size;
    before += size; after += out;
    console.log(`   ${mo(size)} → ${mo(out)} (${Math.round((out / size) * 100)} %) en ${Math.round((Date.now() - t0) / 60000)} min`);
  }
  if (before) console.log(`\nTotal : ${mo(before)} → ${mo(after)} (${Math.round((after / before) * 100)} %)`);
  console.log(`\nÉtape suivante : crée une Release « ${path.basename(dir)} » dans ton dépôt de catalogue et joins-y les fichiers de « ${outDir} ».`);
})();
