import * as THREE from 'three';

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
/** 帧率无关的指数阻尼 */
export const damp = (cur, target, lambda, dt) => lerp(cur, target, 1 - Math.exp(-lambda * dt));
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** 稳定的伪随机（同一个 seed 每次刷新布局一致） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 径向光晕贴图：所有 sprite / 星尘共用一张，省显存 */
let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.24)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.05)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

/** 竖直渐变贴图，用来做胶囊内壁的柔光 */
let _shaftTex = null;
export function shaftTexture() {
  if (_shaftTex) return _shaftTex;
  const w = 64, h = 512;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.72, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 左右也要收边：否则内壁光会变成一条硬边的灰色带子
  ctx.globalCompositeOperation = 'destination-in';
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(0.32, 'rgba(0,0,0,0.55)');
  hg.addColorStop(0.5, 'rgba(0,0,0,0.85)');
  hg.addColorStop(0.68, 'rgba(0,0,0,0.55)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  _shaftTex = new THREE.CanvasTexture(c);
  return _shaftTex;
}

/** 照片用的柔和发光边框（含圆角）；按画幅比例生成，避免圆角被拉伸 */
const _frameCache = new Map();
export function frameTexture(aspect = 0.8) {
  const key = Math.round(aspect * 20) / 20;
  if (_frameCache.has(key)) return _frameCache.get(key);
  const base = 640;
  const w = key >= 1 ? base : Math.round(base * key);
  const h = key >= 1 ? Math.round(base / key) : base;
  const r = Math.round(Math.min(w, h) * 0.045);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  // 外发光：多层描边叠加
  for (let i = 12; i >= 1; i--) {
    ctx.beginPath();
    roundRect(ctx, i, i, w - i * 2, h - i * 2, r + i * 0.4);
    ctx.strokeStyle = `rgba(247, 217, 164, ${0.045 * (13 - i) / 12})`;
    ctx.lineWidth = i * 2;
    ctx.stroke();
  }
  // 内层细金线
  ctx.beginPath();
  roundRect(ctx, 16, 16, w - 32, h - 32, r);
  ctx.strokeStyle = 'rgba(255, 226, 176, 0.85)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _frameCache.set(key, tex);
  return tex;
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 把多行中文按宽度折行（canvas 里没有自动换行） */
export function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of text) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** 记忆晶片上的短标签贴图 */
export function shardTexture(label, title) {
  const w = 1024, h = 680;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // 冰蓝玻璃底
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(160, 214, 255, 0.30)');
  g.addColorStop(0.45, 'rgba(120, 180, 230, 0.09)');
  g.addColorStop(1, 'rgba(255, 226, 176, 0.16)');
  ctx.fillStyle = g;
  roundRect(ctx, 8, 8, w - 16, h - 16, 54);
  ctx.fill();

  // 边缘细线
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(220, 242, 255, 0.8)';
  ctx.stroke();

  // 斜向流光
  ctx.save();
  roundRect(ctx, 8, 8, w - 16, h - 16, 54);
  ctx.clip();
  const streak = ctx.createLinearGradient(0, h, w, 0);
  streak.addColorStop(0, 'rgba(255,255,255,0)');
  streak.addColorStop(0.48, 'rgba(255,255,255,0.09)');
  streak.addColorStop(0.52, 'rgba(255,255,255,0.16)');
  streak.addColorStop(0.56, 'rgba(255,255,255,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  // 文字
  ctx.fillStyle = 'rgba(247, 217, 164, 0.85)';
  ctx.font = '500 40px "Helvetica Neue", Arial, sans-serif';
  ctx.letterSpacing = '8px';
  ctx.fillText(label, 76, 132);

  ctx.fillStyle = 'rgba(255, 253, 248, 1.0)';
  ctx.font = '600 68px "Songti SC", "Noto Serif SC", serif';
  const lines = wrapText(ctx, title, w - 152);
  lines.slice(0, 3).forEach((ln, i) => ctx.fillText(ln, 76, 258 + i * 92));

  // 底部一条细金线 + 小字
  ctx.fillStyle = 'rgba(247, 217, 164, 0.55)';
  ctx.fillRect(76, h - 138, 96, 2);
  ctx.font = '400 32px "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = 'rgba(226, 238, 250, 0.7)';
  ctx.fillText('MEMORY FRAGMENT', 76, h - 84);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 信纸贴图（3D 里那张纸，真正的正文由阅读面板负责） */
export function paperTexture() {
  const w = 768, h = 1024;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#f8f1e4');
  g.addColorStop(0.55, '#f1e8d7');
  g.addColorStop(1, '#e6dbc7');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 纸纹
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = i % 3 ? '#8a7a5e' : '#ffffff';
    ctx.fillRect(Math.random() * w, Math.random() * h, 1.4, 1.4);
  }
  ctx.globalAlpha = 1;

  // 手写的横线
  ctx.strokeStyle = 'rgba(150, 130, 100, 0.20)';
  ctx.lineWidth = 1;
  for (let y = 190; y < h - 130; y += 46) {
    ctx.beginPath();
    ctx.moveTo(84, y);
    ctx.lineTo(w - 84, y);
    ctx.stroke();
  }

  // 开头一行淡淡的字迹
  ctx.fillStyle = 'rgba(60, 52, 42, 0.55)';
  ctx.font = '400 34px "Songti SC", "Noto Serif SC", serif';
  ctx.fillText('写给 你：', 88, 140);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 释放一个 object3D 上的几何与材质 */
export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    mats.forEach((m) => {
      Object.values(m).forEach((v) => { if (v && v.isTexture) v.dispose?.(); });
      m.dispose?.();
    });
  });
}

