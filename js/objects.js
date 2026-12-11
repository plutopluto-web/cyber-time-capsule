import * as THREE from 'three';
import { CONFIG, STATE } from './config.js';
import {
  damp, clamp, mulberry32, glowTexture, frameTexture, shardTexture,
  paperTexture, roundRect, polaroidTexture, shadowTexture, sparkTexture, flareTexture,
} from './utils.js';
import { scene, root, camera } from './scene.js';

/**
 * 记忆物件：照片、记忆晶片、信封、未来之星。
 *
 * 三种姿态
 * - home    封存在胶囊内部（缩小、错落、朝向各自角度）
 * - scatter 胶囊解体后释放到三维空间（恢复真实大小、面向镜头）
 * - focus   被选中后飞到镜头前（正对、放大，暂停漂浮）
 *
 * 所有物件都是 root 的子级，跟随记忆空间一起被手势旋转。
 */

export const items = [];
export const hitTargets = [];

// 物件容器在 initObjects() 里挂到 root 上（模块求值时场景还没创建）
let objectsGroup = null;
let innerSpin = 0;   // 胶囊内部物件的缓慢自转角

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const GOLD = new THREE.Color(CONFIG.palette.gold);
const ICE = new THREE.Color(CONFIG.palette.ice);

/** 取一张图的主色：缩到 24×24 求加权平均，再往饱和方向推一点 */
function dominantColor(img) {
  if (!img || !img.width) return null;
  const S = 24;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  try { ctx.drawImage(img, 0, 0, S, S); } catch (e) { return null; }
  let d;
  try { d = ctx.getImageData(0, 0, S, S).data; } catch (e) { return null; }
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < d.length; i += 4) {
    const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
    // 亮且有彩度的像素说话更响，避免整张平均成灰
    const wt = 0.15 + mx * 0.6 + (mx - mn) * 1.8;
    r += R * wt; g += G * wt; b += B * wt; w += wt;
  }
  if (!w) return null;
  const col = new THREE.Color(r / w, g / w, b / w);
  const hsl = {};
  col.getHSL(hsl);
  col.setHSL(hsl.h, Math.min(1, hsl.s * 1.6 + 0.08), Math.min(0.72, hsl.l * 0.85 + 0.22));
  return col;
}

