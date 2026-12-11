import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG, STATE } from './config.js';
import { glowTexture, sparkTexture, mulberry32 } from './utils.js';

export let renderer, scene, camera, composer, clock, bloomPass;
export let root;          // 整个记忆空间（手势旋转作用在这一层）
export let capsuleRig;    // 胶囊本体（自转）
export let envMap = null;

const bgUniforms = {
  uTime: { value: 0 },
  uGold: { value: new THREE.Color(CONFIG.palette.gold) },
  uNebula: { value: null },
  uNebulaAmt: { value: 0.0 },   // 星云天幕强度（图片加载完后由淡入拉起来）
};

export function initScene(canvas) {
  const q = CONFIG.quality[STATE.quality];

  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.86;
  if (q.shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(CONFIG.palette.fog, 0.0035);

  camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 200);
  camera.position.set(0, 0.25, 16.2);
  camera.lookAt(0, 0, 0);

  clock = new THREE.Clock();

  // 环境贴图：让玻璃与金属有一点可反射的东西，成本很低
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envMap;
  pmrem.dispose();

  root = new THREE.Group();
  scene.add(root);
  capsuleRig = new THREE.Group();
  root.add(capsuleRig);

  buildBackground();
  buildStars();
  buildNebula();
  buildLights();
  initComposer();

  addEventListener('resize', onResize);
  onResize();
  return { renderer, scene, camera };
}

function buildBackground() {
  const geo = new THREE.SphereGeometry(120, 32, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: bgUniforms,
    vertexShader: /* glsl */`
      varying vec3 vPos;
      varying vec2 vUv2;
      void main() {
        vPos = position;
        vUv2 = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uGold;
      uniform sampler2D uNebula;
      uniform float uNebulaAmt;
      varying vec3 vPos;
      varying vec2 vUv2;
      // 便宜的伪噪声
      float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vPos);
        float h = d.y * 0.5 + 0.5;
        vec3 top = vec3(0.005, 0.008, 0.017);
        vec3 mid = vec3(0.009, 0.014, 0.028);
        vec3 bot = vec3(0.002, 0.003, 0.006);
        vec3 col = mix(top, mid, smoothstep(0.86, 0.5, h));
        col = mix(col, bot, smoothstep(0.34, 0.0, h));

        // 胶囊背后一团极淡的暖光
        float glow = pow(max(0.0, 1.0 - length(d.xy - vec2(0.0, -0.02)) * 1.35), 3.0);
        col += uGold * glow * 0.016;

        // 细微星云感
        float n = hash(floor(d * 420.0)) * 0.5 + hash(floor(d * 90.0)) * 0.5;
        col += vec3(0.004, 0.005, 0.009) * n;

        // 一条极淡的极光带，斜着穿过画面底部，给深空一点层次
        float band = exp(-pow((d.y + d.x * 0.42 + 0.12) * 3.6, 2.0));
        col += vec3(0.007, 0.017, 0.026) * band * (0.55 + 0.45 * sin(uTime * 0.08 + d.x * 2.0));
        // 顶部一点点更冷的光
        col += vec3(0.004, 0.006, 0.012) * smoothstep(0.15, 0.95, h);

        // 星云天幕：一张真实星云照片贴在球上，作为远景的底色与景深。
        // 用加色混合（相加）而不是替换，这样它能跟上面的渐变自然叠在一起。
        if (uNebulaAmt > 0.001) {
          // 上下各留一点渐隐，避免两极处被压扁的纹理露出来
          float vfade = smoothstep(0.02, 0.22, vUv2.y) * (1.0 - smoothstep(0.78, 0.98, vUv2.y));
          vec3 neb = texture2D(uNebula, vUv2).rgb;
          // 只取它比底色亮的部分，暗处不再加，保持通透
          neb = max(vec3(0.0), neb - vec3(0.012));
          col += neb * uNebulaAmt * vfade;
        }
        // 四周压暗：把视线收到中间（胶囊所在的位置），也让星云更「淡」
        float vig = smoothstep(1.25, 0.25, length(d.xy));
        col *= 0.46 + 0.54 * vig;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const bg = new THREE.Mesh(geo, mat);
  bg.name = 'bg';
  bg.frustumCulled = false;
  scene.add(bg);

  // 星云天幕贴图：加载完成后淡入（换图只要改这个路径）
  const loader = new THREE.TextureLoader();
  loader.load('assets/backgrounds/nebula-band.jpg', (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    bgUniforms.uNebula.value = tex;
    bgUniforms.uNebulaAmt.value = 0.19;
  }, undefined, () => { /* 加载失败就保持纯渐变背景 */ });
}

function buildStars() {
  const q = CONFIG.quality[STATE.quality];
  const rnd = mulberry32(20260101);
  const n = q.stars;
  const pos = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const phase = new Float32Array(n);
  const col = new Float32Array(n * 3);
  const gold = new THREE.Color(CONFIG.palette.gold);
  const ice = new THREE.Color(CONFIG.palette.ice);
  const white = new THREE.Color(CONFIG.palette.starWhite);

  for (let i = 0; i < n; i++) {
    const r = 34 + rnd() * 46;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = r * Math.cos(ph) * 0.8;
    pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 10;
    size[i] = 0.4 + Math.pow(rnd(), 4) * 2.0;
    phase[i] = rnd();
    const c = rnd() < 0.22 ? gold : (rnd() < 0.3 ? ice : white);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: renderer.getPixelRatio() },
      uMap: { value: sparkTexture() },
      uDim: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uPixelRatio;
      attribute float aSize; attribute float aPhase; attribute vec3 aColor;
      varying vec3 vColor; varying float vTw;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float tw = 0.55 + 0.45 * sin(uTime * 0.32 + aPhase * 6.2832);
        vTw = 0.46 + tw * 0.34;
        vColor = aColor;
        gl_PointSize = clamp(aSize * uPixelRatio * (150.0 / max(-mv.z, 1.0)) * (0.86 + tw * 0.22), 1.2, 9.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap;
      uniform float uDim;
      varying vec3 vColor; varying float vTw;
      void main() {
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.01) discard;
        gl_FragColor = vec4(vColor, t.a * vTw * 1.05 * uDim);
      }
    `,
  });
  const stars = new THREE.Points(geo, mat);
  stars.frustumCulled = false;
  stars.userData.isStars = true;
  stars.name = 'stars';
  scene.add(stars);
}

