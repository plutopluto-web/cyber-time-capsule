import * as THREE from 'three';
import { CONFIG, STATE } from './config.js';
import { mulberry32, glowTexture, sparkTexture, shaftTexture, damp, clamp, dustAtlas, flareTexture } from './utils.js';
import { capsuleRig, scene } from './scene.js';

/**
 * 胶囊本体：一枚由两万多颗发光粒子勾勒出的透明玻璃胶囊。
 *
 * 设计要点
 * - 形态插值全部在顶点着色器里完成：CPU 每帧只写一个 uMorph，
 *   两万多颗点不做任何 JS 运算，这是能稳定 60fps 的关键。
 * - 粒子的「家」是胶囊表面（圆柱 + 两个半球），解体后散进一个扁球壳，
 *   逐点错峰，避免整体齐步走。
 * - 玻璃感靠三层叠加：正面菲涅尔轮廓光 + 细金线接缝 + 极淡的内壁光。
 */

const PAL = CONFIG.palette;
const C = CONFIG.capsule;

const uniforms = {
  uShatter: { value: 0 },   // 0=完整表面 1=已化作自由粒子
  uTime: { value: 0 },
  uMorph: { value: 0 },
  uPixelRatio: { value: Math.min(devicePixelRatio || 1, CONFIG.quality[STATE.quality].pixelRatio) },
  uSizeScale: { value: 1 },
  uAlpha: { value: 1 },
  uEmerge: { value: 1 },   // 聚拢末尾才开始浮出胶囊轮廓（1=正常，0=只有粒子）
  uGold: { value: new THREE.Color(PAL.gold) },
  uIce: { value: new THREE.Color(PAL.ice) },
};

const VERT = /* glsl */`
  uniform float uTime;
  uniform float uMorph;
  uniform float uShatter;      // 释放/聚合的「吹散」进度：声明缺失会让整个外壳着色器编译失败
  uniform float uSizeScale;
  uniform float uPixelRatio;
  attribute vec3 aScatter;
  attribute vec3 aNormal;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aDelay;
  attribute float aTone;
  attribute float aFade;
  attribute vec3 aOrigin;

  varying vec3 vColor;
  varying float vTw;
  varying float vBig;
  varying float vFace;
  varying float vM;

  void main() {
    // 逐点错峰：同一时刻不同粒子处在不同的解体进度
    float m = smoothstep(aDelay, aDelay + 0.44, uMorph);

    // A full 3D shell, as in the reference trees, advected around a
    // volumetric vortex. No shared plane or fixed ribbon membership.
    float radius = length(aScatter);
    float ph = aPhase * 6.28318;
    float angle = uTime * (0.16 + 0.20 * exp(-radius * 0.12));
    angle += 0.22 * sin(aScatter.y * 0.32 + uTime * 0.3);
    vec3 flow = aScatter;
    flow.xz = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * flow.xz;
    // Curl-like, correlated cross-currents: neighboring particles travel together.
    vec3 q = flow * 0.27;
    float t = uTime * 0.23;
    vec3 eddy = vec3(
      cos(q.y + t) - sin(q.z - t),
      cos(q.z + t * 0.8) - sin(q.x + t),
      cos(q.x - t) - sin(q.y + t * 0.8)
    );
    flow += eddy * 0.65;
    // Slowly tumble the cloud in depth, not just around the screen normal.
    float tilt = 0.24 * sin(uTime * 0.13);
    flow.yz = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * flow.yz;
    // 释放/聚合时外壳粒子被「吹」出去一下再回来：位移只在过渡中途存在
    float sh = smoothstep(aDelay * 0.42, aDelay * 0.42 + 0.58, uShatter);
    float amp = sh * (1.0 - sh) * 4.0;
    vec3 dir = normalize(position + vec3(0.0001));
    vec3 tang = normalize(cross(dir, vec3(0.0, 1.0, 0.0)) + vec3(0.0001));
    vec3 offset = dir * (amp * (1.4 + fract(ph) * 1.6))
      + tang * sin(uTime * 0.9 + ph) * amp * 0.5;
    offset.y += amp * sin(ph * 3.0) * 0.4;

    vec3 p = mix(position, flow, m) + offset;
    // 聚合态的整体呼吸：极小的径向脉动
    float breath = 1.0 + sin(uTime * 0.9 + aPhase * 0.6) * 0.004 * (1.0 - m);
    p.xy *= breath;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);

    // 到镜头的深度：散开后云团会有一部分从镜头旁边掠过，
    // 这些粒子如果按 27/-z 放大就会以「最大点尺寸」糊成一片白墙（画面右上的白块）。
    // 近处粒子既缩小又淡出，就成了「从身边飞过」的星尘，而不是一块糊墙。
    float camDist = -mv.z;
    float nearFade = smoothstep(1.9, 5.2, camDist);

    // 背面粒子压暗：胶囊才会「透」而不是糊成一层灰
    vec3 wn = normalize(mat3(modelMatrix) * aNormal);
    vec3 viewDir = normalize(cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz);
    float facing = dot(wn, viewDir);

    // 正对镜头的粒子压暗、靠近轮廓的粒子提亮：
    // 这样胶囊是「一圈发光的细密粒子」，内部保持通透，而不是一层灰雾。
    float edge = pow(1.0 - abs(facing), 2.3);
    float front = smoothstep(-0.12, 0.55, facing);
    // 正对镜头的粒子也要能看见（0.22）：胶囊本体是一整团密集的细碎光点，
    // 而不是只剩一圈轮廓的空壳；轮廓再额外提亮 2.2 倍，边缘仍然是「实」的。
    float faceFade = front * (0.085 + edge * 3.3) + (1.0 - front) * 0.055;
    vFace = mix(faceFade * aFade, mix(0.45, 1.6, smoothstep(-12.0, 10.0, p.z)) * nearFade, m);
    vM = m;

    // 闪烁：大部分时间安静，偶尔亮一下
    float tw = 0.5 + 0.5 * sin(uTime * 1.7 + ph * 2.3);
    tw = pow(tw, 3.0);
    // 拉开明暗差：大部分时间很安静，亮起来才扎眼。
    // 一屏点如果都在 0.6~1.0 之间，叠起来就是一层灰雾；有暗有亮才有「颗粒感」。
    vTw = 0.24 + tw * 0.98;

    vBig = step(2.1, aSize);
    vColor = mix(aColor, mix(vec3(0.43, 0.70, 1.0), vec3(1.0, 0.68, 0.28), step(0.42, aTone)), m * 0.62) * (1.0 + m * 0.28);

    vFace *= 1.0 + amp * 0.9;   // 过渡中途更亮，结束态不变
    // 分母给一个 2.4 的下限：再靠近的粒子也不允许被放大
    float size = aSize * uSizeScale * uPixelRatio * (27.0 / max(camDist, 2.4));
    size *= 0.55 + 0.45 * nearFade;
    size *= 1.0 + amp * 0.35;
    // 过渡的一瞬间粒子会「鼓」起来，让 storm 更有冲击力
    size *= (0.96 + 0.06 * tw) * (1.0 + m * 0.55) * (1.0 + 1.35 * m * (1.0 - m));
    // 下限 1.5px：亚像素的点会随运动高频闪烁，这是「画面一直在闪」的主因
    gl_PointSize = clamp(size, 1.5, 15.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */`
  varying float vM;
  varying vec3 vColor;
  varying float vTw;
  varying float vBig;
  varying float vFace;
  uniform float uAlpha;
  uniform float uEmerge;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv) * 2.0;
    if (r > 1.0) discard;

    float core = pow(1.0 - r, 3.3);

    // 大颗粒给一点点十字星芒，细小颗粒保持纯净的光点
    float rays = 0.0;
    if (vBig > 0.5) {
      float rx = max(0.0, 1.0 - abs(uv.y) * 30.0) * max(0.0, 1.0 - abs(uv.x) * 2.6);
      float ry = max(0.0, 1.0 - abs(uv.x) * 30.0) * max(0.0, 1.0 - abs(uv.y) * 2.6);
      rays = (rx + ry) * 0.35;
    }

    float a = clamp((core + rays) * vTw, 0.0, 1.0);
    if (a < 0.003) discard;

    vec3 col = mix(vColor, vec3(1.0), pow(core, 3.0) * 0.72);
    // 0.70 会让散开后的整团外壳把画面糊成白，这里分开处理：
    // 聚合态靠 edge（vFace 里 3.4 倍的轮廓提亮）变亮，散开态保持原来的 0.44
    float sealedBoost = 1.0 + 0.55 * (1.0 - vM);
    // 散开后外壳让位给风暴粒子：透明度按 m 衰减，避免整团叠加过曝
    float dissolvedFade = 1.0 - 0.82 * vM;
    gl_FragColor = vec4(col * (0.98 + core * 0.85), a * 0.58 * uAlpha * vFace * sealedBoost * dissolvedFade * uEmerge);
  }
