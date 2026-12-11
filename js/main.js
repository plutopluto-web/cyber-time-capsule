import * as THREE from 'three';
import { CONFIG, STATE, applyQuality } from './config.js';
import { initScene, scene, camera, renderer, composer, root, updateEnvironment, setAmbientDim, setBgScroll } from './scene.js';
import {
  initCapsule, updateCapsule, resizeCapsule, setAssembled as setCapsuleAssembled,
  isAssembled, morphValue, pulse, setCapsuleVisible, stormEnergy, setDustTint,
} from './capsule.js';
import {
  initObjects, updateObjects, items, hitTargets, getItem, focusItem, burstAllItems,
} from './objects.js';
import { initSecret, showHeart, hideSecret, updateSecret, secretVisible } from './secret.js';
import { initEffects, updateEffects, triggerMeteor, focusFxEnter, focusFxExit } from './effects.js';
import * as UI from './ui.js';
import * as Audio from './audio.js';
import {
  initGestures, stopGestures, onGesture, gestureDebug, gesturesReady,
} from './gestures.js';
import { damp, clamp } from './utils.js';

applyQuality();

const canvas = document.getElementById('scene');
initScene(canvas);
initCapsule();

// 爆发的「气浪」：胶囊炸开/收拢的一瞬间把镜头往后推一下，再弹回来。
// 不做抖动、不做闪光，只是极轻的一推，让粒子炸出来有重量感。
let camRecoil = 0;
let camBaseZ = camera.position.z;

initSecret();
initEffects();

UI.initUI({
  onHeartClick: () => onHeartTapped('click'),
});

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

let hoveredItem = null;
let browseRotation = { x: 0, y: 0 };
const selection = document.createElement('button');
selection.id = 'orbit-selection';
selection.hidden = true;
selection.addEventListener('click', () => { if (hoveredItem) openItem(hoveredItem); });
document.body.appendChild(selection);
function frontItem() {
  let best = null, bestScore = -Infinity;
  root.updateMatrixWorld(true);
  for (const it of items) {
    if (!it.group.visible) continue;
    const p = it.scatter.pos.clone().applyMatrix4(it.group.parent.matrixWorld);
    const score = p.z - Math.abs(p.x) * 0.5;
    if (score > bestScore) { best = it; bestScore = score; }
  }
  return best;
}
let pendingFocus = null;
let focusTimer = null;
let mouseUntil = 0;
let lastHoverCheck = 0;
let entered = false;
let secretTimer = null;
let secretPlayStart = 0;
let secretDuration = 0;
let secretUiPlaying = false;

/* ---------------- 文案 ---------------- */

function updateHint() {
  const hand = gesturesReady();
  if (STATE.mode === 'SECRET') {
    UI.setHint('播放那段声音 · 让粒子跟着它呼吸', 'ESC 返回');
    return;
  }
  if (STATE.reading) {
    const kind = STATE.focused?.kind;
    if (kind === 'letter') {
      if (hand && UI.letterScrollable() && !UI.letterAtEnd()) {
        UI.setHint('手掌上下移动 · 继续读这封信', '捏合 · 翻页');
      } else {
        UI.setHint('慢慢读完 · 在信末比个心', hand ? '或点击爱心' : '点击爱心');
      }
    }
    else if (kind === 'wish') UI.setHint('愿望已经寄往 2026 的尽头', '返回 · 看它变成流星');
    else UI.setHint('看完之后，返回记忆空间', hand ? '再捏一次 · 它会化作流星' : '点击返回 · 它会化作流星');
    return;
  }
  if (STATE.mode === 'ASSEMBLED') {
    UI.setHint(hand ? '张开手掌，让胶囊散开' : '点击画面，唤醒记忆', '');
  } else {
    UI.setHint(hand ? '左右拨动时间 · 捏合取出面前的记忆' : '左右拖动时间 · 点击下方标题打开', hand ? '握拳 · 收起' : '← → 切换 · Enter 打开');
  }
}

