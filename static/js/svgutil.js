/* MuSheefacT — SVG helpers, text measurement, SVG→canvas rasterizer */
(function (global) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  // font stacks; the first family comes from config.render.fonts (setFonts), the rest are system fallbacks
  let FONT_SANS = "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans CJK TC', sans-serif";
  let FONT_SERIF = "'Noto Serif TC', 'Times New Roman', 'Noto Serif CJK TC', serif";
  let FONT_CHORD = "'Times New Roman', 'Noto Serif TC', 'Noto Serif CJK TC', serif";
  const q = f => "'" + String(f).replace(/'/g, '') + "'";
  /** fonts: {sans, serif} from config.render.fonts */
  function setFonts(fonts) {
    if (!fonts) return;
    if (fonts.sans) FONT_SANS = q(fonts.sans) + ", 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans CJK TC', sans-serif";
    if (fonts.serif) { FONT_SERIF = q(fonts.serif) + ", 'Times New Roman', 'Noto Serif CJK TC', serif"; FONT_CHORD = "'Times New Roman', " + q(fonts.serif) + ", 'Noto Serif CJK TC', serif"; }
    Object.assign(api, { FONT_SANS, FONT_SERIF, FONT_CHORD });
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.setProperty('--font-sans', FONT_SANS);
      document.documentElement.style.setProperty('--font-serif', FONT_SERIF);
    }
    _mc = null;
  }

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function text(parent, x, y, str, o) {
    o = o || {};
    const t = el('text', {
      x, y,
      'font-family': o.family || api.FONT_SANS,
      'font-size': o.size || 13,
      'font-weight': o.weight || 'normal',
      'font-style': o.italic ? 'italic' : 'normal',
      'text-anchor': o.anchor || 'start',
      fill: o.fill || '#111',
      'xml:space': 'preserve',
      'dominant-baseline': o.baseline || null,
      opacity: o.opacity || null,
      class: o.cls || null,
    }, parent);
    t.textContent = str;
    return t;
  }
  function line(parent, x1, y1, x2, y2, o) {
    o = o || {};
    return el('line', { x1, y1, x2, y2, stroke: o.stroke || '#111', 'stroke-width': o.width || 1, 'stroke-linecap': o.cap || null, 'stroke-dasharray': o.dash || null }, parent);
  }
  function rect(parent, x, y, w, h, o) {
    o = o || {};
    return el('rect', { x, y, width: w, height: h, fill: o.fill || 'none', stroke: o.stroke || null, 'stroke-width': o.width || null, rx: o.rx || null }, parent);
  }
  function circle(parent, cx, cy, r, o) {
    o = o || {};
    return el('circle', { cx, cy, r, fill: o.fill || '#111', stroke: o.stroke || null, 'stroke-width': o.width || null }, parent);
  }
  function path(parent, d, o) {
    o = o || {};
    return el('path', { d, fill: o.fill || 'none', stroke: o.stroke || '#111', 'stroke-width': o.width || 1, 'stroke-linecap': o.cap || null }, parent);
  }
  function group(parent, attrs) { return el('g', attrs || {}, parent); }

  // text measurement via canvas
  let _mc = null;
  function measure(str, size, family, weight) {
    if (!_mc) _mc = document.createElement('canvas').getContext('2d');
    _mc.font = `${weight || 'normal'} ${size || 13}px ${family || api.FONT_SANS}`;
    return _mc.measureText(str).width;
  }

  /* ---------------- rasterizer: SVG subset → canvas ---------------- */
  function parseTransform(str) {
    // returns a function applying ctx transforms
    const ops = [];
    const re = /(translate|scale|matrix|rotate)\s*\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(str || ''))) {
      const nums = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
      ops.push({ op: m[1], nums });
    }
    return ops;
  }
  function applyTransform(ctx, str) {
    for (const { op, nums } of parseTransform(str)) {
      if (op === 'translate') ctx.translate(nums[0] || 0, nums[1] || 0);
      else if (op === 'scale') ctx.scale(nums[0] || 1, nums[1] === undefined ? (nums[0] || 1) : nums[1]);
      else if (op === 'matrix' && nums.length === 6) ctx.transform(...nums);
      else if (op === 'rotate') { ctx.rotate((nums[0] || 0) * Math.PI / 180); }
    }
  }
  function attr(e, name, dflt) { const v = e.getAttribute(name); return v === null || v === '' ? dflt : v; }
  function styleOf(e, name) {
    const st = e.getAttribute('style');
    if (st) { const m = new RegExp('(?:^|;)\\s*' + name + '\\s*:\\s*([^;]+)').exec(st); if (m) return m[1].trim(); }
    return null;
  }
  function getProp(e, name, inherited) {
    const v = styleOf(e, name) || e.getAttribute(name);
    if (v !== null && v !== undefined && v !== '') return v;
    return inherited;
  }

  function drawNode(ctx, node, inh) {
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'title' || tag === 'desc' || tag === 'style') return;
    if (getProp(node, 'display', '') === 'none' || node.getAttribute('visibility') === 'hidden') return;
    if (/(^|\s)(hits|marks|selbox|lyrange|noterange|caretmark)(\s|$)/.test(node.getAttribute('class') || '')) return; // editor overlays never go into PNG / PDF
    ctx.save();
    const tr = node.getAttribute('transform');
    if (tr) applyTransform(ctx, tr);
    const st = {
      fill: getProp(node, 'fill', inh.fill),
      stroke: getProp(node, 'stroke', inh.stroke),
      sw: parseFloat(getProp(node, 'stroke-width', inh.sw)),
      ff: getProp(node, 'font-family', inh.ff),
      fs: parseFloat(getProp(node, 'font-size', inh.fs)),
      fw: getProp(node, 'font-weight', inh.fw),
      fst: getProp(node, 'font-style', inh.fst),
      ta: getProp(node, 'text-anchor', inh.ta),
      op: parseFloat(getProp(node, 'opacity', 1)),
      cap: getProp(node, 'stroke-linecap', inh.cap),
      dash: getProp(node, 'stroke-dasharray', inh.dash),
    };
    if (!isNaN(st.op) && st.op !== 1) ctx.globalAlpha *= st.op;
    const fillOp = parseFloat(getProp(node, 'fill-opacity', 1));
    ctx.lineWidth = isNaN(st.sw) ? 1 : st.sw;
    ctx.lineCap = st.cap === 'round' ? 'round' : (st.cap === 'square' ? 'square' : 'butt');
    if (st.dash && st.dash !== 'none') ctx.setLineDash(st.dash.split(/[\s,]+/).map(Number).filter(n => !isNaN(n))); else ctx.setLineDash([]);
    const doFill = st.fill && st.fill !== 'none';
    const doStroke = st.stroke && st.stroke !== 'none';
    if (doFill) ctx.fillStyle = st.fill;
    if (doStroke) ctx.strokeStyle = st.stroke;
    const num = (n, d) => { const v = parseFloat(attr(node, n, d)); return isNaN(v) ? (d || 0) : v; };
    switch (tag) {
      case 'svg': case 'g': case 'a': case 'switch':
        if (tag === 'svg' && node.parentNode && node.parentNode.nodeType === 1) {
          ctx.translate(num('x', 0), num('y', 0));
        }
        for (const c of node.childNodes) drawNode(ctx, c, st);
        break;
      case 'rect': {
        const x = num('x'), y = num('y'), w = num('width'), h = num('height'), rx = num('rx');
        ctx.beginPath();
        if (rx > 0 && ctx.roundRect) ctx.roundRect(x, y, w, h, rx); else ctx.rect(x, y, w, h);
        if (doFill) { ctx.save(); ctx.globalAlpha *= isNaN(fillOp) ? 1 : fillOp; ctx.fill(); ctx.restore(); }
        if (doStroke) ctx.stroke();
        break;
      }
      case 'line': {
        ctx.beginPath(); ctx.moveTo(num('x1'), num('y1')); ctx.lineTo(num('x2'), num('y2'));
        if (doStroke) ctx.stroke();
        break;
      }
      case 'circle': {
        ctx.beginPath(); ctx.arc(num('cx'), num('cy'), num('r'), 0, Math.PI * 2);
        if (doFill) ctx.fill(); if (doStroke) ctx.stroke();
        break;
      }
      case 'ellipse': {
        ctx.beginPath(); ctx.ellipse(num('cx'), num('cy'), num('rx'), num('ry'), 0, 0, Math.PI * 2);
        if (doFill) ctx.fill(); if (doStroke) ctx.stroke();
        break;
      }
      case 'path': {
        const d = node.getAttribute('d');
        if (d) {
          const p = new Path2D(d);
          if (doFill) ctx.fill(p); if (doStroke) ctx.stroke(p);
        }
        break;
      }
      case 'polygon': case 'polyline': {
        const pts = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
        ctx.beginPath();
        for (let i = 0; i + 1 < pts.length; i += 2) { if (i === 0) ctx.moveTo(pts[i], pts[i + 1]); else ctx.lineTo(pts[i], pts[i + 1]); }
        if (tag === 'polygon') ctx.closePath();
        if (doFill) ctx.fill(); if (doStroke) ctx.stroke();
        break;
      }
      case 'text': {
        drawText(ctx, node, st);
        break;
      }
      case 'image': {
        const href = node.getAttribute('href') || node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (href && node.__img) ctx.drawImage(node.__img, num('x'), num('y'), num('width'), num('height'));
        break;
      }
      default: break;
    }
    ctx.restore();
  }

  function drawText(ctx, node, st) {
    const size = isNaN(st.fs) ? 13 : st.fs;
    const fam = st.ff || FONT_SANS;
    const weight = st.fw || 'normal';
    const style = st.fst === 'italic' ? 'italic' : 'normal';
    ctx.font = `${style} ${weight} ${size}px ${fam}`;
    ctx.textAlign = st.ta === 'middle' ? 'center' : (st.ta === 'end' ? 'right' : 'left');
    const db = node.getAttribute('dominant-baseline');
    ctx.textBaseline = db === 'middle' || db === 'central' ? 'middle' : (db === 'hanging' ? 'hanging' : 'alphabetic');
    let x = parseFloat(node.getAttribute('x') || 0), y = parseFloat(node.getAttribute('y') || 0);
    const fill = st.fill && st.fill !== 'none' ? st.fill : '#000';
    ctx.fillStyle = fill;
    const doStrokeText = st.stroke && st.stroke !== 'none';
    if (doStrokeText) { ctx.strokeStyle = st.stroke; ctx.lineWidth = isNaN(st.sw) ? 1 : st.sw; ctx.lineJoin = 'round'; }
    const put = (str, px, py) => { if (doStrokeText) ctx.strokeText(str, px, py); ctx.fillText(str, px, py); };
    // simple tspan support (dx/dy, font-size, baseline-shift)
    if (node.children.length === 0) {
      const s = node.textContent;
      if (s) put(s, x, y);
      return;
    }
    let cx = x;
    // when tspans exist, we draw sequentially left-to-right starting from x (anchor start assumed)
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        const s = c.textContent; if (!s) continue;
        ctx.font = `${style} ${weight} ${size}px ${fam}`;
        put(s, cx, y); cx += ctx.measureText(s).width;
      } else if (c.nodeType === 1 && c.tagName.toLowerCase() === 'tspan') {
        const fs2 = parseFloat(getProp(c, 'font-size', size));
        const dy = parseFloat(c.getAttribute('dy') || 0) || 0;
        const dx = parseFloat(c.getAttribute('dx') || 0) || 0;
        const bs = c.getAttribute('baseline-shift');
        let yy = y + dy;
        if (bs === 'super') yy -= size * 0.4; else if (bs === 'sub') yy += size * 0.25; else if (bs && /%$/.test(bs)) yy -= size * parseFloat(bs) / 100;
        const w2 = getProp(c, 'font-weight', weight);
        ctx.font = `${style} ${w2} ${fs2}px ${fam}`;
        if (c.hasAttribute('x')) cx = parseFloat(c.getAttribute('x'));
        cx += dx;
        const s = c.textContent;
        ctx.fillStyle = getProp(c, 'fill', fill);
        put(s, cx, yy); cx += ctx.measureText(s).width;
      }
    }
  }

  /** Rasterize an <svg> element to a canvas at the given scale. Returns the canvas. */
  function rasterize(svg, scale, bg) {
    const w = parseFloat(svg.getAttribute('width')) || svg.viewBox.baseVal.width;
    const h = parseFloat(svg.getAttribute('height')) || svg.viewBox.baseVal.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.scale(scale, scale);
    // viewBox handling
    const vb = svg.getAttribute('viewBox');
    if (vb) {
      const [vx, vy, vw, vh] = vb.split(/[\s,]+/).map(Number);
      ctx.scale(w / vw, h / vh); ctx.translate(-vx, -vy);
    }
    const inh = { fill: '#000', stroke: 'none', sw: 1, ff: FONT_SANS, fs: 13, fw: 'normal', fst: 'normal', ta: 'start' };
    for (const c of svg.childNodes) drawNode(ctx, c, inh);
    return canvas;
  }

  const api = { NS, el, text, line, rect, circle, path, group, measure, rasterize, setFonts, FONT_SANS, FONT_SERIF, FONT_CHORD, FONT_MONO: 'ui-monospace, Menlo, Consolas, monospace' };
  global.MstSvg = api;
})(typeof window !== 'undefined' ? window : globalThis);
