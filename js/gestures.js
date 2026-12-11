import { CONFIG, STATE } from './config.js';
import { clamp } from './utils.js';

/**
 * 手势：MediaPipe HandLandmarker（本地 wasm + 本地模型，画面不出本机）。
 *
 * 判定全部以「掌宽」（手腕 0 → 中指根 9）为基准做归一化，
 * 手离摄像头远近不会改变阈值；每个动作都要连续稳定若干帧，
 * 再配一个全局冷却，避免反复误触。
 *
 * 只向外抛事件，不直接改场景 —— 这样无摄像头时鼠标/触屏走同一套状态机。
 */

const G = CONFIG.gestures;

let video = null;
let landmarker = null;
let running = false;
let lastVideoTime = -1;
let lastDetect = 0;
let stream = null;
let previewCanvas = null;
const palmPrev = { x: 0, y: 0, init: false };
const lastRot = { x: 0, y: 0 };
let previewCtx = null;
let ready = false;

const listeners = new Map();
export function onGesture(name, fn) {
  if (!listeners.has(name)) listeners.set(name, []);
  listeners.get(name).push(fn);
}
function emit(name, payload) {
  const arr = listeners.get(name);
  if (arr) arr.forEach((fn) => fn(payload));
}

/* ---------------- 状态 ---------------- */
const smooth = { x: 0, y: 0, px: 0, py: 0, init: false };
let candAction = null;
let candCount = 0;
let lastActionAt = 0;
let pinchLatched = false;
const prevPalm = { x: 0.5, y: 0.5 };
const lastPointer = { x: 0, y: 0 };
let palmMotion = 0;
let pinchReleaseAt = 0;
let heartHold = 0;
let heartLatched = false;
let heartReleaseAt = 0;
let lastHandAt = 0;
let handsSeen = 0;

export const gestureDebug = {
  hands: 0,
  extended: 0,
  pinch: 0,
  heart: 0,
  action: '—',
  model: '未启动',
};

/* ---------------- 启动 ---------------- */

export async function initGestures(videoEl, canvasEl) {
  video = videoEl;
  previewCanvas = canvasEl;
  previewCtx = previewCanvas ? previewCanvas.getContext('2d') : null;
  if (previewCanvas) {
    previewCanvas.width = 360;
    previewCanvas.height = 270;
  }

  if (SIM_HAND) {
    // 合成手模式：不碰摄像头、不加载模型，只跑判定与拾取链路
    ready = true;
    running = true;
    emit('status', { state: 'ready', message: '合成手测试模式' });
    loop();
    return true;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    emit('status', { state: 'unsupported', message: '当前浏览器不支持摄像头' });
    return false;
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: CONFIG.camera.width },
        height: { ideal: CONFIG.camera.height },
        facingMode: 'user',
        frameRate: { ideal: 30, max: 30 },
      },
      audio: false,
    });
  } catch (e) {
    emit('status', { state: 'denied', message: '未获得摄像头权限' });
    return false;
  }

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  try { await video.play(); } catch (e) { /* 某些浏览器需要用户手势 */ }

  emit('status', { state: 'loading', message: '正在加载手势模型…' });

  let HandLandmarker, FilesetResolver;
  try {
    const MP = await import('../vendor/mediapipe/vision_bundle.mjs');
    HandLandmarker = MP.HandLandmarker;
    FilesetResolver = MP.FilesetResolver;
  } catch (e) {
    console.error('[gesture] 手势库加载失败', e);
    gestureDebug.model = '手势库加载失败';
    emit('status', { state: 'error', message: '手势库加载失败（不影响浏览）' });
    return false;
  }

  try {
    const vision = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: './vendor/hand_landmarker.task', delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      landmarker = await HandLandmarker.createFromOptions(vision, opts('GPU'));
      gestureDebug.model = 'GPU';
    } catch (e) {
      landmarker = await HandLandmarker.createFromOptions(vision, opts('CPU'));
      gestureDebug.model = 'CPU';
    }
  } catch (e) {
    console.error('[gesture] 模型初始化失败', e);
    gestureDebug.model = '模型初始化失败';
    emit('status', { state: 'error', message: '手势模型加载失败（不影响浏览）' });
    return false;
  }

  ready = true;
  running = true;
  emit('status', { state: 'ready', message: '手势已就绪' });
  loop();
  return true;
}

