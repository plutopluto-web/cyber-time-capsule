import { CONFIG } from './config.js';

/**
 * 声音：背景音乐 + 隐藏录音。
 * 全部走 WebAudio，同一个 AudioContext 里做淡入淡出与音量闪避，
 * 彩蛋播放时把 BGM 压到很低，让声音成为主角。
 */

let ctx = null;
let master = null;
let bgmGain = null;
let secretGain = null;
let analyser = null;
let bgmBuffer = null;
let secretBuffer = null;
let bgmSource = null;
let secretSource = null;
let freqData = null;
let secretStartedAt = 0;

let bgmOn = true;
let musicVolume = CONFIG.audio.bgmVolume;
let started = false;

export function audioContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 1;
    master.connect(ctx.destination);

    bgmGain = ctx.createGain();
    bgmGain.gain.value = 0;
    bgmGain.connect(master);

    secretGain = ctx.createGain();
    secretGain.gain.value = 0.95;
    secretGain.connect(master);

    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.72;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    secretGain.connect(analyser);
  }
  return ctx;
}

async function loadBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`audio ${url} ${res.status}`);
  const arr = await res.arrayBuffer();
  return await ctx.decodeAudioData(arr);
}

/** 首次用户交互后调用：解锁音频并预加载素材 */
export async function initAudio() {
  audioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  if (!bgmBuffer) {
    try {
      bgmBuffer = await loadBuffer(CONFIG.audio.bgm);
    } catch (e) {
      console.warn('[audio] 背景音乐加载失败', e);
    }
  }
  if (!secretBuffer) {
    try {
      secretBuffer = await loadBuffer(CONFIG.secret.src);
    } catch (e) {
      console.warn('[audio] 隐藏录音加载失败', e);
    }
  }
}

export function startBgm() {
  if (!bgmBuffer || !bgmOn) return;
  audioContext();
  if (ctx.state === 'suspended') ctx.resume();
  if (bgmSource) return;
  bgmSource = ctx.createBufferSource();
  bgmSource.buffer = bgmBuffer;
  bgmSource.loop = true;
  bgmSource.connect(bgmGain);
  bgmSource.start(0);
  fadeGain(bgmGain, musicVolume, 2.4);
  started = true;
}

export function toggleBgm() {
  bgmOn = !bgmOn;
  if (!ctx) return bgmOn;
  if (bgmOn) {
    if (!bgmSource) startBgm();
    else fadeGain(bgmGain, musicVolume, 0.8);
  } else {
    fadeGain(bgmGain, 0, 0.8);
  }
  return bgmOn;
}

export function isBgmOn() { return bgmOn; }

export function duckBgm(on) {
  if (!ctx || !bgmOn) return;
  const target = on ? CONFIG.audio.duckVolume : musicVolume;
  fadeGain(bgmGain, target, on ? 0.9 : 1.6);
}

function fadeGain(node, target, seconds) {
  const now = ctx.currentTime;
  node.gain.cancelScheduledValues(now);
  node.gain.setValueAtTime(Math.max(node.gain.value, 0.0001), now);
  node.gain.linearRampToValueAtTime(target, now + seconds);
}

/** 播放隐藏录音；返回是否成功 */
export async function playSecret() {
  audioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  if (!secretBuffer) {
    try { secretBuffer = await loadBuffer(CONFIG.secret.src); } catch (e) { return false; }
  }
  stopSecret();
  secretSource = ctx.createBufferSource();
  secretSource.buffer = secretBuffer;
  secretSource.connect(secretGain);
  secretSource.onended = () => { secretSource = null; };
  secretSource.start(0);
  secretStartedAt = ctx.currentTime;
  duckBgm(true);
  return true;
}

export function stopSecret() {
  if (secretSource) {
    try { secretSource.stop(); } catch (e) { /* 已停止 */ }
    secretSource.disconnect();
    secretSource = null;
  }
  duckBgm(false);
}

export function isSecretPlaying() { return !!secretSource; }

export function secretDuration() { return secretBuffer ? secretBuffer.duration : 0; }

export function secretElapsed() {
  return secretSource ? Math.max(0, ctx.currentTime - secretStartedAt) : 0;
}

/** 音频可视化数据：0..1 的总强度 + 低中高三个频段 */
const bands = { level: 0, low: 0, mid: 0, high: 0 };
export function audioEnergy() {
  if (!analyser || !secretSource) {
    bands.level *= 0.9; bands.low *= 0.9; bands.mid *= 0.9; bands.high *= 0.9;
    return bands;
  }
  analyser.getByteFrequencyData(freqData);
  let low = 0, mid = 0, high = 0;
  const n = freqData.length;
  const lEnd = Math.floor(n * 0.12), mEnd = Math.floor(n * 0.45);
  for (let i = 0; i < n; i++) {
    const v = freqData[i] / 255;
    if (i < lEnd) low += v;
    else if (i < mEnd) mid += v;
    else high += v;
  }
  low /= Math.max(1, lEnd);
  mid /= Math.max(1, mEnd - lEnd);
  high /= Math.max(1, n - mEnd);
  const level = Math.min(1, low * 0.55 + mid * 0.3 + high * 0.15);
  bands.low = low; bands.mid = mid; bands.high = high;
  bands.level = level;
  return bands;
}

export function resumeAudio() {
  if (ctx && ctx.state === 'suspended') ctx.resume();
}
