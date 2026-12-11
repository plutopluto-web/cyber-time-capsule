import { CONFIG, STATE } from './config.js';

/** 界面层：只负责 DOM 与文案，不碰三维。 */

const $ = (id) => document.getElementById(id);

let els = {};
let toastTimer = null;
let hintTimer = null;
let heartAnimTimer = null;
let waveBars = [];
let onHeartClick = null;

export function initUI(handlers = {}) {
  onHeartClick = handlers.onHeartClick || null;
  els = {
    veil: $('veil'),
    boot: $('boot'),
    brand: $('brand'),
    hint: $('hint'),
    hintText: $('hint-text'),
    hintAlt: $('hint-alt'),
    btnEnter: $('btn-enter'),
    btnCamera: $('btn-camera'),
    btnMusic: $('btn-music'),
    camPanel: $('cam-panel'),
    camStatus: $('cam-status'),
    camDot: $('cam-dot'),
    cursor: $('finger-cursor'),
    reader: $('reader'),
    readerInner: $('reader-card')?.parentElement || null,
    readerCard: $('reader-card'),
    readerClose: $('reader-close'),
    toast: $('toast'),
    secretPlayer: $('secret-player'),
    spPlay: $('sp-play'),
    spWave: $('sp-wave'),
    spTime: $('sp-time'),
    veilName: $('veil-name'),
  };

  els.veilName.textContent = CONFIG.meta.recipient;
  document.title = CONFIG.meta.pageTitle;

  initReaderFx();

  // 播放器的波形条
  for (let i = 0; i < 34; i++) {
    const bar = document.createElement('i');
    els.spWave.appendChild(bar);
    waveBars.push(bar);
  }
}

export function hideBoot() {
  els.boot?.classList.add('done');
}

export function enterExperience() {
  document.body.classList.add('entered');
  els.veil?.classList.add('hide');
}

export function setHint(text, alt = '') {
  if (!els.hintText) return;
  if (els.hintText.textContent === text && els.hintAlt.textContent === alt) return;
  els.hintText.textContent = text;
  els.hintAlt.textContent = alt;
  els.hint.style.opacity = '';
}

export function setNeedsCamera(v) {
  document.body.classList.toggle('needs-camera', !!v);
}

export function setHandMode(v) {
  document.body.classList.toggle('hand-mode', !!v);
}

export function setCameraPanel(visible, { status, live, error } = {}) {
  if (!els.camPanel) return;
  els.camPanel.hidden = !visible;
  els.camPanel.classList.toggle('show', !!visible);
  if (status !== undefined) els.camStatus.textContent = status;
  els.camDot.classList.toggle('live', !!live);
  els.camDot.classList.toggle('err', !!error);
}

export function setCameraButton(on, label) {
  els.btnCamera.classList.toggle('on', !!on);
  const l = els.btnCamera.querySelector('.ctl-label');
  if (l && label) l.textContent = label;
}

export function setMusicState(on) {
  els.btnMusic.classList.toggle('on', !!on);
  els.btnMusic.classList.toggle('off', !on);
}

/* ---------------- 光标 ---------------- */

export function setCursor(x, y, visible, hot = false, pinching = false) {
  const c = els.cursor;
  if (!c) return;
  if (!visible) {
    c.hidden = true;
    return;
  }
  c.hidden = false;
  const sx = (x * 0.5 + 0.5) * innerWidth;
  const sy = (-y * 0.5 + 0.5) * innerHeight;
  c.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
  c.classList.toggle('hot', !!hot);
  c.classList.toggle('pinch', !!pinching);
}

/* ---------------- 阅读层 ---------------- */

function setReaderType(type) {
  els.reader.className = `reader open reader--${type}`;
  els.reader.setAttribute('aria-hidden', 'false');
  document.body.classList.add('reading');
  STATE.reading = true;
  readerFxStart();
}