/* ---------------- 状态切换 ---------------- */

function dissolveCapsule() {
  if (STATE.reading) return;
  if (STATE.mode !== 'ASSEMBLED') return;
  STATE.mode = 'DISSOLVED';
  camRecoil = 1.05;
  setCapsuleAssembled(false);
  pulse();
  burstAllItems();
  updateHint();
  if (!dissolveCapsule._hinted) {
    dissolveCapsule._hinted = true;
    UI.showToast('胶囊解构了 · 去挑一件记忆', 2200);
  }
}

function assembleCapsule() {
  if (STATE.reading) return;
  if (STATE.mode !== 'DISSOLVED') return;
  STATE.mode = 'ASSEMBLED';
  camRecoil = 0.72;
  setCapsuleAssembled(true);
  pulse();
  updateHint();
}

function focusNow(item) {
  clearTimeout(focusTimer);
  pendingFocus = null;
  if (!item || STATE.reading) return;

  browseRotation = { ...STATE.rotationTarget };
  STATE.rotateVel = 0;
  STATE.focused = item;
  STATE.mode = 'FOCUS';
  STATE.reading = true;
  // 空间回正：物件是往「镜头正前方」飞的，视角歪着就会落在偏处
  // 保持浏览姿态，focusOn 已把镜头中心换算到局部坐标。
  focusItem(item);
  focusFxEnter(item);
  // 其他记忆退到暗处，画面上只留下被选中的这一件
  items.forEach((it) => { it.group.visible = it === item; });
  setCapsuleVisible(false);
  clearHover();

  switch (item.kind) {
    case 'photo':
      UI.openPhotoReader(item.data);
      break;
    case 'memory':
      UI.openMemoryReader(item.data);
      break;
    case 'letter':
      UI.openLetterReader(CONFIG.letter, { unlocked: STATE.unlocked });
      break;
    case 'wish':
      UI.openWishReader(CONFIG.wish);
      break;
    default:
      break;
  }
  updateHint();
}

function openItem(item) {
  if (!item || STATE.reading) return;
  if (STATE.mode === 'ASSEMBLED') {
    // 从封存状态直接点开：先让胶囊散开，再让物件飞出来
    dissolveCapsule();
    pendingFocus = item;
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      if (pendingFocus === item) focusNow(item);
    }, 640);
    return;
  }
  focusNow(item);
}

function closeFocus({ silent = false } = {}) {
  const item = STATE.focused;
  if (!item) return;
  focusFxExit();
  item.closeUp();
  items.forEach((it) => { it.group.visible = true; });
  setCapsuleVisible(true);
  STATE.focused = null;
  STATE.reading = false;
  STATE.mode = 'DISSOLVED';
  Object.assign(STATE.rotationTarget, browseRotation);
  UI.closeReader();
  UI.showSecretPlayer(false);
  // 关掉任何一件记忆，天上都会划过流星；走法和颜色按类型区分
  const METEOR_TOAST = {
    wish: '愿望化作一颗流星，寄往未来',
    photo: '照片化作三道流星，闪过这一年',
    memory: '回忆化作一颗流星，慢慢退场',
    letter: '这封信烧成一缕流星，寄出去了',
  };
  triggerMeteor(item.kind);
  if (METEOR_TOAST[item.kind]) UI.showToast(METEOR_TOAST[item.kind], 2600);
  setCapsuleAssembled(false);
  if (!silent) updateHint();
}

/* ---------------- 隐藏彩蛋 ---------------- */

const UNLOCK_KEY = `cyber-capsule-unlocked-${CONFIG.meta.year}`;

function loadUnlockState() {
  try {
    STATE.unlocked = localStorage.getItem(UNLOCK_KEY) === '1';
  } catch (e) {
    STATE.unlocked = false;
  }
}

function saveUnlockState() {
  try { localStorage.setItem(UNLOCK_KEY, '1'); } catch (e) { /* 隐私模式忽略 */ }
}