const nebulaSprites = [];
let skyDrift = 0;
let skyT = 0;

/**
 * 背景随「左右转手掌」一起滚动，并且分层不同速度（视差）：
 * 近处浮尘最快、星空次之、远处云气最慢。以前只有前景物件在转，
 * 背景完全不动，所以转起来像在原地打转。
 */
export function setBgScroll(ry, dt, reading) {
  skyT += dt;
  if (reading) skyDrift += dt * 0.03;
  const bg = scene.getObjectByName('bg');
  if (bg) bg.rotation.y = skyT * 0.0016 + ry * 0.05 + skyDrift * 0.25;
  const stars = scene.getObjectByName('stars');
  if (stars) stars.rotation.y = skyT * 0.006 + ry * 0.28 + skyDrift;
  const dust = scene.getObjectByName('capsuleDust');
  if (dust) dust.rotation.y = ry * 0.46;
  const flares = scene.getObjectByName('capsuleFlares');
  if (flares) flares.rotation.y = ry * 0.42;
  if (!nebulaSprites.length) return;
  const a = ry * 0.14;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  for (let i = 0; i < nebulaSprites.length; i++) {
    const sp = nebulaSprites[i];
    const b = sp.userData.base;
    sp.position.x = b.x * ca + b.z * sa;
    sp.position.z = -b.x * sa + b.z * ca;
  }
}