/** 把一张图做成柔焦版本，封存状态的「隔着玻璃」靠它 */
function makeBlurTexture(img) {
  if (!img || !img.width) return null;
  const w = 520;
  const h = Math.round((img.height / img.width) * w);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  try {
    ctx.filter = 'blur(9px)';
  } catch (e) { /* 极少数环境不支持 filter，退化成直接缩放 */ }
  ctx.drawImage(img, -6, -6, w + 12, h + 12);
  ctx.filter = 'none';
  // 把四周的 alpha 擦掉：封存时只剩一团雾，不会出现一块灰色卡片
  ctx.globalCompositeOperation = 'destination-out';
  const g = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.42, w * 0.5, h * 0.5, Math.max(w, h) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------------ */
/* 通用基类                                                            */
/* ------------------------------------------------------------------ */

class MemoryItem {
  constructor(kind, id, opts = {}) {
    this.kind = kind;
    this.id = id;
    this.label = opts.label || '';
    this.index = items.length;

    this.group = new THREE.Group();
    this.group.name = `${kind}-${id}`;
    objectsGroup.add(this.group);

    this.hit = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 1.8),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: THREE.DoubleSide })
    );
    this.hit.userData.item = this;
    this.hit.renderOrder = -1;
    this.group.add(this.hit);
    hitTargets.push(this.hit);

    this.home = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scale: 1 };
    this.scatter = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scale: 1 };
    this.focus = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scale: 1 };

    this.hovered = false;
    this.focused = false;
    this.hoverAmt = 0;
    this.focusAmt = 0;
    this.floatPhase = Math.random() * Math.PI * 2;
    this.baseWorldQuat = new THREE.Quaternion();
    this._targetPos = new THREE.Vector3();
    this._targetQuat = new THREE.Quaternion();
    this._targetScale = 1;

    items.push(this);
  }

  /** 计算 home / scatter 姿态；子类可覆盖尺寸 */
  layout(slot) {
    this.home.pos.copy(slot.homePos);
    this.home.quat.copy(slot.homeQuat);
    this.home.scale = slot.homeScale;

    this.scatter.pos.copy(slot.scatterPos);
    this.scatter.quat.copy(slot.scatterQuat);
    this.scatter.scale = slot.scatterScale;

    this.group.position.copy(this.home.pos);
    this.group.quaternion.copy(this.home.quat);
    this.group.scale.setScalar(this.home.scale);
  }

  setHovered(v) {
    this.hovered = v;
  }

  /** 打开：飞向镜头前 */
  focusOn(cameraQuat, distance) {
    objectsGroup.updateWorldMatrix(true, false);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cameraQuat).normalize();
    const world = camera.position.clone().add(dir.multiplyScalar(distance));
    // 稍微下移，给底部说明文字留位置
    world.y -= this.focusYOffset ?? 0.35;

    this.focus.pos.copy(objectsGroup.worldToLocal(world.clone()));
    const worldQ = cameraQuat.clone();
    const parentQ = objectsGroup.getWorldQuaternion(new THREE.Quaternion());
    this.focus.quat.copy(parentQ.invert().multiply(worldQ));
    this.focus.scale = this.focusScale;
    this.focused = true;
    this.onFocus?.();
  }

  closeUp() {
    this.focused = false;
    this.onBlur?.();
  }

  update(dt, t) {
    this.hoverAmt = damp(this.hoverAmt, this.hovered ? 1 : 0, 9, dt);
    if (this.gloss) this.gloss.material.uniforms.uHover.value = this.hoverAmt + this.focusAmt;
    // 聚焦/退出都稍慢一点，定格更稳
    this.focusAmt = damp(this.focusAmt, this.focused ? 1 : 0, this.focused ? 3.4 : 4.6, dt);

    // 由虚到实：聚焦起步时有一点点过冲，再回落
    if (this.focused) this._focusT = (this._focusT ?? 0) + dt;
    else this._focusT = 0;
    const ft = this._focusT;
    const overshoot = ft < 0.45
      ? Math.sin((ft / 0.45) * Math.PI) * 0.055   // 0..0.055 之间的呼吸
      : 0;

    if (this.focused) {
      this._targetPos.copy(this.focus.pos);
      this._targetQuat.copy(this.focus.quat);
      this._targetScale = this.focus.scale;
    } else {
      // 胶囊解体程度决定物件在「封存」与「释放」之间的位置
      const k = clamp(this._morph ?? 0, 0, 1);
      const eased = k * k * (3 - 2 * k);

      // 封存态：位置绕胶囊中轴缓慢转，姿态始终对着镜头。
      // 这里改的是「目标」，让外面的阻尼自己去收敛 —— 事后改 transform 会被下一帧拉回去。
      const spin = this._spin;
      const angle = spin ? spin.angle : 0;
      const cs = Math.cos(angle), sn = Math.sin(angle);
      const hx = this.home.pos.x * cs + this.home.pos.z * sn;
      const hz = -this.home.pos.x * sn + this.home.pos.z * cs;
      this._targetPos.set(hx, this.home.pos.y, hz).lerp(this.scatter.pos, eased);

      if (spin && spin.assembledK > 0.001) {
        // 面向镜头，每张留一点自己的偏角，不然一排卡片太齐整
        const tilt = ((this.floatPhase ?? 0) * 0.16) - 0.5;
        _tiltQ.setFromAxisAngle(_axisY, tilt);
        _wantQ.copy(spin.face).multiply(_tiltQ);
        this._targetQuat.copy(_wantQ);
      } else {
        // 散开过程中回到「跟着空间一起转」的姿态
        _spinQ.setFromAxisAngle(_axisY, angle);
        this._targetQuat.copy(this.home.quat).premultiply(_spinQ);
      }
      this._targetQuat.slerp(this.scatter.quat, eased);
      this._targetScale = this.home.scale + (this.scatter.scale - this.home.scale) * eased;
      if (this.hoverAmt > 0.001 && STATE.mode === 'DISSOLVED') {
        objectsGroup.updateWorldMatrix(true, false);
        const center = new THREE.Vector3(0, 0.25, 5.8);
        const localCenter = objectsGroup.worldToLocal(center);
        this._targetPos.lerp(localCenter, this.hoverAmt * eased);
        const facing = objectsGroup.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(camera.quaternion);
        this._targetQuat.slerp(facing, this.hoverAmt * eased);
        const size = this.pickSize || { w: 2, h: 3 };
        const distance = camera.position.z - 5.8;
        const viewHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const heroScale = Math.min(this.scatter.scale * 1.22, viewHeight * 0.53 / size.h, viewHeight * camera.aspect * 0.60 / size.w);
        this._targetScale += (heroScale - this._targetScale) * this.hoverAmt * eased;
      }
    }

    // 漂浮：释放后更明显；聚焦时静止
    const floatAmt = (1 - this.focusAmt) * (0.03 + (this._morph ?? 0) * 0.16);
    const bobY = Math.sin(t * 0.55 + this.floatPhase) * floatAmt;
    const bobX = Math.cos(t * 0.42 + this.floatPhase * 1.3) * floatAmt * 0.7;

    const p = this.group.position;
    p.x = damp(p.x, this._targetPos.x + bobX, 3.4, dt);
    p.y = damp(p.y, this._targetPos.y + bobY, 3.4, dt);
    p.z = damp(p.z, this._targetPos.z, 3.4, dt);

    this.group.quaternion.slerp(this._targetQuat, 1 - Math.exp(-4.6 * dt));

    // 封存度：morph 0 时物件是「封在玻璃里的影子」，散开后才是实体
    const mk = clamp(this._morph ?? 0, 0, 1);
    const me = mk * mk * (3 - 2 * mk);
    this.sealAmt = this.focused ? 0 : 1 - me;
    this.onSeal?.(this.sealAmt, dt, t);

    if (this._burst !== undefined && this._burst < 1.4) this._burst += dt;
    const bt = this._burst ?? 99;
    // 先向后缩一点，再涌出来（像粒子从胶囊里托出来）
    const burstS = bt < 1.4 ? Math.sin(Math.min(1, bt / 1.4) * Math.PI) * 0.22 : 0;
    const hs = 1 + this.hoverAmt * 0.055 + burstS + (this.focused ? overshoot : 0);
    const s = damp(this.group.scale.x, this._targetScale * hs, this.focused ? 5.4 : 5, dt);
    this.group.scale.setScalar(s);

    this.onUpdate?.(dt, t);
  }

  /** 释放/聚合时让物件像被粒子托着出现：轻微的尺度回弹 */
  burstKick() {
    this._burst = 0;
  }

  /** 计算每个物件的 home / scatter 槽位 */
  static computeSlots(count, kindConfig) {
    const slots = [];
    for (let i = 0; i < count; i++) {
      const a = i * GOLDEN + kindConfig.phase;
      const yNorm = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
      const y = yNorm * kindConfig.homeYSpan * 0.5;
      const r = kindConfig.homeRadius * (0.78 + ((i * 37) % 11) / 40);
      const homePos = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
      const homeQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, Math.atan2(homePos.x, homePos.z), ((i % 3) - 1) * 0.06)
      );

      const sa = i * GOLDEN * 1.35 + kindConfig.phase * 1.7;
      const sy = Math.sin(i * 1.7 + kindConfig.phase) * kindConfig.scatterYSpan * 0.5;
      const sr = kindConfig.scatterRadius * (0.82 + ((i * 53) % 13) / 26);
      const scatterPos = new THREE.Vector3(Math.cos(sa) * sr, sy, Math.sin(sa) * sr);
      // 散开后面向镜头（绕 Y 轴），保留一点角度差，避免排成一面墙
      const toCam = new THREE.Vector3().subVectors(camera.position, scatterPos);
      const yaw = Math.atan2(toCam.x, toCam.z) + ((i % 2 ? 1 : -1) * 0.22);
      const pitch = ((i % 3) - 1) * 0.05;
      const scatterQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, ((i % 4) - 2) * 0.02, 'YXZ'));

      slots.push({
        homePos, homeQuat, homeScale: kindConfig.homeScale,
        scatterPos, scatterQuat, scatterScale: kindConfig.scatterScale * (0.92 + ((i * 17) % 9) / 40),
      });
    }
    return slots;
  }
}