`;

let shellPoints = null;
let glassGroup = null;
let dustPoints = null;
let haloGroup = null;

let strandGroup = null;
let innerBacking = null;
let interiorDust = null;
let pulseT = 1e9;
let shellCount = 0;
let prevM = 0;
let emerge = 1;
let sizeScaleBase = 1;

/* ------------------------------------------------------------------ */
/* 粒子壳                                                              */
/* ------------------------------------------------------------------ */

/** 胶囊轮廓：给定 y 返回该高度上的半径（圆柱段 + 两端半球） */
function profileRadius(y) {
  const R = C.radius, hh = C.halfHeight;
  if (Math.abs(y) <= hh) return R;
  const d = Math.abs(y) - hh;
  const r2 = R * R - d * d;
  return r2 > 0 ? Math.sqrt(r2) : 0;
}

/** 胶囊的内壁暗底：一张旋转成型的内表面，让内部有「自己的空间」 */
function buildInnerBacking() {
  const pts = [];
  const top = C.halfHeight + C.radius;
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const y = (-top) + (2 * top) * (i / steps);
    // 稍微缩小一点，贴在内壁上
    pts.push(new THREE.Vector2(Math.max(0.0001, profileRadius(y) * 0.985), y));
  }
  const geo = new THREE.LatheGeometry(pts, 64);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x03050b,
    transparent: true,
    opacity: 0.70,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  return mesh;
}

/**
 * 采样胶囊表面的一点。
 * 结构决定观感：约四成粒子落在经线、纬线和接缝上，其余稀疏地铺在面上（更暗）。
 * 远看是「光织成的壳」，而不是一层毛。
 */
function sampleCapsule(rnd, out, nrm, meta) {
  const R = C.radius, hh = C.halfHeight;
  const r = rnd();

  // 接缝：一圈更密更亮的金线
  if (r < 0.105) {
    const top = rnd() < 0.5;
    const a = rnd() * Math.PI * 2;
    const rr = R * (0.995 + rnd() * 0.02);
    out.set(Math.cos(a) * rr, (top ? hh : -hh) + (rnd() - 0.5) * 0.03, Math.sin(a) * rr);
    nrm.set(Math.cos(a), 0, Math.sin(a));
    meta.fade = 1.55;
    return;
  }

  // 面：稀疏、偏暗的一层，只为把壳补满
  if (rnd() < 0.62) {
    const a = rnd() * Math.PI * 2;
    const y = (rnd() * 2 - 1) * hh;
    const depth = rnd() < 0.2 ? 0.86 + rnd() * 0.12 : 0.985 + rnd() * 0.015;
    out.set(Math.cos(a) * R * depth, y, Math.sin(a) * R * depth);
    nrm.set(Math.cos(a), 0, Math.sin(a));
  } else {
    const top = rnd() < 0.5;
    const u = rnd();
    const phi = Math.acos(1 - u);
    const a = rnd() * Math.PI * 2;
    const rr = Math.sin(phi) * R;
    const depth = rnd() < 0.16 ? 0.9 : 0.99 + rnd() * 0.01;
    out.set(
      Math.cos(a) * rr * depth,
      (top ? hh : -hh) + (top ? 1 : -1) * Math.cos(phi) * R * depth,
      Math.sin(a) * rr * depth
    );
    nrm.set(Math.cos(a) * Math.sin(phi), (top ? 1 : -1) * Math.cos(phi), Math.sin(a) * Math.sin(phi));
  }
  meta.fade = 0.72 + rnd() * 0.28;
}

function buildShell(count) {
  const rnd = mulberry32(20261231);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const sca = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const siz = new Float32Array(count);
  const pha = new Float32Array(count);
  const dly = new Float32Array(count);
  const org = new Float32Array(count * 3);
  const tone = new Float32Array(count);
  const fade = new Float32Array(count);

  const gold = new THREE.Color(PAL.gold);
  const goldDeep = new THREE.Color(PAL.goldDeep);
  const ice = new THREE.Color(PAL.ice);
  const white = new THREE.Color(PAL.starWhite);

  const v = new THREE.Vector3();
  const nv = new THREE.Vector3();
  const meta = { fade: 1 };
  for (let i = 0; i < count; i++) {
    meta.fade = 1;
    sampleCapsule(rnd, v, nv, meta);
    fade[i] = meta.fade;
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    org[i * 3] = v.x; org[i * 3 + 1] = v.y; org[i * 3 + 2] = v.z;
    nor[i * 3] = nv.x; nor[i * 3 + 1] = nv.y; nor[i * 3 + 2] = nv.z;

    // Full-volume scatter: independently sampled polar angle and depth.
    // A broad shell keeps a readable center without flattening the cloud.
    const rr = 4.0 + Math.pow(rnd(), 0.65) * 9.0;
    const azimuth = rnd() * Math.PI * 2;
    const vertical = rnd() * 2 - 1;
    const radial = Math.sqrt(1 - vertical * vertical);
    sca[i * 3] = rr * radial * Math.cos(azimuth);
    sca[i * 3 + 1] = rr * vertical;
    sca[i * 3 + 2] = rr * radial * Math.sin(azimuth);

    // 配色：冰蓝为主，金色只做暖意的接缝与点缀，纯白留给高光
    const r = rnd();
    let c, s;
    if (r < 0.40) { c = ice; s = 0.72 + rnd() * 0.78; }
    else if (r < 0.52) { c = gold; s = 0.80 + rnd() * 0.85; }
    else if (r < 0.58) { c = goldDeep; s = 0.70 + rnd() * 0.7; }
    else { c = white; s = 0.55 + rnd() * 0.75; }

    // 极少数大颗闪光，是画面里的「呼吸点」
    if (rnd() < 0.02) { s = 2.6 + rnd() * 2.0; c = rnd() < 0.65 ? white : gold; }

    siz[i] = s;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    pha[i] = rnd();
    dly[i] = rnd() * 0.46;
    tone[i] = rnd();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aScatter', new THREE.BufferAttribute(sca, 3));
  geo.setAttribute('aNormal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));
  geo.setAttribute('aDelay', new THREE.BufferAttribute(dly, 1));
  geo.setAttribute('aTone', new THREE.BufferAttribute(tone, 1));
  geo.setAttribute('aFade', new THREE.BufferAttribute(fade, 1));
  geo.setAttribute('aOrigin', new THREE.BufferAttribute(org, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), C.scatterRadius * 1.4);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  shellCount = count;
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 2;
  return points;
}

/* ------------------------------------------------------------------ */
/* 玻璃壳体                                                            */
/* ------------------------------------------------------------------ */

function capsuleProfile() {
  const pts = [];
  const R = C.radius, hh = C.halfHeight;
  const seg = 20;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 0.5;
    pts.push(new THREE.Vector2(Math.sin(a) * R, -hh - Math.cos(a) * R));
  }
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 0.5;
    pts.push(new THREE.Vector2(Math.cos(a) * R, hh + Math.sin(a) * R));
  }
  return pts;
}

const FRESNEL_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRESNEL_FRAG = /* glsl */`
  uniform vec3 uGold;
  uniform vec3 uIce;
  uniform float uOpacity;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vWorld;
  void main() {
    float f = 1.0 - abs(dot(normalize(vN), normalize(vView)));
    f = pow(f, 3.6);
    // 顶底两端偏金，中段偏冰蓝
    float vertical = smoothstep(1.2, 4.6, abs(vWorld.y));
    vec3 tint = mix(uIce, uGold, vertical * 0.75);
    float alpha = (f * 0.5 + 0.008) * uOpacity;
    // 极细的流动高光，让玻璃表面不是死的
    float flow = 0.5 + 0.5 * sin(vWorld.y * 2.2 - uTime * 0.5 + atan(vWorld.z, vWorld.x) * 2.0);
    alpha *= 0.85 + flow * 0.3;
    gl_FragColor = vec4(tint * 1.15, alpha);
  }
