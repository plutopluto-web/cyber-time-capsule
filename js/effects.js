import * as THREE from 'three';
import { CONFIG, STATE } from './config.js';
import { glowTexture, sparkTexture, mulberry32 } from './utils.js';
import { scene, camera } from './scene.js';

/**
 * 一些只在几秒钟里存在的小东西：流星、解锁时的粒子爆闪。
 * 单独放一个文件，避免主循环被这些一次性动画撑大。
 */

let meteors = [];
let burst = null;
// 流星挂在相机下面（相机空间），这样空间无论转到哪个角度，
// 流星都还在观众面前的那片天上，不会转到身后去。
let meteorLayer = null;

export function initEffects() {
  // 复用同一份贴图
  glowTexture();
  if (!meteorLayer) {
    meteorLayer = new THREE.Group();
    meteorLayer.name = 'meteorLayer';
    camera.add(meteorLayer);
    scene.add(camera);   // 相机的子物体要能被渲染，相机必须进场景图
  }
}

/* ------------------------------------------------------------------ */
/* 聚焦粒子上：打开一件记忆时，粒子从卡片中心长出来                 */
/* ------------------------------------------------------------------ */

const GOLD = new THREE.Color(CONFIG.palette.gold);
const ICE = new THREE.Color(CONFIG.palette.ice);

let focusFx = null;