function buildNebula() {
  const tex = glowTexture();
  const blobs = [
    { x: -12, y: 7, z: -26, s: 26, c: 0x2b4a6d, o: 0.016 },
    { x: 13, y: -5, z: -30, s: 30, c: 0x6b4a2a, o: 0.012 },
    { x: 2, y: 1, z: -46, s: 40, c: 0x1b2b45, o: 0.014 },
    { x: -18, y: -12, z: -34, s: 34, c: 0x1c4a5c, o: 0.010 },
    { x: 16, y: 11, z: -22, s: 24, c: 0x5a4230, o: 0.009 },
  ];
  blobs.forEach((b) => {
    const m = new THREE.SpriteMaterial({
      map: tex, color: b.c, transparent: true, opacity: b.o,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const sp = new THREE.Sprite(m);
    sp.position.set(b.x, b.y, b.z);
    sp.scale.set(b.s, b.s, 1);
    sp.userData.drift = Math.random() * 100;
    sp.userData.base = { x: b.x, y: b.y, z: b.z };
    sp.name = 'nebula';
    nebulaSprites.push(sp);
    scene.add(sp);
  });
}

function buildLights() {
  const amb = new THREE.AmbientLight(0x33445c, 0.4);
  scene.add(amb);

  const key = new THREE.DirectionalLight(0xffe7c4, 0.95);
  key.position.set(5, 7, 9);
  if (CONFIG.quality[STATE.quality].shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 40;
    key.shadow.camera.left = -10;
    key.shadow.camera.right = 10;
    key.shadow.camera.top = 12;
    key.shadow.camera.bottom = -12;
    key.shadow.bias = -0.0012;
  }
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x8fc6ff, 1.1);
  rim.position.set(-7, -2, -6);
  scene.add(rim);

  const fill = new THREE.PointLight(0xffd9a0, 7, 26, 2.0);
  fill.position.set(0, 0.4, 4.5);
  scene.add(fill);
}

function initComposer() {
  const q = CONFIG.quality[STATE.quality];
  // 后期链走自己的 RT：开 4x MSAA，细粒子和小字边缘才不会一直「闪」
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
    samples: 4,
  });
  composer = new EffectComposer(renderer, rt);
  // 后期链固定按 CSS 分辨率算：bloom 的 mip 只有在 1x 尺寸下才会正确铺满
  // 整屏（>1x 时会在角落里画出一块硬边的亮方块，也就是「画面一直在闪」的来源）。
  composer.setPixelRatio(1);
  composer.setSize(innerWidth, innerHeight);

  const renderPass = new RenderPass(scene, camera);
  renderPass.clearColor = new THREE.Color(CONFIG.palette.background);
  composer.addPass(renderPass);

  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(innerWidth, innerHeight),
    q.bloom * 0.58,
    0.32,
    1.15
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

function onResize() {
  const q = CONFIG.quality[STATE.quality];
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h;
  // 竖屏时把镜头拉远一点，保证整枚胶囊在画面里
  const portrait = h > w;
  camera.fov = portrait ? 46 : 36;

  // 镜头距离按「胶囊在画面里占多高」反推，而不是写死一个 z：
  // 全屏时画面很宽，原来的 16.2 会让胶囊顶到标题上。
  // 竖屏沿用原来 0.58 的占比（这个比例是调过的，不要动）；
  // 横屏留出顶部标题的位置，占比收到 0.66，并保证上下各有 safe 的空。
  const CAP_H = 2 * (CONFIG.capsule.halfHeight + CONFIG.capsule.radius);
  // 顶部标题实际占多高，直接量一次，比猜一个数字稳
  const brandEl = document.querySelector('.brand');
  const brandBottom = brandEl ? brandEl.getBoundingClientRect().bottom : 96;
  const safe = Math.max(92, brandBottom + 18);
  const bySafe = Math.max(0.42, (h - safe * 2) / h);
  const frac = portrait ? Math.min(0.58, bySafe) : Math.min(0.75, bySafe);
  const halfTan = Math.tan((camera.fov * Math.PI) / 360);
  camera.position.z = Math.min(30, Math.max(12, CAP_H / (frac * 2 * halfTan)));
  camera.updateProjectionMatrix();

  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pixelRatio));
  renderer.setSize(w, h);
  composer.setPixelRatio(1);
  // 交给 composer 统一按 DPR 缩放，别再手改 bloomPass.resolution：
  // 手动设成 CSS 尺寸会让 bloom 的采样比例和真正的 RT 尺寸错位，DPR=2 时整团糊白
  composer.setSize(w, h);
}

/** 每帧更新背景 / 星空 / 星云 */
export function updateEnvironment(t) {
  bgUniforms.uTime.value = t;
  const stars = scene.getObjectByName('stars');
  if (stars) {
    stars.material.uniforms.uTime.value = t;
    stars.rotation.x = Math.sin(t * 0.05) * 0.03;
  }
  scene.traverse((o) => {
    if (o.name === 'nebula') {
      const d = o.userData.drift || 0;
      o.position.y += Math.sin(t * 0.18 + d) * 0.0012;
    }
  });
}

/** 风暴/爆发时压暗环境星空，让新粒子成为画面主体；v: 1=正常，0.5=压暗一半 */
export function setAmbientDim(v) {
  const stars = scene.getObjectByName('stars');
  if (stars && stars.material.uniforms.uDim) {
    // 聚合态把星空压到六成、阅读时压到四成：主体才是画面里最亮的东西
    const stateDim = STATE.mode === 'ASSEMBLED' ? 0.62 : (STATE.reading ? 0.42 : 1.0);
    stars.material.uniforms.uDim.value = Math.max(0.18, Math.min(1, v)) * stateDim;
  }
  const neb = scene.getObjectByName('nebula');
  if (neb && neb.material && neb.material.uniforms && neb.material.uniforms.uDim) {
    neb.material.uniforms.uDim.value = Math.max(0.3, Math.min(1, v));
  }
}
