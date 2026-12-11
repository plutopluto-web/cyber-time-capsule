/* =========================================================================
 * CYBER TIME CAPSULE · 配置文件
 * -------------------------------------------------------------------------
 * 换一份礼物，基本只需要改这个文件 + 替换 assets/ 里的素材。
 * 核心代码（js/ 下的其它文件）通常不需要动。
 * ========================================================================= */

export const CONFIG = {
  /* ---------------- 身份信息 ---------------- */
  meta: {
    // 收礼人 / 送礼人：会出现在开场与信件落款里
    recipient: '你',
    sender: '我',
    year: '2026',
    edition: '2026 LIMITED EDITION',
    // 开场那一行小字
    opening: 'A small universe, sealed for you.',
    // 网页标题
    pageTitle: 'CYBER TIME CAPSULE · 2026',
    // 照片下方的坐标行（留空则不显示）
    place: '',
  },

  /* ---------------- 主题配色 ---------------- */
  // 主色只有两支：香槟金与冰蓝。改这里即可换整体气质。
  palette: {
    background: 0x04060b,   // 深空底色
    fog: 0x04060b,
    gold: 0xffd39a,         // 香槟金（主）
    goldDeep: 0xd69a55,
    ice: 0x9ed7ff,          // 冰蓝（辅）
    iceDeep: 0x4b86b8,
    paper: 0xf4ecdd,        // 信纸
    ink: 0x2b2721,
    starWhite: 0xfffaf0,
  },

  /* ---------------- 画质分档 ---------------- */
  quality: {
    high:   { shell: 12000, dust: 4200, halo: 2000, stars: 1500, pixelRatio: 2.0,   glass: true,  bloom: 0.32, shadows: true },
    medium: { shell: 8000,  dust: 2800, halo: 1200, stars: 1000, pixelRatio: 1.5,   glass: true,  bloom: 0.30, shadows: false },
    low:    { shell: 5000,  dust: 1600, halo: 700,  stars: 600,  pixelRatio: 1.15,  glass: true,  bloom: 0.28, shadows: false },
  },

  /* ---------------- 胶囊形体 ---------------- */
  capsule: {
    radius: 2.02,
    halfHeight: 2.55,       // 圆柱段半高；总高 = 2*(halfHeight + radius)
    spinSpeed: 0.055,       // 自转角速度（弧度/秒）
    // 解构后粒子扩散到的空间半径
    scatterRadius: 11.5,
    // 初始状态：true = 以完整胶囊开场
    startAssembled: true,
  },

  /* ---------------- 照片｜Moments ----------------
   * src 相对项目根目录；ratio 不填会自动读取图片真实比例。
   * 想加照片，直接往数组里追加一项即可，位置会自动重排。
   */
  photos: [
    {
      src: 'assets/photos/01-rain-night.jpg',
      spot: '示例地点',
      date: '2026.03.14',
      caption: '示例配文：一句话说明这张照片的时间、地点或当时的心情。',
    },
    {
      src: 'assets/photos/02-seaside.jpg',
      spot: '示例地点',
      date: '2026.06.21',
      caption: '示例配文：可以写天气，也可以写一句当时没说的话。',
    },
    {
      src: 'assets/photos/03-candles.jpg',
      spot: '示例地点',
      date: '2026.09.09',
      caption: '示例配文：短一点更好看，不要超过两行。',
    },
    {
      src: 'assets/photos/04-winter.jpg',
      spot: '示例地点',
      date: '2026.12.24',
      caption: '示例配文：这句会显示在照片下方，居中排列。',
    },
  ],

  /* ---------------- 回忆｜Memories ---------------- */
  memories: [
    {
      label: 'NO.01',
      title: '一段示例回忆',
      text: '这里是回忆的正文。可以写两三句话，讲一个具体的片段：在哪里、几点、当时在做什么。具体的时间地点，比形容词更容易让人想起来。',
    },
    {
      label: 'NO.02',
      title: '另一段示例',
      text: '每条回忆对应画面里一颗悬浮的物件，点开后会展开成阅读面板。建议写三到五条，太长会显得拥挤。',
    },
    {
      label: 'NO.03',
      title: '再一段示例',
      text: '这一条演示的是稍长一点的正文：三四句话之后，面板会自动出现滚动条，阅读的时候不会挤在一起。',
    },
    {
      label: 'NO.04',
      title: '最后一段示例',
      text: '把这里的文字换成你自己的故事就好，标题四到六个字最耐看。',
    },
  ],

  /* ---------------- 一封信｜A Letter to You ----------------
   * paragraphs 里每一项是一段，支持较长中文；阅读面板会自动排版与滚动。
   */
  letter: {
    eyebrow: 'A LETTER TO YOU',
    title: '写给你',
    salutation: '亲爱的你：',
    paragraphs: [
      '这是一封示例信，用来演示这枚胶囊打开信件时的样子。真正送给某个人的时候，把这里换成你想说的话。',
      '一封信不需要写得很长。三四段，每段三五句，读完大概一分钟，刚好是一个人不被打断的时间。',
      '可以写今年发生的一件小事，也可以写一句一直没说出口的话。具体的天气、地点、当时在做什么，比堆砌形容词更动人。',
      '最后一段通常最难写。写不下去的时候，就写一句最简单的祝福，然后停在那里。',
      '祝你在新的一年里，被温柔对待，也有底气对不喜欢的一切说不。',
    ],
    signature: '—— 示例落款',
    date: '2026.12.31',
    // 彩蛋入口文案
    ps: 'P.S. 这里可以留一句话，作为隐藏录音的入口。',
    psHint: '给我比个心，就能解锁。',
  },

  /* ---------------- 愿望｜A Wish for the Future ---------------- */
  wish: {
    eyebrow: 'A WISH FOR THE FUTURE',
    text: '这是一句示例愿望，换成你想对未来说的话。',
    note: '愿望已经寄出去了。它会在很远的地方，替我们亮着。',
  },

  /* ---------------- 隐藏声音｜Secret Voice ---------------- */
  secret: {
    // 换成真实录音：把文件放进 assets/audio/，改这里的路径即可（支持 mp3 / wav / m4a）
    src: 'assets/audio/secret-voice.wav',
    title: '一段示例声音',
    subtitle: 'SECRET VOICE · 示例素材',
    hint: '这里会播放你放进来的那段录音。',
    // 解锁后留在胶囊里的小入口文案
    replayLabel: '再听一次那段声音',
  },

  /* ---------------- 背景音乐 ---------------- */
  audio: {
    bgm: 'assets/audio/bgm.wav',
    bgmVolume: 0.34,
    duckVolume: 0.08,       // 播放彩蛋时背景音乐降到这个音量
  },

  /* ---------------- 手势阈值 ----------------
   * 全部以「掌宽」为基准归一化，手离摄像头远近不影响判定。
   * 如果现场光线下不够灵敏，优先微调这里的数值。
   */
  gestures: {
    enabled: true,
    openFingers: 4,          // 张开手掌：至少 4 指伸展
    fistFingers: 1,          // 握拳：至多 1 指伸展
    pinchRatio: 0.34,        // 捏合：拇指尖-食指尖 / 掌宽 小于此值
    pinchRelease: 0.55,      // 松开：大于此值才算释放
    indexOpenRatio: 1.06,    // 食指相对指根伸展，避免握拳时误判捏合
    minHandSize: 0.035,      // 手太小（离太远）直接忽略
    stableFrames: 9,         // 张开/握拳需要稳定的帧数（约 0.3s）
    pinchFrames: 4,          // 捏合需要保持的帧数，防单帧抖动
    cooldownMs: 1100,        // 状态切换冷却
    stillTolerance: 0.012,   // 手掌每帧位移小于此值才算「停住」，手在动时不判张合
    aimTolerance: 0.05,      // 指尖每帧位移超过此值算「还在找目标」，不判捏合
    rotateGain: 3.4,        // 手掌位移（归一化）换算成旋转弧度
    rotateDeadzone: 0.0016,  // 手掌位移死区，过滤关键点抖动
    cursorSmoothing: 0.35,
    // 双手比心
    heart: {
      holdMs: 800,           // 稳定保持时长
      requireLetter: true,   // 只在信件打开时有效
    },
  },

  /* ---------------- 摄像头 ---------------- */
  camera: {
    mirrored: true,
    width: 640,
    height: 480,
    previewSize: 148,        // 右下角预览宽度（CSS px）
  },

  /* ---------------- 体验细节 ---------------- */
  experience: {
    dissolveDelay: 0.55,     // 物件释放比粒子稍晚一点，层次更好
    assembleDelay: 0.15,
    focusDistance: 7.2,      // 物件飞到镜头前的距离
    idleHintDelay: 12000,    // 多久没操作后提示一次
  },
};