const HEART_SVG = `
<svg viewBox="0 0 32 29" aria-hidden="true">
  <path d="M16 27.6C13.6 25.2 4 18.4 4 11.1 4 6.6 7.4 3.6 11.3 3.6c2.2 0 4 1 4.7 2.4.7-1.4 2.5-2.4 4.7-2.4C24.6 3.6 28 6.6 28 11.1c0 7.3-9.6 14.1-12 16.5z"/>
</svg>`;

export function openPhotoReader(photo) {
  setReaderType('photo');
  const place = (CONFIG.meta.place || '').toUpperCase();
  const meta = [place, photo.date || ''].filter(Boolean).join(' &nbsp;·&nbsp; ');
  els.readerCard.innerHTML = `
    <div class="r-photo-meta">${meta}</div>
    <div class="r-photo-caption">${escape(photo.caption || '')}</div>
  `;
  els.readerClose.querySelector('span').textContent = '返回记忆空间';
}

export function openMemoryReader(memory) {
  setReaderType('memory');
  els.readerCard.innerHTML = `
    <div class="r-eyebrow">MEMORY FRAGMENT · ${escape(memory.label || '')}</div>
    <h2 class="r-title">${escape(memory.title || '')}</h2>
    <div class="r-rule"></div>
    <div class="r-body">${memory.text.split('\n').map((p) => `<p>${escape(p)}</p>`).join('')}</div>
  `;
  els.readerClose.querySelector('span').textContent = '返回记忆空间';
}

export function openLetterReader(letter, { unlocked }) {
  setReaderType('letter');
  const paras = letter.paragraphs.map((p) => `<p>${escape(p)}</p>`).join('');
  els.readerCard.innerHTML = `
    <div class="r-letter-head">
      <div class="r-letter-eyebrow">${escape(letter.eyebrow || 'A LETTER TO YOU')}</div>
      <div class="r-letter-date">${escape(letter.date || '')}</div>
    </div>
    <h2 class="r-letter-title">${escape(letter.title || '')}</h2>
    <div class="r-letter-salutation">${escape(letter.salutation || '')}</div>
    <div class="r-letter-body">${paras}</div>
    <div class="r-letter-sign">${escape(letter.signature || '')}<small>${escape(CONFIG.meta.year)} · ${escape(CONFIG.meta.sender)}</small></div>
    <div class="r-ps">
      <div class="r-ps-text">${escape(letter.ps || '')}</div>
      <div class="ps-heart ${unlocked ? 'lit' : ''}" id="ps-heart" role="button" tabindex="0" aria-label="解锁隐藏声音">
        ${HEART_SVG}
      </div>
      <div class="r-ps-hint" id="ps-hint">${unlocked ? '彩蛋已解锁，可以再听一次' : escape(letter.psHint || '')}</div>
      <div class="r-ps-state" id="ps-state"></div>
    </div>
  `;
  els.readerClose.querySelector('span').textContent = '返回记忆空间';

  const heart = $('ps-heart');
  // 未解锁时解锁，已解锁时重播：都由 main 的判断接管
  const reveal = () => onHeartClick?.();
  heart.addEventListener('click', reveal);
  heart.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') reveal(); });

  els.readerCard.scrollTop = 0;
  setupLetterScroll();
}

/* ------------------------------------------------------------------ */
/* 阅读层粒子：卡片打开时，光点从中心长成边框，并绕着它缓慢漂          */
/* ------------------------------------------------------------------ */

const FX_GOLD = [255, 211, 154];
const FX_ICE = [158, 215, 255];

let rfx = null;

