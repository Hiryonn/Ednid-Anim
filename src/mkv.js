// Lecteur Matroska (.mkv / .webm) sans dépendance :
//  - probe()        : durée, pistes (vidéo / audio / sous-titres), chapitres
//  - extractSubs()  : sort les sous-titres texte intégrés (ASS/SSA, SRT, WebVTT)
// Lectures synchrones : à utiliser depuis un worker (voir mkv-worker.js).
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, Duration: 0x4489,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63a2,
  Language: 0x22b59c, LanguageBCP47: 0x22b59d, Name: 0x536e, FlagDefault: 0x88, FlagForced: 0x55aa, FlagEnabled: 0xb9,
  ContentEncodings: 0x6d80, ContentEncoding: 0x6240, ContentEncodingScope: 0x5032, ContentCompression: 0x5034,
  ContentCompAlgo: 0x4254, ContentCompSettings: 0x4255, ContentEncryption: 0x5035,
  Chapters: 0x1043a770, EditionEntry: 0x45b9, EditionFlagDefault: 0x45db, EditionFlagHidden: 0x45bd,
  ChapterAtom: 0xb6, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98, ChapterFlagEnabled: 0x4598,
  ChapterDisplay: 0x80, ChapString: 0x85, ChapLanguage: 0x437c,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b,
  Cues: 0x1c53bb6b, Tags: 0x1254c367, Attachments: 0x1941a469, Void: 0xec,
};
const LEVEL1 = new Set([ID.SeekHead, ID.Info, ID.Tracks, ID.Chapters, ID.Cluster, ID.Cues, ID.Tags, ID.Attachments]);

/* ------------------------------ Entiers EBML ------------------------------- */
function vlen(first) {
  for (let i = 0; i < 8; i++) if (first & (0x80 >> i)) return i + 1;
  return 0;
}
// id : on garde les bits de marquage
function readId(buf, o) {
  const len = vlen(buf[o]);
  if (!len || len > 4 || o + len > buf.length) return null;
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + buf[o + i];
  return { value: v, len };
}
// taille : on retire le bit de marquage ; tous les bits à 1 = taille inconnue
function readSize(buf, o) {
  const len = vlen(buf[o]);
  if (!len || o + len > buf.length) return null;
  let v = buf[o] & (0xff >> len);
  let allOnes = v === (0xff >> len);
  for (let i = 1; i < len; i++) {
    v = v * 256 + buf[o + i];
    if (buf[o + i] !== 0xff) allOnes = false;
  }
  return { value: v, len, unknown: allOnes };
}
const uint = b => { let v = 0; for (const x of b) v = v * 256 + x; return v; };
const float = b => (b.length === 4 ? b.readFloatBE(0) : b.length === 8 ? b.readDoubleBE(0) : 0);
const str = b => b.toString('utf8').replace(/\0+$/, '');

// Éléments enfants d'un tampon en mémoire
function* children(buf, start = 0, end = buf.length) {
  let o = start;
  while (o < end) {
    const id = readId(buf, o);
    if (!id) return;
    const sz = readSize(buf, o + id.len);
    if (!sz) return;
    const ds = o + id.len + sz.len;
    const de = sz.unknown ? end : Math.min(end, ds + sz.value);
    yield { id: id.value, data: buf.subarray(ds, de), start: ds, end: de };
    o = de;
  }
}

/* --------------------------------- Fichier --------------------------------- */
class File {
  constructor(p) {
    this.fd = fs.openSync(p, 'r');
    this.size = fs.fstatSync(this.fd).size;
    this.small = Buffer.alloc(16);
  }
  read(pos, len) {
    const b = Buffer.alloc(len);
    const n = fs.readSync(this.fd, b, 0, len, pos);
    return n === len ? b : b.subarray(0, n);
  }
  header(pos) {
    const n = fs.readSync(this.fd, this.small, 0, 16, pos);
    const b = this.small.subarray(0, n);
    const id = readId(b, 0);
    if (!id) return null;
    const sz = readSize(b, id.len);
    if (!sz) return null;
    return { id: id.value, pos, dataPos: pos + id.len + sz.len, size: sz.value, unknown: sz.unknown };
  }
  close() { try { fs.closeSync(this.fd); } catch { /* déjà fermé */ } }
}

/* ------------------------------ Lecture des infos ----------------------------- */
function parseInfo(buf, out) {
  let dur = 0;
  for (const c of children(buf)) {
    if (c.id === ID.TimecodeScale) out.timecodeScale = uint(c.data) || 1000000;
    else if (c.id === ID.Duration) dur = float(c.data);
  }
  out._rawDuration = dur;
}