/** 沿圆角矩形周长取点，u∈[0,1)，返回归一化坐标 [-0.5,0.5] */
function roundRectPath(u, r = 0.1) {
  const side = 1 - 2 * r;
  const arc = (Math.PI * r) / 2;
  const total = 4 * side + 4 * arc;
  let d = ((u % 1) + 1) % 1 * total;

  if (d < side) return [-0.5 + r + d, -0.5];
  d -= side;
  if (d < arc) {
    const a = -Math.PI / 2 + (d / arc) * (Math.PI / 2);
    return [0.5 - r + Math.cos(a) * r, -0.5 + r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < side) return [0.5, -0.5 + r + d];
  d -= side;
  if (d < arc) {
    const a = (d / arc) * (Math.PI / 2);
    return [0.5 - r + Math.cos(a) * r, 0.5 - r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < side) return [0.5 - r - d, 0.5];
  d -= side;
  if (d < arc) {
    const a = Math.PI / 2 + (d / arc) * (Math.PI / 2);
    return [-0.5 + r + Math.cos(a) * r, 0.5 - r + Math.sin(a) * r];
  }
  d -= arc;
  if (d < side) return [-0.5, 0.5 - r - d];
  d -= side;
  const a = Math.PI + (d / arc) * (Math.PI / 2);
  return [-0.5 + r + Math.cos(a) * r, -0.5 + r + Math.sin(a) * r];
}

function buildFocusFx(item) {
  const size = item.pickSize || { w: 1.4, h: 1.4 };
  const w = size.w;
  const h = size.h;

  // 愿望页的星星只要「一圈光」，不要一圈方框：边框粒子与流光都不画，只留四周浮尘
  const noFrame = item.kind === 'wish';
  const RIM = noFrame ? 0 : 520;
  const DUST = noFrame ? 420 : 300;
  const SHOOT = noFrame ? 0 : 7;   // 沿边框流走的较大光点
  const N = RIM + DUST + SHOOT;

  const pos = new Float32Array(N * 3);      // 起点（卡片中心附近）
  const tgt = new Float32Array(N * 3);      // 目标（边框 / 背后尘）
  const col = new Float32Array(N * 3);
  const siz = new Float32Array(N);
  const pha = new Float32Array(N);
  const kind = new Float32Array(N);

  const rnd = mulberry32(9091);

  for (let i = 0; i < N; i++) {
    // 起点：卡片中心的一小团
    const sr = 0.06 + rnd() * 0.16;
    const sa = rnd() * Math.PI * 2;
    const sb = Math.acos(2 * rnd() - 1);
    pos[i * 3] = Math.sin(sb) * Math.cos(sa) * sr * 0.7;
    pos[i * 3 + 1] = Math.cos(sb) * sr * 0.5;
    pos[i * 3 + 2] = Math.sin(sb) * Math.sin(sa) * sr * 0.3;

    if (i < RIM) {
      const u = i / RIM + rnd() * 0.004;
      const [nx, ny] = roundRectPath(u);
      const out = 1 + 0.014 + rnd() * 0.072;
      tgt[i * 3] = nx * w * out + (rnd() - 0.5) * 0.02;
      tgt[i * 3 + 1] = ny * h * out + (rnd() - 0.5) * 0.02;
      tgt[i * 3 + 2] = (rnd() - 0.5) * 0.13 + 0.02;

      // 越靠角越暖、越亮；边沿颗粒疏密
      const corner = Math.min(Math.abs(nx), Math.abs(ny));
      const cornerK = Math.max(0, (corner - 0.30) / 0.22);   // 0..1，0=边中，1=正角
      const c = rnd() < (0.62 + cornerK * 0.30) ? GOLD : ICE;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      siz[i] = 0.65 + Math.pow(rnd(), 2.0) * 1.5 + cornerK * 1.6;
      kind[i] = 0;
    } else if (i >= RIM + DUST) {
      // 沿边框流走的较大光点：起点也在中心，但目标放在边框上，由 shader 沿边框推
      const u0 = rnd();
      const [nx, ny] = roundRectPath(u0);
      tgt[i * 3]     = nx * w * 1.06;
      tgt[i * 3 + 1] = ny * h * 1.06;
      tgt[i * 3 + 2] = 0.05;
      col[i * 3]     = GOLD.r; col[i * 3 + 1] = GOLD.g; col[i * 3 + 2] = GOLD.b;
      siz[i]         = 4.6 + rnd() * 2.0;
      kind[i]        = 2;                       // 流星：shader 里读 u0 = aPhase 当起点
    } else {
      // 环绕卡片四周的浮尘（只落在卡片之外，不压在画面里）
      let dx = 0, dy = 0, ok = false;
      for (let k = 0; k < 8 && !ok; k++) {
        dx = (rnd() - 0.5) * w * 1.86;
        dy = (rnd() - 0.5) * h * 1.72;
        ok = Math.abs(dx) > w * 0.5 * 0.96 || Math.abs(dy) > h * 0.5 * 0.96;
      }
      tgt[i * 3] = dx;
      tgt[i * 3 + 1] = dy;
      tgt[i * 3 + 2] = -0.34 + rnd() * 0.4;

      const base = rnd() < 0.42 ? GOLD : ICE;
      const c = item.tint ? base.clone().lerp(item.tint, 0.45) : base;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      siz[i] = 0.36 + Math.pow(rnd(), 2.6) * 1.35;
      kind[i] = 1;
    }
    pha[i] = rnd();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aTarget', new THREE.BufferAttribute(tgt, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6);

  const uniforms = {
    uMorph: { value: 0 },
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(devicePixelRatio || 1, 2) },
    uMap: { value: sparkTexture() },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uMorph; uniform float uTime; uniform float uPixelRatio;
      attribute vec3 aTarget; attribute vec3 aColor;
      attribute float aSize; attribute float aPhase; attribute float aKind;
      varying vec3 vColor; varying float vA;

      void main() {
        // 逐点错峰地从中心长到边框上
        float k = smoothstep(aPhase * 0.42, aPhase * 0.42 + 0.58, uMorph);
        k = 1.0 - pow(1.0 - k, 2.2);

        vec3 p = mix(position, aTarget, k);

        // 一点点外扩的过冲，像粒子「落位」时轻轻一顿
        float over = sin(clamp((uMorph - aPhase * 0.4) * 3.1416, 0.0, 3.1416));
        p.z += over * 0.05;

        float t = uTime * 0.7 + aPhase * 6.2832;
        if (aKind < 0.5) {
          p.x += sin(t * 0.9) * 0.005;
          p.y += cos(t * 1.15) * 0.005;
        } else if (aKind > 1.5) {
          // 流星：从 aTarget 沿矩形边框顺时针走一圈
          float u = fract(aPhase + uTime * 0.055);
          // 用 u 在矩形周长上采样（与 roundRectPath 同构但简化版）
          float W = 1.0;  // aTarget 已经含 w/h，归一化路径即可
          float seg = 4.0 * u;
          vec2 dir;
          vec2 cornerP;
          // 我们直接用 aTarget 的方向 + 旋转：把边框当作单位矩形然后重新映射
          // 简化：让流星绕 aTarget 方向旋转一点，再缩放出去
          float ang = u * 6.2832;
          vec2 base = normalize(aTarget.xy);
          // 把 ang 转成边框参数：u 0..1 走一圈
          float side = floor(u * 4.0);
          float local = fract(u * 4.0);
          vec2 A, B;
          float W2 = abs(aTarget.x), H2 = abs(aTarget.y);
          if (side < 0.5)      { A = vec2(-W2,  H2); B = vec2( W2,  H2); }
          else if (side < 1.5) { A = vec2( W2,  H2); B = vec2( W2, -H2); }
          else if (side < 2.5) { A = vec2( W2, -H2); B = vec2(-W2, -H2); }
          else                 { A = vec2(-W2, -H2); B = vec2(-W2,  H2); }
          vec2 xy = mix(A, B, local);
          p = vec3(xy, aTarget.z);
        } else {
          p.x += sin(t * 0.42) * 0.06;
          p.y += cos(t * 0.38) * 0.05;
          p.z += sin(t * 0.33) * 0.04;
        }

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float tw = 0.5 + 0.5 * sin(uTime * 2.0 + aPhase * 12.0);
        // 流星的透明度按它当前所在位置算尾迹（更亮）
        float shootPulse = (aKind > 1.5) ? (0.6 + 0.4 * sin(uTime * 3.0 + aPhase * 8.0)) : 1.0;
        vA = (0.34 + tw * 0.86) * k * shootPulse;
        vColor = aColor * ((aKind > 1.5) ? 1.9 : 1.45);
        float sizeMul = (aKind > 1.5) ? 1.15 : 1.0;
        gl_PointSize = aSize * sizeMul * uPixelRatio * (31.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(vColor, t.a * vA * 0.92);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return { points, uniforms, target: 1 };
}

/** 打开某件记忆时调用：粒子从卡片中心长成边框 + 背后的尘 */
export function focusFxEnter(item) {
  if (!item) return;
  if (!focusFx || focusFx.item !== item) {
    focusFxExit(true);
    const built = buildFocusFx(item);
    item.group.add(built.points);
    focusFx = { ...built, item };
    built.uniforms.uMorph.value = 0;
  }
  focusFx.target = 1;
  focusFx.points.visible = true;
}

/** 关闭 / 换一件时收起 */
export function focusFxExit(immediate = false) {
  if (!focusFx) return;
  if (immediate) {
    if (focusFx.points.parent) focusFx.points.parent.remove(focusFx.points);
    focusFx.points.geometry.dispose();
    focusFx.points.material.dispose();
    focusFx = null;
    return;
  }
  focusFx.target = 0;
}

function updateFocusFx(dt, t) {
  if (!focusFx) return;
  const u = focusFx.uniforms;
  u.uTime.value = t;
  u.uMorph.value += (focusFx.target - u.uMorph.value) * (1 - Math.exp(-(focusFx.target > u.uMorph.value ? 4.1 : 6.0) * dt));
  if (focusFx.target === 0 && u.uMorph.value < 0.03) {
    focusFxExit(true);
  }
}

/* ------------------------------------------------------------------ */
/* 关掉一件记忆时划过天空的流星                                       */
/* 四类记忆各有各的走法：愿望是寄出去的那一颗，照片是连拍三下，       */
/* 回忆走得慢、弧线高，信最缓，像余烬一样散着走。                     */
/* ------------------------------------------------------------------ */

const METEOR_STYLES = {
  // 愿望：一颗长尾的白金流星，横穿整个画面 —— 寄往未来
  wish: {
    count: 1, color: 0xfff1d6, dur: 2.6, N: 46, stagger: 0,
    from: [-9.0, 5.4, 3.0], mid: [0.4, 4.6, 2.4], to: [9.0, -1.2, 1.2],
    spread: [0, 0, 0], head: 1.6, tailPow: 2.0, tailLen: 0.006, speed: 1.1,
  },
  // 照片：三颗小金流星，错开出发，像快门连拍三下
  photo: {
    count: 3, color: 0xffcf8a, dur: 2.7, N: 34, stagger: 0.26,
    from: [-8.6, 4.9, 2.8], mid: [0.2, 3.9, 2.3], to: [8.4, -1.6, 1.3],
    spread: [0.45, -0.95, 0.0], head: 0.5, tailPow: 2.6, tailLen: 0.0075, speed: 0.85, width: 0.5,
  },
  // 回忆：一颗冰蓝的，从右往左，弧度更高，走得最缓
  memory: {
    count: 1, color: 0xa9d6ff, dur: 3.2, N: 54, stagger: 0,
    from: [9.0, 5.2, 2.6], mid: [0.6, 6.6, 2.2], to: [-8.8, 1.4, 1.6],
    spread: [0, 0, 0], head: 1.35, tailPow: 1.7, tailLen: 0.0045, speed: 0.95,
  },
  // 信：一颗暖橙的，斜斜地慢慢划过去，尾巴更碎、更烫
  letter: {
    count: 1, color: 0xffa25c, dur: 3.4, N: 50, stagger: 0,
    from: [-8.2, 4.2, 2.4], mid: [0.0, 5.4, 2.0], to: [8.2, 2.4, 1.7],
    spread: [0, 0, 0], head: 1.15, tailPow: 2.6, tailLen: 0.008, speed: 0.9,
  },
};

/** 造一颗流星（内部用）：曲线 + 尾巴粒子 + 头部亮斑 */
function spawnMeteor(style, index = 0) {
  const off = [style.spread[0] * index, style.spread[1] * index, style.spread[2] * index];
  // 样式里写的是世界坐标（和原来那版取景一致），这里换算到相机本地，
  // 让流星层跟着镜头走，但落点和原来一样是在「天上」。
  camera.updateMatrixWorld();
  const toLocal = (x, y, z) => camera.worldToLocal(new THREE.Vector3(x, y, z));
  const start = toLocal(style.from[0] + off[0], style.from[1] + off[1], style.from[2] + off[2]);
  const mid = toLocal(style.mid[0] + off[0] * 0.6, style.mid[1] + off[1] * 0.6, style.mid[2]);
  const end = toLocal(style.to[0] + off[0] * 0.4, style.to[1] + off[1] * 0.4, style.to[2] + off[2] * 0.4);
  // 每一颗的弧线略有出入，三颗并排时才不会像复印出来
  mid.y += (index % 2 === 0 ? 1 : -0.4) * Math.min(index, 1);

  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  const N = style.N;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3);
  const alpha = new Float32Array(N);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uMap: { value: glowTexture() },
      uPixelRatio: { value: Math.min(devicePixelRatio || 1, 2) },
      uTint: { value: new THREE.Color(style.color) },
      uWidth: { value: style.width ?? 1 },
    },
    vertexShader: `
      attribute float aAlpha;
      varying float vA;
      uniform float uPixelRatio;
      uniform float uWidth;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vA = aAlpha;
        gl_PointSize = (2.0 + aAlpha * 5.0) * uWidth * uPixelRatio * (70.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uTint;
      varying float vA;
      void main(){
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.01) discard;
        // 尾巴尖偏暖，靠近头部越来越白；整体再乘上这一类的色调
        vec3 col = mix(uTint * 0.95, vec3(1.0), vA) * 1.12;
        gl_FragColor = vec4(col, t.a * vA);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  meteorLayer.add(points);

  const head = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: style.color, transparent: true, opacity: 1,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  head.scale.set(style.head, style.head, 1);
  head.visible = false;
  meteorLayer.add(head);

  meteors.push({
    points, curve, N, life: 0, dur: style.dur, head,
    delay: index * style.stagger,
    tailPow: style.tailPow, tailLen: style.tailLen, speed: style.speed,
  });
}

/** 关掉一件记忆时调用：kind 决定这一颗走什么路线 */
export function triggerMeteor(kind = 'wish') {
  const style = METEOR_STYLES[kind] || METEOR_STYLES.wish;
  for (let i = 0; i < style.count; i++) spawnMeteor(style, i);
}

export function updateEffects(dt, t) {
  updateFocusFx(dt, t);

  for (let i = meteors.length - 1; i >= 0; i--) {
    const m = meteors[i];
    // 三连拍的流星要错开出发，出发前什么都不画
    if (m.delay > 0) {
      m.delay -= dt;
      m.points.visible = false;
      m.head.visible = false;
      continue;
    }
    m.points.visible = true;

    m.life += dt;
    const k = Math.min(1, m.life / m.dur);
    const lead = Math.min(1, k * m.speed);

    const headPos = m.curve.getPoint(lead);
    m.head.position.copy(headPos);
    m.head.visible = true;
    m.head.material.opacity = (1 - k) * (k < 0.08 ? k / 0.08 : 1);

    const posArr = m.points.geometry.attributes.position.array;
    const alphaArr = m.points.geometry.attributes.aAlpha.array;
    for (let j = 0; j < m.N; j++) {
      const tk = THREE.MathUtils.clamp(lead - j * m.tailLen, 0, 1);
      const p = m.curve.getPoint(tk);
      posArr[j * 3] = p.x;
      posArr[j * 3 + 1] = p.y;
      posArr[j * 3 + 2] = p.z;
      alphaArr[j] = Math.pow(1 - j / m.N, m.tailPow) * (1 - k) * 0.85;
    }
    m.points.geometry.attributes.position.needsUpdate = true;
    m.points.geometry.attributes.aAlpha.needsUpdate = true;

    if (k >= 1) {
      meteorLayer.remove(m.points);
      meteorLayer.remove(m.head);
      m.points.geometry.dispose();
      m.points.material.dispose();
      m.head.material.dispose();
      meteors.splice(i, 1);
    }
  }
}
