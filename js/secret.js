import * as THREE from 'three';
import { CONFIG, STATE } from './config.js';
import { damp, clamp, mulberry32, glowTexture } from './utils.js';
import { scene, camera } from './scene.js';
import { audioEnergy } from './audio.js';

/**
 * 隐藏彩蛋的视觉部分：
 * 粒子汇聚成立体爱心 → 爱心化成声波球 → 随真实音频呼吸。
 *
 * 判定逻辑在 gestures.js，这里只负责「看见」。
 */

const GOLD = new THREE.Color(0xffd79a);
const ROSE = new THREE.Color(0xff9d8a);
const ICE = new THREE.Color(0xa9dcff);

let group = null;
let heartPoints = null;
let orbMesh = null;
let orbGlow = null;
let waveRing = null;
let assembler = 0;
let orbAmt = 0;
let energy = 0;
let visible = false;
let t0 = 0;

const uniforms = {
  uTime: { value: 0 },
  uAssemble: { value: 0 },
  uOrb: { value: 0 },
  uEnergy: { value: 0 },
  uOpacity: { value: 0 },
  uPixelRatio: { value: Math.min(devicePixelRatio || 1, 2) },
  uMap: { value: null },
};

/** 采样一个饱满的立体爱心 */
function heartTargets(n) {
  const rnd = mulberry32(2026);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const phase = new Float32Array(n);

  // 2D 心形曲线：x=16sin³t, y=13cos t-5cos2t-2cos3t-cos4t
  const curve = [];
  const STEPS = 240;
  for (let i = 0; i < STEPS; i++) {
    const t = (i / STEPS) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    curve.push([x / 17, y / 17]);
  }

  for (let i = 0; i < n; i++) {
    const k = curve[Math.floor(rnd() * curve.length)];
    // 沿 z 方向挤出，边缘薄、中间厚，得到有体积的心
    const z = (rnd() * 2 - 1);
    const thick = Math.sqrt(Math.max(0, 1 - z * z)) * 0.42;
    const shrink = 0.72 + thick * 0.55;
    const x = k[0] * shrink + (rnd() - 0.5) * 0.035;
    const y = k[1] * shrink + (rnd() - 0.5) * 0.035;
    // 让心尖朝下、整体略微前倾
    pos[i * 3] = x;
    pos[i * 3 + 1] = y + 0.06;
    pos[i * 3 + 2] = z * 0.45;

    const c = rnd() < 0.55 ? ROSE : (rnd() < 0.75 ? GOLD : ICE);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = 0.8 + Math.pow(rnd(), 2) * 2.6;
    phase[i] = rnd();
  }
  return { pos, col, size, phase };
}

function buildHeart() {
  const n = 1600;
  const tgt = heartTargets(n);

  const start = new Float32Array(n * 3);
  const rnd = mulberry32(99);
  for (let i = 0; i < n; i++) {
    const r = 4 + rnd() * 5;
    const a = rnd() * Math.PI * 2;
    const b = Math.acos(2 * rnd() - 1);
    start[i * 3] = r * Math.sin(b) * Math.cos(a);
    start[i * 3 + 1] = r * Math.cos(b) * 0.8;
    start[i * 3 + 2] = r * Math.sin(b) * Math.sin(a) * 0.6;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(start, 3));
  geo.setAttribute('aTarget', new THREE.BufferAttribute(tgt.pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(tgt.col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(tgt.size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(tgt.phase, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 12);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uAssemble; uniform float uOrb;
      uniform float uEnergy; uniform float uOpacity; uniform float uPixelRatio;
      attribute vec3 aTarget; attribute vec3 aColor;
      attribute float aSize; attribute float aPhase;
      varying vec3 vColor; varying float vA;

      void main() {
        // 汇聚：逐点错峰
        float k = smoothstep(aPhase, aPhase * 0.7 + 0.45, uAssemble);
        k = pow(k, 0.9);
        vec3 p = mix(position, aTarget, k);

        // 心跳：整体轻微缩放，能量越强越明显
        float beat = 1.0 + sin(uTime * 3.1) * (0.012 + uEnergy * 0.035) * (1.0 - uOrb);
        p *= beat;

        // 心 → 声波球
        vec3 sph = normalize(aTarget + 0.0001) * (0.95 + aPhase * 0.12);
        p = mix(p, sph, uOrb * 0.9);

        // 随音频向外扩张
        vec3 dir = normalize(p + 0.0001);
        p += dir * uEnergy * (0.10 + aPhase * 0.18);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vA = uOpacity * (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 2.0 + aPhase * 6.2832)));
        vColor = mix(aColor, vec3(1.0), uOrb * 0.35);
        gl_PointSize = aSize * uPixelRatio * (1.0 + uEnergy * 0.5) * (56.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.01) discard;
        gl_FragColor = vec4(vColor, t.a * vA * 0.5);
      }
    `,
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

function buildOrb() {
  const g = new THREE.Group();

  const shellMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uEnergy: uniforms.uEnergy,
      uOpacity: { value: 0 },
      uGold: { value: new THREE.Color(0xffcf94) },
      uIce: { value: new THREE.Color(0x9fd8ff) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vP = position;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uEnergy; uniform float uOpacity;
      uniform vec3 uGold; uniform vec3 uIce;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.8);
        // 声波：沿纬度向外扩散的亮环
        float lat = asin(clamp(normalize(vP).y, -1.0, 1.0));
        float wave = sin(lat * 13.0 - uTime * 2.6) * 0.5 + 0.5;
        wave = pow(wave, 9.0) * (0.30 + uEnergy * 1.1);
        // 更细的次级声纹
        float fine = pow(sin(lat * 31.0 + uTime * 1.7) * 0.5 + 0.5, 16.0) * (0.10 + uEnergy * 0.35);
        wave += fine;
        vec3 tint = mix(uIce, uGold, 0.34 + 0.26 * sin(uTime * 0.6));
        float a = (f * 0.62 + wave * 0.62 + 0.002) * uOpacity;
        gl_FragColor = vec4(tint * (1.0 + uEnergy * 0.6), a);
      }
    `,
  });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1.02, 48, 32), shellMat);
  g.add(shell);

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: 0xd8ecff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  glow.scale.set(2.6, 2.6, 1);
  g.add(glow);

  // 一圈声波环
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffe3bb, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.12, 96), ringMat);
  ring.rotation.x = Math.PI / 2.1;
  g.add(ring);

  g.visible = false;
  return { group: g, glow, ring, shell };
}