export function stopGestures() {
  running = false;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (video) video.srcObject = null;
  ready = false;
  emit('status', { state: 'off', message: '摄像头已关闭' });
}

export function gesturesReady() { return ready; }

/* ---------------- 逐帧识别 ---------------- */

// 无摄像头也能验证手势判定：?simhand=1 用合成手骨驱动同一条判定链路
const SIM_HAND = new URLSearchParams(location.search).has('simhand');

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);

  if (SIM_HAND) {
    const now = performance.now();
    if (now - lastDetect < 30) return;
    lastDetect = now;
    processHands(makeSimHands(now), now);
    return;
  }

  if (!video || video.readyState < 2 || !landmarker) return;
  const now = performance.now();
  if (now - lastDetect < 30) return;       // 约 30fps，省 GPU
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  lastDetect = now;

  let result;
  try {
    result = landmarker.detectForVideo(video, now);
  } catch (e) {
    return;
  }

  processHands(result?.landmarks || [], now);
}

function processHands(hands, now) {
  handsSeen = hands.length;
  gestureDebug.hands = hands.length;

  drawPreview(hands);

  if (hands.length === 0) {
    if (now - lastHandAt > 260) {
      if (STATE.handActive) emit('handlost');
      STATE.handActive = false;
      STATE.pointer.active = false;
      palmPrev.init = false;
      smooth.init = false;
      lastRot.x = lastRot.y = 0;
      heartLatched = false;
      candAction = null; candCount = 0;
      heartHold = 0;
      emit('heartProgress', 0);
    }
    return;
  }

  lastHandAt = now;
  STATE.handActive = true;

  const primary = hands[0];
  const m = measure(primary);
  gestureDebug.extended = m.extended;
  gestureDebug.pinch = +m.pinch.toFixed(2);

  // 光标：食指尖。镜像后与屏幕方向一致。
  const tip = primary[8];
  const nx = (CONFIG.camera.mirrored ? 1 - tip.x : tip.x) * 2 - 1;
  const ny = -(tip.y * 2 - 1);

  if (!smooth.init) {
    smooth.x = nx; smooth.y = ny; smooth.init = true;
  } else {
    const k = G.cursorSmoothing;
    smooth.x += (nx - smooth.x) * k;
    smooth.y += (ny - smooth.y) * k;
  }
  STATE.pointer.x = clamp(smooth.x, -1.2, 1.2);
  STATE.pointer.y = clamp(smooth.y, -1.2, 1.2);
  if (!STATE.pointer.active) {
    STATE.pointer.active = true;
    emit('pointerenter');
  }
  emit('pointer', { x: STATE.pointer.x, y: STATE.pointer.y, raw: { x: nx, y: ny } });

  // 指尖还在大幅移动时，不判捏合：避免「手扫过」被当成一次拾取
  const cursorMoved = Math.hypot(STATE.pointer.x - lastPointer.x, STATE.pointer.y - lastPointer.y);
  lastPointer.x = STATE.pointer.x;
  lastPointer.y = STATE.pointer.y;

  // 手掌移动 → 空间旋转。
  // 这里只发「位移量」，由 main 累加：主轴可以一直转下去（360°），
  // 不会因为手回到画面中央就被拽回去。
  if (G.rotateGain && m.extended >= G.openFingers && m.pinch > G.pinchRelease) {
    const palm = primary[9];
    const px = CONFIG.camera.mirrored ? 1 - palm.x : palm.x;
    const py = palm.y;

    if (!palmPrev.init) {
      palmPrev.x = px;
      palmPrev.y = py;
      palmPrev.init = true;
    }
    let dx = px - palmPrev.x;
    let dy = py - palmPrev.y;
    palmPrev.x = px;
    palmPrev.y = py;

    // 抖动死区 + 轻度平滑：手不动的时候画面必须完全静止
    dx = Math.abs(dx) < G.rotateDeadzone ? 0 : dx * 0.72 + lastRot.x * 0.28;
    dy = Math.abs(dy) < G.rotateDeadzone ? 0 : dy * 0.72 + lastRot.y * 0.28;
    lastRot.x = dx;
    lastRot.y = dy;

    emit('rotate', {
      dx: dx * G.rotateGain,
      dy: dy * G.rotateGain,
      active: true,
      speed: Math.abs(dx) + Math.abs(dy),
    });
  } else {
    palmPrev.init = false;
    lastRot.x = 0;
    lastRot.y = 0;
    emit('rotate', { dx: 0, dy: 0, active: false });
  }

  // 双手比心
  if (hands.length >= 2) {
    const heart = detectHeart(hands[0], hands[1]);
    gestureDebug.heart = heart.score;
    if (heart.ok) {
      heartHold += 32;
      emit('heartProgress', clamp(heartHold / G.heart.holdMs, 0, 1));
      if (heartHold >= G.heart.holdMs && !heartLatched) {
        heartLatched = true;
        heartReleaseAt = now;
        emit('heart');
      }
    } else {
      heartHold = Math.max(0, heartHold - 48);
      if (heartHold === 0) heartLatched = false;
      emit('heartProgress', clamp(heartHold / G.heart.holdMs, 0, 1));
    }
  } else {
    heartHold = Math.max(0, heartHold - 60);
    if (heartHold === 0) { heartLatched = false; emit('heartProgress', 0); }
  }


  if (!G.enabled) return;

  // 手移到画面边缘时关键点会丢失，这时判姿态基本都是噪声
  if (!inFrame(primary)) { candAction = null; candCount = 0; return; }

  // 手掌位移（做一点平滑，容忍单帧抖动）：手一直在动的时候不判张手/握拳
  const dPalm = Math.hypot(primary[9].x - prevPalm.x, primary[9].y - prevPalm.y);
  prevPalm.x = primary[9].x;
  prevPalm.y = primary[9].y;
  palmMotion += (dPalm - palmMotion) * 0.25;
  const still = palmMotion < G.stillTolerance;

  let action = classify(m, hands.length);
  if (action === 'pick' && cursorMoved > G.aimTolerance) action = null;
  // 已经是这个状态就别再发了，否则冷却会把真正想做的动作挡掉
  if (action === 'dissolve' && STATE.mode !== 'ASSEMBLED') action = null;
  if (action === 'assemble' && STATE.mode !== 'DISSOLVED') action = null;
  if ((action === 'dissolve' || action === 'assemble') && !still) action = null;
  if ((action === 'dissolve' || action === 'assemble') && now - lastActionAt < G.cooldownMs) action = null;

  gestureDebug.action = action || '—';

  if (action && action === candAction) {
    candCount++;
  } else {
    candAction = action;
    candCount = action ? 1 : 0;
  }

  const need = action === 'pick' ? G.pinchFrames : G.stableFrames;
  if (action && candCount >= need) {
    lastActionAt = now;
    candAction = null;
    candCount = 0;
    if (action === 'pick') pinchLatched = true;   // 真正发出去之后才上锁
    emit(action, action === 'pick' ? { x: STATE.pointer.x, y: STATE.pointer.y } : undefined);
  }
}