/* ---------------- 粒子材质分级（2026-12 参考圣诞树质感） ---------------- */

let _bokehTex = null;
/** 大散景：很宽的羽化 + 一圈淡淡的亮边，像镜头虚化出来的光斑 */
export function bokehTexture() {
  if (_bokehTex) return _bokehTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.10, 'rgba(255,255,255,0.60)');
  g.addColorStop(0.30, 'rgba(255,255,255,0.26)');
  g.addColorStop(0.58, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.04)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // 散景的亮边
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.36, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = size * 0.05;
  ctx.stroke();
  _bokehTex = new THREE.CanvasTexture(c);
  _bokehTex.colorSpace = THREE.SRGBColorSpace;
  return _bokehTex;
}

let _sparkTex = null;
/** 细星屑：核心锐利、羽化很短，远看就是一点硬亮 */
export function sparkTexture() {
  if (_sparkTex) return _sparkTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.14, 'rgba(255,255,255,0.86)');
  g.addColorStop(0.30, 'rgba(255,255,255,0.28)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.05)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  _sparkTex = new THREE.CanvasTexture(c);
  _sparkTex.colorSpace = THREE.SRGBColorSpace;
  return _sparkTex;
}

let _flareTex = null;
/** 四芒星：中心一小团核 + 横竖两条光针，画面里少量出现就很「亮」 */
export function flareTexture() {
  if (_flareTex) return _flareTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2, cy = size / 2;

  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.20);
  core.addColorStop(0, 'rgba(255,255,255,1)');
  core.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // 横竖光针：从中心向外渐隐
  const drawPin = (horizontal) => {
    const grad = horizontal
      ? ctx.createLinearGradient(0, cy, size, cy)
      : ctx.createLinearGradient(cx, 0, cx, size);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.10)');
    grad.addColorStop(0.50, 'rgba(255,255,255,0.75)');
    grad.addColorStop(0.58, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    if (horizontal) ctx.fillRect(0, cy - size * 0.012, size, size * 0.024);
    else ctx.fillRect(cx - size * 0.012, 0, size * 0.024, size);
  };
  drawPin(true);
  drawPin(false);

  _flareTex = new THREE.CanvasTexture(c);
  _flareTex.colorSpace = THREE.SRGBColorSpace;
  return _flareTex;
}