export function initSecret() {
  uniforms.uMap.value = glowTexture();
  uniforms.uPixelRatio.value = Math.min(devicePixelRatio || 1, CONFIG.quality[STATE.quality].pixelRatio);

  group = new THREE.Group();
  group.position.set(0, 0.55, 6.4);
  group.scale.setScalar(1.72);
  group.visible = false;
  scene.add(group);

  heartPoints = buildHeart();
  group.add(heartPoints);

  const orb = buildOrb();
  orbMesh = orb;
  group.add(orb.group);
  orbGlow = orb.glow;
  waveRing = orb.ring;
}

export function showHeart() {
  if (!group) return;
  visible = true;
  group.visible = true;
  t0 = 0;
  orbAmt = 0;
  assembler = 0;
  STATE.mode = 'SECRET';
}

/** 心 → 声波球 */
export function heartToOrb() {
  orbMesh.group.visible = true;
}

export function hideSecret() {
  visible = false;
  assembler = 0;
  orbAmt = 0;
  uniforms.uAssemble.value = 0;
  uniforms.uOrb.value = 0;
  uniforms.uOpacity.value = 0;
  if (group) group.visible = false;
  if (orbMesh) orbMesh.group.visible = false;
  STATE.secretPlaying = false;
}

export function updateSecret(dt, t) {
  if (!group) return;
  uniforms.uTime.value = t;

  if (!visible) {
    uniforms.uOpacity.value = damp(uniforms.uOpacity.value, 0, 5, dt);
    if (uniforms.uOpacity.value < 0.01) {
      group.visible = false;
      orbMesh.group.visible = false;
    }
    return;
  }

  t0 += dt;
  assembler = damp(assembler, 1, 1.6, dt);
  uniforms.uAssemble.value = assembler;
  uniforms.uOpacity.value = damp(uniforms.uOpacity.value, 1, 2.2, dt);

  if (t0 > 2.4) {
    orbAmt = damp(orbAmt, 1, 0.9, dt);
    orbMesh.group.visible = true;
  }
  uniforms.uOrb.value = orbAmt;

  const e = audioEnergy();
  energy = damp(energy, e.level * (STATE.secretPlaying ? 1 : 0.18), 12, dt);
  uniforms.uEnergy.value = energy;

  // 声波球随音频呼吸
  const s = 1 + energy * 0.2 + Math.sin(t * 2.2) * 0.012;
  orbMesh.group.scale.setScalar(s);
  orbMesh.glow.material.opacity = (0.05 + energy * 0.26) * orbAmt;
  orbMesh.glow.scale.setScalar(1.9 + energy * 1.2);
  orbMesh.shell.material.uniforms.uOpacity.value = uniforms.uOpacity.value * orbAmt * (0.55 + energy * 0.8);
  waveRing.material.opacity = orbAmt * (0.10 + energy * 0.45);
  waveRing.scale.setScalar(1 + energy * 0.5 + Math.sin(t * 2.4) * 0.03);

  group.rotation.y = Math.sin(t * 0.25) * 0.12;
  // 立体爱心整体缓慢自转，并轻微上下浮动
  group.position.y = 0.55 + Math.sin(t * 0.6) * 0.06;

  // 声波球出现后，把爱心粒子收得紧一点
  heartPoints.visible = orbAmt < 0.86;
}

export function secretVisible() {
  return visible;
}
