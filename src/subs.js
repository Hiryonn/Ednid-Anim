// Lecture des sous-titres texte (ASS/SSA, SRT, WebVTT) → liste de répliques prêtes à afficher.
'use strict';

// Fichiers .srt souvent en Windows-1252 ou UTF-16 : on détecte.
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}

const tsToSec = (h, m, s, frac) => (+h || 0) * 3600 + (+m) * 60 + (+s) + (frac ? +('0.' + frac) : 0);

function parseSrtLike(text) {
  const cues = [];
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/);
  const re = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex(l => re.test(l));
    if (i < 0) continue;
    const m = re.exec(lines[i]);
    const t = lines.slice(i + 1).join('\n').trim();
    if (!t) continue;
    let align = null;
    const am = /\{\\an(\d)\}/.exec(t);
    if (am) align = +am[1];
    cues.push({
      start: tsToSec(m[1], m[2], m[3], m[4].padEnd(3, '0')),
      end: tsToSec(m[5], m[6], m[7], m[8].padEnd(3, '0')),
      text: t.replace(/\{\\an\d\}/g, ''),
      align,
    });
  }
  cues.sort((a, b) => a.start - b.start);
  return { kind: 'plain', cues };
}

// &HAABBGGRR ou &HBBGGRR → rgba()
function assColor(v, fallback) {
  if (v == null || v === '') return fallback;
  let s = String(v).trim().replace(/^&H/i, '').replace(/&$/, '');
  if (/^-?\d+$/.test(String(v).trim())) s = (Number(v) >>> 0).toString(16); // ancien format décimal (SSA)
  s = s.padStart(8, '0').slice(-8);
  const a = parseInt(s.slice(0, 2), 16), b = parseInt(s.slice(2, 4), 16), g = parseInt(s.slice(4, 6), 16), r = parseInt(s.slice(6, 8), 16);
  if ([a, b, g, r].some(Number.isNaN)) return fallback;
  return `rgba(${r},${g},${b},${+(1 - a / 255).toFixed(3)})`;
}

// Alignement SSA (v4) → numpad (ASS)
const ssaAlign = a => ({ 1: 1, 2: 2, 3: 3, 5: 7, 6: 8, 7: 9, 9: 4, 10: 5, 11: 6 }[a] || 2);

function parseAss(text) {
  const out = { kind: 'ass', playResX: 0, playResY: 0, wrapStyle: 0, styles: {}, cues: [] };
  let section = '';
  let styleFmt = null, eventFmt = null, isV4 = false;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) { section = sec[1].toLowerCase(); if (section === 'v4 styles') isV4 = true; continue; }
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (section === 'script info') {
      if (/^playresx$/i.test(key)) out.playResX = +val || 0;
      else if (/^playresy$/i.test(key)) out.playResY = +val || 0;
      else if (/^wrapstyle$/i.test(key)) out.wrapStyle = +val || 0;
    } else if (section.startsWith('v4')) {
      if (/^format$/i.test(key)) styleFmt = val.split(',').map(s => s.trim().toLowerCase());
      else if (/^style$/i.test(key) && styleFmt) {
        const parts = val.split(',');
        const f = {};
        styleFmt.forEach((k, i) => { f[k] = i === styleFmt.length - 1 ? parts.slice(i).join(',') : parts[i]; });
        const al = +f.alignment || 2;
        out.styles[(f.name || 'Default').trim()] = {
          font: (f.fontname || 'Arial').trim(),
          size: +f.fontsize || 48,
          color: assColor(f.primarycolour, 'rgba(255,255,255,1)'),
          outlineColor: assColor(f.outlinecolour, 'rgba(0,0,0,1)'),
          backColor: assColor(f.backcolour, 'rgba(0,0,0,0.5)'),
          bold: f.bold === '-1' || +f.bold > 0,
          italic: f.italic === '-1' || f.italic === '1',
          underline: f.underline === '-1' || f.underline === '1',
          strike: f.strikeout === '-1' || f.strikeout === '1',
          scaleX: +f.scalex || 100,
          scaleY: +f.scaley || 100,
          spacing: +f.spacing || 0,
          angle: +f.angle || 0,
          borderStyle: +f.borderstyle || 1,
          outline: f.outline != null ? +f.outline : 2,
          shadow: f.shadow != null ? +f.shadow : 0,
          align: isV4 ? ssaAlign(al) : al,
          marginL: +f.marginl || 0,
          marginR: +f.marginr || 0,
          marginV: +f.marginv || 0,
        };
      }
    } else if (section === 'events') {
      if (/^format$/i.test(key)) eventFmt = val.split(',').map(s => s.trim().toLowerCase());
      else if (/^dialogue$/i.test(key)) {
        const fmt = eventFmt || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
        const parts = val.split(',');
        const f = {};
        fmt.forEach((k, i) => { f[k] = i === fmt.length - 1 ? parts.slice(i).join(',') : (parts[i] || '').trim(); });
        const t = s => { const m = /(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d+))?/.exec(s || ''); return m ? tsToSec(m[1], m[2], m[3], m[4]) : 0; };
        const txt = f.text || '';
        if (!txt.replace(/\{[^}]*\}/g, '').trim()) continue; // ligne vide ou dessin seul
        if (/\{[^}]*\\p[1-9]/.test(txt)) continue; // dessins vectoriels : non gérés
        out.cues.push({
          start: t(f.start), end: t(f.end), layer: +f.layer || 0, style: (f.style || 'Default').replace(/^\*/, ''),
          marginL: +f.marginl || 0, marginR: +f.marginr || 0, marginV: +f.marginv || 0, effect: f.effect || '', text: txt,
        });
      }
    }
  }
  if (!out.playResX && !out.playResY) { out.playResX = 384; out.playResY = 288; }
  else if (!out.playResY) out.playResY = out.playResX === 1280 ? 1024 : Math.round(out.playResX * 3 / 4);
  else if (!out.playResX) out.playResX = out.playResY === 1024 ? 1280 : Math.round(out.playResY * 4 / 3);
  out.cues.sort((a, b) => a.start - b.start || a.layer - b.layer);
  return out;
}

function parseSubtitle(text, format) {
  const fmt = String(format || '').toLowerCase();
  if (fmt === 'ass' || fmt === 'ssa' || /^\s*\[Script Info\]/i.test(text)) return parseAss(text);
  return parseSrtLike(text.replace(/^WEBVTT[^\n]*\n/, ''));
}

module.exports = { decodeText, parseSubtitle, parseAss, parseSrtLike };