function parseEncodings(buf) {
  const encs = [];
  for (const e of children(buf)) {
    if (e.id !== ID.ContentEncoding) continue;
    const enc = { scope: 1, algo: null, settings: null, encrypted: false };
    for (const c of children(e.data)) {
      if (c.id === ID.ContentEncodingScope) enc.scope = uint(c.data);
      else if (c.id === ID.ContentEncryption) enc.encrypted = true;
      else if (c.id === ID.ContentCompression) {
        enc.algo = 0;
        for (const k of children(c.data)) {
          if (k.id === ID.ContentCompAlgo) enc.algo = uint(k.data);
          else if (k.id === ID.ContentCompSettings) enc.settings = Buffer.from(k.data);
        }
      }
    }
    encs.push(enc);
  }
  return encs;
}

function decode(data, encs, scopeBit) {
  let d = data;
  for (const e of encs || []) {
    if (!(e.scope & scopeBit)) continue;
    if (e.encrypted) return null;
    if (e.algo === 0) { try { d = zlib.inflateSync(d); } catch { return null; } }
    else if (e.algo === 3 && e.settings) d = Buffer.concat([e.settings, d]);
    else if (e.algo != null) return null; // bzlib / lzo : pas géré
  }
  return d;
}

const TYPES = { 1: 'video', 2: 'audio', 17: 'subtitle' };
function parseTracks(buf, out) {
  out.tracks = [];
  for (const t of children(buf)) {
    if (t.id !== ID.TrackEntry) continue;
    const tr = { num: 0, type: 'other', codec: '', lang: 'und', name: '', default: true, forced: false, enabled: true };
    let priv = null;
    for (const c of children(t.data)) {
      switch (c.id) {
        case ID.TrackNumber: tr.num = uint(c.data); break;
        case ID.TrackType: tr.type = TYPES[uint(c.data)] || 'other'; break;
        case ID.CodecID: tr.codec = str(c.data); break;
        case ID.CodecPrivate: priv = Buffer.from(c.data); break;
        case ID.Language: if (tr.lang === 'und' || !tr._bcp) tr.lang = str(c.data); break;
        case ID.LanguageBCP47: tr.lang = str(c.data); tr._bcp = true; break;
        case ID.Name: tr.name = str(c.data); break;
        case ID.FlagDefault: tr.default = !!uint(c.data); break;
        case ID.FlagForced: tr.forced = !!uint(c.data); break;
        case ID.FlagEnabled: tr.enabled = !!uint(c.data); break;
        case ID.ContentEncodings: tr.encodings = parseEncodings(c.data); break;
        default: break;
      }
    }
    delete tr._bcp;
    if (tr.type === 'subtitle' && priv) {
      const d = decode(priv, tr.encodings, 2);
      tr.codecPrivate = d ? d.toString('utf8') : '';
    }
    out.tracks.push(tr);
  }
}

function parseChapters(buf, out) {
  const editions = [];
  for (const ed of children(buf)) {
    if (ed.id !== ID.EditionEntry) continue;
    const e = { default: false, hidden: false, chapters: [] };
    const atom = (data, list) => {
      const ch = { start: 0, end: null, title: '', hidden: false, enabled: true };
      const titles = [];
      for (const c of children(data)) {
        if (c.id === ID.ChapterTimeStart) ch.start = uint(c.data) / 1e9;
        else if (c.id === ID.ChapterTimeEnd) ch.end = uint(c.data) / 1e9;
        else if (c.id === ID.ChapterFlagHidden) ch.hidden = !!uint(c.data);
        else if (c.id === ID.ChapterFlagEnabled) ch.enabled = !!uint(c.data);
        else if (c.id === ID.ChapterDisplay) {
          let s = '', l = 'eng';
          for (const d of children(c.data)) { if (d.id === ID.ChapString) s = str(d.data); else if (d.id === ID.ChapLanguage) l = str(d.data); }
          titles.push({ s, l });
        } else if (c.id === ID.ChapterAtom) atom(c.data, list); // sous-chapitres : aplatis
      }
      const pick = titles.find(t => /^(fre|fra|fr)/.test(t.l)) || titles[0];
      ch.title = pick ? pick.s : '';
      if (!ch.hidden && ch.enabled) list.push(ch);
    };
    for (const c of children(ed.data)) {
      if (c.id === ID.EditionFlagDefault) e.default = !!uint(c.data);
      else if (c.id === ID.EditionFlagHidden) e.hidden = !!uint(c.data);
      else if (c.id === ID.ChapterAtom) atom(c.data, e.chapters);
    }
    editions.push(e);
  }
  const ed = editions.find(e => e.default && !e.hidden) || editions.find(e => !e.hidden) || editions[0];
  out.chapters = ed ? ed.chapters.sort((a, b) => a.start - b.start) : [];
}