let _dustAtlas = null;
/** 三档材质拼成一张图集：0=大散景 1=中等光点 2=细星屑 */
export function dustAtlas() {
  if (_dustAtlas) return _dustAtlas;
  const cell = 256;
  const c = document.createElement('canvas');
  c.width = cell * 3; c.height = cell;
  const ctx = c.getContext('2d');
  const srcs = [bokehTexture().image, glowTexture().image, sparkTexture().image];
  srcs.forEach((img, i) => ctx.drawImage(img, i * cell, 0, cell, cell));
  _dustAtlas = new THREE.CanvasTexture(c);
  _dustAtlas.colorSpace = THREE.SRGBColorSpace;
  _dustAtlas.needsUpdate = true;
  return _dustAtlas;
}


/** 宝丽来白卡：暖白纸面 + 轻微纸纹 + 边缘压深，照片下方留白最多 */
export function polaroidTexture(photoW, photoH, mx = 0.12, mt = 0.10, mb = 0.32, dateText = '', opts = {}) {
  const cardW = photoW + mx * 2;
  const cardH = photoH + mt + mb;
  const W = 640;
  const H = Math.round((cardH / cardW) * W);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');

  const g = ctx.createLinearGradient(0, 0, W * 0.25, H);
  g.addColorStop(0, '#fcf8ef');
  g.addColorStop(0.55, '#f7f2e6');
  g.addColorStop(1, '#eee6d6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 极细的纸纹
  const rnd = mulberry32(7781);
  for (let i = 0; i < W * H * 0.06; i++) {
    const x = rnd() * W, y = rnd() * H;
    const a = 0.02 + rnd() * 0.035;
    ctx.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(120,108,88,${a * 0.7})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }

  // 边缘压深：纸的厚度感
  const edge = ctx.createLinearGradient(0, 0, 0, H);
  edge.addColorStop(0, 'rgba(120,102,74,0.10)');
  edge.addColorStop(0.35, 'rgba(120,102,74,0.0)');
  edge.addColorStop(1, 'rgba(110,92,66,0.16)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(1.1, 1.1, W - 2.2, H - 2.2);

  // 照片窗口：留一圈极淡的内阴影，让照片像贴在纸上而不是浮在上面
  const px = (mx / cardW) * W;
  const py = (mt / cardH) * H;
  const pw = (photoW / cardW) * W;
  const ph = (photoH / cardH) * H;
  ctx.strokeStyle = 'rgba(96,80,58,0.22)';
  ctx.lineWidth = 3;
  ctx.strokeRect(px, py, pw, ph);

  // 可选：直接把照片画进窗口（给「正反面都是照片」的背面用一张图搞定）
  if (opts.image) {
    const iw = opts.image.width || opts.image.naturalWidth;
    const ih = opts.image.height || opts.image.naturalHeight;
    if (iw && ih) {
      // cover 裁切：不拉伸，按窗口比例裁中间
      const sAsp = iw / ih;
      const dAsp = pw / ph;
      let sx0 = 0, sy0 = 0, sw = iw, shh = ih;
      if (sAsp > dAsp) { sw = ih * dAsp; sx0 = (iw - sw) * 0.5; }
      else { shh = iw / dAsp; sy0 = (ih - shh) * 0.5; }
      ctx.drawImage(opts.image, sx0, sy0, sw, shh, px, py, pw, ph);
    }
  }

  const sh = ctx.createLinearGradient(0, py, 0, py + 10);
  sh.addColorStop(0, 'rgba(90,74,52,0.30)');
  sh.addColorStop(1, 'rgba(90,74,52,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(px, py, pw, 10);

  // 照片上再补一圈极细的内框，让照片像被纸边压住
  if (opts.image) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(px + 0.8, py + 0.8, pw - 1.6, ph - 1.6);
  }

  // 底部留白上的手写日期
  if (dateText) {
    const fpx = Math.round(((mb / cardH) * H) * 0.46);
    ctx.save();
    ctx.translate(px + pw * 0.5, py + ph + ((mb / cardH) * H) * 0.52);
    ctx.rotate(-0.028);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic ${fpx}px "Snell Roundhand", "Bradley Hand", "Segoe Script", Georgia, serif`;
    ctx.fillStyle = 'rgba(92,76,56,0.72)';
    ctx.fillText(dateText.replace(/\./g, ' . ').replace(/\s+/g, ' '), 0, 0);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, cardW, cardH };
}

/**
 * 宝丽来纸卡的背面：不是一张空白纸，而是「被翻过来」的那一面——
 * 手写日期、一句短话、一枚小小的封蜡印章，让照片转到背面时也有内容。
 */
export function polaroidBackTexture(photoW, photoH, mx = 0.12, mt = 0.10, mb = 0.34, opts = {}) {
  const cardW = photoW + mx * 2;
  const cardH = photoH + mt + mb;
  const W = 640;
  const H = Math.round((cardH / cardW) * W);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  // 背面的纸：比正面略暗、略黄，像在抽屉里放久了的相纸
  const g = ctx.createLinearGradient(0, 0, W * 0.3, H);
  g.addColorStop(0, '#f2ebda');
  g.addColorStop(0.5, '#eae1cd');
  g.addColorStop(1, '#ddd2ba');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const rnd = mulberry32(4471);
  for (let i = 0; i < W * H * 0.06; i++) {
    const x = rnd() * W, y = rnd() * H;
    const a = 0.02 + rnd() * 0.04;
    ctx.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(120,104,80,${a * 0.8})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }

  // 一道浅浅的折痕，从上到下偏右
  const crease = ctx.createLinearGradient(W * 0.62, 0, W * 0.66, 0);
  crease.addColorStop(0, 'rgba(120,100,72,0)');
  crease.addColorStop(0.5, 'rgba(120,100,72,0.10)');
  crease.addColorStop(1, 'rgba(120,100,72,0)');
  ctx.fillStyle = crease;
  ctx.fillRect(W * 0.6, 0, W * 0.08, H);

  // 边缘压深
  const edge = ctx.createLinearGradient(0, 0, 0, H);
  edge.addColorStop(0, 'rgba(120,102,74,0.12)');
  edge.addColorStop(0.4, 'rgba(120,102,74,0)');
  edge.addColorStop(1, 'rgba(110,92,66,0.18)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  // 一枚淡淡的圆形封印：细线圈 + 上下两行小字
  const stampR = Math.min(W, H) * 0.155;
  const stampX = W * 0.5;
  const stampY = H * 0.42;
  ctx.save();
  ctx.translate(stampX, stampY);
  ctx.strokeStyle = 'rgba(150,112,66,0.34)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, stampR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(150,112,66,0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, stampR - 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(140,104,62,0.42)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `400 ${Math.round(stampR * 0.42)}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText('SEALED', 0, -stampR * 0.16);
  ctx.font = `400 ${Math.round(stampR * 0.30)}px "Helvetica Neue", Arial, sans-serif`;
  ctx.fillText(opts.year || '2026', 0, stampR * 0.34);
  ctx.restore();

  // 底部手写的一句话（比正面的日期更像背面随手写的）
  const note = opts.note || '';
  if (note) {
    const fpx = Math.round(H * 0.062);
    ctx.save();
    ctx.translate(W * 0.5, H * 0.80);
    ctx.rotate(-0.02);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic ${fpx}px "Snell Roundhand", "Bradley Hand", "Segoe Script", Georgia, serif`;
    ctx.fillStyle = 'rgba(92,76,56,0.62)';
    ctx.fillText(note, 0, 0);
    ctx.restore();
  }

  // 右上角一小段胶带，像真的贴在墙上过
  ctx.save();
  ctx.translate(W * 0.86, H * 0.06);
  ctx.rotate(0.22);
  ctx.fillStyle = 'rgba(236,226,198,0.55)';
  ctx.fillRect(-W * 0.09, -H * 0.035, W * 0.18, H * 0.07);
  ctx.strokeStyle = 'rgba(200,186,156,0.30)';
  ctx.lineWidth = 1;
  ctx.strokeRect(-W * 0.09, -H * 0.035, W * 0.18, H * 0.07);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 卡片投影：一张中间深、边缘透明的黑雾，垫在纸卡下面 */
export function shadowTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, S * 0.12, S / 2, S / 2, S * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  // 稍微拉扁，像被灯从右上打下来
  ctx.save();
  ctx.translate(S / 2, S * 0.54);
  ctx.scale(1, 0.86);
  ctx.translate(-S / 2, -S * 0.54);
  ctx.fillRect(0, 0, S, S);
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