/** 关键点是否都稳稳落在画面里 */
function inFrame(lm) {
  const ids = [0, 4, 8, 12, 16, 20];
  for (const i of ids) {
    const p = lm[i];
    if (!p || p.x < 0.02 || p.x > 0.98 || p.y < 0.02 || p.y > 0.98) return false;
  }
  return true;
}

/**
 * 合成手：?simhand=pinch|heart|open|fist 用来在没有摄像头时验证判定链路
 * （不影响正常使用，只有在带这个参数时才会走）
 */
const SIM_KIND = new URLSearchParams(location.search).get('simhand') || '';

function handTemplate() {
  return [
    [0.50, 0.72], [0.46, 0.66], [0.44, 0.60], [0.45, 0.50], [0.455, 0.405],
    [0.47, 0.52], [0.47, 0.45], [0.47, 0.415], [0.455, 0.405],
    [0.52, 0.55], [0.55, 0.44], [0.55, 0.36], [0.55, 0.30],
    [0.60, 0.55], [0.62, 0.44], [0.62, 0.37], [0.62, 0.32],
    [0.66, 0.58], [0.68, 0.47], [0.68, 0.41], [0.68, 0.36],
  ];
}

function makePinchHand(now) {
  const cycle = (now / 1000) % 2.1;
  const pinched = cycle < 1.2;
  const lm = handTemplate().map(([x, y]) => ({ x, y, z: 0 }));
  lm[8].x = 0.455 + (pinched ? 0.012 : 0.13);   // 松开时食指尖移开
  return [lm];
}