function parseSeekHead(buf) {
  const seeks = [];
  for (const s of children(buf)) {
    if (s.id !== ID.Seek) continue;
    let id = 0, pos = 0;
    for (const c of children(s.data)) {
      if (c.id === ID.SeekID) id = uint(c.data);
      else if (c.id === ID.SeekPosition) pos = uint(c.data);
    }
    seeks.push({ id, pos });
  }
  return seeks;
}

const MAX_META = 32 * 1024 * 1024;

function openSegment(f) {
  const h = f.header(0);
  if (!h || h.id !== ID.EBML) throw new Error("ce n'est pas un fichier Matroska");
  const seg = f.header(h.dataPos + h.size);
  if (!seg || seg.id !== ID.Segment) throw new Error('segment Matroska introuvable');
  seg.end = seg.unknown ? f.size : Math.min(f.size, seg.dataPos + seg.size);
  return seg;
}

function readMetaElement(f, h, out, seen) {
  if (![ID.Info, ID.Tracks, ID.Chapters, ID.SeekHead].includes(h.id)) return;
  const key = h.id === ID.SeekHead ? 'sh' + h.pos : h.id;
  if (seen.has(key) || h.unknown || h.size > MAX_META) return;
  const buf = f.read(h.dataPos, h.size);
  if (h.id === ID.Info) parseInfo(buf, out);
  else if (h.id === ID.Tracks) parseTracks(buf, out);
  else if (h.id === ID.Chapters) parseChapters(buf, out);
  else if (h.id === ID.SeekHead) out._seeks.push(...parseSeekHead(buf));
  seen.add(key);
}

function probeOpen(f) {
  const seg = openSegment(f);
  const out = { timecodeScale: 1000000, tracks: [], chapters: [], duration: 0, _seeks: [], firstCluster: null, segment: seg };
  const seen = new Set();
  let pos = seg.dataPos;
  while (pos < seg.end) {
    const h = f.header(pos);
    if (!h) break;
    if (h.id === ID.Cluster) { out.firstCluster = pos; break; }
    readMetaElement(f, h, out, seen);
    if (h.unknown) break;
    pos = h.dataPos + h.size;
  }
  // éléments rangés après les clusters (chapitres en fin de fichier…) : on suit la SeekHead
  for (const s of out._seeks) {
    if (seen.has(s.id) || ![ID.Info, ID.Tracks, ID.Chapters, ID.SeekHead].includes(s.id)) continue;
    const h = f.header(seg.dataPos + s.pos);
    if (h && h.id === s.id) readMetaElement(f, h, out, seen); // une SeekHead secondaire ajoute ses entrées à la liste parcourue
  }
  out.duration = (out._rawDuration || 0) * out.timecodeScale / 1e9;
  delete out._rawDuration;
  delete out._seeks;
  return out;
}

function probe(file) {
  const f = new File(file);
  try {
    const info = probeOpen(f);
    delete info.segment;
    delete info.firstCluster;
    for (const t of info.tracks) delete t.encodings;
    return info;
  } finally { f.close(); }
}

/* --------------------------- Extraction des sous-titres ------------------------- */
const TEXT_CODECS = /^(?:S_TEXT\/(?:ASS|SSA|UTF8|WEBVTT)|S_ASS|S_SSA)$/;

function parseBlock(data) {
  const tn = readSize(data, 0);
  if (!tn) return null;
  const rel = data.readInt16BE(tn.len);
  const flags = data[tn.len + 2];
  if (flags & 0x06) return null; // laçage : jamais utilisé pour du texte
  return { track: tn.value, rel, payload: data.subarray(tn.len + 3) };
}