/* ------------------------------------------------------------------ */
/* 照片                                                                */
/* ------------------------------------------------------------------ */

class PhotoItem extends MemoryItem {
  constructor(data, i) {
    super('photo', i, { label: data.date });
    this.data = data;

    // 卡片这一层单独装，方便给每张卡一个固定的轻微倾角
    this.cardGroup = new THREE.Group();
    this.group.add(this.cardGroup);
    const rnd = mulberry32(i * 97 + 11);
    this.cardGroup.rotation.z = (rnd() - 0.5) * 0.13;

    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: GOLD, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.halo.scale.set(3.6, 4.0, 1);
    this.halo.position.z = -0.08;
    this.cardGroup.add(this.halo);

    this.plane = null;
    this.frame = null;
    this.card = null;
    this.shadow = null;
    this.focusYOffset = 0.18;
    this.focusScale = 1;
  }

  async load() {
    const loader = new THREE.TextureLoader();
    let tex;
    try {
      tex = await loader.loadAsync(this.data.src);
    } catch (e) {
      tex = null;
    }
    const ratio = tex ? tex.image.width / tex.image.height : 0.8;
    tex && (tex.colorSpace = THREE.SRGBColorSpace);
    tex && (tex.anisotropy = 4);

    // 柔焦副本：封存时用它，照片就隔着一层结霜的玻璃
    const blurTex = tex ? makeBlurTexture(tex.image) : null;
    this.tint = tex ? dominantColor(tex.image) : null;

    const maxDim = 1.58;
    const h = ratio > 1 ? maxDim / ratio : maxDim;
    const w = ratio > 1 ? maxDim : maxDim * ratio;

    // 宝丽来纸卡：左右窄、顶部窄、底部留宽
    const MX = 0.12, MT = 0.10, MB = 0.34;
    const pol = polaroidTexture(w, h, MX, MT, MB, this.data.date || '');
    const cw = pol.cardW, ch = pol.cardH;
    this.w = cw; this.h = ch;
    this.pickSize = { w: cw + 0.12, h: ch + 0.12 };

    // 投影：垫在纸卡下面，让卡「压」在空间里
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(cw * 2.15, ch * 1.95),
      new THREE.MeshBasicMaterial({
        map: shadowTexture(), transparent: true, opacity: 0.42,
        depthWrite: false, side: THREE.DoubleSide,
      })
    );
    this.shadow.position.set(0.07, -0.14, -0.06);
    this.shadow.renderOrder = -2;
    this.cardGroup.add(this.shadow);

    // 纸卡本体
    this.card = new THREE.Mesh(
      new THREE.PlaneGeometry(cw, ch),
      new THREE.MeshBasicMaterial({
        map: pol.tex, transparent: true, depthWrite: false,
        side: THREE.FrontSide, toneMapped: false,
      })
    );
    this.cardGroup.add(this.card);

    // 纸卡不再套金色发光线框：加色的暗金在纯黑背景上会变成一圈脏褐边，
    // 纸的白边 + 下方投影已经足够把卡片从空间里托出来。
    this.frame = null;

    // 纸卡背面：正面是照片，背面也是一张照片（默认用同一张，
    // 想配第二张就给数据里加 backSrc / backDate）
    let backImg = tex ? tex.image : null;
    let backDate = this.data.date || '';
    if (this.data.backSrc) {
      try {
        const btex = await loader.loadAsync(this.data.backSrc);
        if (btex && btex.image) backImg = btex.image;
      } catch (e) { /* 加载失败就退回正面那张 */ }
      if (this.data.backDate) backDate = this.data.backDate;
    }
    const backPol = polaroidTexture(w, h, MX, MT, MB, backDate, { image: backImg });
    this.back = new THREE.Mesh(
      new THREE.PlaneGeometry(cw, ch),
      new THREE.MeshBasicMaterial({
        map: backPol.tex, transparent: true, depthWrite: false,
        side: THREE.FrontSide, toneMapped: false,
      })
    );
    // 转 180°：这样从背面看画面和日期都是正的，而不是镜像
    this.back.rotation.y = Math.PI;
    this.back.position.z = -0.004;
    this.cardGroup.add(this.back);