`;

function buildGlass() {
  const group = new THREE.Group();
  const profile = capsuleProfile();
  const geo = new THREE.LatheGeometry(profile, 72);

  const rimMat = new THREE.ShaderMaterial({
    uniforms: {
      uGold: { value: new THREE.Color(PAL.gold) },
      uIce: { value: new THREE.Color(PAL.ice) },
      uOpacity: { value: 0.40 },
      uTime: uniforms.uTime,
    },
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const rim = new THREE.Mesh(geo, rimMat);
  rim.renderOrder = 3;
  rim.userData.role = 'rim';
  group.add(rim);

  // 非常淡的实体玻璃：只为让胶囊有「体」，不遮挡内部物件
  const solidMat = new THREE.MeshPhysicalMaterial({
    color: 0xbfe0ff,
    metalness: 0.0,
    roughness: 0.06,
    transparent: true,
    opacity: 0.012,
    envMapIntensity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  // 实体玻璃层只保留极淡的一点体感（再淡就完全靠粒子撑轮廓）
  const solid = new THREE.Mesh(geo, solidMat);
  solid.material.opacity = 0.006;
  solid.renderOrder = 1;
  solid.userData.role = 'solid';
  group.add(solid);

  // 上下接缝的金环
  const seamMat = new THREE.MeshBasicMaterial({
    color: PAL.gold,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  [C.halfHeight, -C.halfHeight].forEach((y) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(C.radius, 0.006, 8, 128), seamMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    ring.renderOrder = 3;
    ring.userData.role = 'seam';
    group.add(ring);
  });

  // 内壁的一束竖光（极淡，只做一点点体积感）
  const shaftMat = new THREE.SpriteMaterial({
    map: shaftTexture(),
    color: PAL.gold,
    transparent: true,
    opacity: 0.05,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shaft = new THREE.Sprite(shaftMat);
  shaft.scale.set(C.radius * 1.15, (C.halfHeight + C.radius) * 1.55, 1);
  shaft.renderOrder = 2;
  shaft.userData.role = 'shaft';
  group.add(shaft);

  return group;
}

/* ------------------------------------------------------------------ */
/* 环与光晕                                                            */
/* ------------------------------------------------------------------ */

function buildHalo() {
  const group = new THREE.Group();

  // 背后的大团柔光
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: PAL.gold,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  glow.scale.set(11, 11, 1);
  glow.position.z = -2.4;
  glow.userData.baseOpacity = 0.032;
  group.add(glow);

  const iceGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: PAL.ice,
    transparent: true,
    opacity: 0.10,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  iceGlow.scale.set(7.6, 9.4, 1);
  iceGlow.position.set(0.6, 0.4, -1.2);
  iceGlow.userData.baseOpacity = 0.022;
  group.add(iceGlow);

  // 胶囊脚下的一汪暖光：参考圣诞树底部那团打在地面上的光池。
  // 三层叠出来才像「光」而不是一块贴片：核心偏金、外圈转橙、最外散掉。
  const floorCore = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: 0xffdca8,
    transparent: true,
    opacity: 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  floorCore.scale.set(7.8, 1.6, 1);
  floorCore.position.set(0, -5.02, 0.1);
  floorCore.userData.baseOpacity = 0.44;
  group.add(floorCore);

  const floorGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: 0xffb469,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  floorGlow.scale.set(15.2, 3.2, 1);
  floorGlow.position.set(0, -5.08, 0.2);
  floorGlow.userData.baseOpacity = 0.58;
  group.add(floorGlow);

  // 外圈更散的一层，让光池边缘化开，不至于像贴了个椭圆
  const floorHaze = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: 0xff8f45,
    transparent: true,
    opacity: 0.15,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  floorHaze.scale.set(25.0, 6.0, 1);
  floorHaze.position.set(0, -4.95, 0.4);
  floorHaze.userData.baseOpacity = 0.15;
  group.add(floorHaze);

  // 三道细环，慢速反向转动
  const ringMat = new THREE.MeshBasicMaterial({
    color: PAL.gold,
    transparent: true,
    opacity: 0.15,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const iceRingMat = ringMat.clone();
  iceRingMat.color = new THREE.Color(PAL.ice);
  iceRingMat.opacity = 0.11;

  const rings = [
    { r: 3.15, y: -0.1, rx: 1.32, sp: 0.09, mat: ringMat, tube: 0.006 },
    { r: 3.65, y: 0.35, rx: 1.20, sp: -0.06, mat: iceRingMat, tube: 0.0045 },
    { r: 4.35, y: -0.5, rx: 1.44, sp: 0.045, mat: ringMat, tube: 0.0035 },
  ];
  rings.forEach((cfg) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(cfg.r, cfg.tube, 6, 160), cfg.mat);
    m.rotation.x = cfg.rx;
    m.position.y = cfg.y;
    m.userData.spin = cfg.sp;
    m.userData.baseOpacity = cfg.mat.opacity;
    group.add(m);
  });

  return group;
}

function buildDust(count) {
  const rnd = mulberry32(424242);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const col = new Float32Array(count * 3);
  const band = new Float32Array(count);
  const depth = new Float32Array(count);   // 0=远 1=近，用来做视差与景深
  const gold = new THREE.Color(PAL.gold);
  const ice = new THREE.Color(PAL.ice);
  const white = new THREE.Color(0xfff6e8);
  // 极少量「记忆色」点缀：粉 / 薄荷 / 淡紫
  const ACCENT = [
    new THREE.Color(0xffb7c5),
    new THREE.Color(0xa9f0d0),
    new THREE.Color(0xd0c0ff),
  ];

  for (let i = 0; i < count; i++) {
    // 铺满整个视锥，不再只绕着胶囊：角落也要有粒子
    const x = (rnd() - 0.5) * 30;
    const y = (rnd() - 0.5) * 19;
    const z = -9 + rnd() * 22;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;

    // 深度 → 档次：近处大散景，中景光点，远处细星屑
    const d = Math.min(1, Math.max(0, (z + 9) / 22));
    depth[i] = d;
    band[i] = d > 0.80 ? 0 : (d > 0.30 ? 1 : 2);

    if (band[i] === 0) {
      size[i] = 1.0 + rnd() * 0.7;             // 大光斑
      phase[i] = rnd() * 6.2832;
    } else if (band[i] === 1) {
      size[i] = 0.75 + rnd() * 0.85;             // 中等光点
      phase[i] = rnd() * 6.2832;
    } else {
      size[i] = 0.26 + rnd() * 0.42;            // 细星屑
      phase[i] = rnd() * 6.2832;
    }

    // 配色：冷白/冰蓝为主，金作点缀，再撒极少量彩色
    const r = rnd();
    let c;
    if (r < 0.045) c = ACCENT[Math.floor(rnd() * ACCENT.length)];
    else if (r < 0.24) c = gold;
    else if (r < 0.55) c = ice;
    else c = white;
    const b = band[i] === 0 ? 0.42 + rnd() * 0.28 : 0.85 + rnd() * 0.55;
    col[i * 3] = c.r * b; col[i * 3 + 1] = c.g * b; col[i * 3 + 2] = c.b * b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aBand', new THREE.BufferAttribute(band, 1));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uPixelRatio: uniforms.uPixelRatio,
      uAlpha: { value: uniforms.uAlpha.value },
      uMap: { value: dustAtlas() },      // 0=大散景 1=光点 2=星屑 三档拼在一张图里
      uTint: { value: new THREE.Color(0xffffff) },
      uTintAmt: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uPixelRatio; uniform float uAlpha;
      uniform vec3 uTint; uniform float uTintAmt;
      attribute float aSize; attribute float aPhase; attribute vec3 aColor;
      attribute float aBand; attribute float aDepth;
      varying vec3 vColor; varying float vA; varying float vBand;
      void main() {
        vec3 p = position;
        // 视差：近的快、远的慢，画面才有纵深
        float spd = 0.10 + aDepth * 0.42;
        float amp = 0.30 + aDepth * 0.85;
        p.x += sin(uTime * spd + aPhase) * amp;
        p.z += sin(uTime * spd * 0.7 + aPhase * 0.8) * amp * 0.5;
        // 缓缓下落：像雪一样从上往下飘，近处落得快、远处落得慢
        float fall = uTime * (0.10 + aDepth * 0.22);
        float y0 = cos(uTime * spd * 0.86 + aPhase * 1.3) * amp * 0.8;
        // 在一块 24 单位高的范围里循环，出去以后从顶上重新落下
        float span = 24.0;
        float wy = mod(p.y + y0 + span * 0.5 - fall, span) - span * 0.5;
        p.y = wy;
        // 循环边界处淡出，避免「啪」地跳一下
        float edgeFade = smoothstep(span * 0.5, span * 0.36, abs(wy));

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float tw = 0.5 + 0.5 * sin(uTime * (0.9 + aDepth * 1.6) + aPhase * 3.0);
        // 三档各自的亮度：大散景很淡，星屑较实
        float base = aBand < 0.5 ? 0.09 : (aBand < 1.5 ? 0.40 : 0.95);
        vA = (base + tw * base * 0.9) * uAlpha * edgeFade;
        // 打开某张照片时，把这张照片的主色轻轻渗进周围的粒子
        vec3 tinted = mix(aColor, aColor * 0.45 + uTint * 0.75, uTintAmt * (0.35 + aDepth * 0.65));
        vColor = tinted;
        vBand = aBand;
        float s = aSize * uPixelRatio * (46.0 / max(-mv.z, 0.001));
        gl_PointSize = clamp(s, 1.0, 46.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA; varying float vBand;
      void main() {
        // 从图集里取对应的那一档
        vec2 uv = vec2((gl_PointCoord.x + vBand) / 3.0, gl_PointCoord.y);
        vec4 t = texture2D(uMap, uv);
        if (t.a < 0.01) discard;
        gl_FragColor = vec4(vColor, t.a * vA);
      }
    `,
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

