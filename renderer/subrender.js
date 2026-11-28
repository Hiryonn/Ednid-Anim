'use strict';
// Affichage des sous-titres par-dessus la vidéo.
//  - SRT / WebVTT : texte centré en bas, italique / gras / couleurs simples
//  - ASS / SSA    : styles (police, taille, couleurs, contour, ombre, alignement, marges),
//                   balises courantes (\i \b \u \s \fs \fn \c \1c \3c \4c \alpha \an \pos \move \fad \bord \shad \frz \r)
//    Les effets avancés (dessins, karaoké animé, \t, \clip) sont ignorés.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => String(s).replace(/[&<>"]/g, c => ESC[c]);

function rgbaObj(css) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(css || '');
  return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] } : { r: 255, g: 255, b: 255, a: 1 };
}
const cssOf = c => `rgba(${c.r},${c.g},${c.b},${c.a})`;
// &HBBGGRR& → {r,g,b}
function overrideColor(v) {
  const s = String(v || '').replace(/&H/i, '').replace(/&/g, '').padStart(6, '0').slice(-6);
  const b = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), r = parseInt(s.slice(4, 6), 16);
  return [r, g, b].some(Number.isNaN) ? null : { r, g, b };
}
const overrideAlpha = v => { const n = parseInt(String(v || '').replace(/&H/i, '').replace(/&/g, ''), 16); return Number.isNaN(n) ? null : 1 - n / 255; };
const legacyAlign = a => ({ 1: 1, 2: 2, 3: 3, 5: 7, 6: 8, 7: 9, 9: 4, 10: 5, 11: 6 }[a] || 2);

const DEFAULT_STYLE = {
  font: 'Arial', size: 48, color: 'rgba(255,255,255,1)', outlineColor: 'rgba(0,0,0,1)', backColor: 'rgba(0,0,0,0.5)',
  bold: false, italic: false, underline: false, strike: false, borderStyle: 1, outline: 2, shadow: 1, align: 2,
  marginL: 20, marginR: 20, marginV: 20, angle: 0,
};

function baseState(st) {
  return {
    font: st.font, size: st.size, bold: st.bold, italic: st.italic, underline: st.underline, strike: st.strike,
    color: rgbaObj(st.color), outlineColor: rgbaObj(st.outlineColor), backColor: rgbaObj(st.backColor),
    outline: st.outline, shadow: st.shadow, angle: st.angle || 0, borderStyle: st.borderStyle,
  };
}