function extractSubs(file, onProgress) {
  const f = new File(file);
  try {
    const info = probeOpen(f);
    const wanted = new Map();
    for (const t of info.tracks) {
      if (t.type === 'subtitle' && TEXT_CODECS.test(t.codec)) wanted.set(t.num, { track: t, events: [] });
    }
    const result = { duration: info.duration, chapters: info.chapters, tracks: [] };
    if (!wanted.size || info.firstCluster == null) return finishSubs(result, wanted, info);
    const scale = info.timecodeScale / 1e9;
    const seg = info.segment;
    let pos = info.firstCluster;
    let lastReport = 0;
    const peek = Buffer.alloc(12);
    const peekTrack = p => {
      const n = fs.readSync(f.fd, peek, 0, 12, p);
      const s = readSize(peek.subarray(0, n), 0);
      return s ? s.value : -1;
    };
    const push = (blk, clusterTc, durTicks) => {
      const w = wanted.get(blk.track);
      if (!w) return;
      const data = decode(blk.payload, w.track.encodings, 1);
      if (!data) return;
      const start = (clusterTc + blk.rel) * scale;
      w.events.push({ start, end: durTicks != null ? start + durTicks * scale : null, data: data.toString('utf8') });
    };

    while (pos < seg.end) {
      const h = f.header(pos);
      if (!h) break;
      if (h.id !== ID.Cluster) {
        if (h.unknown) break;
        pos = h.dataPos + h.size;
        continue;
      }
      const cend = h.unknown ? seg.end : Math.min(seg.end, h.dataPos + h.size);
      let cpos = h.dataPos;
      let tc = 0;
      while (cpos < cend) {
        const c = f.header(cpos);
        if (!c) { cpos = cend; break; }
        if (h.unknown && LEVEL1.has(c.id)) break; // cluster de taille inconnue terminé
        const next = c.dataPos + c.size;
        if (c.id === ID.Timecode) tc = uint(f.read(c.dataPos, c.size));
        else if (c.id === ID.SimpleBlock) {
          if (wanted.has(peekTrack(c.dataPos))) { const b = parseBlock(f.read(c.dataPos, c.size)); if (b) push(b, tc, null); }
        } else if (c.id === ID.BlockGroup) {
          // le premier enfant est presque toujours le Block
          const b0 = f.header(c.dataPos);
          const interesting = b0 && b0.id === ID.Block ? wanted.has(peekTrack(b0.dataPos)) : true;
          if (interesting && c.size < 4 * 1024 * 1024) {
            const g = f.read(c.dataPos, c.size);
            let blk = null, dur = null;
            for (const k of children(g)) {
              if (k.id === ID.Block) blk = parseBlock(k.data);
              else if (k.id === ID.BlockDuration) dur = uint(k.data);
            }
            if (blk) push(blk, tc, dur);
          }
        }
        if (c.unknown) { cpos = cend; break; }
        cpos = next;
      }
      pos = h.unknown ? cpos : cend;
      if (onProgress && pos - lastReport > 64 * 1024 * 1024) { lastReport = pos; onProgress(pos / f.size); }
    }
    return finishSubs(result, wanted, info);
  } finally { f.close(); }
}

const assTime = s => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sec = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
const srtTime = s => {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

// Remet chaque piste sous forme de fichier texte classique (.ass ou .srt)
function finishSubs(result, wanted, info) {
  for (const [num, w] of wanted) {
    const t = w.track;
    const ev = w.events.sort((a, b) => a.start - b.start);
    for (let i = 0; i < ev.length; i++) if (ev[i].end == null) ev[i].end = Math.min(ev[i].start + 5, ev[i + 1] ? ev[i + 1].start : ev[i].start + 5);
    let text, format;
    if (/ASS|SSA/.test(t.codec)) {
      format = 'ass';
      let header = t.codecPrivate || '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';
      if (!/\[Events\]/i.test(header)) header += '\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';
      const lines = ev.map(e => {
        // bloc MKV : ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
        const parts = e.data.split(',');
        const order = parseInt(parts[0], 10) || 0;
        const rest = parts.slice(1).join(',');
        const fields = rest.split(',');
        const layer = fields.shift();
        return { order, line: `Dialogue: ${layer},${assTime(e.start)},${assTime(e.end)},${fields.join(',')}` };
      });
      lines.sort((a, b) => a.order - b.order);
      text = header.replace(/\s+$/, '') + '\n' + lines.map(l => l.line).join('\n') + '\n';
    } else if (/WEBVTT/.test(t.codec)) {
      format = 'vtt';
      text = 'WEBVTT\n\n' + ev.map(e => `${srtTime(e.start).replace(',', '.')} --> ${srtTime(e.end).replace(',', '.')}\n${e.data}`).join('\n\n') + '\n';
    } else {
      format = 'srt';
      text = ev.map((e, i) => `${i + 1}\n${srtTime(e.start)} --> ${srtTime(e.end)}\n${e.data}`).join('\n\n') + '\n';
    }
    result.tracks.push({ num, codec: t.codec, lang: t.lang, name: t.name, default: t.default, forced: t.forced, format, text, count: ev.length });
  }
  return result;
}

module.exports = { probe, extractSubs, TEXT_CODECS };