/** 四芒星：少量出现，负责「亮点」，不要多 */
function buildFlares(count) {
  const rnd = mulberry32(88919);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rnd() - 0.5) * 26;
    pos[i * 3 + 1] = (rnd() - 0.5) * 16;
    pos[i * 3 + 2] = -6 + rnd() * 18;
    size[i] = 4.0 + rnd() * 7.5;
    phase[i] = rnd() * 6.2832;
    const c = rnd() < 0.6 ? new THREE.Color(PAL.gold) : new THREE.Color(0xfff4e2);
    const b = 0.5 + rnd() * 0.45;
    col[i * 3] = c.r * b; col[i * 3 + 1] = c.g * b; col[i * 3 + 2] = c.b * b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uPixelRatio: uniforms.uPixelRatio,
      uAlpha: { value: 1 },
      uMap: { value: flareTexture() },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uPixelRatio; uniform float uAlpha;
      attribute float aSize; attribute float aPhase; attribute vec3 aColor;
      varying vec3 vColor; varying float vA;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.14 + aPhase) * 0.5;
        p.y += cos(uTime * 0.11 + aPhase * 1.4) * 0.4;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        // 很慢的呼吸：星星不是一直亮着
        float tw = 0.5 + 0.5 * sin(uTime * 0.42 + aPhase * 5.0);
        vA = (0.12 + tw * 0.24) * uAlpha;
        vColor = aColor;
        float s = aSize * uPixelRatio * (46.0 / max(-mv.z, 0.001));
        gl_PointSize = clamp(s, 2.0, 40.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.01) discard;
        gl_FragColor = vec4(vColor, t.a * vA);
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 2;
  return pts;
}

/* ------------------------------------------------------------------ */
/* 螺旋光丝：绕着胶囊盘上去的几缕极细光线                            */
/* ------------------------------------------------------------------ */