// Découpe une réplique ASS en morceaux de texte stylés + options de placement.
function parseAssLine(text, style, styles) {
  const out = { an: null, pos: null, move: null, fad: null, segs: [] };
  let st = baseState(style);
  const re = /\{([^}]*)\}/g;
  let last = 0, m;
  const pushText = t => {
    if (!t) return;
    const s = t.replace(/\\N/g, '\n').replace(/\\n/g, ' ').replace(/\\h/g, ' ');
    out.segs.push({ text: s, st: { ...st, color: { ...st.color }, outlineColor: { ...st.outlineColor }, backColor: { ...st.backColor } } });
  };
  while ((m = re.exec(text))) {
    pushText(text.slice(last, m.index));
    last = re.lastIndex;
    const block = m[1].replace(/\\t\([^)]*\)/g, ''); // animations : ignorées
    for (const raw of block.split('\\').slice(1)) {
      const tag = raw.trim();
      let x;
      if ((x = /^an([1-9])/.exec(tag))) { if (out.an == null) out.an = +x[1]; }
      else if ((x = /^a(\d+)/.exec(tag))) { if (out.an == null) out.an = legacyAlign(+x[1]); }
      else if ((x = /^pos\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(tag))) { if (!out.pos) out.pos = { x: +x[1], y: +x[2] }; }
      else if ((x = /^move\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*(?:,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*)?\)/.exec(tag))) {
        if (!out.move) out.move = { x1: +x[1], y1: +x[2], x2: +x[3], y2: +x[4], t1: x[5] != null ? +x[5] : null, t2: x[6] != null ? +x[6] : null };
      }
      else if ((x = /^fade?\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(tag))) out.fad = { in: +x[1] / 1000, out: +x[2] / 1000 };
      else if ((x = /^fs(\d+(?:\.\d+)?)$/.exec(tag))) st.size = +x[1];
      else if (/^fsc|^fsp|^fax|^fay|^frx|^fry|^blur|^be|^clip|^iclip|^org|^q\d|^k|^K|^ko|^kf|^p\d|^pbo|^fe/.test(tag)) { /* ignoré */ }
      else if ((x = /^fn(.+)$/.exec(tag))) st.font = x[1].trim();
      else if ((x = /^(?:frz?)([-\d.]+)$/.exec(tag))) st.angle = +x[1];
      else if ((x = /^b(\d+)$/.exec(tag))) st.bold = +x[1] === 1 || +x[1] >= 600;
      else if ((x = /^i([01])$/.exec(tag))) st.italic = x[1] === '1';
      else if ((x = /^u([01])$/.exec(tag))) st.underline = x[1] === '1';
      else if ((x = /^s([01])$/.exec(tag))) st.strike = x[1] === '1';
      else if ((x = /^bord([\d.]+)$/.exec(tag))) st.outline = +x[1];
      else if ((x = /^shad([\d.]+)$/.exec(tag))) st.shadow = +x[1];
      else if ((x = /^(1?c|3c|4c)(&H[0-9a-f]+&?)$/i.exec(tag))) {
        const c = overrideColor(x[2]);
        if (c) { const key = x[1].toLowerCase() === '3c' ? 'outlineColor' : x[1].toLowerCase() === '4c' ? 'backColor' : 'color'; st[key] = { ...st[key], ...c }; }
      }
      else if ((x = /^alpha(&H[0-9a-f]+&?)$/i.exec(tag))) { const a = overrideAlpha(x[1]); if (a != null) { st.color.a = a; st.outlineColor.a = a; st.backColor.a = Math.min(st.backColor.a, a); } }
      else if ((x = /^([134])a(&H[0-9a-f]+&?)$/i.exec(tag))) { const a = overrideAlpha(x[2]); if (a != null) st[x[1] === '3' ? 'outlineColor' : x[1] === '4' ? 'backColor' : 'color'].a = a; }
      else if ((x = /^r(.*)$/.exec(tag))) st = baseState((x[1] && styles[x[1]]) || style);
    }
  }
  pushText(text.slice(last));
  return out;
}