    // 照片本体：往卡片上半部分靠，下方留给手写日期
    const photoY = (MB - MT) * 0.5 + 0.01;
    this.photoY = photoY;

    this.plane = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: tex || glowTexture(),
        color: tex ? 0xffffff : 0x8899aa,
        transparent: true,
        opacity: 1,
        side: THREE.FrontSide,
        toneMapped: false,
      })
    );
    this.plane.position.y = photoY;
    this.plane.position.z = 0.010;
    this.cardGroup.add(this.plane);

    if (blurTex) {
      this.blurPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h * 1.02),
        new THREE.MeshBasicMaterial({
          map: blurTex,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          color: 0xd8e6ff,
        })
      );
      this.blurPlane.position.y = photoY;
      this.blurPlane.position.z = 0.012;
      this.cardGroup.add(this.blurPlane);
    }

    // 封存时叠一层加色全息：让照片像一束被玻璃冻住的光，而不是一张压暗的纸
    this.ghost = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: tex || glowTexture(),
        color: 0xbfe0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.ghost.position.y = photoY;
    this.ghost.position.z = 0.014;
    this.cardGroup.add(this.ghost);

    // 一层极淡的玻璃反光（只盖在照片上）
    const gloss = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uHover: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
        `,
        fragmentShader: `
          varying vec2 vUv;
          uniform float uHover;
          void main(){
            float band = smoothstep(0.0, 0.55, vUv.x + vUv.y * 0.6);
            float a = band * 0.016 + uHover * 0.012;
            gl_FragColor = vec4(vec3(1.0, 0.98, 0.94), a);
          }
        `,
      })
    );
    gloss.position.y = photoY;
    gloss.position.z = 0.016;
    this.cardGroup.add(gloss);
    this.gloss = gloss;

    this.hit.geometry.dispose();
    this.hit.geometry = new THREE.PlaneGeometry(cw + 0.16, ch + 0.16);

    // 聚焦时按屏幕高度适配
    const viewH = 2 * 9.4 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const viewW = viewH * camera.aspect;
    const targetH = Math.min(viewH * 0.66, 4.75, (viewW * 0.82) * (h / w));
    this.focusScale = targetH / ch;
  }

  onSeal(seal) {
    const open = 1 - seal;
    // 封存时照片半透、偏冷，像隔着一层磨砂玻璃；散开后恢复本来的颜色
    if (this.plane) {
      // 封存时几乎只剩一层影子：胶囊里应该是一团被冻住的光，不是一罐照片
      this.plane.material.opacity = 0.16 + 0.84 * open + this.hoverAmt * 0.45;
      this.plane.material.color.setRGB(
        0.86 + 0.14 * open,
        0.91 + 0.09 * open,
        0.99 + 0.01 * open
      );
    }
    if (this.card) this.card.material.opacity = 0.10 + 0.90 * open + this.hoverAmt * 0.2;
    if (this.shadow) this.shadow.material.opacity = 0.42 * open;
    if (this.ghost) this.ghost.material.opacity = 0.10 * seal;
    if (this.blurPlane) this.blurPlane.material.opacity = 0.34 * seal;
    if (this.frame) {
      this.frame.material.opacity = Math.min(0.45, 0.02 + 0.22 * open + this.hoverAmt * 0.12);
    }
  }

  onUpdate(dt, t) {
    if (this.halo) {
      this.halo.material.opacity = 0.05 + this.hoverAmt * 0.22 + this.focusAmt * 0.05
        + (this.sealAmt ?? 0) * 0.24;
      this.halo.scale.setScalar((this.hoverAmt * 0.5 + 2.7) * (1 + this.focusAmt * 0.45));
    }
    if (this.frame) {
      // 边框的透明度由 onSeal 控制，这里只做悬停时的轻微放大
      this.frame.scale.setScalar(1 + this.hoverAmt * 0.02);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 记忆晶片                                                            */
/* ------------------------------------------------------------------ */

class ShardItem extends MemoryItem {
  constructor(data, i) {
    super('memory', i, { label: data.label });
    this.data = data;
    this.focusYOffset = 0.5;
    this.focusScale = 1;

    const tex = shardTexture(data.label, data.title);
    this.plane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.62, 1.08),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide })
    );
    this.group.add(this.plane);

    this.ghost = new THREE.Mesh(
      new THREE.PlaneGeometry(1.62, 1.08),
      new THREE.MeshBasicMaterial({
        map: tex, color: 0xa9dcff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      })
    );
    this.ghost.position.z = 0.004;
    this.group.add(this.ghost);

    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: ICE, transparent: true, opacity: 0.05,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.glow.scale.set(2.6, 2.1, 1);
    this.glow.position.z = -0.05;
    this.group.add(this.glow);

    this.pickSize = { w: 1.70, h: 1.15 };

    this.hit.geometry.dispose();
    this.hit.geometry = new THREE.PlaneGeometry(1.7, 1.15);
  }

  onSeal(seal) {
    const open = 1 - seal;
    this.plane.material.opacity = 0.34 + 0.64 * open;
    this.plane.material.color.setRGB(0.86 + 0.14 * open, 0.92 + 0.08 * open, 1.0);
    this.ghost.material.opacity = 0.22 * seal;
  }

  onUpdate(dt, t) {
    const seal = this.sealAmt ?? 0;
    this.glow.material.opacity = 0.16 + this.hoverAmt * 0.42 + this.focusAmt * 0.2 + seal * 0.14;
    this.glow.scale.setScalar(2.0 + this.hoverAmt * 0.5);
    // 晶片极缓慢的自转高光
    const base = this._baseOpacity ?? 0.94;
    this.plane.material.opacity = base + Math.sin(t * 0.7 + this.floatPhase) * 0.045;
  }
}

/* ------------------------------------------------------------------ */
/* 信封                                                                */
/* ------------------------------------------------------------------ */

class EnvelopeItem extends MemoryItem {
  constructor() {
    super('letter', 0, { label: 'A Letter' });
    this.focusYOffset = 0.2;
    this.focusScale = 1;
    this.flapProgress = 0;
    this.flapTarget = 0;
    this.build();
  }

  build() {
    const W = 1.86, H = 1.2;

    // 信封本体
    const tex = envelopeTexture();
    this.body = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ map: tex, color: 0xd6cab3, transparent: true, opacity: 1 })
    );
    this.group.add(this.body);

    // 封存时的加色叠层
    this.ghost = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({
        map: tex, color: 0xbfe0ff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    this.ghost.position.z = 0.006;
    this.group.add(this.ghost);

    // 信纸：打开时从信封里抽出来
    this.paper = new THREE.Mesh(
      new THREE.PlaneGeometry(W * 0.9, H * 1.36),
      new THREE.MeshBasicMaterial({
        map: paperTexture(), color: 0xa89f8e, side: THREE.DoubleSide,
        transparent: true, opacity: 1,
      })
    );
    this.paper.position.set(0, -0.1, -0.02);
    this.paper.visible = false;
    this.group.add(this.paper);

    // 封盖（三角形，绕上边旋转）
    const shape = new THREE.Shape();
    shape.moveTo(-W / 2, 0);
    shape.lineTo(W / 2, 0);
    shape.lineTo(0, -H * 0.52);
    shape.closePath();
    this.flap = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({ color: 0xc4b696, side: THREE.DoubleSide, transparent: true, opacity: 1 })
    );
    this.flap.position.set(0, H / 2, 0.012);
    this.group.add(this.flap);

    // 顶部封口线
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-W / 2, H / 2, 0.015),
      new THREE.Vector3(0, H / 2 - H * 0.52, 0.015),
      new THREE.Vector3(W / 2, H / 2, 0.015),
    ]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
      color: CONFIG.palette.gold, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending,
    }));
    this.group.add(line);

    // 火漆印
    this.seal = new THREE.Mesh(
      new THREE.CircleGeometry(0.19, 48),
      new THREE.MeshStandardMaterial({
        color: 0xc9a05a, metalness: 0.9, roughness: 0.3,
        emissive: 0x5a3c16, emissiveIntensity: 0.32,
        transparent: true, opacity: 1,
      })
    );
    this.seal.position.set(0, 0.02, 0.02);
    this.group.add(this.seal);
    this.sealRing = new THREE.Mesh(
      new THREE.RingGeometry(0.2, 0.235, 48),
      new THREE.MeshBasicMaterial({
        color: CONFIG.palette.gold, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    this.sealRing.position.copy(this.seal.position);
    this.group.add(this.sealRing);

    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: GOLD, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.glow.scale.set(3.1, 2.6, 1);
    this.glow.position.z = -0.08;
    this.group.add(this.glow);

    this.pickSize = { w: W + 0.24, h: H + 0.24 };

    this.hit.geometry.dispose();
    this.hit.geometry = new THREE.PlaneGeometry(W + 0.3, H + 0.3);

    // 聚焦时宽度约占画面 62%
    this.focusScale = 1.25;
  }

  open() { this.flapTarget = 1; }
  close() { this.flapTarget = 0; }

  onFocus() { this.open(); }
  onBlur() { this.close(); }

  onSeal(seal) {
    const open = 1 - seal;
    const dim = 0.5 + 0.5 * open;
    this.body.material.opacity = 0.24 + 0.76 * open;
    this.body.material.color.setRGB(0.84 * dim, 0.84 * dim, 0.9 * dim);
    this.flap.material.opacity = 0.24 + 0.76 * open;
    this.flap.material.color.setRGB(0.78 * dim, 0.78 * dim, 0.86 * dim);
    this.seal.material.opacity = 0.55 + 0.45 * open;
    this.ghost.material.opacity = 0.22 * seal;
  }

  onUpdate(dt, t) {
    this.flapProgress = damp(this.flapProgress, this.flapTarget, 3.0, dt);
    const p = this.flapProgress;
    this.flap.rotation.x = -p * 2.55;
    this.flap.position.z = 0.012 + p * 0.02;
    this.paper.visible = p > 0.06;
    this.paper.position.y = -0.1 + p * 0.28;
    this.paper.position.z = -0.02 + p * 0.05;
    this.paper.scale.setScalar(0.86 + p * 0.2);
    this.paper.material.opacity = clamp(p * 1.6, 0, 1);
    this.paper.material.transparent = true;

    this.seal.scale.setScalar(1 - p * 0.15);
    this.sealRing.scale.setScalar(1 + p * 0.1);
    this.sealRing.material.opacity = 0.5 + Math.sin(t * 2.2) * 0.15 + this.hoverAmt * 0.4;
    this.glow.material.opacity = 0.22 + this.hoverAmt * 0.3 + this.focusAmt * 0.1
      + (this.sealAmt ?? 0) * 0.2;
  }
}

function envelopeTexture() {
  const w = 1024, h = 660;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#f7efe0');
  g.addColorStop(0.5, '#eee2cd');
  g.addColorStop(1, '#e0d2b8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 纸纤维
  ctx.globalAlpha = 0.06;
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = i % 2 ? '#8d7c5f' : '#ffffff';
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 1.4);
  }
  ctx.globalAlpha = 1;

  // 金色细边
  ctx.strokeStyle = 'rgba(190, 150, 92, 0.75)';
  ctx.lineWidth = 2;
  roundRect(ctx, 34, 34, w - 68, h - 68, 10);
  ctx.stroke();

  // 底部两行小字
  ctx.fillStyle = 'rgba(120, 100, 74, 0.55)';
  ctx.font = '400 30px "Helvetica Neue", Arial, sans-serif';
  ctx.letterSpacing = '6px';
  ctx.fillText('TO  YOU', 70, h - 88);
  ctx.textAlign = 'right';
  ctx.letterSpacing = '4px';
  ctx.fillText(CONFIG.meta.year, w - 70, h - 88);
  ctx.textAlign = 'left';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* ------------------------------------------------------------------ */
/* 未来之星                                                            */
/* ------------------------------------------------------------------ */

class StarItem extends MemoryItem {
  constructor() {
    super('wish', 0, { label: 'A Wish' });
    this.focusYOffset = 0.15;
    this.focusScale = 1.0;
    this.build();
  }

  build() {
    const shape = new THREE.Shape();
    const spikes = 5, outer = 0.62, inner = 0.26;
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = -Math.PI / 2 + (i * Math.PI) / spikes;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.14, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 2,
    });
    geo.center();
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0xffe3a8, toneMapped: false, side: THREE.DoubleSide,
    }));
    this.group.add(this.mesh);

    // 星心：一小团加色的暖白光，星星一出现就是「亮起来的」，不是一枚灰片
    this.core = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flareTexture(), color: 0xffcf7a, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    this.core.scale.set(1.5, 1.5, 1);
    this.group.add(this.core);

    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffd79a, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.glow.scale.set(1.7, 1.7, 1);
    this.group.add(this.glow);

    // 围绕星星的细小星尘
    const rnd = mulberry32(777);
    const n = 90;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // 一圈圈的等分点会看成齿轮，这里用不规则的球壳散布
      const r = 0.42 + Math.pow(rnd(), 0.7) * 1.05;
      const a = rnd() * Math.PI * 2;
      const b = Math.acos(2 * rnd() - 1);
      pos[i * 3] = Math.sin(b) * Math.cos(a) * r;
      pos[i * 3 + 1] = Math.cos(b) * r * 0.9;
      pos[i * 3 + 2] = Math.sin(b) * Math.sin(a) * r * 0.7;
    }
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.sparkles = new THREE.Points(pgeo, new THREE.PointsMaterial({
      color: 0xffe6bb, size: 0.022, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, map: glowTexture(),
    }));
    this.group.add(this.sparkles);

    // 打开后炸开的小星云
    this.nebula = makeNebula();
    this.nebula.visible = false;
    this.group.add(this.nebula);

    this.pickSize = { w: 2.5, h: 2.5 };

    this.hit.geometry.dispose();
    this.hit.geometry = new THREE.PlaneGeometry(1.5, 1.5);
    this.focusScale = 1.0;
    this.focusYOffset = -1.75;
  }

  onFocus() { this.nebula.visible = true; }
  onBlur() { }

  onUpdate(dt, t) {
    // 平时缓缓自转，打开时回正，让五角星正对着人
    this.mesh.rotation.y = damp(this.mesh.rotation.y, this.focused ? 0 : this.mesh.rotation.y + dt * 0.6, 4.2, dt);
    this.mesh.rotation.z = Math.sin(t * 0.5) * 0.05;
    this.sparkles.rotation.y -= dt * 0.35;
    const pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
    this.glow.material.opacity = 0.30 + pulse * 0.14 + this.hoverAmt * 0.3
      + (this.sealAmt ?? 0) * 0.18 + this.focusAmt * 0.42;
    if (this.core) {
      const cb = 0.38 + pulse * 0.16 + this.focusAmt * 0.46 + this.hoverAmt * 0.2;
      this.core.material.opacity = Math.min(1, cb);
      const cs = 1.35 + pulse * 0.10 + this.focusAmt * 1.05;
      this.core.scale.set(cs, cs, 1);
    }
    this.glow.scale.setScalar(1.55 + pulse * 0.16 + this.hoverAmt * 0.3 + this.focusAmt * 1.2);
    // Basic 材质没有 emissiveIntensity，用 color 的亮度表示。
    // 金色要「金」：红分量顶满，绿按金黄走，蓝压得很低；
    // 散开漂浮时（focusAmt=0）尤其要暖，别再偏白。
    const glowB = 0.86 + pulse * 0.16 + this.focusAmt * 0.34;
    this.mesh.material.color.setRGB(
      Math.min(1.0, 1.0 * glowB),
      Math.min(1.0, 0.70 * glowB),
      Math.min(1.0, 0.34 * glowB)
    );
    this.nebula.visible = this.focusAmt > 0.02;
    this.nebula.material.uniforms.uProgress.value = damp(
      this.nebula.material.uniforms.uProgress.value,
      this.focusAmt, 2.4, dt
    );
    this.nebula.material.uniforms.uTime.value = t;
    this.nebula.rotation.y += dt * 0.16;
  }
}

function makeNebula() {
  const rnd = mulberry32(31415);
  const n = 900;
  const pos = new Float32Array(n * 3);
  const dir = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const gold = new THREE.Color(0xffd79a);
  const ice = new THREE.Color(0xa9dcff);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const b = Math.acos(2 * rnd() - 1);
    const r = 1.2 + Math.pow(rnd(), 0.6) * 2.6;
    const dx = Math.sin(b) * Math.cos(a), dy = Math.cos(b), dz = Math.sin(b) * Math.sin(a);
    dir[i * 3] = dx; dir[i * 3 + 1] = dy; dir[i * 3 + 2] = dz;
    pos[i * 3] = dx * r; pos[i * 3 + 1] = dy * r * 0.8; pos[i * 3 + 2] = dz * r;
    const c = rnd() < 0.7 ? gold : ice;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uProgress: { value: 0 }, uTime: { value: 0 }, uMap: { value: glowTexture() } },
    vertexShader: `
      uniform float uProgress;
      attribute vec3 aDir; attribute vec3 aColor;
      varying vec3 vColor; varying float vA;
      void main(){
        float p = uProgress;
        vec3 pos = aDir * (0.15 + p * 1.35);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vA = p;
        vColor = aColor;
        gl_PointSize = (1.6 + 2.6 * fract(aDir.x * 13.7)) * (34.0 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      varying vec3 vColor; varying float vA;
      void main(){
        vec4 t = texture2D(uMap, gl_PointCoord);
        if (t.a < 0.02) discard;
        gl_FragColor = vec4(vColor, t.a * vA * 0.42);
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

/* ------------------------------------------------------------------ */
/* 初始化与更新                                                        */
/* ------------------------------------------------------------------ */

let ready = false;

export async function initObjects() {
  objectsGroup = new THREE.Group();
  objectsGroup.name = 'objects';
  root.add(objectsGroup);

  const slotCfg = (kind) => {
    if (kind === 'photo') return { phase: 0.4, homeRadius: 0.86, homeYSpan: 4.4, homeScale: 0.44, scatterRadius: 4.35, scatterYSpan: 5.3, scatterScale: 0.95 };
    return { phase: 2.1, homeRadius: 0.92, homeYSpan: 4.6, homeScale: 0.36, scatterRadius: 2.85, scatterYSpan: 4.2, scatterScale: 1.0 };
  };

  // 封存状态下的手排布局：照片在前半，晶片在后半，前后错开才有纵深
  const PHOTO_HOME = [
    [-0.56, 1.46, 0.02, -0.42, -0.05],
    [0.60, 1.24, -0.16, 0.5, 0.04],
    [-0.58, -1.48, -0.02, -0.5, 0.04],
    [0.56, -1.70, 0.04, 0.46, -0.04],
  ];
  const MEMORY_HOME = [
    [0.70, 0.56, -0.42, 0.26, 0.04],
    [-0.74, 0.32, -0.38, -0.3, -0.03],
    [0.68, -0.62, -0.40, 0.24, 0.05],
    [-0.70, -0.82, -0.36, -0.28, -0.04],
  ];

  const PHOTO_SCATTER = [
    [-3.45, 2.30, 1.55],
    [3.35, 1.45, 0.75],
    [-3.15, -1.95, 1.25],
    [3.30, -2.55, 0.45],
  ];

  const photos = CONFIG.photos.map((p, i) => new PhotoItem(p, i));
  const photoSlots = MemoryItem.computeSlots(photos.length, slotCfg('photo'));
  photos.forEach((p, i) => {
    const slot = photoSlots[i];
    const h = PHOTO_HOME[i % PHOTO_HOME.length];
    slot.homePos.set(h[0], h[1], h[2]);
    slot.homeQuat.setFromEuler(new THREE.Euler(0, h[3], h[4], 'YXZ'));
    slot.homeScale = 0.46;

    // 散开时往前站：靠后的物件又小又难点，全部拉到镜头这一侧
    const sc = PHOTO_SCATTER[i % PHOTO_SCATTER.length];
    slot.scatterPos.set(sc[0], sc[1], sc[2]);
    const toCam = new THREE.Vector3().subVectors(camera.position, slot.scatterPos);
    slot.scatterQuat.setFromEuler(
      new THREE.Euler(((i % 3) - 1) * 0.04, Math.atan2(toCam.x, toCam.z) + (i % 2 ? 0.16 : -0.16), ((i % 4) - 2) * 0.02, 'YXZ')
    );
    slot.scatterScale = 0.96;

    p.layout(slot);
  });
  await Promise.all(photos.map((p) => p.load()));

  // 散开时晶片站在照片之间的空档里，避免卡片互相遮挡
  const MEMORY_SCATTER = [
    [1.98, 2.62, 0.55],
    [-2.02, -0.45, 0.35],
    [1.98, -1.30, 0.60],
    [-1.92, -3.15, 0.30],
  ];

  const shards = CONFIG.memories.map((m, i) => new ShardItem(m, i));
  const shardSlots = MemoryItem.computeSlots(shards.length, slotCfg('memory'));
  shards.forEach((s, i) => {
    const slot = shardSlots[i];
    const h = MEMORY_HOME[i % MEMORY_HOME.length];
    slot.homePos.set(h[0], h[1], h[2]);
    slot.homeQuat.setFromEuler(new THREE.Euler(0, h[3], h[4], 'YXZ'));
    slot.homeScale = 0.475;

    const sc = MEMORY_SCATTER[i % MEMORY_SCATTER.length];
    slot.scatterPos.set(sc[0], sc[1], sc[2]);
    const toCam = new THREE.Vector3().subVectors(camera.position, slot.scatterPos);
    slot.scatterQuat.setFromEuler(new THREE.Euler(0.03, Math.atan2(toCam.x, toCam.z), (i % 2 ? 0.035 : -0.035), 'YXZ'));
    slot.scatterScale = 1.0;

    s.layout(slot);
  });

  const envelope = new EnvelopeItem();
  envelope.layout({
    homePos: new THREE.Vector3(0, 0.06, 0.42),
    homeQuat: new THREE.Quaternion(),
    homeScale: 0.52,
    scatterPos: new THREE.Vector3(0, -0.25, 3.1),
    scatterQuat: new THREE.Quaternion(),
    scatterScale: 0.95,
  });

  const star = new StarItem();
  star.layout({
    homePos: new THREE.Vector3(0, 3.16, 0.16),
    homeQuat: new THREE.Quaternion(),
    homeScale: 0.44,
    scatterPos: new THREE.Vector3(-0.15, 3.35, 1.4),
    scatterQuat: new THREE.Quaternion(),
    scatterScale: 0.85,
  });

  // 物件顺序：照片 → 晶片 → 信封 → 星星（也是提示里的顺序）
  items.length = 0;
  items.push(...photos, ...shards, envelope, star);

  // 一条有前后深度的记忆轨道；每件物体朝向轨道外侧。
  const orbit = [];
  photos.forEach((p, i) => { orbit.push(p); if (shards[i]) orbit.push(shards[i]); });
  orbit.push(...shards.slice(photos.length), envelope, star);
  orbit.forEach((it, i) => {
    const angle = i / orbit.length * Math.PI * 2;
    it.orbitAngle = angle;
    it.scatter.pos.set(Math.sin(angle) * 5.2, Math.sin(angle * 2) * 1.6, Math.cos(angle) * 5.2 - 1.0);
    it.scatter.quat.setFromEuler(new THREE.Euler(-0.06, angle, Math.sin(angle) * 0.06, 'YXZ'));
    it.scatter.scale = it.kind === 'photo' ? 1.05 : 0.95;
  });

  // 给物件的 hit 补上「用户数据」，方便射线检测后回溯
  items.forEach((it) => { it.hit.userData.item = it; });

  ready = true;
}

const _parentInvQ = new THREE.Quaternion();
const _faceQ = new THREE.Quaternion();
const _wantQ = new THREE.Quaternion();
const _spinQ = new THREE.Quaternion();
const _tiltQ = new THREE.Quaternion();
const _axisY = new THREE.Vector3(0, 1, 0);
const _spinState = { angle: 0, face: new THREE.Quaternion(), assembledK: 1 };

export function updateObjects(dt, t, morph) {
  if (!ready) return;

  // 封在胶囊里的时候，里面的物件绕中轴很慢地顺时针转。
  // 但只转「位置」，卡片本身始终面向镜头 —— 转到侧面时不会变成一条窄边。
  // 胶囊一散开就停（散开后视角由手掌控制），重新聚合再接着转。
  const assembledK = 1 - Math.min(1, morph / 0.4);
  if (assembledK > 0.001) innerSpin += dt * 0.07 * assembledK * assembledK;

  _spinState.angle = innerSpin;
  _spinState.assembledK = assembledK;

  if (assembledK > 0.001) {
    objectsGroup.updateWorldMatrix(true, false);
    // 相机朝向转到 objectsGroup 的本地空间，就是「面向镜头」的姿态
    _parentInvQ.copy(objectsGroup.getWorldQuaternion(_wantQ)).invert();
    _spinState.face.copy(camera.quaternion).premultiply(_parentInvQ);
  }

  for (const it of items) {
    it._morph = morph;
    it._spin = _spinState;
    it.update(dt, t);
  }
}

/** 释放时让所有物件做一次「被粒子托出来」的尺度回弹 */
export function burstAllItems() {
  items.forEach((it) => { it._burst = 0; });
}

export function resetAllFocus() {
  items.forEach((it) => it.closeUp());
}

export function getItem(object) {
  let o = object;
  while (o) {
    if (o.userData && o.userData.item) return o.userData.item;
    o = o.parent;
  }
  return null;
}

/** 打开某个物件：计算它与镜头的贴合姿态 */
export function focusItem(item) {
  const portrait = innerHeight > innerWidth;
  const dist = portrait ? 10.4 : 9.4;
  if (item.kind === 'photo') {
    const size = item.pickSize || { w: 2, h: 3 };
    const height = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    item.focusScale = Math.min(height * 0.66 / size.h, height * camera.aspect * 0.78 / size.w);
    item.focusYOffset = 0;
  }
  item.focusOn(camera.quaternion, dist);
}