function makeSprite(rgb) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},1)`);
  grd.addColorStop(0.18, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.75)`);
  grd.addColorStop(0.48, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.22)`);
  grd.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return c;
}

function initReaderFx() {
  if (!els.reader) return;
  const canvas = document.createElement('canvas');
  canvas.id = 'reader-fx';
  els.reader.insertBefore(canvas, els.readerInner || els.readerCard);
  rfx = {
    canvas,
    ctx: canvas.getContext('2d'),
    goldSprite: makeSprite(FX_GOLD),
    iceSprite: makeSprite(FX_ICE),
    parts: [],
    w: 0, h: 0, dpr: 1,
    raf: 0, t0: 0, alive: false, fading: false, fadeT: 0,
    timer: 0,
  };
  resizeReaderFx();
  window.addEventListener('resize', resizeReaderFx);
}

function resizeReaderFx() {
  if (!rfx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  rfx.dpr = dpr;
  rfx.w = window.innerWidth;
  rfx.h = window.innerHeight;
  rfx.canvas.width = Math.round(rfx.w * dpr);
  rfx.canvas.height = Math.round(rfx.h * dpr);
}

/** 圆角矩形周长取点（像素坐标） */
function rfxRectPoint(u, r, w, h) {
  const sideW = w - 2 * r;
  const sideH = h - 2 * r;
  const arc = (Math.PI * r) / 2;
  const total = 2 * sideW + 2 * sideH + 4 * arc;
  let d = ((u % 1) + 1) % 1 * total;
  if (d < sideW) return [-w / 2 + r + d, -h / 2];
  d -= sideW;
  if (d < arc) {
    const a = -Math.PI / 2 + (d / arc) * (Math.PI / 2);
    return [w / 2 - r + Math.cos(a) * r, -h / 2 + r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < sideH) return [w / 2, -h / 2 + r + d];
  d -= sideH;
  if (d < arc) {
    const a = (d / arc) * (Math.PI / 2);
    return [w / 2 - r + Math.cos(a) * r, h / 2 - r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < sideW) return [w / 2 - r - d, h / 2];
  d -= sideW;
  if (d < arc) {
    const a = Math.PI / 2 + (d / arc) * (Math.PI / 2);
    return [-w / 2 + r + Math.cos(a) * r, h / 2 - r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < sideH) return [-w / 2, h / 2 - r - d];
  d -= sideH;
  const a = Math.PI + (d / arc) * (Math.PI / 2);
  return [-w / 2 + r + Math.cos(a) * r, -h / 2 + r + Math.sin(a) * r];
}

function rfxRand(a, b) { return a + Math.random() * (b - a); }

/** 打开阅读层时调用：粒子从卡片中心长出边框 */
export function readerFxStart() {
  if (!rfx) return;
  rfx.fading = false;
  rfx.fadeT = 0;
  clearTimeout(rfx.timer);
  // 等卡片落位（尺寸稳定）再取它的真实位置
  rfx.timer = setTimeout(() => waitStableCard(buildReaderFx), 220);
}

/** 等卡片的展开动画停下再画边框，否则粒子会落在错位的地方 */
function waitStableCard(cb) {
  if (!els.readerCard) return cb();
  let tries = 0;
  let last = null;
  const step = () => {
    if (!rfx || !document.body.classList.contains('reading')) return;
    const r = els.readerCard.getBoundingClientRect();
    if (last && Math.abs(r.top - last.top) < 1 && Math.abs(r.height - last.height) < 1 && Math.abs(r.width - last.width) < 1) {
      cb();
      return;
    }
    last = { top: r.top, height: r.height, width: r.width };
    if (++tries > 30) { cb(); return; }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function buildReaderFx() {
  if (!rfx || !els.readerCard || !document.body.classList.contains('reading')) return;
  const rect = els.readerCard.getBoundingClientRect();
  const w = Math.max(120, rect.width);
  const h = Math.max(60, rect.height);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const r = Math.min(20, Math.min(w, h) * 0.16);
  // 愿望页没有「卡片」这层皮，画一圈边框只会把星星框住。改用满屏飞舞的金色粒子。
  const isWish = !!(els.reader && els.reader.classList.contains('reader--wish'));

  const rimCount = isWish ? 0 : Math.round(Math.min(380, (w + h) / 3.9));
  const parts = [];

  for (let i = 0; i < rimCount; i++) {
    const u = i / rimCount + rfxRand(-0.002, 0.002);
    const [px, py] = rfxRectPoint(u, r, w, h);
    const out = 1 + rfxRand(0.005, 0.10);
    const gold = Math.random() < 0.66;
    parts.push({
      kind: 'rim',
      sx: cx + rfxRand(-18, 18),
      sy: cy + rfxRand(-14, 14),
      tx: cx + px * out + rfxRand(-5, 5),
      ty: cy + py * out + rfxRand(-5, 5),
      size: rfxRand(1.2, 3.4) + (Math.random() < 0.12 ? 2.6 : 0),
      gold,
      delay: rfxRand(0, 0.36),
      dur: rfxRand(0.55, 1.0),
      drift: rfxRand(2.6, 7.5),
      phase: rfxRand(0, Math.PI * 2),
      tw: rfxRand(1.2, 3.2),
      alpha: rfxRand(0.4, 0.9),
    });
  }

  // 环绕在卡片周围的浮尘
  const dustCount = isWish ? 0 : Math.round(Math.min(90, (w + h) / 22));
  for (let i = 0; i < dustCount; i++) {
    let x = 0, y = 0;
    for (let k = 0; k < 8; k++) {
      x = cx + rfxRand(-w * 1.05, w * 1.05);
      y = cy + rfxRand(-h * 1.0, h * 1.0);
      if (Math.abs(x - cx) > w * 0.5 + 10 || Math.abs(y - cy) > h * 0.5 + 10) break;
    }
    parts.push({
      kind: 'dust',
      sx: cx + rfxRand(-24, 24),
      sy: cy + rfxRand(-20, 20),
      tx: x,
      ty: y,
      size: rfxRand(0.7, 1.9),
      gold: Math.random() < 0.42,
      delay: rfxRand(0.02, 0.5),
      dur: rfxRand(0.6, 1.2),
      drift: rfxRand(5.0, 13.0),
      phase: rfxRand(0, Math.PI * 2),
      tw: rfxRand(0.8, 2.2),
      alpha: rfxRand(0.16, 0.46),
    });
  }

  // 全屏背景浮尘：卡片打开后整屏都在缓慢流动，画面不会「定住」
  const moteCount = isWish
    ? Math.round(Math.min(420, (rfx.w * rfx.h) / 1750))
    : Math.round(Math.min(410, (rfx.w * rfx.h) / 1850));
  for (let i = 0; i < moteCount; i++) {
    parts.push({
      kind: 'mote',
      x0: rfxRand(0, rfx.w),
      y0: rfxRand(0, rfx.h),
      size: isWish
        ? rfxRand(1.2, 3.0) + (Math.random() < 0.16 ? 2.4 : 0)
        : rfxRand(1.1, 2.7) + (Math.random() < 0.14 ? 2.0 : 0),
      gold: Math.random() < (isWish ? 0.86 : 0.80),
      rise: isWish ? rfxRand(20, 58) : rfxRand(18, 50),
      sway: isWish ? rfxRand(12, 40) : rfxRand(11, 34),
      swaySpeed: isWish ? rfxRand(0.18, 0.52) : rfxRand(0.16, 0.46),
      phase: rfxRand(0, Math.PI * 2),
      tw: isWish ? rfxRand(0.5, 1.8) : rfxRand(0.5, 1.6),
      alpha: isWish ? rfxRand(0.30, 0.78) : rfxRand(0.26, 0.70),
    });
  }

  // 几缕沿斜上方掠过的金色光屑，让粒子「飞」起来不只是浮着
  {
    const flyCount = Math.round(Math.min(isWish ? 140 : 150, (rfx.w * rfx.h) / (isWish ? 6200 : 6600)));
    for (let i = 0; i < flyCount; i++) {
      parts.push({
        kind: 'fly',
        x0: rfxRand(-0.2, 1.2) * rfx.w,
        y0: rfxRand(-0.1, 1.1) * rfx.h,
        vx: rfxRand(0.6, 1.0) * 26,
        vy: -rfxRand(0.6, 1.0) * 40,
        size: rfxRand(1.2, 3.2) + (Math.random() < 0.1 ? 2.0 : 0),
        phase: rfxRand(0, Math.PI * 2),
        tw: rfxRand(0.6, 2.0),
        alpha: rfxRand(0.32, 0.82),
        spanX: rfx.w + 0.4 * rfx.w,
        spanY: rfx.h + 0.3 * rfx.h,
      });
    }
  }

  // 环绕卡片的「小风暴」：一圈一直在转的粒子，打开卡片后背景不会静止
  const vortexCount = isWish ? 0 : Math.round(Math.min(120, (w + h) / 9));
  for (let i = 0; i < vortexCount; i++) {
    const ang0 = rfxRand(0, Math.PI * 2);
    const rx = w * rfxRand(0.58, 1.02) + 24;
    const ry = h * rfxRand(0.52, 0.94) + 20;
    parts.push({
      kind: 'vortex',
      ang0,
      rx,
      ry: ry * rfxRand(0.78, 0.92),
      omega: rfxRand(0.16, 0.46) * (Math.random() < 0.42 ? -1 : 1),
      size: rfxRand(0.8, 2.3),
      gold: Math.random() < 0.5,
      phase: rfxRand(0, Math.PI * 2),
      tw: rfxRand(0.6, 1.8),
      alpha: rfxRand(0.12, 0.36),
    });
  }

  rfx.parts = parts;
  rfx.t0 = performance.now() / 1000;
  rfx.alive = true;
  rfx.isWish = isWish;
  rfx.cx = cx; rfx.cy = cy;
  rfx.cardW = w; rfx.cardH = h;
  if (!rfx.raf) rfx.raf = requestAnimationFrame(rfxLoop);
}

function rfxLoop() {
  if (!rfx || !rfx.alive) { if (rfx) rfx.raf = 0; return; }
  const now = performance.now() / 1000;
  const t = now - rfx.t0;
  const { ctx, canvas, dpr } = rfx;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'lighter';

  // 卡片背后的柔光
  const glowA = Math.min(1, t / 0.9) * (rfx.fading ? 1 - rfx.fadeT : 1);
  if (glowA > 0.01 && rfx.cardW) {
    // 愿望页的暖光跟着星星走（星星在文字上方约 0.34 屏高处）
    const gx = rfx.cx;
    const gy = rfx.isWish ? rfx.cy - rfx.h * 0.20 : rfx.cy;
    const gInner = rfx.isWish ? 40 : Math.min(rfx.cardW, rfx.cardH) * 0.25;
    const gOuter = rfx.isWish ? Math.max(rfx.w, rfx.h) * 0.55 : Math.max(rfx.cardW, rfx.cardH) * 0.78;
    const g = ctx.createRadialGradient(gx, gy, gInner, gx, gy, gOuter);
    g.addColorStop(0, `rgba(255, 208, 150, ${(rfx.isWish ? 0.20 : 0.13) * glowA})`);
    g.addColorStop(0.55, `rgba(158, 215, 255, ${(rfx.isWish ? 0.07 : 0.05) * glowA})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, rfx.w, rfx.h);
  }

  for (const p of rfx.parts) {
    if (p.kind === 'vortex') {
      const ang = p.ang0 + t * p.omega;
      const x = rfx.cx + Math.cos(ang) * p.rx;
      const y = rfx.cy + Math.sin(ang) * p.ry;
      const tw = 0.5 + 0.5 * Math.sin(now * p.tw + p.phase * 2.2);
      let a = p.alpha * (0.45 + tw * 0.55) * Math.min(1, t / 1.2);
      if (rfx.fading) a *= 1 - rfx.fadeT;
      if (a <= 0.01) continue;
      const spr = p.gold ? rfx.goldSprite : rfx.iceSprite;
      const s3 = p.size * 2.2;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(spr, x - s3 / 2, y - s3 / 2, s3, s3);
      continue;
    }
    if (p.kind === 'fly') {
      const x = (((p.x0 + t * p.vx) % p.spanX) + p.spanX) % p.spanX - 0.2 * rfx.w;
      const y = (((p.y0 + t * p.vy) % p.spanY) + p.spanY) % p.spanY - 0.15 * rfx.h;
      const tw = 0.5 + 0.5 * Math.sin(now * p.tw + p.phase * 2.6);
      let a = p.alpha * (0.35 + tw * 0.65) * Math.min(1, t / 1.1);
      if (rfx.fading) a *= 1 - rfx.fadeT;
      if (a <= 0.01) continue;
      const s3 = p.size * 2.4;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(rfx.goldSprite, x - s3 / 2, y - s3 / 2, s3, s3);
      continue;
    }
    if (p.kind === 'mote') {
      const span = rfx.h + 90;
      const y = ((p.y0 - t * p.rise) % span + span) % span - 45;
      const x = p.x0 + Math.sin(t * p.swaySpeed + p.phase) * p.sway;
      const tw = 0.5 + 0.5 * Math.sin(now * p.tw + p.phase * 2.4);
      let a = p.alpha * (0.55 + tw * 0.45);
      if (rfx.fading) a *= 1 - rfx.fadeT;
      if (a <= 0.01) continue;
      const spr = p.gold ? rfx.goldSprite : rfx.iceSprite;
      const s2 = p.size * 2.1;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(spr, x - s2 / 2, y - s2 / 2, s2, s2);
      continue;
    }
    const k = Math.min(1, Math.max(0, (t - 0.26 - p.delay) / p.dur));
    if (k <= 0) continue;
    const e = 1 - Math.pow(1 - k, 3);
    const over = Math.sin(Math.min(1, k) * Math.PI) * 0.05;
    const drift = Math.sin(t * 0.5 + p.phase) * p.drift;
    const x = p.sx + (p.tx - p.sx) * e + drift;
    const y = p.sy + (p.ty - p.sy) * e + Math.cos(t * 0.42 + p.phase) * p.drift * 0.7;
    if (x < -40 || x > rfx.w + 40 || y < -40 || y > rfx.h + 40) continue;

    const tw = 0.5 + 0.5 * Math.sin(now * p.tw + p.phase * 3);
    let a = p.alpha * (0.35 + tw * 0.65) * e * (1 + over);
    if (rfx.fading) a *= 1 - rfx.fadeT;
    if (a <= 0.01) continue;

    const spr = p.gold ? rfx.goldSprite : rfx.iceSprite;
    const s = p.size * 2.35;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(spr, x - s / 2, y - s / 2, s, s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  if (rfx.fading) {
    rfx.fadeT += 0.045;
    if (rfx.fadeT >= 1) {
      rfx.alive = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      rfx.parts = [];
      rfx.raf = 0;
      return;
    }
  }
  rfx.raf = requestAnimationFrame(rfxLoop);
}

export function readerFxStop() {
  if (!rfx) return;
  clearTimeout(rfx.timer);
  if (!rfx.alive) { rfx.parts = []; return; }
  rfx.fading = true;
  rfx.fadeT = 0;
  if (!rfx.raf) rfx.raf = requestAnimationFrame(rfxLoop);
}

/* ---------------- 信纸滚动 ---------------- */
// 信比一屏长。鼠标滚轮 / 触屏能滚，手势靠这里的接口：
// 手掌上下移动连续滚，捏合翻一页，翻到底才允许关闭。

let scrollEls = null;

function setupLetterScroll() {
  removeLetterScroll();
  const card = els.readerCard;
  const inner = els.readerInner;
  if (!card || !inner) return;

  const wrap = document.createElement('div');
  wrap.className = 'r-scroll';
  wrap.innerHTML =
    '<span class="r-scroll-text">继续读 · 向下</span>' +
    '<i class="r-scroll-track"><b></b></i>';
  inner.appendChild(wrap);

  scrollEls = {
    wrap,
    text: wrap.querySelector('.r-scroll-text'),
    bar: wrap.querySelector('b'),
  };

  const update = () => updateLetterScrollHint();
  card.addEventListener('scroll', update, { passive: true });
  scrollEls.onScroll = update;

  // 鼠标滚轮 / 触控板：滚过卡片或遮罩都算在读信
  const host = els.reader || card;
  const onWheel = (e) => {
    if (!letterScrollable()) return;
    e.preventDefault();
    scrollLetterBy(e.deltaY * 0.9);
  };
  host.addEventListener('wheel', onWheel, { passive: false });
  card.addEventListener('wheel', onWheel, { passive: false });

  // 按住拖动：触摸板 ×、鼠标按住上下拖都能读
  let drag = null;
  const onDown = (e) => {
    if (e.pointerType === 'touch') return;
    if (!letterScrollable()) return;
    drag = { id: e.pointerId, y: e.clientY, moved: false };
    card.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 5) return;
    drag.moved = true;
    drag.y = e.clientY;
    card.scrollTop -= dy;
    updateLetterScrollHint();
  };
  const onUp = () => { drag = null; };
  card.addEventListener('pointerdown', onDown);
  card.addEventListener('pointermove', onMove);
  card.addEventListener('pointerup', onUp);
  card.addEventListener('pointercancel', onUp);
  scrollEls.host = host;
  scrollEls.onWheel = onWheel;
  scrollEls.onDown = onDown;
  scrollEls.onMove = onMove;
  scrollEls.onUp = onUp;

  updateLetterScrollHint();
}