function onHeartTapped(source) {
  if (!STATE.focused || STATE.focused.kind !== 'letter') return;
  if (STATE.unlocked) {
    playSecret();
    return;
  }
  unlockSecret();
}

function unlockSecret() {
  if (STATE.unlocked) return;
  STATE.unlocked = true;
  saveUnlockState();

  UI.markUnlocked();
  UI.setHeartProgress(0);
  UI.showToast('彩蛋被点亮了', 2400);

  const letter = STATE.focused;
  focusFxExit();
  if (letter) letter.closeUp();
  STATE.focused = null;
  UI.closeReader();

  STATE.reading = true;          // 彩蛋期间不让空间乱转
  STATE.mode = 'SECRET';
  // 彩蛋独占画面：记忆物件与胶囊都退场
  items.forEach((it) => { it.group.visible = false; });
  setCapsuleVisible(false);
  showHeart();
  updateHint();

  clearTimeout(secretTimer);
  secretTimer = setTimeout(() => {
    UI.showSecretPlayer(true);
    playSecret();
  }, 2500);
}

async function playSecret() {
  if (!STATE.unlocked) return;

  if (!secretVisible()) {
    focusFxExit();
    if (STATE.focused) STATE.focused.closeUp();
    STATE.focused = null;
    UI.closeReader();
    STATE.reading = true;
    STATE.mode = 'SECRET';
    items.forEach((it) => { it.group.visible = false; });
    setCapsuleVisible(false);
    showHeart();
  }

  const ok = await Audio.playSecret();
  UI.setSecretPlaying(ok);
  secretUiPlaying = ok;
  secretPlayStart = performance.now();
  secretDuration = Audio.secretDuration();
  UI.showSecretPlayer(true);
  updateHint();
  if (!ok) UI.showToast('声音文件没有加载成功', 3000);
}

function leaveSecret() {
  clearTimeout(secretTimer);
  Audio.stopSecret();
  hideSecret();
  UI.setSecretPlaying(false);
  secretUiPlaying = false;
  UI.showSecretPlayer(false);
  items.forEach((it) => { it.group.visible = true; });
  setCapsuleVisible(true);
  STATE.reading = false;
  STATE.mode = 'DISSOLVED';
  updateHint();
}

/* ---------------- 光标与拾取 ---------------- */

function clearHover() {
  if (hoveredItem) {
    hoveredItem.setHovered(false);
    hoveredItem = null;
  }
}

const PICK_RADIUS = { photo: 118, memory: 96, letter: 108, wish: 96 };
const tmpVec = new THREE.Vector3();
const tmpCorner = new THREE.Vector3();
const tmpCenter = new THREE.Vector3();

/**
 * 拾取：先用射线打真实命中面，没打中则退到「屏幕投影椭圆」。
 * 椭圆按物件在屏幕上的真实投影尺寸算，靠后、倾斜的卡片也会有一个
 * 好按的判定区，不再是固定像素圆。
 * factor > 1 表示放宽（最后的兜底吸附）。
 */