function makeHeartHands() {
  // 大手心：两个食指尖在上方相碰，两个拇指尖在下方相碰
  const right = handTemplate().map(([x, y]) => ({ x, y, z: 0 }));
  right[0] = { x: 0.62, y: 0.68, z: 0 };   // 腕
  right[4] = { x: 0.52, y: 0.60, z: 0 };   // 拇指尖
  right[8] = { x: 0.49, y: 0.44, z: 0 };   // 食指尖
  right[5] = { x: 0.58, y: 0.55, z: 0 };
  right[9] = { x: 0.60, y: 0.55, z: 0 };
  right[6] = { x: 0.56, y: 0.50, z: 0 };
  right[7] = { x: 0.52, y: 0.47, z: 0 };

  const left = right.map((p) => ({ x: 1 - p.x, y: p.y, z: 0 }));
  return [right, left];
}

function makeOpenHand() {
  const lm = handTemplate().map(([x, y]) => ({ x, y, z: 0 }));
  lm[8] = { x: 0.47, y: 0.30, z: 0 };
  lm[12] = { x: 0.55, y: 0.26, z: 0 };
  lm[16] = { x: 0.62, y: 0.28, z: 0 };
  lm[20] = { x: 0.68, y: 0.32, z: 0 };
  return [lm];
}

function makeFist() {
  const lm = handTemplate().map(([x, y]) => ({ x, y, z: 0 }));
  lm[8] = { x: 0.50, y: 0.56, z: 0 };
  lm[12] = { x: 0.56, y: 0.57, z: 0 };
  lm[16] = { x: 0.60, y: 0.58, z: 0 };
  lm[20] = { x: 0.64, y: 0.60, z: 0 };
  return [lm];
}

function makeSimHands(now) {
  if (SIM_KIND === 'heart') return makeHeartHands();
  if (SIM_KIND === 'open') return makeOpenHand();
  if (SIM_KIND === 'fist') return makeFist();
  return makePinchHand(now);
}

/* ---------------- 判定 ---------------- */

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function measure(lm) {
  const palm = Math.max(dist(lm[0], lm[9]), 1e-5);
  let extended = 0;
  [[8, 6], [12, 10], [16, 14], [20, 18]].forEach(([tip, pip]) => {
    if (dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.22) extended++;
  });
  const pinch = dist(lm[4], lm[8]) / palm;
  const indexOpen = dist(lm[8], lm[0]) > dist(lm[5], lm[0]) * G.indexOpenRatio;
  return { extended, palm, pinch, indexOpen };
}

function classify(m, handCount) {
  if (m.palm < G.minHandSize) return null;

  // 捏合：拇指食指靠近，且不是握拳（握拳时食指也是弯的）
  const pinching = m.pinch < G.pinchRatio && (m.indexOpen || m.extended >= 2);
  if (pinching) return pinchLatched ? null : 'pick';
  if (m.pinch > G.pinchRelease) pinchLatched = false;

  // 阅读态只认「再捏一次」，姿态手势一律忽略
  if (STATE.reading) return null;

  // 张手 / 握拳：单手才判，避免比心时两双手被当成一张一握
  if (handCount === 1) {
    if (m.extended >= G.openFingers && m.pinch > G.pinchRelease) return 'dissolve';
    if (m.extended <= G.fistFingers && !m.indexOpen) return 'assemble';
  }
  return null;
}

/**
 * 双手比心：
 * 每只手的拇指与食指弯成半个心（指尖彼此靠近），两只手再拼在一起。
 * 用掌宽归一化，并限定两手高度接近。
 */
function detectHeart(a, b) {
  const pa = Math.max(dist(a[0], a[9]), 1e-5);
  const pb = Math.max(dist(b[0], b[9]), 1e-5);
  const avg = (pa + pb) * 0.5;

  // 两只手要并在一起，且大致齐平
  const wrists = dist(a[0], b[0]) / avg;
  const heightGap = Math.abs(a[9].y - b[9].y);
  const close = wrists < 3.4 && heightGap < 0.3;

  // 形态一：大手心 —— 两个食指尖在上方相碰，两个拇指尖在下方相碰
  const dIndex = dist(a[8], b[8]) / avg;
  const dThumb = dist(a[4], b[4]) / avg;
  const bigHeart = dIndex < 1.35 && dThumb < 1.9;

  // 形态二：指心 —— 每只手的拇指食指先捏成半个心，两只手再凑近
  const curlA = dist(a[4], a[8]) / pa;
  const curlB = dist(b[4], b[8]) / pb;
  const tips = [dist(a[4], b[4]), dist(a[4], b[8]), dist(a[8], b[4]), dist(a[8], b[8])];
  const nearest = Math.min(...tips) / avg;
  const fingerHeart = curlA < 0.72 && curlB < 0.72 && nearest < 1.5;

  const ok = close && (bigHeart || fingerHeart);
  const tightness = Math.min(dIndex, nearest);
  const score = ok ? clamp(1 - tightness / 2, 0.35, 1) : 0;

  return { ok, score, nearest, wrists, curlA, curlB };
}