function removeLetterScroll() {
  if (scrollEls?.wrap) scrollEls.wrap.remove();
  if (scrollEls?.onScroll && els.readerCard) {
    els.readerCard.removeEventListener('scroll', scrollEls.onScroll);
  }
  if (scrollEls?.onWheel) {
    scrollEls.host?.removeEventListener('wheel', scrollEls.onWheel);
    els.readerCard?.removeEventListener('wheel', scrollEls.onWheel);
  }
  if (scrollEls?.onDown) {
    els.readerCard?.removeEventListener('pointerdown', scrollEls.onDown);
    els.readerCard?.removeEventListener('pointermove', scrollEls.onMove);
    els.readerCard?.removeEventListener('pointerup', scrollEls.onUp);
    els.readerCard?.removeEventListener('pointercancel', scrollEls.onUp);
  }
  scrollEls = null;
}

export function updateLetterScrollHint() {
  if (!scrollEls || !els.readerCard) return;
  const card = els.readerCard;
  const max = card.scrollHeight - card.clientHeight;
  const scrollable = max > 12;
  scrollEls.wrap.classList.toggle('show', scrollable);
  if (!scrollable) return;

  const p = Math.min(1, Math.max(0, card.scrollTop / max));
  scrollEls.bar.style.transform = `scaleX(${Math.max(0.06, p)})`;
  scrollEls.bar.style.opacity = p > 0.985 ? '0.35' : '1';
  scrollEls.text.textContent = p > 0.985 ? (STATE.handActive ? '读到最后了 · 捏合返回' : '读到最后了 · 点击下方返回') : (STATE.handActive ? '手掌上下移动 · 继续读' : '滚动阅读 · 信末藏着一句话');
}