function pickAt(x, y, factor = 1) {
  ndc.set(x, y);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(hitTargets, false);
  if (hits.length) return getItem(hits[0].object);

  const w = canvas.clientWidth || 1;
  const h = canvas.clientHeight || 1;
  const px = (x * 0.5 + 0.5) * w;
  const py = (-y * 0.5 + 0.5) * h;

  let best = null;
  let bestScore = Infinity;
  let secondScore = Infinity;

  for (const it of items) {
    if (!it.group.visible) continue;
    const size = it.pickSize || { w: 1.2, h: 1.2 };

    it.group.getWorldPosition(tmpCenter);
    const dist = camera.position.distanceTo(tmpCenter);

    // 物件局部 X / Y 轴上的半宽半点，投影到屏幕，得到像素半径
    tmpCenter.copy(tmpCenter).project(camera);
    tmpCorner.set(size.w * 0.5, 0, 0).applyMatrix4(it.group.matrixWorld).project(camera);
    let halfW = Math.abs(tmpCorner.x - tmpCenter.x) * 0.5 * w;
    tmpCorner.set(0, size.h * 0.5, 0).applyMatrix4(it.group.matrixWorld).project(camera);
    let halfH = Math.abs(tmpCorner.y - tmpCenter.y) * 0.5 * h;

    // 太小的物件给一个最小可点面积；越远越放宽一点
    const farBoost = 1 + clamp((dist - 12) / 14, 0, 0.55);
    halfW = Math.max(halfW * farBoost, PICK_RADIUS[it.kind] * 0.42 * factor);
    halfH = Math.max(halfH * farBoost, PICK_RADIUS[it.kind] * 0.42 * factor);

    const cx = (tmpVec.copy(tmpCenter).x * 0.5 + 0.5) * w;
    const cy = (-tmpVec.y * 0.5 + 0.5) * h;
    const d = Math.hypot((px - cx) / (halfW * factor), (py - cy) / (halfH * factor));
    if (d > 1) continue;

    // 同分时优先离镜头近的（后面的卡片不会挡住前面的）
    const score = d * 1000 + dist;
    if (score < bestScore) { secondScore = bestScore; bestScore = score; best = it; }
    else if (score < secondScore) secondScore = score;
  }

  if (factor > 1 && best && secondScore < bestScore * 1.12) return null;
  return best;
}

function updateHover(now) {
  if (now - lastHoverCheck < 55) return;
  lastHoverCheck = now;

  if (STATE.reading || STATE.mode !== 'DISSOLVED') {
    selection.hidden = true;
    clearHover();
    UI.setCursor(STATE.pointer.x, STATE.pointer.y, false);
    return;
  }

  const item = frontItem();
  selection.hidden = !item;
  if (item) {
    const labels = { photo: "照片", memory: "回忆", letter: "写给你的信", wish: "未来愿望" };
    selection.textContent = `${labels[item.kind]} · ${item.data?.date || item.data?.title || "取出这段记忆"}　↗`;
  }
  if (item !== hoveredItem) {
    if (hoveredItem) hoveredItem.setHovered(false);
    if (item) item.setHovered(true);
    hoveredItem = item;
  }
  const showFingerCursor = STATE.handActive && now > mouseUntil;
  UI.setCursor(STATE.pointer.x, STATE.pointer.y, false);
}

let pickTried = 0;
let pickOpened = 0;
let pickLast = '—';

function handlePick() {
  pickTried++;
  if (STATE.mode === 'SECRET') {          // 声音彩蛋：捏合直接退出
    leaveSecret();
    UI.showToast('回到记忆空间', 1400);
    return;
  }
  if (STATE.reading) {
    // 信比一屏长：捏合先翻页，翻到底才关闭，手势也能读到最后一页
    if (STATE.focused?.kind === 'letter' && UI.letterScrollable() && !UI.letterAtEnd()) {
      UI.scrollLetterPage(1);
      UI.showToast('继续读 · 捏合翻页', 1200);
      return;
    }
    closeFocus();
    return;
  }
  // 优先打开「已经高亮的那一件」，再退到吸附，保证所见即所选
  const lit = hoveredItem && hoveredItem.group.visible ? hoveredItem : null;
  if (STATE.mode === 'ASSEMBLED') { dissolveCapsule(); return; }
  const item = lit || frontItem();
  if (item) {
    pickOpened++;
    pickLast = item.kind;
    openItem(item);
  } else {
    pickLast = 'miss';
    UI.showToast('把指尖移到想打开的那件上，再捏一下', 1800);
  }
}

/* ---------------- 鼠标 / 触屏 ---------------- */

const drag = { active: false, moved: 0, lastX: 0, lastY: 0, id: null };

function setPointerFromEvent(e) {
  STATE.pointer.x = (e.clientX / innerWidth) * 2 - 1;
  STATE.pointer.y = -(e.clientY / innerHeight) * 2 + 1;
  STATE.pointer.active = true;
}