function plainToHtml(text) {
  let h = esc(text);
  h = h.replace(/&lt;(\/?)(i|b|u|s)&gt;/gi, '<$1$2>');
  h = h.replace(/&lt;font\s+color=(?:&quot;)?(#[0-9a-f]{3,8}|[a-z]+)(?:&quot;)?\s*&gt;/gi, (_, c) => `<span style="color:${c}">`).replace(/&lt;\/font&gt;/gi, '</span>');
  h = h.replace(/&lt;[^&]*?&gt;/g, ''); // autres balises
  h = h.replace(/\{\\[^}]*\}/g, '');
  return h;
}

class SubRenderer {
  constructor(layer, video) {
    this.layer = layer;
    this.video = video;
    this.track = null;
    this.opts = { size: 1, bg: false };
    this.key = '';
    this.box = { x: 0, y: 0, w: 0, h: 0 };
    this.parsed = new Map();
    this.delay = 0;
  }
  set(track) {
    this.track = track;
    this.parsed.clear();
    this.key = '';
    this.layer.innerHTML = '';
  }
  setOptions(o) { Object.assign(this.opts, o); this.key = ''; }
  layout() {
    const v = this.video;
    const cw = v.clientWidth, ch = v.clientHeight;
    const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
    const k = Math.min(cw / vw, ch / vh);
    const w = vw * k, h = vh * k;
    const b = { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
    if (b.w !== this.box.w || b.h !== this.box.h || b.x !== this.box.x) {
      this.box = b;
      Object.assign(this.layer.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
      // place pour la barre de contrôle quand elle est affichée
      this.layer.style.setProperty('--sub-lift', Math.max(0, 115 - (ch - (b.y + b.h))) + 'px');
      this.key = '';
    }
  }
  clear() { this.layer.innerHTML = ''; this.key = ''; }

  tick(time) {
    const tr = this.track;
    if (!tr || !tr.cues.length) { if (this.layer.firstChild) this.clear(); return; }
    const t = time + this.delay;
    const active = [];
    let animated = false;
    for (let i = 0; i < tr.cues.length; i++) {
      const c = tr.cues[i];
      if (c.start > t) break;
      if (c.end > t) {
        active.push(i);
        if (tr.kind === 'ass') { const p = this.parse(i); if (p.fad || p.move) animated = true; }
      }
    }
    const key = active.join(',');
    if (key === this.key && !animated) return;
    this.key = key;
    if (!active.length) { this.layer.innerHTML = ''; return; }
    if (tr.kind === 'ass') this.renderAss(active, t);
    else this.renderPlain(active);
  }

  parse(i) {
    let p = this.parsed.get(i);
    if (!p) {
      const c = this.track.cues[i];
      const st = this.track.styles[c.style] || this.track.styles.Default || DEFAULT_STYLE;
      p = parseAssLine(c.text, st, this.track.styles);
      p.style = st;
      this.parsed.set(i, p);
    }
    return p;
  }

  renderPlain(active) {
    const fs = this.box.h * 0.055 * this.opts.size;
    const bottom = [], top = [];
    for (const i of active) {
      const c = this.track.cues[i];
      (c.align && c.align >= 7 ? top : bottom).push(`<div><span class="sub-plain${this.opts.bg ? ' bg' : ''}">${plainToHtml(c.text)}</span></div>`);
    }
    const zone = (list, pos) => list.length ? `<div class="sub-zone" style="left:5%;right:5%;${pos}:${(this.box.h * 0.06).toFixed(1)}px;align-items:center;text-align:center;font-size:${fs.toFixed(1)}px">${list.join('')}</div>` : '';
    this.layer.innerHTML = zone(bottom, 'bottom') + zone(top, 'top');
  }

  segHtml(seg, scale, sizeMul, positioned) {
    const s = seg.st;
    const size = s.size * scale * 0.87 * sizeMul;
    const ow = Math.max(0, s.outline) * scale;
    const sh = Math.max(0, s.shadow) * scale;
    const css = [
      `font-family:'${s.font.replace(/['";<>&\\]/g, '')}','Segoe UI',Arial,sans-serif`,
      `font-size:${size.toFixed(2)}px`,
      `color:${cssOf(s.color)}`,
      s.bold ? 'font-weight:700' : 'font-weight:400',
      s.italic ? 'font-style:italic' : '',
      s.underline || s.strike ? `text-decoration:${[s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ')}` : '',
    ];
    if (this.opts.bg && !positioned) {
      // fond noir demandé : pas de contour
    } else if (s.borderStyle === 3) {
      css.push(`background:${cssOf(s.outlineColor)}`, `padding:0 ${(ow || 2).toFixed(1)}px`, 'box-decoration-break:clone', '-webkit-box-decoration-break:clone');
    } else {
      if (ow > 0) css.push(`-webkit-text-stroke:${(ow * 2).toFixed(2)}px ${cssOf(s.outlineColor)}`);
      if (sh > 0) css.push(`text-shadow:${sh.toFixed(1)}px ${sh.toFixed(1)}px 0 ${cssOf(s.backColor)}`);
    }
    return `<span style="${css.filter(Boolean).join(';')}">${esc(seg.text)}</span>`;
  }

  renderAss(active, t) {
    const tr = this.track;
    const sy = this.box.h / tr.playResY;
    const sx = this.box.w / tr.playResX;
    const zones = new Map();
    const abs = [];
    const list = active.map(i => ({ i, c: tr.cues[i], p: this.parse(i) })).sort((a, b) => a.c.layer - b.c.layer || a.c.start - b.c.start);
    for (const { c, p } of list) {
      const st = p.style;
      const an = p.an || st.align || 2;
      const h = an % 3 === 1 ? 'left' : an % 3 === 2 ? 'center' : 'right';
      const v = an >= 7 ? 'top' : an >= 4 ? 'middle' : 'bottom';
      let opacity = 1;
      if (p.fad) {
        const dt = t - c.start, rem = c.end - t;
        if (p.fad.in && dt < p.fad.in) opacity = Math.max(0, dt / p.fad.in);
        else if (p.fad.out && rem < p.fad.out) opacity = Math.max(0, rem / p.fad.out);
      }
      const positioned = p.pos || p.move;
      const sizeMul = positioned ? 1 : this.opts.size;
      const html = p.segs.map(s => this.segHtml(s, sy, sizeMul, !!positioned)).join('');
      if (!html) continue;
      const rot = p.segs[0] && p.segs[0].st.angle ? ` rotate(${-p.segs[0].st.angle}deg)` : '';
      if (positioned) {
        let x, y;
        if (p.move) {
          const dur = (c.end - c.start) * 1000;
          const t1 = p.move.t1 != null ? p.move.t1 : 0, t2 = p.move.t2 != null && p.move.t2 > t1 ? p.move.t2 : dur;
          const ms = (t - c.start) * 1000;
          const k = ms <= t1 ? 0 : ms >= t2 ? 1 : (ms - t1) / Math.max(1, t2 - t1);
          x = p.move.x1 + (p.move.x2 - p.move.x1) * k;
          y = p.move.y1 + (p.move.y2 - p.move.y1) * k;
        } else { x = p.pos.x; y = p.pos.y; }
        const tx = h === 'left' ? '0' : h === 'center' ? '-50%' : '-100%';
        const ty = v === 'top' ? '0' : v === 'middle' ? '-50%' : '-100%';
        abs.push(`<div class="sub-abs" style="left:${(x * sx).toFixed(1)}px;top:${(y * sy).toFixed(1)}px;transform:translate(${tx},${ty})${rot};transform-origin:${h} ${v === 'middle' ? 'center' : v};text-align:${h};opacity:${opacity}">${html}</div>`);
        continue;
      }
      const mL = (c.marginL || st.marginL || 0) * sx, mR = (c.marginR || st.marginR || 0) * sx, mV = (c.marginV || st.marginV || 0) * sy;
      const zk = `${an}|${mL.toFixed(0)}|${mR.toFixed(0)}|${mV.toFixed(0)}`;
      if (!zones.has(zk)) zones.set(zk, { an, h, v, mL, mR, mV, items: [] });
      zones.get(zk).items.push(`<div class="sub-line${this.opts.bg ? ' bg' : ''}" style="text-align:${h};opacity:${opacity}${rot ? `;transform:${rot}` : ''}">${html}</div>`);
    }
    let out = '';
    for (const z of zones.values()) {
      const align = z.h === 'left' ? 'flex-start' : z.h === 'center' ? 'center' : 'flex-end';
      let pos;
      if (z.v === 'top') pos = `top:${z.mV.toFixed(1)}px;flex-direction:column`;
      else if (z.v === 'middle') pos = 'top:0;bottom:0;justify-content:center;flex-direction:column';
      else pos = `bottom:${z.mV.toFixed(1)}px;flex-direction:column-reverse`;
      // en bas, la première réplique reste en bas et les suivantes s'empilent au-dessus
      const items = z.items;
      out += `<div class="sub-zone" style="left:${z.mL.toFixed(1)}px;right:${z.mR.toFixed(1)}px;${pos};align-items:${align}">${items.join('')}</div>`;
    }
    this.layer.innerHTML = out + abs.join('');
  }
}