/* 运行时共享状态：各模块读写同一份，避免到处传参 */
export const STATE = {
  mode: 'ASSEMBLED',        // ASSEMBLED | DISSOLVED | FOCUS | LETTER | SECRET
  hovered: null,            // 当前指向的记忆物件
  focused: null,            // 当前打开的记忆物件
  reading: false,           // 是否处于阅读态（暂停自转）
  unlocked: false,          // 彩蛋是否已解锁
  secretPlaying: false,
  quality: 'high',
  handActive: false,
  pointer: { x: 0, y: 0, active: false },   // NDC
  rotation: { x: 0, y: 0 },                 // 记忆空间当前旋转
  rotationTarget: { x: 0, y: 0 },
  reducedMotion: false,
};

/** 读取 URL 参数里强制的画质档位，非法值忽略 */
export function applyQuality() {
  const q = new URLSearchParams(location.search).get('quality');
  const tiers = CONFIG.quality;
  let tier = null;
  if (q && Object.prototype.hasOwnProperty.call(tiers, q)) tier = q;
  if (!tier) {
    const touch = matchMedia?.('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const narrow = Math.min(innerWidth, innerHeight) < 520;
    tier = touch && (narrow || cores <= 4) ? 'low' : (touch || cores <= 4 ? 'medium' : 'high');
  }
  STATE.quality = tier;
  STATE.reducedMotion = matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  return tiers[tier];
}