canvas.addEventListener('pointerdown', (e) => {
  if (!entered) return;
  drag.active = true;
  drag.moved = 0;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  drag.id = e.pointerId;
  canvas.setPointerCapture?.(e.pointerId);
  document.body.classList.remove('hand-mode');
  mouseUntil = performance.now() + 1800;
  setPointerFromEvent(e);
});

canvas.addEventListener('pointermove', (e) => {
  if (!entered) return;
  setPointerFromEvent(e);
  mouseUntil = performance.now() + 2200;
  document.body.classList.remove('hand-mode');

  if (!drag.active) return;
  const dx = e.clientX - drag.lastX;
  const dy = e.clientY - drag.lastY;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  drag.moved += Math.abs(dx) + Math.abs(dy);

  if (!STATE.reading) {
    // 主轴不限位：可以一直转到任意角度；俯仰保留一点上限避免翻过去
    STATE.rotationTarget.y -= dx * 0.0034;
    STATE.rotationTarget.x = clamp(STATE.rotationTarget.x + dy * 0.0024, -0.62, 0.62);
    STATE.rotateVel = -dx * 0.0034;
    STATE.rotateIdleAt = performance.now();
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!entered) return;
  const wasDrag = drag.moved > 9;
  drag.active = false;
  setPointerFromEvent(e);
  if (wasDrag) return;

  if (STATE.mode === 'SECRET') return;

  if (STATE.reading) return;   // 阅读层自己有点击区域

  const item = pickAt(STATE.pointer.x, STATE.pointer.y);
  if (item) {
    openItem(item);
  } else {
    if (isAssembled()) dissolveCapsule();
    else assembleCapsule();
  }
});

canvas.addEventListener('pointercancel', () => { drag.active = false; });

canvas.addEventListener('wheel', (e) => {
  if (STATE.reading) return;
  e.preventDefault();
  camera.position.z = clamp(camera.position.z + e.deltaY * 0.006, 12.2, 26);
}, { passive: false });

/* ---------------- 界面按钮 ---------------- */

document.getElementById('btn-enter').addEventListener('click', async () => {
  if (entered) return;
  entered = true;
  UI.enterExperience();
  UI.setNeedsCamera(true);

  try {
    await Audio.initAudio();
    Audio.startBgm();
    UI.setMusicState(Audio.isBgmOn());
  } catch (e) {
    console.warn(e);
  }

  // 用户已经点了「开启胶囊」，这时候再请求摄像头，属于可预期的动作
  // 不想开摄像头可以加 ?nocam=1
  if (!new URLSearchParams(location.search).has('nocam')) {
    setTimeout(() => { if (!gesturesReady()) enableCamera(); }, 700);
  }
  setTimeout(() => UI.setNeedsCamera(false), 5200);
});

document.getElementById('btn-music').addEventListener('click', () => {
  Audio.resumeAudio();
  const on = Audio.toggleBgm();
  if (on) Audio.startBgm();
  UI.setMusicState(on);
  UI.showToast(on ? '背景音乐 · 开' : '背景音乐 · 关', 1400);
});

document.getElementById('btn-camera').addEventListener('click', () => {
  if (gesturesReady()) {
    stopGestures();
    UI.setCameraButton(false, '手势');
    UI.setCameraPanel(false);
    UI.setHandMode(false);
    UI.setCursor(0, 0, false);
    updateHint();
    UI.showToast('手势已关闭，鼠标与触屏依然可用', 2200);
  } else {
    enableCamera();
  }
});

document.getElementById('reader-close').addEventListener('click', () => {
  if (STATE.mode === 'SECRET') leaveSecret();
  else if (STATE.focused) closeFocus();
});

document.getElementById('reader-scrim').addEventListener('click', () => {
  if (STATE.focused) closeFocus();
});

document.getElementById('sp-close').addEventListener('click', () => leaveSecret());