function buildStrands() {
  const group = new THREE.Group();
  const R = C.radius, hh = C.halfHeight;

  const radiusAt = (y) => {
    if (Math.abs(y) <= hh) return R;
    const d = Math.abs(y) - hh;
    const r2 = R * R - d * d;
    return r2 > 0 ? Math.sqrt(r2) : 0;
  };

  const cfg = [
    { turns: 1.25, phase: 0.35, shrink: 1.004, op: 0.11 },
    { turns: -1.6, phase: 2.4, shrink: 0.985, op: 0.085 },
    { turns: 2.9, phase: 4.9, shrink: 0.955, op: 0.05 },
  ];

  const gold = new THREE.Color(PAL.gold);
  const ice = new THREE.Color(PAL.ice);
  const white = new THREE.Color(PAL.starWhite);

  cfg.forEach((c) => {
    const N = 460;
    const y0 = -(hh + R), y1 = hh + R;
    const pts = [];
    const cols = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const y = y0 + (y1 - y0) * u;
      const r = radiusAt(y) * c.shrink;
      const a = c.phase + u * Math.PI * 2 * c.turns;
      pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));

      const k = Math.sin(u * Math.PI);
      const col = k > 0.55 ? gold.clone().lerp(white, (k - 0.55) * 0.8) : gold.clone().lerp(ice, k / 0.55 * 0.35);
      cols.push(col.r, col.g, col.b);
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: c.op,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.userData.baseOpacity = c.op;
    line.userData.spin = c.turns > 0 ? 0.05 : -0.042;
    line.renderOrder = 2;
    group.add(line);
  });

  return group;
}

/* ------------------------------------------------------------------ */
/* 内壁浮尘：胶囊内部缓慢游动的细小光点                              */
/* ------------------------------------------------------------------ */