/* ---------------- 预览画面 ---------------- */

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

const TIP_IDX = [4, 8, 12, 16, 20];
const PALM_IDX = [0, 5, 9, 13, 17];

// 骨架配色：掌心一侧偏暖金，指尖一侧偏冰蓝
const BONE_FROM = [255, 214, 160];
const BONE_TO = [168, 219, 255];

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
/** 预览底色：一小块深空，不是摄像头画面 */
function drawPreviewBackdrop(ctx, w, h, t) {
  const g = ctx.createRadialGradient(w * 0.5, h * 0.46, 2, w * 0.5, h * 0.55, w * 0.82);
  g.addColorStop(0, '#0e1c2e');
  g.addColorStop(0.45, '#081120');
  g.addColorStop(1, '#03060c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 背后一团极淡的冷光，让骨架有「悬浮在光里」的感觉
  const halo = ctx.createRadialGradient(w * 0.5, h * 0.5, 2, w * 0.5, h * 0.5, w * 0.46);
  halo.addColorStop(0, 'rgba(120,180,230,0.16)');
  halo.addColorStop(0.5, 'rgba(90,140,200,0.07)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // 细密星点，缓慢呼吸
  ctx.save();
  for (let i = 0; i < 34; i++) {
    const sx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const sy = (Math.sin(i * 78.233) * 41551.2345) % 1;
    const x = Math.abs(sx) * w;
    const y = Math.abs(sy) * h;
    const tw = 0.35 + 0.35 * Math.sin(t * 0.9 + i);
    ctx.fillStyle = `rgba(190,220,255,${0.05 + tw * 0.12})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.6 + (i % 3) * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 四角极细的取景刻度
  ctx.save();
  ctx.strokeStyle = 'rgba(255,211,154,0.16)';
  ctx.lineWidth = 1;
  const m = 7, len = 9;
  [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]].forEach(([x, y, dx, dy]) => {
    ctx.beginPath();
    ctx.moveTo(x, y + dy * len);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * len, y);
    ctx.stroke();
  });
  ctx.restore();
}

/** 没有手的时候：一圈呼吸的虚线，提示把手放进来 */
function drawPreviewIdle(ctx, w, h, t) {
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.4);
  ctx.save();
  ctx.strokeStyle = `rgba(158,215,255,${0.10 + pulse * 0.10})`;
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 7]);
  ctx.lineDashOffset = -t * 10;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.5, w * 0.19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** 画一截带渐变的骨架，先柔光后实线 */
function drawBone(ctx, a, b, width, alpha, blur, blurColor) {
  const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
  grad.addColorStop(0, rgba(BONE_FROM, 1));
  grad.addColorStop(1, rgba(BONE_TO, 1));

  ctx.strokeStyle = grad;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.shadowBlur = blur;
  ctx.shadowColor = blurColor;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

/** 发光关节：中心亮核 + 一圈柔光 */
function drawJoint(ctx, p, r, core, glow, glowColor) {
  const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
  g.addColorStop(0, core);
  g.addColorStop(0.32, glow);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r * 3.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawSkeleton(ctx, lm, w, h, t, opts) {
  // 掌心：一层极淡的体积感
  const palm = new Path2D();
  PALM_IDX.forEach((i, n) => {
    const p = lm[i];
    if (n === 0) palm.moveTo(p.x, p.y);
    else palm.lineTo(p.x, p.y);
  });
  ctx.save();
  const pg = ctx.createRadialGradient(lm[9].x, lm[9].y, 1, lm[9].x, lm[9].y, opts.spread * 0.6);
  pg.addColorStop(0, 'rgba(255,226,180,0.26)');
  pg.addColorStop(0.55, 'rgba(150,200,240,0.10)');
  pg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = pg;
  ctx.fill(palm);
  ctx.restore();

  // 第一层：柔光（宽、低透明度）
  CONNECTIONS.forEach(([i, j]) => {
    drawBone(ctx, lm[i], lm[j], opts.line * 3.6, 0.12, 10, 'rgba(255,205,150,0.55)');
  });
  // 第二层：细实线
  CONNECTIONS.forEach(([i, j]) => {
    drawBone(ctx, lm[i], lm[j], opts.line * 0.6, 0.92, 1.6, 'rgba(160,215,255,0.4)');
  });

  // 关节
  lm.forEach((p, i) => {
    if (i === 0) {
      drawJoint(ctx, p, opts.line * 2.4, 'rgba(255,226,180,0.92)', 'rgba(255,196,130,0.30)', 'gold');
    } else if (TIP_IDX.includes(i)) {
      drawJoint(ctx, p, opts.line * 1.6, 'rgba(246,252,255,0.98)', 'rgba(150,215,255,0.42)', 'ice');
    } else {
      drawJoint(ctx, p, opts.line * 0.9, 'rgba(190,228,255,0.80)', 'rgba(120,190,240,0.24)', 'ice');
    }
  });

  // 指尖再点一枚小环，像星图的节点
  TIP_IDX.forEach((i) => {
    const p = lm[i];
    ctx.save();
    ctx.strokeStyle = 'rgba(180,225,255,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, opts.line * 3.1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  });

  // 食指尖的取景括弧，随呼吸轻微缩放
  const tip = lm[8];
  const r = opts.line * 7 + Math.sin(t * 2.2) * 1.6;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,217,164,0.8)';
  ctx.lineWidth = 1.1;
  for (let k = 0; k < 4; k++) {
    const a0 = k * Math.PI / 2 + 0.34;
    const a1 = a0 + Math.PI / 2 - 0.68;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, r, a0, a1);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPreview(hands) {
  if (!previewCtx) return;
  const w = previewCanvas.width, h = previewCanvas.height;
  const ctx = previewCtx;
  const t = performance.now() / 1000;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  drawPreviewBackdrop(ctx, w, h, t);

  if (!hands || hands.length === 0) {
    drawPreviewIdle(ctx, w, h, t);
    return;
  }

  // 只取手：把手的关键点框裁剪放大，画面里永远不出现脸和背景
  let minx = 1, miny = 1, maxx = 0, maxy = 0;
  hands.forEach((lm) => lm.forEach((p) => {
    if (p.x < minx) minx = p.x;
    if (p.y < miny) miny = p.y;
    if (p.x > maxx) maxx = p.x;
    if (p.y > maxy) maxy = p.y;
  }));
  const bw = Math.max(maxx - minx, 0.045);
  const bh = Math.max(maxy - miny, 0.045);
  const bx = (minx + maxx) / 2;
  const by = (miny + maxy) / 2;

  // 手填满画面 66%~72%，留一点呼吸空间
  // 上限防止手跑到画面边缘时被放得过大
  const k = Math.min((w * 0.78) / bw, (h * 0.80) / bh, w * 1.35);
  const mir = CONFIG.camera.mirrored ? -1 : 1;

  const mapped = hands.map((lm) => lm.map((p) => ({
    x: w * 0.5 + (p.x - bx) * k * mir,
    y: h * 0.5 + (p.y - by) * k,
  })));

  // 指尖光标与骨架用同一套映射，位置才对得上
  // 线宽用固定像素：面板只有一百多 px 宽，太细会糊成一团
  const opts = { line: 2.8, spread: bh * k };

  ctx.save();
  mapped.forEach((lm) => drawSkeleton(ctx, lm, w, h, t, opts));
  ctx.restore();

  // 边缘压暗，让画面聚焦在手本身
  const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.28, w * 0.5, h * 0.5, w * 0.72);
  vg.addColorStop(0, 'rgba(3,6,12,0)');
  vg.addColorStop(1, 'rgba(3,6,12,0.72)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
}

/** 暂停/恢复识别（例如用户关闭摄像头画面时保留流） */
export function setGestureActive(v) {
  G.enabled = v;
  if (!v) {
    candAction = null; candCount = 0;
    emit('rotate', { x: 0, y: 0, active: false });
    emit('heartProgress', 0);
  }
}