document.addEventListener('keydown', (e) => {
  if (STATE.mode === 'DISSOLVED' && !STATE.reading && ['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) {
    e.preventDefault();
    if (e.key === 'Enter') handlePick();
    else { STATE.rotationTarget.y += (e.key === 'ArrowLeft' ? 1 : -1) * Math.PI * 2 / items.length; STATE.rotateVel = 0; STATE.rotateIdleAt = performance.now(); }
  }
  if (e.key === 'Escape') {
    if (STATE.mode === 'SECRET') leaveSecret();
    else if (STATE.focused) closeFocus();
    else if (STATE.mode === 'DISSOLVED') assembleCapsule();
  }
  if (e.key === 'h' || e.key === 'H') {
    document.body.classList.toggle('hide-ui');
  }
});

/* ---------------- 摄像头 ---------------- */

async function enableCamera() {
  UI.setCameraPanel(true, { status: '连接中…', live: false });
  const ok = await initGestures(
    document.getElementById('webcam'),
    document.getElementById('cam-preview')
  );
  if (ok) {
    UI.setCameraButton(true, '已开启');
    UI.setHandMode(true);
  } else {
    UI.setCameraButton(false, '重试');
    UI.setHandMode(false);
  }
  updateHint();
}

/* ---------------- 手势事件 ---------------- */

onGesture('dissolve', () => {
  if (STATE.reading) return;
  if (STATE.mode === 'ASSEMBLED') {
    dissolveCapsule();
    UI.showToast('张开手掌 · 胶囊解构', 1600);
  }
});

onGesture('assemble', () => {
  if (STATE.reading) return;
  if (STATE.mode === 'DISSOLVED') {
    assembleCapsule();
    UI.showToast('握拳 · 记忆重新聚合', 1600);
  }
});

onGesture('pick', () => {
  UI.setCursor(STATE.pointer.x, STATE.pointer.y, true, false, true);
  handlePick();
  setTimeout(() => UI.setCursor(STATE.pointer.x, STATE.pointer.y, true, false, false), 180);
});

onGesture('rotate', (p) => {
  if (performance.now() < mouseUntil) return;
  if (!p.active || (Math.abs(p.dx) + Math.abs(p.dy) < 0.00001)) return;

  // 信里：手掌上下移动 = 滚动正文
  if (STATE.reading) {
    if (STATE.focused?.kind === 'letter') UI.scrollLetterBy(p.dy * 340);
    return;
  }
  if (STATE.mode === 'ASSEMBLED') return;

  // 累加位移：主轴 360° 无限，俯仰有限位；记录速度给惯性用
  STATE.rotationTarget.y -= p.dx;
  STATE.rotationTarget.x = clamp(STATE.rotationTarget.x + p.dy, -0.62, 0.62);
  STATE.rotateVel = -p.dx;
  STATE.rotateIdleAt = performance.now();
});

onGesture('pointer', (p) => {
  if (performance.now() < mouseUntil) return;
  STATE.pointer.x = p.x;
  STATE.pointer.y = p.y;
  STATE.pointer.active = true;
  document.body.classList.add('hand-mode');
});

onGesture('pointerenter', () => {
  document.body.classList.add('hand-mode');
});

onGesture('handlost', () => {
  UI.setCursor(0, 0, false);
});

onGesture('heart', () => {
  // 只在信件打开时生效：未解锁则解锁，已解锁则重播
  onHeartTapped('gesture');
});

onGesture('heartProgress', (p) => {
  if (STATE.focused?.kind === 'letter' && !STATE.unlocked) UI.setHeartProgress(p);
});

onGesture('status', (s) => {
  switch (s.state) {
    case 'ready':
      UI.setCameraPanel(true, { status: '已就绪', live: true });
      UI.setCameraButton(true, '已开启');
      UI.showToast('手势已开启 · 张开手掌试试', 2600);
      break;
    case 'loading':
      UI.setCameraPanel(true, { status: '加载中', live: false });
      break;
    case 'denied':
      UI.setCameraPanel(true, { status: '未授权', error: true });
      UI.showToast('没有摄像头权限 · 用鼠标或触屏也能完整浏览', 3600);
      break;
    case 'unsupported':
      UI.showToast('当前浏览器不支持摄像头 · 用鼠标或触屏浏览', 3600);
      break;
    case 'error':
      UI.setCameraPanel(true, { status: '加载失败', error: true });
      UI.showToast(s.message || '手势不可用 · 鼠标与触屏照常', 3600);
      break;
    case 'off':
      UI.setCameraPanel(false);
      break;
    default:
      break;
  }
  updateHint();
});

/* ---------------- 主循环 ---------------- */

const clock = new THREE.Clock();
let frames = 0;
let fpsAccum = 0;
let degraded = false;
let lastSecretCheck = 0;

/* 手势体检面板：?gesturehud=1 时在左下角显示识别数值，方便现场调阈值 */
const GESTURE_HUD = new URLSearchParams(location.search).has('gesturehud');
let hudEl = null;
let hudAt = 0;
function updateGestureHud(fps) {
  if (!GESTURE_HUD) return;
  const now = performance.now();
  if (now - hudAt < 120) return;
  hudAt = now;
  if (!hudEl) {
    hudEl = document.createElement('div');
    hudEl.style.cssText = [
      'position:fixed', 'left:12px', 'bottom:12px', 'z-index:60',
      'font:11px/1.5 ui-monospace, Menlo, monospace',
      'color:rgba(255,236,200,.82)', 'background:rgba(4,8,14,.6)',
      'border:1px solid rgba(247,217,164,.18)', 'border-radius:8px',
      'padding:8px 10px', 'pointer-events:none', 'white-space:pre',
      'letter-spacing:.04em',
    ].join(';');
    document.body.appendChild(hudEl);
  }
  const d = gestureDebug;
  hudEl.textContent = [
    `hands   ${d.hands}`,
    `fingers ${d.extended}`,
    `pinch   ${d.pinch.toFixed(2)}`,
    `heart   ${d.heart.toFixed(2)}`,
    `action  ${d.action}`,
    `mode    ${STATE.mode}${STATE.reading ? '/reading' : ''}`,
    `picks   ${pickTried} → ${pickOpened} (${pickLast})`,
    `fps     ${fps.toFixed(0)}`,
  ].join('\n');
}

let tintAmt = 0;
let lastTint = new THREE.Color(0xffd39a);

function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  updateEnvironment(t);
  updateCapsule(dt, t);
  // 风暴期间环境星空压暗，让爆发的粒子成为画面主体（风暴结束自动恢复）
  setAmbientDim(1 - 0.68 * Math.min(1, stormEnergy() * 1.4));

  // P1：打开某张照片时，把这张照片的主色慢慢渗进周围的粒子
  const focusTint = STATE.focused?.tint || null;
  tintAmt = damp(tintAmt, focusTint ? 0.62 : 0, focusTint ? 2.2 : 3.4, dt);
  setDustTint(focusTint || lastTint, tintAmt);
  if (focusTint) lastTint = focusTint;
  updateObjects(dt, t, morphValue());
  updateSecret(dt, t);
  updateEffects(dt, t);

  // 记忆空间旋转：跟手阻尼 + 松手后的惯性滑行
  if (!STATE.reading && STATE.rotationTarget.y !== 0 && STATE.rotateVel
      && performance.now() - (STATE.rotateIdleAt || 0) > 60) {
    STATE.rotationTarget.y += STATE.rotateVel * dt * 12;
    STATE.rotateVel = damp(STATE.rotateVel, 0, 5.5, dt);
  }
  if (STATE.mode === 'DISSOLVED' && !STATE.reading && !drag.active && performance.now() - (STATE.rotateIdleAt || 0) > 550) {
    const step = Math.PI * 2 / Math.max(items.length, 1);
    STATE.rotationTarget.y = damp(STATE.rotationTarget.y, Math.round(STATE.rotationTarget.y / step) * step, 3.5, dt);
  }
  root.rotation.x = damp(root.rotation.x, STATE.rotationTarget.x, 6.4, dt);
  root.rotation.y = damp(root.rotation.y, STATE.rotationTarget.y, 6.4, dt);

  // 爆发的气浪：镜头先被推开一点，再快速回落；只在爆发那 0.3 秒里有用
  if (camRecoil > 0.02) {
    camRecoil *= Math.exp(-dt * 6.4);
  } else {
    camRecoil = 0;
    camBaseZ = camera.position.z;
  }
  camera.position.z = camBaseZ + camRecoil;

  // 极轻的镜头呼吸，避免画面「死住」；阅读时幅度再大一点
  const breathScale = STATE.reading ? 2.2 : 1.0;
  camera.position.x = Math.sin(t * 0.11) * 0.14 * breathScale;
  camera.position.y = 0.25 + Math.cos(t * 0.09) * 0.1 * breathScale;
  camera.lookAt(0, 0.05, 0);

  // 背景随手掌左右转动一起滚动（近处浮尘 > 星空 > 远处云气，分层视差）；
  // 阅读时不转手，靠一点点自转维持「画面还在动」。
  setBgScroll(root.rotation.y, dt, STATE.reading);

  updateHover(performance.now());

  // 彩蛋播放进度
  if (STATE.mode === 'SECRET') {
    const now = performance.now();
    if (now - lastSecretCheck > 90) {
      lastSecretCheck = now;
      const cur = (now - secretPlayStart) / 1000;
      const dur = secretDuration || 14;
      UI.updateSecretWave(Audio.audioEnergy().level, Math.min(cur, dur), dur);
      if (secretUiPlaying && cur > dur + 0.15) {
        UI.setSecretPlaying(false);
        secretUiPlaying = false;
        Audio.stopSecret();
      }
    }
  }

  composer.render();

  updateGestureHud(1 / Math.max(dt, 0.0001));

  // 帧率兜底：如果一直跑不满，降一次像素比，不牺牲构图
  frames++;
  fpsAccum += dt;
  if (fpsAccum > 2.5) {
    const fps = frames / fpsAccum;
    if (!degraded && fps < 34 && t > 4) {
      degraded = true;
      renderer.setPixelRatio(1);
      composer.setPixelRatio(1);
      console.info('[perf] 降级像素比以保持流畅，当前 fps≈', fps.toFixed(0));
    }
    frames = 0;
    fpsAccum = 0;
  }
}