function buildInteriorDust(count) {
  const rnd = mulberry32(771122);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const col = new Float32Array(count * 3);
  const goldA = new THREE.Color(0xffcf8a);
  const goldB = new THREE.Color(0xffab63);
  const goldC = new THREE.Color(0xffe6c0);
  const R = C.radius, hh = C.halfHeight;

  for (let i = 0; i < count; i++) {
    const y = (rnd() * 2 - 1) * (hh + R * 0.85);
    let maxR = R;
    if (Math.abs(y) > hh) {
      const d = Math.abs(y) - hh;
      maxR = Math.sqrt(Math.max(0.001, R * R - d * d));
    }
    // 空心的：让出中轴，粒子靠壁走。
    // 舱中间要留给物件，粒子堆在那儿只会糊成一团，还挡东西。
    const r = maxR * (0.34 + 0.66 * Math.pow(rnd(), 0.42)) * 0.95;
    const a = rnd() * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(a) * r;
    // 大部分是细屑，极少数才是大亮星：靠「大小反差」出层次，而不是靠数量
    size[i] = 0.30 + Math.pow(rnd(), 3.2) * 1.15;
    phase[i] = rnd() * 6.2832;
    const q = rnd();
    const c = q < 0.10 ? goldC : (q < 0.60 ? goldA : goldB);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uPixelRatio: uniforms.uPixelRatio,
      uFade: { value: 1 },
      uMap: { value: sparkTexture() },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uPixelRatio; uniform float uFade;
      attribute float aSize; attribute float aPhase; attribute vec3 aColor;
      varying vec3 vColor; varying float vA;
      void main() {
        vec3 p = position;
        float t = uTime * 0.55 + aPhase;
        // 极慢的上升与打旋，像被封在玻璃里的一点点光尘
        p.y += sin(t * 0.7 + aPhase * 2.0) * 0.11;
        p.x += sin(t * 0.5 + aPhase) * 0.07;
        p.z += cos(t * 0.45 + aPhase * 1.4) * 0.07;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float tw = 0.5 + 0.5 * sin(t * 1.35 + aPhase * 4.0);
        // 大部分时间是安静的微光，少数时刻闪一下很亮：才有「碎钻」的对比
        float glint = pow(tw, 6.0);
        vA = (0.13 + tw * 0.11 + glint * 1.70) * uFade;
        vColor = aColor;
        gl_PointSize = aSize * uPixelRatio * (30.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(vColor, t.a * vA * 0.72);
      }
    `,
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 1;
  return pts;
}



/* ------------------------------------------------------------------ */
/* 对外接口                                                            */
/* ------------------------------------------------------------------ */
/* 胶囊外围的星尘：让「还没释放」的那一屏也在缓缓漂浮                  */
/* ------------------------------------------------------------------ */

let auraPoints = null;
let auraU = null;

function buildAura(count) {
  const rnd = mulberry32(77121);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const siz = new Float32Array(count);
  const pha = new Float32Array(count);
  const spd = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const y = (rnd() * 2 - 1) * 3.5;
    const r = 1.45 + Math.pow(rnd(), 0.75) * 1.75;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = Math.sin(a) * r;
    const c = rnd() < 0.38 ? PAL.gold : PAL.ice;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    siz[i] = 0.45 + Math.pow(rnd(), 2.2) * 1.5;
    pha[i] = rnd() * 6.2832;
    spd[i] = 0.55 + rnd() * 0.9;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(spd, 1));

  auraU = {
    uTime: { value: 0 },
    uFade: { value: 1 },
    uPixelRatio: { value: Math.min(devicePixelRatio || 1, CONFIG.quality[STATE.quality].pixelRatio) },
    uMap: { value: glowTexture() },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms: auraU,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uFade; uniform float uPixelRatio;
      attribute vec3 aColor; attribute float aSize; attribute float aPhase; attribute float aSpeed;
      varying vec3 vColor; varying float vA;
      void main() {
        float ang = uTime * (0.10 + 0.09 * aSpeed) + aPhase;
        float c = cos(ang), s = sin(ang);
        vec3 p = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z);
        p.y += sin(uTime * 0.42 + aPhase * 2.0) * 0.11;
        p.x += sin(uTime * 0.27 + aPhase) * 0.06;
        p.z += cos(uTime * 0.31 + aPhase * 1.4) * 0.06;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float tw = 0.5 + 0.5 * sin(uTime * 0.55 + aPhase * 5.0);
        vA = (0.35 + tw * 0.55) * uFade;
        vColor = aColor;
        gl_PointSize = aSize * uPixelRatio * (36.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(vColor, t.a * vA * 0.42);
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  return pts;
}

/* ------------------------------------------------------------------ */
/* 解体 / 聚合时的粒子风暴                                            */
/* ------------------------------------------------------------------ */

let stormPoints = null;
let stormGlow = null;     // 同一份几何的第二层：只放大尺寸做柔光
let stormState = null;
let stormFlash = null;
let flashAge = 2;
let dustBase = 0.1;
let flarePoints = null;

/**
 * 爆发粒子：全部由粒子本身完成「炸开」，不靠光条、不靠圆环。
 * 每颗粒子自带 大小 / 亮度 / 延迟 / 速度 差异，再加上一层放大的柔光，
 * 叠在一起才是「很多发光粒子同时炸出来」的感觉。
 */
function buildStorm(count) {
  const rnd = mulberry32(3311);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const start = new Float32Array(count * 3);
  const dir = new Float32Array(count * 3);
  const spin = new Float32Array(count);
  const seed = new Float32Array(count);
  const delay = new Float32Array(count);
  const speed = new Float32Array(count);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    // 直接用「归一化」的暖金 / 冰蓝，不再拿调色板的 sRGB 值去乘倍数：
    // 乘出来的颜色太暗，一屏粒子会糊成灰雾，看不出是金光。
    // 亮度差异拉大：有的一眼就看见，有的只是背景里的一点微光
    const gold = rnd() < 0.7;
    const b = 0.52 + Math.pow(rnd(), 1.35) * 0.46;
    if (gold) { col[i * 3] = b; col[i * 3 + 1] = b * 0.665; col[i * 3 + 2] = b * 0.33; }
    else { col[i * 3] = b * 0.66; col[i * 3 + 1] = b * 0.84; col[i * 3 + 2] = b; }

    spin[i] = (rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 1.5);
    seed[i] = rnd();
    // 延迟错峰：不是同一帧全炸，而是一波接一波涌出来
    delay[i] = Math.pow(rnd(), 2.0) * 0.18;
    // 速度差异：这才是「爆发」而不是「均匀膨胀」的关键
    // 75% 的粒子速度接近（形成一团密集扩展的云），25% 是飞溅的高速粒子
    speed[i] = rnd() < 0.75 ? (1.0 + rnd() * 0.35) : (1.7 + rnd() * 1.5);
    // 大小差异：小火花 + 中号光点 + 少量大光斑
    size[i] = 1.5 + Math.pow(rnd(), 1.6) * 3.0 + (rnd() < 0.06 ? 2.1 : 0);
    alpha[i] = 0.40 + Math.pow(rnd(), 1.35) * 0.40;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(devicePixelRatio || 1, 2) },
    uOpacity: { value: 0 },
    uSizeScale: { value: 1 },
    uMap: { value: glowTexture() },
  };

  const VS = /* glsl */`
    uniform float uTime; uniform float uPixelRatio; uniform float uSizeScale;
    uniform float uOpacity;
    attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aSeed;
    varying vec3 vColor; varying float vA;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      // 每颗粒子自己的呼吸，让整片粒子不是同步明灭
      float tw = 0.5 + 0.5 * sin(uTime * 3.4 + aSeed * 6.2832);
      // 越远的粒子越暗：形成「中心亮、边缘散」的密度梯度，这是爆发的关键
      float rl = length(position);
      float fall = clamp(1.0 - rl / 34.0, 0.30, 1.0);
      vA = aAlpha * (0.62 + tw * 0.38) * uOpacity * pow(fall, 1.5);
      vColor = aColor;
      float s = aSize * uSizeScale * uPixelRatio * (26.5 / max(-mv.z, 0.001));
      float grow = 1.0 + length(position) * 0.05;
      gl_PointSize = clamp(s * grow, 2.0, 29.0);
      gl_Position = projectionMatrix * mv;
    }
  `;
  const FS = /* glsl */`
    uniform sampler2D uMap;
    varying vec3 vColor; varying float vA;
    void main() {
      vec4 t = texture2D(uMap, gl_PointCoord);
      if (t.a < 0.02) discard;
      gl_FragColor = vec4(vColor, t.a * vA);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VS, fragmentShader: FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 6;
  pts.visible = false;

  // 第二层：同一个几何，尺寸放大、亮度压低，专做「光晕」，让整片有体积
  const glowU = {
    uTime: uniforms.uTime,
    uPixelRatio: uniforms.uPixelRatio,
    uOpacity: { value: 0 },
    uSizeScale: { value: 1.6 },
    uMap: { value: glowTexture() },
  };
  const glowMat = new THREE.ShaderMaterial({
    uniforms: glowU, vertexShader: VS, fragmentShader: FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Points(geo, glowMat);
  glow.frustumCulled = false;
  glow.renderOrder = 5;
  pts.add(glow);

  stormGlow = glow;
  stormState = {
    count, pos, start, dir, spin, seed, delay, speed,
    age: 2, dir1: 1, active: false,
    attr: geo.getAttribute('position'),
    uniforms, glowU,
  };
  return pts;
}

/** dir: 1 = 解体向外炸开，-1 = 聚拢收回 */
export function triggerStorm(dir1) {
  if (!stormPoints || !stormState) return;
  const st = stormState;
  const rnd = mulberry32(dir1 > 0 ? 9021 : 4477);
  for (let i = 0; i < st.count; i++) {
    let x, y, z;
    if (dir1 > 0) {
      // 起点：整枚胶囊的体积里（不只是外壳）。
      // 这样第一瞬间是「胶囊整块变成粒子」，而不是单纯从表面上往外喷一层。
      const a = rnd() * Math.PI * 2;
      const yy = (rnd() * 2 - 1) * C.halfHeight;
      // 根号分布：靠近表面稀、越往里越密，炸开后中间厚、边缘薄
      const rr = C.radius * Math.sqrt(rnd()) * 1.02;
      x = Math.cos(a) * rr; y = yy; z = Math.sin(a) * rr;
    } else {
      // 起点：远处一大团，四面八方都有
      const a = rnd() * Math.PI * 2;
      const b = Math.acos(2 * rnd() - 1);
      const r = 5.0 + Math.pow(rnd(), 0.5) * 9.5;
      x = Math.sin(b) * Math.cos(a) * r;
      y = Math.cos(b) * r * 1.3;
      z = Math.sin(b) * Math.sin(a) * r;
    }
    st.start[i * 3] = x; st.start[i * 3 + 1] = y; st.start[i * 3 + 2] = z;
    st.pos[i * 3] = x; st.pos[i * 3 + 1] = y; st.pos[i * 3 + 2] = z;

    // 每颗粒子自己的飞出方向（相对起点再偏一点，避免死板地沿半径）
    const dx = (rnd() - 0.5) * 0.55, dy = (rnd() - 0.5) * 0.55, dz = (rnd() - 0.5) * 0.55;
    st.dir[i * 3] = dx; st.dir[i * 3 + 1] = dy; st.dir[i * 3 + 2] = dz;
  }
  st.attr.needsUpdate = true;
  st.dir1 = dir1;
  st.age = 0;
  st.active = true;
  stormPoints.visible = true;

  st.uniforms.uOpacity.value = 1.0;
  st.glowU.uOpacity.value = 1.0;
  flashAge = 0;
  if (stormFlash) {
    stormFlash.visible = true;
    stormFlash.position.set(0, 0, 0);
    stormFlash.material.color.setHex(dir1 > 0 ? PAL.gold : PAL.ice);
  }
}

function updateStorm(dt, t) {
  if (!stormState || !stormState.active) return;
  const st = stormState;
  const outward = st.dir1 > 0;
  st.age += dt / (outward ? 1.35 : 1.12);
  if (st.age >= 1) {
    st.active = false;
    stormPoints.visible = false;
    st.uniforms.uOpacity.value = 0;
    st.glowU.uOpacity.value = 0;
    if (dustPoints && dustPoints.material.uniforms.uAlpha) {
      dustPoints.material.uniforms.uAlpha.value = dustBase;
    }
    return;
  }

  const k = st.age;
  st.uniforms.uTime.value = t;
  st.glowU.uTime.value = t;

  // 爆发曲线：开头极快、迅速减速（指数衰减），这是「炸出去」而不是「匀速撑开」的关键
  const expEase = (x, p) => (1 - Math.exp(-p * x)) / (1 - Math.exp(-p));

  for (let i = 0; i < st.count; i++) {
    const sx = st.start[i * 3], sy = st.start[i * 3 + 1], sz = st.start[i * 3 + 2];
    // 各自的延迟：粒子分批涌出，前后错开
    const d = st.delay[i];
    const local = clamp01((k - d) / (1 - d * 0.55));
    const e = outward ? expEase(local, 1.55) : expEase(local, 2.4);
    const sp = st.speed[i];

    // 绕轴旋转，越往后转得越多，形成「旋着炸开」的观感
    const ang = st.spin[i] * e * 3.1;
    const ca = Math.cos(ang), sa = Math.sin(ang);

    if (outward) {
      // 沿着「起点向外」的方向冲出去，带一点随机偏移，像真的炸开
      const rl = Math.hypot(sx, sy, sz);
      let rx, ry, rz;
      if (rl > 0.08) { rx = sx / rl; ry = sy / rl; rz = sz / rl; }
      else {
        const dl = Math.hypot(st.dir[i * 3], st.dir[i * 3 + 1], st.dir[i * 3 + 2]) || 1;
        rx = st.dir[i * 3] / dl; ry = st.dir[i * 3 + 1] / dl; rz = st.dir[i * 3 + 2] / dl;
      }
      // 越靠内的粒子飞得越慢：中心那团先亮着，外壳先炸出去，层次感更强
      const coreK = 0.42 + 0.58 * Math.min(1, rl / C.radius);
      // 两段位移：先是一记极快的「炸出去」，再是慢慢散开的余波。
      // 只用一条曲线的话，要么一瞬飞散显得稀，要么慢得像均匀膨胀。
      const eFast = expEase(local, 6.5);
      const eSlow = expEase(local, 1.15);
      const travel = (eFast * 2.1 + eSlow * 5.4) * sp * coreK;
      const nx = sx + rx * travel + st.dir[i * 3] * travel * 0.28;
      const ny = sy + ry * travel + st.dir[i * 3 + 1] * travel * 0.28;
      const nz = sz + rz * travel + st.dir[i * 3 + 2] * travel * 0.28;
      st.pos[i * 3] = ca * nx - sa * nz;
      st.pos[i * 3 + 1] = ny;
      st.pos[i * 3 + 2] = sa * nx + ca * nz;
    } else {
      // 聚拢：从远处盘旋着收回，越接近中心收得越快
      const conv = 1 - e * (0.70 + 0.20 * (1 - sp * 0.5));
      const nx = ca * sx - sa * sz;
      const nz = sa * sx + ca * sz;
      st.pos[i * 3] = nx * conv + st.dir[i * 3] * (1 - e) * 1.2;
      st.pos[i * 3 + 1] = sy * conv + st.dir[i * 3 + 1] * (1 - e) * 1.2;
      st.pos[i * 3 + 2] = nz * conv + st.dir[i * 3 + 2] * (1 - e) * 1.2;
    }
  }
  st.attr.needsUpdate = true;

  // 亮度：前 40% 保持全亮，之后缓缓退去，最后一小段快速消失
  const fade = outward
    ? Math.min(1, 1.9 * (1 - Math.pow(k, 2.2)))
    : Math.min(1, 1.8 * (1 - Math.pow(k, 2.6)));
  st.uniforms.uOpacity.value = fade;
  st.glowU.uOpacity.value = fade * 0.26;

  // 风暴期间环境让位：浮尘压暗，粒子才是主角
  if (dustPoints && dustPoints.material.uniforms.uAlpha) {
    dustPoints.material.uniforms.uAlpha.value = dustBase * (1 - 0.94 * Math.min(1, fade * 1.6));
  }
}

function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

/** 当前风暴强度 0..1，供主循环压暗环境星空 */
export function stormEnergy() {
  if (!stormState) return 0;
  return stormState.active ? Math.min(1, stormState.uniforms.uOpacity.value) : 0;
}

/* ------------------------------------------------------------------ */

export function initCapsule() {
  const q = CONFIG.quality[STATE.quality];

  glassGroup = new THREE.Group();
  glassGroup.name = 'capsuleGlass';
  if (q.glass) glassGroup.add(buildGlass());
  capsuleRig.add(glassGroup);

  shellPoints = buildShell(q.shell);
  // 密度越高越容易在 bloom 里糊成一团白，这里按粒子数把总能量压回同一量级
  const energy = Math.min(1, Math.pow(8000 / Math.max(q.shell, 1), 1.0));
  uniforms.uAlpha.value = Math.max(0.08, energy);
  sizeScaleBase = Math.pow(Math.min(1, 8000 / Math.max(q.shell, 1)), 0.12);
  uniforms.uSizeScale.value = sizeScaleBase;
  shellPoints.name = 'capsuleShell';
  capsuleRig.add(shellPoints);

  haloGroup = buildHalo();
  haloGroup.name = 'capsuleHalo';
  capsuleRig.add(haloGroup);

  // 胶囊内部的一层薄雾：让封存的物件像泡在光里，而不是贴在玻璃上
  ['ice', 'gold'].forEach((tone, i) => {
    const mist = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(),
      color: i === 0 ? PAL.ice : PAL.gold,
      transparent: true,
      opacity: i === 0 ? 0.028 : 0.018,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    if (i === 0) { mist.scale.set(4.6, 7.2, 1); mist.position.set(0, 0, -1.4); }
    else { mist.scale.set(3.0, 3.6, 1); mist.position.set(0, 0.2, 0.2); }
    mist.userData.baseOpacity = mist.material.opacity;
    mist.userData.role = 'mist';
    glassGroup.add(mist);
  });

  // 内壁暗底：半透明的深色「内胆」，让胶囊内部自成一个空间。
  // 没有它的话，背后的星云会直接透过来，里面的粒子再多也显得糊、没有对比。
  innerBacking = buildInnerBacking();
  innerBacking.name = 'capsuleInnerBacking';
  capsuleRig.add(innerBacking);

  strandGroup = buildStrands();
  strandGroup.name = 'capsuleStrands';
  capsuleRig.add(strandGroup);

  // 胶囊内部的「体积粒子」：数量最多的一层，胶囊本体的密度感主要来自它
  interiorDust = buildInteriorDust(q.dust > 3000 ? 620 : q.dust > 2000 ? 380 : 240);
  interiorDust.name = 'capsuleInteriorDust';
  capsuleRig.add(interiorDust);

  // 背景粒子只做点缀：数量压下来，让「最密的那团」是胶囊本身
  const dustCount = Math.round(q.dust * 0.62);
  dustPoints = buildDust(dustCount);
  dustPoints.material.uniforms.uAlpha.value = clamp(4200 / dustCount, 0.3, 1.2);
  dustBase = dustPoints.material.uniforms.uAlpha.value;
  dustPoints.name = 'capsuleDust';
  scene.add(dustPoints);

  flarePoints = buildFlares(Math.round(q.stars * 0.035));
  flarePoints.name = 'capsuleFlares';
  scene.add(flarePoints);

  auraPoints = buildAura(Math.max(600, Math.round(q.shell * 0.055)));
  auraPoints.name = 'capsuleAura';
  capsuleRig.add(auraPoints);

  // 外壳点数调低之后，风暴不能再按比例缩水（它决定「释放」的冲击力），
  // 所以这里给固定档位，保持爆发时的粒子量。
  stormPoints = buildStorm(q.shell > 10000 ? 7600 : q.shell > 6000 ? 5200 : 3400);
  stormPoints.name = 'capsuleStorm';
  scene.add(stormPoints);


  stormFlash = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(),
    color: PAL.gold,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  stormFlash.visible = false;
  stormFlash.renderOrder = 7;
  scene.add(stormFlash);

  uniforms.uMorph.value = C.startAssembled ? 0 : 1;
}

/** 触发一次扩散光圈，用于聚合/解体的反馈 */
export function pulse() {
  /* 冲击波圆环已移除：爆发完全由粒子承担 */
}

let morphTarget = C.startAssembled ? 0 : 1;

export function setAssembled(v) {
  const next = v ? 0 : 1;
  if (next !== morphTarget) triggerStorm(v ? -1 : 1);
  morphTarget = next;
}

export function isAssembled() {
  return morphTarget < 0.5;
}

/** 当前解体程度 0..1，供物件与 UI 使用 */
export function morphValue() {
  return uniforms.uMorph.value;
}

export function updateCapsule(dt, t) {
  uniforms.uTime.value = t;

  // 解体/聚合的缓动：稍慢、带一点惯性，才像「散开」而不是「切换」
  // 聚合（morph 往 0 走）比解体快一档：握拳是要「收回来」，拖太久会显得迟钝
  const lambda = morphTarget > uniforms.uMorph.value ? 2.6 : 3.3;
  uniforms.uMorph.value = damp(uniforms.uMorph.value, morphTarget, lambda, dt);
  const m = uniforms.uMorph.value;

  // 聚拢时「轮廓后出现」：m 从 1 掉回 0 的过程中，前面大半段时间只看到粒子在收拢，
  // 等粒子快收完了（m < 0.26）胶囊轮廓才缓缓浮出来 —— 像是粒子自己聚成了胶囊。
  // 释放方向不受影响，外壳仍然随 shatter 化开。
  if (m < prevM - 0.0002) {
    emerge = clamp01((0.26 - m) / 0.22);
  } else if (m > prevM + 0.0002) {
    emerge = 1;
  }
  prevM = m;
  uniforms.uEmerge.value = emerge;

  // 轮廓的「化作粒子」由同一条形态曲线驱动，释放时同步炸开
  uniforms.uShatter.value = m;

  // 自转：解体时慢下来
  capsuleRig.rotation.y += dt * C.spinSpeed * (1 - m);

  // 玻璃在解体时淡出：轮廓光先走，实体玻璃后走，层次更自然
  if (glassGroup) {
    glassGroup.visible = m < 0.995 && emerge > 0.002;
    glassGroup.traverse((o) => {
      if (!o.material) return;
      const role = o.userData.role;
      if (role === 'rim' && o.material.uniforms?.uOpacity) {
        o.material.uniforms.uOpacity.value = 0.40 * Math.pow(1 - m, 0.75) * emerge;
      } else if (role === 'solid') {
        o.material.opacity = 0.0035 * (1 - m) * emerge;
      } else if (role === 'seam') {
        o.material.opacity = 0.10 * (1 - m) * emerge;
      } else if (role === 'shaft') {
        o.material.opacity = 0.05 * (1 - m) * (1 - m) * emerge;
      } else if (role === 'mist') {
        o.material.opacity = (o.userData.baseOpacity ?? 0.05) * (1 - m * 0.9) * emerge;
      }
    });
  }

  // 环随解体扩散并变淡
  if (haloGroup) {
    haloGroup.children.forEach((o) => {
      if (o.userData.spin) {
        o.rotation.z += dt * o.userData.spin;
        o.position.y += Math.sin(t * 0.3 + o.userData.spin * 10) * 0.0008;
      }
      if (o.material && o.userData.baseOpacity !== undefined) {
        o.material.opacity = o.userData.baseOpacity * (1 - m * 0.88) * emerge;
      }
    });
    haloGroup.position.y = Math.sin(t * 0.35) * 0.05;
  }

  if (dustPoints) {
    dustPoints.rotation.y += dt * 0.012;
  }

  // 光丝反向缓慢缠绕，让胶囊看起来一直在「组装」
  if (strandGroup) {
    strandGroup.children.forEach((o) => {
      o.rotation.y += dt * (o.userData.spin || 0);
      if (o.material) o.material.opacity = o.userData.baseOpacity * Math.pow(1 - m, 0.9) * emerge;
    });
    strandGroup.visible = m < 0.995 && emerge > 0.002;
  }

  if (interiorDust) {
    interiorDust.material.uniforms.uFade.value = Math.pow(1 - m, 0.8);
    interiorDust.visible = m < 0.98;
  }

  if (innerBacking) {
    innerBacking.material.opacity = 0.70 * Math.pow(1 - m, 1.4) * emerge;
    innerBacking.visible = emerge > 0.002;
  }

  if (auraPoints && auraU) {
    auraU.uTime.value = t;
    auraU.uFade.value = Math.pow(1 - m, 1.15);
    auraPoints.visible = m < 0.99;
    auraPoints.rotation.y += dt * 0.035;
  }

  updateStorm(dt, t);


  if (stormFlash && stormFlash.visible) {
    flashAge += dt / 0.55;
    const fa = Math.max(0, 1 - flashAge);
    const fs = 3.6 + flashAge * 13.0;
    stormFlash.scale.set(fs, fs, 1);
    stormFlash.material.opacity = fa * fa * 0.82;
    if (flashAge >= 1) stormFlash.visible = false;
  }

}

/** 竖屏 / 横屏切换时更新点尺寸基准 */
/** 阅读时把胶囊与漂浮尘收起来，给内容一个干净的画面 */
export function setCapsuleVisible(v) {
  if (capsuleRig) capsuleRig.visible = v;
  if (dustPoints) dustPoints.visible = v;
  if (flarePoints) flarePoints.visible = v;
  // (无脉冲环)
  if (stormPoints && !v) stormPoints.visible = false;
}

/** P1：把当前打开物件的主色渗进周围粒子。amt 0=不渗，1=完全带上色 */
export function setDustTint(color, amt) {
  if (!dustPoints || !dustPoints.material.uniforms.uTintAmt) return;
  const u = dustPoints.material.uniforms;
  if (color) u.uTint.value.copy(color);
  u.uTintAmt.value = clamp(amt, 0, 1);
}

export function resizeCapsule() {
  uniforms.uPixelRatio.value = Math.min(devicePixelRatio || 1, CONFIG.quality[STATE.quality].pixelRatio);
  const portrait = innerHeight > innerWidth;
  uniforms.uSizeScale.value = (sizeScaleBase || 1) * (portrait ? 1.0 : 0.95);
  if (auraU) auraU.uPixelRatio.value = uniforms.uPixelRatio.value;

}

export { uniforms as capsuleUniforms };