export function scrollLetterBy(dy) {
  if (!els.readerCard) return false;
  const card = els.readerCard;
  const max = card.scrollHeight - card.clientHeight;
  if (max <= 12) return false;
  card.scrollTop = Math.max(0, Math.min(max, card.scrollTop + dy));
  updateLetterScrollHint();
  return true;
}

export function scrollLetterPage(dir = 1) {
  if (!els.readerCard) return false;
  const card = els.readerCard;
  const max = card.scrollHeight - card.clientHeight;
  if (max <= 12) return false;
  const nextTop = card.scrollTop + dir * Math.max(120, card.clientHeight * 0.86);
  card.scrollTo({ top: Math.max(0, Math.min(max, nextTop)), behavior: 'smooth' });
  setTimeout(updateLetterScrollHint, 380);
  return true;
}

export function letterAtEnd() {
  if (!els.readerCard) return true;
  const card = els.readerCard;
  return card.scrollTop >= card.scrollHeight - card.clientHeight - 6;
}

export function letterScrollable() {
  if (!els.readerCard) return false;
  const card = els.readerCard;
  return card.scrollHeight - card.clientHeight > 12;
}

export function setHeartProgress(progress) {
  const heart = $('ps-heart');
  const state = $('ps-state');
  if (!heart || !state) return;
  if (progress > 0.02) {
    heart.classList.add('charging');
    heart.style.filter = `drop-shadow(0 0 ${8 + progress * 26}px rgba(255, 150, 110, ${0.3 + progress * 0.5}))`;
    state.textContent = progress < 0.95 ? `保持住… ${Math.round(progress * 100)}%` : '已经听见了';
  } else {
    heart.classList.remove('charging');
    heart.style.filter = '';
    state.textContent = '';
  }
}

