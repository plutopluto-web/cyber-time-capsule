# 开源协议与素材归属

本项目为个人礼物作品，代码可自由参考与修改。下面列出所用第三方资源及其协议。

---

## 运行时依赖（`vendor/`）

| 资源 | 版本 | 协议 | 来源 |
| --- | --- | --- | --- |
| three.js | r160 | MIT | https://github.com/mrdoob/three.js |
| three.js examples（EffectComposer / UnrealBloomPass 等 addons） | r160 | MIT | 同上 |
| MediaPipe Tasks Vision（`vision_bundle`、`wasm/`） | 0.10.x | Apache-2.0 | https://github.com/google-ai-edge/mediapipe |
| `hand_landmarker.task` 手势模型 | — | Apache-2.0 | https://storage.googleapis.com/mediapipe-models |
| Cinzel 字体（`cinzel.woff2`） | — | SIL Open Font License 1.1 | https://fonts.google.com/specimen/Cinzel |

MIT 与 Apache-2.0 允许商用与修改，保留版权声明即可。
OFL 允许嵌入网页使用，不要求开源本项目。

---

## 视觉与技术参考

开发前研究了两个开源项目，参考了它们的架构思路（粒子系统组织方式、形态插值的错峰思路、手势归一化判定），
**未直接复制其美术实现**：本项目的胶囊形体、粒子着色器、物件布局、定向拾取、比心判定与彩蛋流程均为重新设计。

| 项目 | 作者 | 协议 | 参考点 |
| --- | --- | --- | --- |
| gesture-Christmas_tree-3d_with_photo | Timo8848 | MIT | 手势判定以掌宽归一化、基于帧数的防抖、集中式 config |
| starlit-christmas-tree | wangxj26 | Apache-2.0 | 单 Points + 顶点着色器逐点错峰做形态插值、离线依赖组织方式 |

两个项目的 LICENSE 副本保留在 `_research/` 下：

- `_research/LICENSE-ref-tree-MIT.txt`
- `_research/LICENSE-ref-starlit-Apache2.txt`

`_research/` 仅作为预研记录保留，不参与页面运行，部署时无需上传。

---

## 本项目素材

- `assets/photos/*.jpg`：占位图，由 AI 生成，仅用于演示布局与阅读体验，**分发前请替换为真实照片**。
- `assets/audio/bgm.wav`、`assets/audio/secret-voice.wav`：占位音频，由脚本合成，无第三方版权。
- 界面文案（信件、回忆、愿望）为示例文本，可自由替换。

---

## 使用建议

如果这份礼物要公开发布或商用，请：

1. 保留本文件与 `vendor/` 内的协议文件；
2. 替换掉占位照片与占位音频；
3. 检查信件与回忆内容中是否含有他人的隐私信息。