/* ---------------- 启动 ---------------- */

async function boot() {
  loadUnlockState();
  await initObjects();
  console.log('[boot] objects ready');
  UI.hideBoot();
  updateHint();
  loop();

  // 开场前先把音乐状态准备好（真正播放要等用户点击）
  UI.setMusicState(true);

  // 调试：?layer=noshell|noglass|nohalo 可逐层关闭，快速定位画面来源
  const layer = new URLSearchParams(location.search).get('layer');
  if (layer) {
    const map = { noshell: 'capsuleShell', noglass: 'capsuleGlass', nohalo: 'capsuleHalo' };
    const target = scene.getObjectByName(map[layer]);
    if (target) target.visible = false;
  }

  console.log('[boot] debug?', new URLSearchParams(location.search).has('debug'));
  if (new URLSearchParams(location.search).has('debug')) {
    window.__capsule = { STATE, items, gestureDebug, camera, scene };
    console.log('[boot] debug hook set');
  }
}

boot().catch((e) => {
  document.body.dataset.bootErr = ((e && (e.stack || e.message)) || String(e)).slice(0, 400);
  console.error(e);
  UI.hideBoot();
  UI.showToast('场景初始化失败，请查看控制台', 6000);
});

addEventListener('resize', () => {
  resizeCapsule();
  if (STATE.reading && STATE.focused) {
    // 尺寸变化后重新贴合镜头
    focusItem(STATE.focused);
  }
});