export function markUnlocked() {
  const heart = $('ps-heart');
  const hint = $('ps-hint');
  if (heart) heart.classList.add('lit');
  if (hint) hint.textContent = '彩蛋已解锁，可以再听一次';
}

export function openWishReader(wish) {
  setReaderType('wish');
  els.readerCard.innerHTML = `
    <div class="r-wish-eyebrow">${escape(wish.eyebrow || 'A WISH FOR THE FUTURE')}</div>
    <p class="r-wish-text">${escape(wish.text || '')}</p>
    <div class="r-wish-note">${escape(wish.note || '')}</div>
  `;
  els.readerClose.querySelector('span').textContent = '收好这个愿望';
}

export function closeReader() {
  readerFxStop();
  removeLetterScroll();
  els.reader?.classList.remove('open');
  els.reader?.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('reading');
  STATE.reading = false;
  setTimeout(() => {
    if (!els.reader.classList.contains('open') && els.readerCard) els.readerCard.innerHTML = '';
  }, 620);
}

export function isReaderOpen() {
  return els.reader?.classList.contains('open');
}

/* ---------------- 隐藏声音播放器 ---------------- */

export function showSecretPlayer(visible) {
  els.secretPlayer.hidden = !visible;
  els.secretPlayer.classList.toggle('show', !!visible);
}

export function setSecretPlaying(playing) {
  els.spPlay.classList.toggle('playing', !!playing);
  if (!playing) {
    waveBars.forEach((b) => { b.style.height = '6%'; });
  }
}

export function updateSecretWave(energy, current, duration) {
  // 用低频驱动一根根波形，播放时有真实的起伏
  waveBars.forEach((bar, i) => {
    const center = 1 - Math.abs(i / waveBars.length - 0.5) * 1.4;
    const h = 8 + energy * (40 + Math.sin(i * 1.7) * 22) * center;
    bar.style.height = `${Math.min(100, h)}%`;
  });
  const mm = Math.floor(current / 60);
  const ss = Math.floor(current % 60);
  els.spTime.textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/* ---------------- 其它 ---------------- */

export function showToast(message, ms = 2600) {
  const t = els.toast;
  if (!t) return;
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function hintFlash(message, ms = 3200) {
  const prev = els.hintText.textContent;
  const prevAlt = els.hintAlt.textContent;
  setHint(message, '');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => setHint(prev, prevAlt), ms);
}

function escape(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function readerCardEl() { return els.readerCard; }
