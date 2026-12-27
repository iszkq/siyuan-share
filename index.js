"use strict";

const {
  Plugin,
  Dialog,
  showMessage,
  fetchPost,
  openTab,
  getActiveEditor,
  getAllEditor,
  platformUtils,
  Constants
} = require("siyuan");

const PLUGIN_NAME = "siyuan-static-share";
const PLUGIN_VERSION = "1.9.0";
const OFFICE_WORKER = "light-share-office-password-v121.js";
const OFFICE_PLUGIN_ROOT = "/plugins/siyuan-static-share/";
const OFFICE_CARD_PATH = "/plugins/siyuan-office-bridge/editor.html";
const OFFICE_CARD_ATTRIBUTES = ["custom-data-assets-office-original", "custom-data-assets-office-latest", "custom-data-assets-office-previous"];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AUTO_UPDATE_INTERVAL = 10000;
const ACTIVE_ATTACHMENT_RE = /\.(?:html?|xhtml|svgz?|xml|xsl|mht(?:ml)?|js|mjs|css|wasm)$/i;
// 进度浮层兜底时长：超过这个时间仍未完成，强制给出可关闭的错误浮层
const PROGRESS_HARD_TIMEOUT = 180000;
// 远程直传单次请求超时
const REMOTE_TIMEOUT = 60000;
// 桌面端可用 Node crypto 生成七牛签名；浏览器端回退 WebCrypto
let nodeCrypto = null;
try { nodeCrypto = require("crypto"); } catch (e) { /* 非 Electron 环境 */ }

// 静态页样式与骨架来自 design/ 目录，已内联以免运行时依赖插件目录内的文件读取
const PAGE_CSS = "/* ==========================================================================\n   思源笔记 · 静态分享页设计令牌 v1.1「杂志排版式 Editorial / Magazine」\n   --------------------------------------------------------------------------\n   方向：系统无衬线字体，标题与正文以字号区分。\n   --------------------------------------------------------------------------\n   依赖：无。不依赖思源内核 CSS、不依赖 /assets/ /stage/ /appearance/。\n   class 契约：全部沿用工程侧 index.js 生成逻辑中的 sy- 类名，未新增/改名。\n   新增 class：.sy-gate*（密码遮罩）、.sy-expired*（失效页），需工程侧在生成\n   HTML 时带上（详见 siyuan-share-components.md）。\n   --------------------------------------------------------------------------\n   对比度（脚本实算，非估算）：\n     正文 ink/paper 18.88:1 · muted/paper 8.88:1 · subtle/paper 6.03:1\n     强调 accent/paper 7.66:1 · 白字/accent 7.66:1\n     控件边界 border-control：浅色 paper 3.47 / surface 3.32 / sunken 3.04\n     深色 paper 3.71 / surface 3.44 / sunken 3.12（均 ≥3:1，满足 WCAG 1.4.11）\n   ========================================================================== */\n\n/* 0. 主题机制：默认跟随系统，手动切换锁定 data-theme */\n:root { color-scheme: light dark; }\n:root[data-theme=\"light\"] { color-scheme: light; }\n:root[data-theme=\"dark\"]  { color-scheme: dark; }\n\n/* 1. 颜色 · 语义层 */\n:root {\n  --sy-paper:        light-dark(#FFFFFF, #0E0E0F);\n  --sy-surface:      light-dark(#FAFAF8, #171719);\n  --sy-sunken:       light-dark(#F1F0ED, #202023);\n  --sy-overlay:      light-dark(rgba(17,17,17,.52), rgba(0,0,0,.70));\n\n  --sy-ink:          light-dark(#111111, #F5F5F3);      /* 18.88 / 17.68 */\n  --sy-ink-muted:    light-dark(#4A4A48, #B8B8B4);      /* 8.88  / 9.70  */\n  --sy-ink-subtle:   light-dark(#636360, #969692);      /* 6.03  / 6.50  */\n  --sy-ink-invert:   light-dark(#FFFFFF, #0E0E0F);\n\n  /* 装饰性分隔线（不受 WCAG 1.4.11 约束） */\n  --sy-border:        light-dark(#DEDDD9, #2E2E31);\n  --sy-border-strong: light-dark(#BFBEB9, #45454A);\n\n  /* 控件边界专用令牌，≥3:1（WCAG 1.4.11）\n     浅色 #8A8A85：paper 3.47 / surface 3.32 / sunken 3.04\n     深色 #6C6C74：paper 3.71 / surface 3.44 / sunken 3.12 */\n  --sy-border-control: light-dark(#8A8A85, #6C6C74);\n\n  /* 唯一彩色：编辑靛蓝 */\n  --sy-accent:        light-dark(#1B4DB1, #7EA8FF);     /* 7.66 / 8.21 */\n  --sy-accent-hover:  light-dark(#143B8C, #A4C0FF);\n  --sy-accent-soft:   light-dark(#EAF0FC, #16223B);\n  --sy-accent-border: light-dark(#C3D3F5, #2C3E63);\n\n  --sy-selection-bg:  light-dark(#D6E3FF, #26365C);\n  --sy-selection-ink: light-dark(#111111, #F5F5F3);\n\n  --sy-stripe:        light-dark(rgba(17,17,17,.025), rgba(245,245,243,.035));\n  --sy-stripe-strong: light-dark(rgba(17,17,17,.05), rgba(245,245,243,.06));\n\n  /* 代码高亮 token · 浅色（基于 --sy-sunken #F1F0ED） */\n  --sy-code-comment:  #6B6B66;   /* 4.62:1 */\n  --sy-code-keyword:  #9B2C7A;   /* 5.02:1 */\n  --sy-code-string:   #1E6E3C;   /* 4.83:1 */\n  --sy-code-number:   #135E9E;   /* 5.12:1 */\n  --sy-code-func:     #8A5200;   /* 5.07:1 */\n  --sy-code-tag:      #0E6636;   /* 6.31:1 */\n  --sy-code-attr:     #135E9E;\n  --sy-code-punct:    #636360;   /* 5.93:1 */\n  --sy-code-variable: #111111;\n  --sy-code-deleted:  #A12A1E;\n  --sy-code-inserted: #1E6E3C;\n}\n/* 代码高亮 token · 深色（基于 --sy-sunken #202023） */\n:root[data-theme=\"dark\"] {\n  --sy-code-comment: #9A9A96; --sy-code-keyword: #E79ACD; --sy-code-string: #8FD4A6;\n  --sy-code-number: #86C2FF; --sy-code-func: #E8C06A; --sy-code-tag: #7FE5A8;\n  --sy-code-attr: #86C2FF; --sy-code-punct: #B8B8B4; --sy-code-variable: #F5F5F3;\n  --sy-code-deleted: #F09A8C; --sy-code-inserted: #8FD4A6;\n}\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=\"light\"]) {\n    --sy-code-comment: #9A9A96; --sy-code-keyword: #E79ACD; --sy-code-string: #8FD4A6;\n    --sy-code-number: #86C2FF; --sy-code-func: #E8C06A; --sy-code-tag: #7FE5A8;\n    --sy-code-attr: #86C2FF; --sy-code-punct: #B8B8B4; --sy-code-variable: #F5F5F3;\n    --sy-code-deleted: #F09A8C; --sy-code-inserted: #8FD4A6;\n  }\n}\n\n/* 语义提示框（Callout）· 6 种 */\n:root {\n  --sy-note-ink:    light-dark(#37506E, #A9C4E6); --sy-note-bg:     light-dark(#EDF1F6, #1A222D); --sy-note-border: light-dark(#CBD8E8, #2C3B4D);\n  --sy-info-ink:    light-dark(#1B4DB1, #93B8FF); --sy-info-bg:     light-dark(#EAF0FC, #151F35); --sy-info-border: light-dark(#C3D3F5, #2A3A5E);\n  --sy-tip-ink:     light-dark(#1C6650, #84D2B2); --sy-tip-bg:      light-dark(#E7F4EE, #12241C); --sy-tip-border:  light-dark(#BEDFD0, #244536);\n  --sy-success-ink: light-dark(#22632C, #92D69C); --sy-success-bg:  light-dark(#EAF4EB, #142415); --sy-success-border: light-dark(#C3DFC7, #28432A);\n  --sy-warning-ink: light-dark(#7A4B08, #E5B45E); --sy-warning-bg:  light-dark(#FBF2DF, #251D10); --sy-warning-border: light-dark(#EBD9AC, #45361C);\n  --sy-error-ink:   light-dark(#A12A1E, #F09A8C); --sy-error-bg:    light-dark(#FCEBE8, #271614); --sy-error-border: light-dark(#F0C9C1, #492723);\n}\n\n/* 2. 字体 —— 系统无衬线与等宽 */\n:root {\n  --sy-font-body: -apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\",\n                  \"Hiragino Sans GB\", \"Microsoft YaHei UI\", \"Microsoft YaHei\",\n                  \"Noto Sans CJK SC\", \"Source Han Sans SC\", \"Noto Sans SC\", system-ui, sans-serif;\n  --sy-font-mono: \"JetBrains Mono\", \"Cascadia Mono\", \"SFMono-Regular\", Menlo,\n                  Consolas, \"Liberation Mono\", \"Sarasa Mono SC\",\n                  \"Source Han Mono SC\", \"Noto Sans Mono CJK SC\", monospace;\n\n  --sy-fs-3xs: 0.6875rem; --sy-fs-2xs: 0.75rem;  --sy-fs-xs: 0.8125rem;\n  --sy-fs-sm:  0.9375rem; --sy-fs-md:  1.0625rem; --sy-fs-lg:  1.25rem;\n  --sy-fs-xl:  1.5rem;    --sy-fs-2xl: 1.875rem;  --sy-fs-3xl: 2.375rem;\n  --sy-fs-4xl: 3rem;      --sy-fs-5xl: 3.75rem;\n\n  --sy-lh-body: 1.78; --sy-lh-tight: 1.15; --sy-lh-heading: 1.25;\n  --sy-lh-code: 1.6;  --sy-lh-caption: 1.5;\n\n  --sy-w-regular: 400; --sy-w-medium: 500; --sy-w-semibold: 600; --sy-w-bold: 700;\n  --sy-track-label: 0.04em;\n}\n\n/* 3. 间距（4px 基准） */\n:root {\n  --sy-sp-1: 4px;  --sy-sp-2: 8px;  --sy-sp-3: 12px; --sy-sp-4: 16px;\n  --sy-sp-5: 20px; --sy-sp-6: 24px; --sy-sp-8: 32px; --sy-sp-10: 40px;\n  --sy-sp-12: 48px; --sy-sp-16: 64px; --sy-sp-20: 80px; --sy-sp-24: 96px;\n  --sy-para-gap: var(--sy-sp-5); --sy-block-gap: var(--sy-sp-8);\n}\n\n/* 4. 圆角 / 阴影 / 层级 —— 近乎直角，锐利编辑感 */\n:root {\n  --sy-r-xs: 2px; --sy-r-sm: 3px; --sy-r-md: 4px; --sy-r-lg: 6px; --sy-r-full: 999px;\n  --sy-shadow-1: 0 1px 2px light-dark(rgba(17,17,17,.07), rgba(0,0,0,.40));\n  --sy-shadow-2: 0 6px 24px light-dark(rgba(17,17,17,.12), rgba(0,0,0,.52));\n  --sy-shadow-3: 0 16px 48px light-dark(rgba(17,17,17,.16), rgba(0,0,0,.60));\n  --sy-z-base: 0; --sy-z-raised: 10; --sy-z-sticky: 100;\n  --sy-z-modal: 300; --sy-z-toast: 400; --sy-z-tooltip: 500;\n}\n\n/* 5. 布局 */\n:root {\n  --sy-content-w: 1120px;\n  --sy-gutter: var(--sy-sp-12);\n  --sy-header-h: 60px; --sy-header-h-sm: 52px;\n}\n\n:root[data-width=\"standard\"] { --sy-content-w: 720px; }\n:root[data-width=\"full\"] { --sy-content-w: 100%; }\n\n/* 6. 动效 */\n:root {\n  --sy-dur-fast: 120ms; --sy-dur-base: 200ms; --sy-dur-slow: 320ms;\n  --sy-ease: cubic-bezier(.2, .6, .3, 1);\n}\n\n/* 7. 基础样式 */\n*, *::before, *::after { box-sizing: border-box; }\nhtml {\n  -webkit-text-size-adjust: 100%; text-size-adjust: 100%; scroll-behavior: smooth;\n  scroll-padding-top: calc(var(--sy-header-h) + var(--sy-sp-6));\n}\nbody {\n  margin: 0; background: var(--sy-paper); color: var(--sy-ink);\n  font-family: var(--sy-font-body); font-size: var(--sy-fs-md);\n  line-height: var(--sy-lh-body); overflow-wrap: break-word;\n}\n::selection { background: var(--sy-selection-bg); color: var(--sy-selection-ink); }\n:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 3px; border-radius: var(--sy-r-xs); }\n.sy-code__body[tabindex], .sy-table-wrap[tabindex], .sy-math[tabindex] { scrollbar-width: thin; }\n.sy-skip {\n  position: absolute; left: -9999px; top: 0; z-index: var(--sy-z-tooltip);\n  padding: var(--sy-sp-2) var(--sy-sp-4); background: var(--sy-surface);\n  color: var(--sy-ink); border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-sm);\n}\n.sy-skip:focus { left: var(--sy-sp-4); top: var(--sy-sp-2); }\n\n/* 8. 文档排版 */\n/* 仅给正文中引用思源内置色板的样式提供浅色和深色回退值。 */\n.sy-doc {\n  margin: 0;\n  --b3-theme-primary: #3575f0;\n  --b3-theme-secondary: light-dark(#ff9200, #f3a92f);\n  --b3-theme-background: light-dark(#fff, #1e1e1e);\n  --b3-theme-surface-lighter: light-dark(#e0e0e0, rgba(230, 230, 230, .1));\n  --b3-theme-error: #d23f31;\n  --b3-theme-on-background: light-dark(#222, #dadada);\n  --b3-theme-on-surface: light-dark(#5f6368, #9aa0a6);\n  --b3-card-error-color: light-dark(#790600, rgb(243, 153, 147));\n  --b3-card-error-background: light-dark(#f5d1cf, #442724);\n  --b3-card-warning-color: light-dark(#8a4f00, rgb(255, 213, 153));\n  --b3-card-warning-background: light-dark(#ffe8c8, #554636);\n  --b3-card-info-color: light-dark(#005599, rgb(166, 213, 250));\n  --b3-card-info-background: light-dark(#d6eaf9, #28405c);\n  --b3-card-success-color: light-dark(#006b04, rgb(183, 223, 185));\n  --b3-card-success-background: light-dark(#d7eed8, #425347);\n  --b3-font-color1: var(--b3-card-error-color);\n  --b3-font-color2: var(--b3-card-warning-color);\n  --b3-font-color3: var(--b3-card-info-color);\n  --b3-font-color4: var(--b3-card-success-color);\n  --b3-font-color5: var(--b3-theme-on-surface);\n  --b3-font-color6: var(--b3-theme-primary);\n  --b3-font-color7: var(--b3-theme-secondary);\n  --b3-font-color8: var(--b3-theme-error);\n  --b3-font-color9: light-dark(#a40074, #f47c9c);\n  --b3-font-color10: light-dark(#007080, #4dd0e1);\n  --b3-font-color11: light-dark(#006e2a, #10df54);\n  --b3-font-color12: light-dark(#6b5a00, #ecd424);\n  --b3-font-color13: var(--b3-theme-background);\n  --b3-font-background1: var(--b3-card-error-background);\n  --b3-font-background2: var(--b3-card-warning-background);\n  --b3-font-background3: var(--b3-card-info-background);\n  --b3-font-background4: var(--b3-card-success-background);\n  --b3-font-background5: light-dark(#e2e3e4, #3a3f42);\n  --b3-font-background6: light-dark(#acd0fc, #031840);\n  --b3-font-background7: light-dark(#fddaab, #593905);\n  --b3-font-background8: light-dark(#ffb0a9, #3a0c09);\n  --b3-font-background9: light-dark(#fdbfff, #4d1b40);\n  --b3-font-background10: light-dark(#b1ffff, #1a5459);\n  --b3-font-background11: light-dark(#affad1, #305415);\n  --b3-font-background12: light-dark(#fff88f, #4a4712);\n  --b3-font-background13: var(--b3-theme-on-background);\n}\n.sy-doc > * + * { margin-top: var(--sy-para-gap); }\n\n/* 文档标题与元信息 */\n.sy-doc-head { margin-bottom: var(--sy-sp-6); }\n.sy-doc .sy-doc-head h1 { font-size: 1.875rem; margin: 0; }\n.sy-doc .sy-doc-head__meta {\n  display: flex; flex-wrap: wrap; align-items: center; gap: var(--sy-sp-2) var(--sy-sp-3);\n  margin: var(--sy-sp-2) 0 0; font-size: var(--sy-fs-xs); color: var(--sy-ink-muted);\n}\n\n.sy-doc h1, .sy-doc h2, .sy-doc h3, .sy-doc h4, .sy-doc h5, .sy-doc h6 {\n  font-weight: var(--sy-w-bold); line-height: 1.4;\n  margin: var(--sy-sp-6) 0 var(--sy-sp-2);\n  scroll-margin-top: calc(var(--sy-header-h) + var(--sy-sp-6));\n}\n.sy-doc h1 { font-size: 1.625rem; }\n.sy-doc h2 { font-size: 1.375rem; }\n.sy-doc h3 { font-size: 1.1875rem; }\n.sy-doc h4 { font-size: 1.125rem; }\n.sy-doc h5 { font-size: var(--sy-fs-md); }\n.sy-doc h6 { font-size: 1rem; color: var(--sy-ink-muted); }\n.sy-doc p { margin: 0 0 var(--sy-sp-3); }\n.sy-doc p.sy-para-indent { text-indent: 2em; }\n.sy-doc .sy-para-leading-space { white-space: break-spaces; }\n.sy-doc blockquote {\n  margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-3) var(--sy-sp-5);\n  border-left: 3px solid var(--sy-ink);\n  background: var(--sy-sunken);\n  color: var(--sy-ink-muted);\n}\n.sy-doc blockquote p { margin: 0; }\n.sy-doc blockquote p + p { margin-top: var(--sy-sp-2); }\n\n.sy-doc a {\n  color: var(--sy-accent); text-decoration: underline; text-decoration-thickness: 1px;\n  text-underline-offset: 3px;\n  text-decoration-color: color-mix(in srgb, var(--sy-accent) 40%, transparent);\n  transition: color var(--sy-dur-fast) var(--sy-ease), text-decoration-color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-doc a:hover { color: var(--sy-accent-hover); text-decoration-color: currentColor; }\n.sy-doc a[rel~=\"external\"]::after {\n  content: \"\\2197\"; display: inline-block; margin-left: 2px; font-size: .85em; vertical-align: 1px; opacity: .6;\n}\n.sy-doc ul, .sy-doc ol { margin: 0; padding-left: 1.7em; }\n.sy-doc li { margin: var(--sy-sp-1) 0; }\n.sy-doc li > ul, .sy-doc li > ol { margin-top: var(--sy-sp-1); }\n.sy-doc ul { list-style: disc; }\n.sy-doc ul ul { list-style: circle; }\n.sy-doc ol { list-style: decimal; }\n.sy-doc ul li::marker, .sy-doc ol li::marker { color: var(--sy-ink-subtle); }\n.sy-doc ol li::marker { font-variant-numeric: tabular-nums; }\n.sy-doc hr { border: 0; border-top: 1px solid var(--sy-border); margin: var(--sy-sp-12) 0; }\n/* 思源文字标记可在同一个 data-type 属性里叠加。 */\n.sy-doc strong,\n.sy-doc span[data-type~=\"strong\"],\n.sy-doc a[data-type~=\"strong\"] { font-weight: bold; }\n.sy-doc em,\n.sy-doc span[data-type~=\"em\"],\n.sy-doc a[data-type~=\"em\"] { font-style: italic; }\n.sy-doc span[data-type~=\"u\"],\n.sy-doc a[data-type~=\"u\"] { text-decoration-line: underline; }\n.sy-doc span[data-type~=\"s\"] { text-decoration-line: line-through; }\n.sy-doc span[data-type~=\"u\"][data-type~=\"s\"],\n.sy-doc a[data-type~=\"s\"] { text-decoration-line: underline line-through; }\n.sy-doc span[data-type~=\"sup\"],\n.sy-doc span[data-type~=\"sub\"] { font-size: 75%; line-height: 0; }\n.sy-doc span[data-type~=\"sup\"] { vertical-align: super; }\n.sy-doc span[data-type~=\"sub\"] { vertical-align: sub; }\n.sy-doc kbd,\n.sy-doc span[data-type~=\"kbd\"] {\n  font-family: var(--sy-font-mono); font-size: .85em; padding: .08em .28em;\n  background-color: var(--sy-sunken); border: 1px solid var(--sy-border); border-radius: var(--sy-r-xs);\n}\n.sy-doc mark,\n.sy-doc span[data-type~=\"mark\"],\n.sy-doc a[data-type~=\"mark\"] { background-color: light-dark(#fcd47e, #b29100); color: #202124; }\n.sy-doc img { max-width: 100%; height: auto; display: block; border-radius: var(--sy-r-sm); background: var(--sy-sunken); }\n.sy-doc figure { margin: var(--sy-block-gap) 0; }\n.sy-doc figcaption {\n  margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption);\n  color: var(--sy-ink-subtle); text-align: left; padding-left: var(--sy-sp-3); border-left: 2px solid var(--sy-accent);\n}\n.sy-doc :not(pre) > code,\n.sy-doc span[data-type~=\"code\"] {\n  font-family: var(--sy-font-mono); font-size: .87em; padding: .12em .34em;\n  border-radius: var(--sy-r-xs); border: 1px solid var(--sy-border);\n}\n.sy-doc :not(pre) > code:not([data-type~=\"mark\"]),\n.sy-doc span[data-type~=\"code\"]:not([data-type~=\"mark\"]) { background-color: var(--sy-sunken); }\n\n/* 沿用加密文件夹的路径与卡片；静态页只提供这些控件用到的主题值。 */\n.sy-folder-share {\n  --b3-theme-primary: #3575f0;\n  --b3-theme-background: light-dark(#fff, #1e1e1e);\n  --b3-theme-surface: light-dark(#f6f6f6, #2c2c2c);\n  --b3-theme-on-background: light-dark(#222, #dadada);\n  --b3-theme-on-surface: light-dark(#5f6368, #9aa0a6);\n  --b3-theme-on-surface-light: light-dark(#73777a, #bababa);\n  --b3-border-color: light-dark(#e0e0e0, #484848);\n  --b3-border-radius: 6px;\n  --b3-border-radius-b: 8px;\n  --b3-list-hover: light-dark(rgba(0, 0, 0, .075), rgba(255, 255, 255, .1));\n  background-color: var(--b3-theme-background);\n  color: var(--b3-theme-on-background);\n}\n.sy-layout.sy-layout--folder { padding-top: var(--sy-sp-2); }\n.sy-doc-head--folder { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }\n.sy-folder-panel { scroll-margin-top: calc(var(--sy-header-h) + var(--sy-sp-4)); }\n.sy-folder-panel[hidden] { display: none; }\n.sy-folder-panel:not([hidden]) ~ .sy-folder-panel:not([hidden]) { margin-top: var(--sy-sp-6); }\n.encrypted-folders__header {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  min-height: 42px;\n  padding-inline: 8px;\n  border-block-end: 1px solid var(--b3-border-color);\n  font-size: 14px;\n}\n.sy-doc .protyle-breadcrumb__item {\n  display: inline-flex;\n  align-items: center;\n  min-width: 0;\n  max-width: 100%;\n  padding: 0 4px;\n  line-height: 24px;\n  min-height: 24px;\n  border-radius: var(--b3-border-radius);\n  margin: 3px 0;\n  color: var(--b3-theme-on-surface);\n  text-decoration: none;\n}\n.sy-doc a.protyle-breadcrumb__item:hover,\n.sy-doc .protyle-breadcrumb__item--active {\n  color: var(--b3-theme-on-background);\n  background-color: var(--b3-list-hover);\n}\n.protyle-breadcrumb__item svg { height: 16px; width: 16px; flex-shrink: 0; }\n.protyle-breadcrumb__text--ellipsis { max-width: 112px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }\n.protyle-breadcrumb__text:not(:first-child) { margin-inline-start: 4px; }\n.protyle-breadcrumb__arrow { height: 14px; width: 14px; margin: 0 2px; flex-shrink: 0; color: var(--b3-theme-on-surface-light); }\n.encrypted-folders__separator { display: inline-flex; }\n.encrypted-folders__separator svg { width: 100%; height: 100%; }\n.encrypted-folders__tile:focus-visible,\n.encrypted-folders__header :focus-visible { outline: 2px solid var(--b3-theme-primary); outline-offset: 2px; }\n@media (pointer: coarse) {\n  .sy-doc a.protyle-breadcrumb__item { min-height: 44px; }\n}\n\n.encrypted-folders__content {\n  padding: clamp(12px, 2vw, 24px);\n}\n\n\n.sy-doc .encrypted-folders__grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(min(100%, 10em), 1fr));\n  gap: 12px;\n  padding: 0;\n  margin: 0;\n  list-style: none;\n}\n\n.sy-doc .encrypted-folders__card {\n  margin: 0;\n  position: relative;\n  display: flex;\n  min-width: 0;\n}\n\n.sy-doc .encrypted-folders__tile.b3-list-item {\n  text-decoration: none;\n  display: flex;\n  flex: 1;\n  flex-direction: column;\n  justify-content: flex-start;\n  align-items: flex-start;\n  min-width: 0;\n  min-height: 104px;\n  margin: 0;\n  padding: 0;\n  overflow: hidden;\n  border: 1px solid var(--b3-border-color, GrayText);\n  border-radius: var(--b3-border-radius-b, 8px);\n  background-color: var(--b3-theme-surface, Canvas);\n  color: var(--b3-theme-on-background, CanvasText);\n  font: inherit;\n}\n\n.sy-doc .encrypted-folders__tile.b3-list-item:hover {\n  background-color: var(--b3-list-hover);\n}\n\n\n.encrypted-folders__cover {\n  width: 100%;\n  height: clamp(44px, 4em, 72px);\n  background-color: var(--b3-theme-background);\n}\n\n.encrypted-folders__card-body {\n  box-sizing: border-box;\n  display: flex;\n  flex: 1;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 8px;\n  width: 100%;\n  min-width: 0;\n  padding: 12px;\n}\n\n.encrypted-folders__card-icon {\n  display: inline-grid;\n  place-items: center;\n  width: 24px;\n  height: 24px;\n  font-size: 20px;\n  line-height: 1;\n  color: var(--b3-theme-on-surface, GrayText);\n}\n\n.encrypted-folders__card-icon svg {\n  width: 100%;\n  height: 100%;\n}\n\n.encrypted-folders__name,\n.encrypted-folders__tag-text {\n  display: block;\n  min-width: 0;\n  max-width: 100%;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.encrypted-folders__name {\n  width: 100%;\n  line-height: 1.4;\n}\n\n.encrypted-folders__footer {\n  box-sizing: border-box;\n  width: 100%;\n  margin-block-start: auto;\n}\n\n.encrypted-folders__tags {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n  min-width: 0;\n}\n\n.encrypted-folders__tag {\n  min-width: 0;\n  max-width: 100%;\n}\n\n.encrypted-folders__kind {\n  color: var(--b3-theme-on-surface, GrayText);\n  font-size: .85em;\n  line-height: 1.3;\n}\n\n\n.encrypted-folders__empty {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 10px;\n  color: var(--b3-theme-on-surface);\n  margin-block: clamp(16px, 4vw, 48px);\n}\n\n.encrypted-folders__empty svg {\n  width: 28px;\n  height: 28px;\n}\n\n\n.encrypted-folders__grid { font-size: 14px; line-height: 1.4; }\n.encrypted-folders__tag {\n  padding: 0 6px; border-radius: var(--b3-border-radius); font-size: 12px; line-height: 18px;\n  color: var(--b3-theme-on-background); background-color: var(--b3-list-hover);\n}\n.encrypted-folders__grid + .sy-folder-body { margin-top: var(--sy-sp-5); }\n.sy-doc .sy-folder-body > h2:first-child { margin-top: 0; }\n\n/* 9.1 引用块：粗竖线 + 大引号 */\n.sy-quote {\n  position: relative; margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-2) 0 var(--sy-sp-2) var(--sy-sp-6);\n  border-left: 4px solid var(--sy-ink); color: var(--sy-ink-muted);\n}\n.sy-quote::before {\n  content: \"\\201C\"; position: absolute; left: var(--sy-sp-3); top: -6px;\n  font-family: var(--sy-font-body); font-size: 2.4em; line-height: 1; color: var(--sy-border-strong);\n}\n.sy-quote > *:first-child { margin-top: 0; }\n.sy-quote > *:last-child  { margin-bottom: 0; }\n.sy-quote cite, .sy-quote .sy-quote__src {\n  display: block; margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs);\n  font-style: normal; letter-spacing: var(--sy-track-label); color: var(--sy-ink-subtle);\n}\n\n/* 9.2 提示框 Callout */\n.sy-callout {\n  --_ink: var(--sy-ink); --_bg: var(--sy-sunken); --_bd: var(--sy-border);\n  display: flex; gap: var(--sy-sp-3); margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-4) var(--sy-sp-5);\n  border: 1px solid var(--_bd); border-left-width: 4px; border-radius: var(--sy-r-md);\n  background: var(--_bg); color: var(--sy-ink); font-size: var(--sy-fs-sm); line-height: 1.72;\n}\n.sy-callout__icon { flex: 0 0 auto; width: 18px; height: 18px; margin-top: 3px; color: var(--_ink); }\n.sy-callout__img  { flex: 0 0 auto; max-width: 40px; height: auto; }\n.sy-callout__body, .sy-callout__content { min-width: 0; flex: 1 1 auto; }\n.sy-callout__body > *, .sy-callout__content > * { margin: 0; }\n.sy-callout__body > * + *, .sy-callout__content > * + * { margin-top: var(--sy-sp-2); }\n.sy-callout__title {\n  font-weight: var(--sy-w-bold); color: var(--_ink);\n  letter-spacing: var(--sy-track-label); margin-bottom: var(--sy-sp-1) !important;\n}\n.sy-callout--note    { --_ink: var(--sy-note-ink);    --_bg: var(--sy-note-bg);    --_bd: var(--sy-note-border); }\n.sy-callout--info    { --_ink: var(--sy-info-ink);    --_bg: var(--sy-info-bg);    --_bd: var(--sy-info-border); }\n.sy-callout--tip     { --_ink: var(--sy-tip-ink);     --_bg: var(--sy-tip-bg);     --_bd: var(--sy-tip-border); }\n.sy-callout--success { --_ink: var(--sy-success-ink); --_bg: var(--sy-success-bg); --_bd: var(--sy-success-border); }\n.sy-callout--warning { --_ink: var(--sy-warning-ink); --_bg: var(--sy-warning-bg); --_bd: var(--sy-warning-border); }\n.sy-callout--error   { --_ink: var(--sy-error-ink);   --_bg: var(--sy-error-bg);   --_bd: var(--sy-error-border); }\n\n/* 9.3 代码块 */\n.sy-code {\n  margin: var(--sy-block-gap) 0; border: 1px solid var(--sy-border);\n  border-radius: var(--sy-r-md); background: var(--sy-sunken); overflow: hidden;\n}\n.sy-code__head {\n  display: flex; align-items: center; justify-content: space-between; gap: var(--sy-sp-3);\n  padding: var(--sy-sp-2) var(--sy-sp-2) var(--sy-sp-2) var(--sy-sp-4);\n  border-bottom: 1px solid var(--sy-border);\n  background: color-mix(in srgb, var(--sy-sunken) 65%, var(--sy-paper));\n}\n.sy-code__lang {\n  font-family: var(--sy-font-mono); font-size: var(--sy-fs-3xs);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase; color: var(--sy-ink-subtle);\n}\n.sy-code__tools { display: flex; gap: var(--sy-sp-1); }\n.sy-code__btn {\n  display: inline-flex; align-items: center; justify-content: center;\n  min-width: 28px; min-height: 28px; padding: 0 var(--sy-sp-2);\n  font: inherit; font-size: var(--sy-fs-3xs); color: var(--sy-ink-subtle);\n  background: transparent; border: 1px solid transparent; border-radius: var(--sy-r-xs); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease), color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-code__btn:hover { background: var(--sy-accent-soft); color: var(--sy-accent); }\n.sy-code__btn[data-state=\"done\"] { color: var(--sy-success-ink); }\n.sy-code__btn svg { width: 13px; height: 13px; }\n.sy-code__body {\n  margin: 0; padding: var(--sy-sp-4); overflow-x: auto; overscroll-behavior-x: contain;\n  font-family: var(--sy-font-mono); font-size: var(--sy-fs-xs);\n  line-height: var(--sy-lh-code); tab-size: 2; color: var(--sy-ink);\n}\n.sy-code__body code { font: inherit; background: none; border: 0; padding: 0; }\n.sy-code--wrap .sy-code__body { white-space: pre-wrap; overflow-wrap: anywhere; }\n.sy-code--numbered .sy-code__body code { counter-reset: sy-ln; }\n.sy-code--numbered .sy-code__body .sy-code__line { display: block; counter-increment: sy-ln; }\n.sy-code--numbered .sy-code__body .sy-code__line::before {\n  content: counter(sy-ln); display: inline-block; width: 2.2em; margin-right: 1em;\n  text-align: right; color: var(--sy-ink-subtle); opacity: .6; user-select: none;\n}\n.hljs-comment, .hljs-quote { color: var(--sy-code-comment); font-style: normal; }\n.hljs-keyword, .hljs-selector-tag, .hljs-literal { color: var(--sy-code-keyword); }\n.hljs-string, .hljs-regexp, .hljs-addition { color: var(--sy-code-string); }\n.hljs-number, .hljs-symbol { color: var(--sy-code-number); }\n.hljs-title, .hljs-title.function_, .hljs-section { color: var(--sy-code-func); }\n.hljs-tag, .hljs-name { color: var(--sy-code-tag); }\n.hljs-attr, .hljs-attribute { color: var(--sy-code-attr); }\n.hljs-punctuation, .hljs-operator { color: var(--sy-code-punct); }\n.hljs-variable, .hljs-params { color: var(--sy-code-variable); }\n.hljs-deletion { color: var(--sy-code-deleted); }\n\n/* 9.4 表格 */\n.sy-table-wrap {\n  margin: var(--sy-block-gap) 0; overflow-x: auto; overscroll-behavior-x: contain;\n  border: 1px solid var(--sy-border); border-radius: var(--sy-r-md); background: var(--sy-surface);\n}\n.sy-doc table, .sy-table-wrap table { width: 100%; border-collapse: collapse; font-size: var(--sy-fs-xs); line-height: 1.6; }\n.sy-doc th, .sy-doc td, .sy-table-wrap th, .sy-table-wrap td {\n  padding: var(--sy-sp-2) var(--sy-sp-3); text-align: left;\n  border-bottom: 1px solid var(--sy-border); vertical-align: top;\n}\n.sy-doc thead th, .sy-table-wrap thead th {\n  background: var(--sy-sunken); font-weight: var(--sy-w-bold); font-size: var(--sy-fs-3xs);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase;\n  color: var(--sy-ink-muted); white-space: nowrap; border-bottom: 2px solid var(--sy-ink);\n}\n.sy-doc tbody tr:nth-child(even), .sy-table-wrap tbody tr:nth-child(even) { background: var(--sy-stripe); }\n.sy-doc tbody tr:hover, .sy-table-wrap tbody tr:hover { background: var(--sy-stripe-strong); }\n.sy-doc tbody tr:last-child td, .sy-table-wrap tbody tr:last-child td { border-bottom: 0; }\n.sy-doc td[data-numeric=\"true\"], .sy-doc th[data-numeric=\"true\"],\n.sy-table-wrap td[data-numeric=\"true\"], .sy-table-wrap th[data-numeric=\"true\"] {\n  text-align: right; font-variant-numeric: tabular-nums;\n}\n\n/* 9.5 图片 / 兜底 */\n.sy-figure { margin: var(--sy-block-gap) 0; }\n.sy-figure img {\n  width: 100%; border: 1px solid var(--sy-border); border-radius: var(--sy-r-sm);\n  background: var(--sy-sunken); box-shadow: var(--sy-shadow-1);\n}\n.sy-image-row { display: flex; flex-wrap: wrap; gap: var(--sy-sp-2); align-items: flex-start; margin: var(--sy-block-gap) 0; }\n.sy-image-row img { flex: 1 1 8rem; min-width: 0; width: 0; }\n.sy-image-columns { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--sy-sp-2); margin: var(--sy-block-gap) 0; }\n.sy-image-columns > * { flex: 1 1 8rem; min-width: 0; margin: 0; }\nimg[data-ss-image] { cursor: zoom-in; }\nimg[data-ss-image]:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 3px; }\n.sy-image-preview:not([open]) { display: none; }\n.sy-image-preview[open] { position: fixed; inset: 0; display: grid; grid-template-rows: minmax(0,1fr) auto; justify-items: center;\n  width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0 0 env(safe-area-inset-bottom);\n  border: 0; overflow: hidden; background: transparent; color: #fff; }\n.sy-image-preview::backdrop { background: rgb(0 0 0 / .88); }\n.sy-image-preview .sy-image-preview__viewport { display: grid; place-items: center; width: 100%; height: 100%;\n  overflow: clip; touch-action: none; user-select: none; cursor: zoom-out; }\n.sy-image-preview .sy-image-preview__viewport.can-pan { cursor: grab; }\n.sy-image-preview .sy-image-preview__viewport.is-dragging { cursor: grabbing; }\n.sy-image-preview .sy-image-preview__viewport img { display: block; max-width: none; max-height: none;\n  object-fit: contain; grid-area: 1 / 1; justify-self: center; align-self: center; }\n.sy-image-preview .sy-image-preview__tools { display: flex; flex-wrap: wrap; justify-content: center; gap: 3px;\n  max-width: calc(100% - 12px); margin: 8px 0 16px; padding: 4px; border: 1px solid #666; border-radius: 9px; background: #222; }\n.sy-image-preview .sy-image-preview__tools button { box-sizing: border-box; min-width: 42px; min-height: 44px; padding: 0 6px;\n  border: 0; border-radius: 5px; background: transparent; color: #fff; font: 18px/1 system-ui,sans-serif; cursor: pointer; }\n.sy-image-preview .sy-image-preview__tools button:first-child + button { min-width: 57px; font-size: 14px; }\n.sy-image-preview .sy-image-preview__tools button:hover,.sy-image-preview .sy-image-preview__tools button:focus-visible { background: #454545; outline-color: #fff; }\n@media print { .sy-image-preview[open] { display: none; } }\n.sy-figure--plain img { border: 0; box-shadow: none; }\n.sy-figure__cap {\n  margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption);\n  color: var(--sy-ink-subtle); text-align: left; padding-left: var(--sy-sp-3); border-left: 2px solid var(--sy-accent);\n}\n.sy-img-fallback {\n  display: flex; flex-direction: column; align-items: center; justify-content: center;\n  gap: var(--sy-sp-2); min-height: 140px; padding: var(--sy-sp-6);\n  border: 1px dashed var(--sy-border-control); border-radius: var(--sy-r-md);\n  background: var(--sy-sunken); color: var(--sy-ink-subtle); font-size: var(--sy-fs-xs); text-align: center;\n}\n.sy-img-fallback svg { width: 28px; height: 28px; opacity: .55; }\n.sy-img-fallback__name { color: var(--sy-ink-muted); word-break: break-all; }\n\n/* 9.6 公式 */\n.sy-math {\n  margin: var(--sy-block-gap) 0; padding: var(--sy-sp-5) var(--sy-sp-4);\n  overflow-x: auto; overscroll-behavior-x: contain; text-align: center;\n  background: var(--sy-sunken); border: 1px solid var(--sy-border);\n  border-left: 4px solid var(--sy-accent); border-radius: var(--sy-r-md); font-size: var(--sy-fs-md);\n}\n.sy-math--inline { display: inline-block; margin: 0; padding: 0 .35em; border: 0; background: none; text-align: left; }\n.sy-math .katex-display { margin: 0; }\n.sy-math .katex { font-size: 1.05em; }\n\n/* 9.7 徽章 */\n.sy-badge {\n  display: inline-flex; align-items: center; gap: 4px; height: 22px;\n  padding: 0 var(--sy-sp-2); font-size: var(--sy-fs-3xs); font-weight: var(--sy-w-bold);\n  line-height: 1; letter-spacing: var(--sy-track-label); text-transform: uppercase;\n  color: var(--sy-accent); background: var(--sy-accent-soft);\n  border: 1px solid var(--sy-accent-border); border-radius: var(--sy-r-full); white-space: nowrap;\n}\n.sy-badge--muted { color: var(--sy-ink-muted); background: var(--sy-sunken); border-color: var(--sy-border); }\n\n/* 9.8 内核结构适配后的组件：脚注 / 任务 / 块 */\n.sy-doc__block { margin: 0; }\n.sy-task { display: flex; align-items: flex-start; gap: var(--sy-sp-2); }\n.sy-task__box {\n  flex: 0 0 auto; width: 16px; height: 16px; margin-top: 4px;\n  display: inline-flex; align-items: center; justify-content: center;\n  border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-xs);\n  background: var(--sy-paper); color: transparent; font-size: 11px; line-height: 1;\n}\n.sy-task__box--checked { background: var(--sy-accent); border-color: var(--sy-accent); color: var(--sy-ink-invert); }\n.sy-task__box--checked::after { content: \"\\2713\"; }\n.sy-task:has(.sy-task__box--checked) > *:not(.sy-task__box) { color: var(--sy-ink-subtle); }\n.sy-footnotes {\n  margin-top: var(--sy-sp-16); padding-top: var(--sy-sp-4);\n  border-top: 1px solid var(--sy-border); font-size: var(--sy-fs-xs); color: var(--sy-ink-muted);\n}\n.sy-footnotes__hr { border: 0; border-top: 2px solid var(--sy-ink); margin: 0 0 var(--sy-sp-4); width: 48px; }\n.sy-footnotes__list { margin: 0; padding-left: 1.6em; }\n.sy-footnotes__list li { margin: var(--sy-sp-1) 0; }\n.sy-footnotes__ref {\n  font-size: .72em; vertical-align: super; color: var(--sy-accent); text-decoration: none; padding: 0 1px;\n}\n.sy-footnotes__ref:hover { text-decoration: underline; }\n\n/* 10. 页眉 / 布局 / 目录 / 页脚 */\n.sy-header {\n  position: sticky; top: 0; z-index: var(--sy-z-sticky); height: var(--sy-header-h);\n  display: flex; align-items: center;\n  background: color-mix(in srgb, var(--sy-paper) 88%, transparent);\n  backdrop-filter: saturate(160%) blur(12px); -webkit-backdrop-filter: saturate(160%) blur(12px);\n  border-bottom: 1px solid transparent;\n  transition: border-color var(--sy-dur-base) var(--sy-ease);\n}\n.sy-header[data-scrolled=\"true\"] { border-bottom-color: var(--sy-border); }\n.sy-header__inner {\n  width: 100%; max-width: calc(var(--sy-content-w) + 2 * var(--sy-gutter)); margin: 0 auto;\n  padding: 0 var(--sy-gutter); display: flex; align-items: center; gap: var(--sy-sp-4);\n}\n.sy-header__actions { display: flex; align-items: center; gap: var(--sy-sp-1); margin-left: auto; }\n.sy-iconbtn {\n  display: inline-flex; align-items: center; justify-content: center;\n  width: 36px; height: 36px; padding: 0; color: var(--sy-ink-muted);\n  background: transparent; border: 1px solid transparent; border-radius: var(--sy-r-sm); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease), color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-iconbtn:hover { background: var(--sy-accent-soft); color: var(--sy-accent); }\n.sy-iconbtn svg { width: 17px; height: 17px; }\n\n.sy-widthbtn { width: auto; gap: var(--sy-sp-1); padding-inline: var(--sy-sp-2); font: inherit; font-size: var(--sy-fs-2xs); }\n.sy-layout {\n  max-width: calc(var(--sy-content-w) + 2 * var(--sy-gutter)); margin: 0 auto;\n  padding: var(--sy-sp-8) var(--sy-gutter) var(--sy-sp-24);\n}\n.sy-main { min-width: 0; }\n\n.sy-footer {\n  margin: var(--sy-sp-16) auto 0;\n  padding-top: var(--sy-sp-6);\n  font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption); color: var(--sy-ink-subtle);\n}\n.sy-footer__row { display: flex; flex-wrap: wrap; gap: var(--sy-sp-2) var(--sy-sp-4); }\n.sy-footer__meta { display: flex; flex-wrap: wrap; gap: var(--sy-sp-1) var(--sy-sp-3); }\n.sy-footer__sep { opacity: .5; }\n\n/* 11. 访问密码遮罩 */\n.sy-gate {\n  position: fixed; inset: 0; z-index: var(--sy-z-modal);\n  display: flex; align-items: center; justify-content: center;\n  padding: var(--sy-sp-6); background: var(--sy-paper);\n}\n.sy-gate[hidden] { display: none; }\n.sy-gate__card {\n  width: min(440px, 100%); padding: var(--sy-sp-10) var(--sy-sp-8);\n  background: var(--sy-surface); border: 1px solid var(--sy-border-control);\n  border-top: 4px solid var(--sy-ink); box-shadow: var(--sy-shadow-3);\n}\n.sy-gate__kicker {\n  margin: 0 0 var(--sy-sp-3); font-size: var(--sy-fs-3xs); font-weight: var(--sy-w-bold);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase; color: var(--sy-accent);\n}\n.sy-gate__title {\n  margin: 0 0 var(--sy-sp-3); font-weight: var(--sy-w-bold);\n  font-size: 1.5rem; line-height: 1.4;\n  color: var(--sy-ink);\n}\n.sy-gate__desc { margin: 0 0 var(--sy-sp-8); font-size: var(--sy-fs-sm); line-height: 1.7; color: var(--sy-ink-muted); }\n.sy-gate__fields { display: flex; gap: var(--sy-sp-2); margin: 0 0 var(--sy-sp-4); }\n.sy-gate__input {\n  flex: 1 1 0; min-width: 0; width: 100%; min-height: 44px; padding: 0 var(--sy-sp-3);\n  font: inherit;\n  color: var(--sy-ink); background: var(--sy-paper);\n  border: 1px solid var(--sy-border-control); border-bottom: 2px solid var(--sy-ink);\n  border-radius: var(--sy-r-sm);\n}\n.sy-gate__toggle {\n  min-height: 44px; padding: 0 var(--sy-sp-3); background: var(--sy-surface); color: var(--sy-ink);\n  border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-sm); font: inherit; cursor: pointer;\n}\n.sy-gate__toggle:hover { color: var(--sy-accent); border-color: var(--sy-accent); }\n.sy-gate__input::-ms-reveal { display: none; }\n.sy-gate__input:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 2px; }\n.sy-gate__error {\n  display: none; margin: 0 0 var(--sy-sp-4); font-size: var(--sy-fs-xs);\n  color: var(--sy-error-ink); min-height: 1.2em;\n}\n.sy-gate__error[data-show=\"true\"] { display: block; }\n.sy-gate__submit {\n  display: block; width: 100%; min-height: 44px; padding: var(--sy-sp-3) var(--sy-sp-6);\n  font: inherit; font-size: var(--sy-fs-sm); font-weight: var(--sy-w-bold);\n  letter-spacing: var(--sy-track-label); color: var(--sy-ink-invert);\n  background: var(--sy-accent); border: 1px solid var(--sy-accent);\n  border-radius: var(--sy-r-sm); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-gate__submit:hover { background: var(--sy-accent-hover); }\n.sy-gate__notice {\n  margin: var(--sy-sp-5) 0 0; padding-top: var(--sy-sp-4);\n  border-top: 1px solid var(--sy-border); font-size: var(--sy-fs-2xs);\n  line-height: 1.6; color: var(--sy-ink-subtle);\n}\n\n/* 12. 链接失效页 .sy-expired */\n.sy-expired {\n  min-height: 70vh; display: flex; align-items: center; justify-content: center;\n  padding: var(--sy-sp-16) var(--sy-gutter); text-align: center;\n}\n.sy-expired__inner { max-width: 560px; }\n.sy-expired__code {\n  margin: 0 0 var(--sy-sp-4); font-family: var(--sy-font-mono);\n  font-size: var(--sy-fs-5xl); font-weight: var(--sy-w-bold);\n  line-height: 1; color: var(--sy-accent);\n}\n.sy-expired__title {\n  margin: 0 0 var(--sy-sp-4); padding-top: var(--sy-sp-5);\n  border-top: 2px solid var(--sy-ink); font-family: var(--sy-font-body);\n  font-size: var(--sy-fs-3xl); line-height: var(--sy-lh-tight); color: var(--sy-ink);\n}\n.sy-expired__desc { margin: 0 0 var(--sy-sp-6); font-size: var(--sy-fs-sm); line-height: 1.75; color: var(--sy-ink-muted); }\n.sy-expired__contact {\n  margin: 0; padding: var(--sy-sp-4); background: var(--sy-sunken);\n  border-left: 4px solid var(--sy-accent); font-size: var(--sy-fs-xs);\n  line-height: 1.7; color: var(--sy-ink-muted); text-align: left; overflow-wrap: anywhere;\n}\n.sy-expired__notice { margin: var(--sy-sp-6) 0 0; font-size: var(--sy-fs-2xs); color: var(--sy-ink-subtle); line-height: 1.6; }\n\n/* 13. 响应式 · 六断点 */\n@media (min-width: 1440px) {\n  :root { --sy-gutter: var(--sy-sp-16); }\n}\n@media (max-width: 1439px) {\n  :root { --sy-gutter: var(--sy-sp-8); }\n}\n@media (max-width: 1023px) {\n  :root { --sy-gutter: var(--sy-sp-6); --sy-header-h: var(--sy-header-h-sm); }\n  .sy-layout { padding-top: var(--sy-sp-6); }\n  .sy-code__body { padding: var(--sy-sp-3); }\n}\n@media (max-width: 767px) {\n  :root { --sy-gutter: var(--sy-sp-5); }\n  body { font-size: 1rem; line-height: 1.72; }\n  .sy-doc .sy-doc-head h1 { font-size: 1.5rem; }\n  .sy-doc h1 { font-size: 1.375rem; }\n  .sy-doc h2 { font-size: 1.25rem; }\n  .sy-doc h3 { font-size: 1.125rem; }\n  .sy-layout { padding-bottom: var(--sy-sp-16); }\n  .sy-doc figure, .sy-doc .sy-code, .sy-doc .sy-table-wrap, .sy-doc .sy-math {\n    margin-left: calc(var(--sy-gutter) * -1); margin-right: calc(var(--sy-gutter) * -1);\n  }\n  .sy-doc .sy-code, .sy-doc .sy-math { border-radius: 0; border-left: 0; border-right: 0; }\n  .sy-code__body { font-size: var(--sy-fs-3xs); }\n  .sy-callout { padding: var(--sy-sp-3); }\n  .sy-footer { margin-top: var(--sy-sp-12); }\n  .sy-gate__card { padding: var(--sy-sp-8) var(--sy-sp-6); }\n  .sy-gate__title { font-size: 1.25rem; }\n  .sy-expired__code { font-size: var(--sy-fs-4xl); }\n  .sy-expired__title { font-size: var(--sy-fs-2xl); }\n}\n@media (max-width: 479px) {\n  :root { --sy-gutter: var(--sy-sp-4); }\n}\n@media (pointer: coarse) {\n  .sy-code__btn { min-width: 44px; min-height: 44px; }\n  .sy-iconbtn { width: 44px; height: 44px; }\n  .sy-widthbtn { width: auto; min-width: 44px; }\n  .sy-footnotes__ref { padding: 8px 4px; margin: -8px -4px; }\n}\n\n/* 14. 打印 / 另存 PDF */\n@media print {\n  @page { margin: 18mm 16mm; }\n  :root, :root[data-theme=\"dark\"] {\n    color-scheme: light;\n    --sy-paper: #FFFFFF; --sy-surface: #FFFFFF; --sy-sunken: #F6F6F4;\n    --sy-ink: #111111; --sy-ink-muted: #44443F; --sy-ink-subtle: #5F5F59;\n    --sy-border: #D8D7D2; --sy-border-control: #8A8A85; --sy-accent: #1B4DB1;\n    --sy-accent-soft: #EAF0FC;\n    --sy-code-comment: #6B6B66; --sy-code-keyword: #9B2C7A; --sy-code-string: #1E6E3C;\n    --sy-code-number: #135E9E; --sy-code-func: #8A5200; --sy-code-tag: #0E6636;\n    --sy-code-attr: #135E9E; --sy-code-punct: #4A4A45; --sy-code-variable: #111111;\n  }\n  html, body { background: #fff !important; color: #111; }\n  body { font-size: 10.5pt; line-height: 1.7; }\n  .sy-header, .sy-code__tools,\n  .sy-header__actions, .sy-skip, .sy-no-print, .sy-gate, .sy-expired { display: none !important; }\n  .sy-layout { display: block; max-width: none; padding: 0; }\n  .sy-main, .sy-footer { max-width: none; margin: 0; }\n  .sy-code, .sy-figure, .sy-table-wrap, .sy-callout, .sy-math, .sy-footnotes {\n    break-inside: avoid; page-break-inside: avoid;\n  }\n  .sy-code--long { break-inside: auto; page-break-inside: auto; }\n  .sy-code--long .sy-code__body { overflow: visible; white-space: pre-wrap; }\n  .sy-doc h1, .sy-doc h2, .sy-doc h3, .sy-doc h4 { break-after: avoid; page-break-after: avoid; }\n  .sy-doc img { max-width: 100% !important; break-inside: avoid; }\n  .sy-doc thead { display: table-header-group; }\n  .sy-doc tr { break-inside: avoid; }\n  .sy-doc hr { margin: 12pt 0; }\n  .sy-print-url a[href^=\"http\"]::after { content: \" (\" attr(href) \")\"; font-size: 9pt; color: #5F5F59; }\n}\n\n/* 15. 动效克制 + reduced-motion */\n.sy-lazy { opacity: 0; transition: opacity var(--sy-dur-base) var(--sy-ease); }\n.sy-lazy[data-loaded=\"true\"] { opacity: 1; }\n@media (prefers-reduced-motion: reduce) {\n  html { scroll-behavior: auto; }\n  *, *::before, *::after {\n    animation-duration: .01ms !important; animation-iteration-count: 1 !important;\n    transition-duration: .01ms !important;\n  }\n}\n";
const PAGE_SKELETON = "<!DOCTYPE html>\n<html lang=\"zh-CN\" data-theme=\"auto\" data-width=\"wide\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<meta name=\"color-scheme\" content=\"light dark\">\n<meta name=\"theme-color\" content=\"#FFFFFF\" media=\"(prefers-color-scheme: light)\">\n<meta name=\"theme-color\" content=\"#0E0E0F\" media=\"(prefers-color-scheme: dark)\">\n<meta name=\"referrer\" content=\"no-referrer-when-downgrade\">\n<meta name=\"sy-build\" content=\"{{BUILD_STAMP}}\">\n\n<!-- 标题占位符：插件用 data.name 替换 -->\n<title>{{DOC_TITLE}} · {{SITE_NAME}}</title>\n<meta name=\"description\" content=\"{{DOC_SUMMARY}}\">\n<meta name=\"author\" content=\"{{DOC_AUTHOR}}\">\n\n<!-- Open Graph / 社交卡片（外链分享的关键） -->\n<meta property=\"og:type\" content=\"article\">\n<meta property=\"og:title\" content=\"{{DOC_TITLE}}\">\n<meta property=\"og:description\" content=\"{{DOC_SUMMARY}}\">\n<meta property=\"og:url\" content=\"{{PAGE_URL}}\">\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n\n<!-- 样式：令牌 + 组件，单文件内联，保证脱离思源也能独立打开 -->\n<style>\n/* ==========================================================================\n   思源笔记 · 静态分享页设计令牌 v1.1「杂志排版式 Editorial / Magazine」\n   --------------------------------------------------------------------------\n   方向：系统无衬线字体，标题与正文以字号区分。\n   --------------------------------------------------------------------------\n   依赖：无。不依赖思源内核 CSS、不依赖 /assets/ /stage/ /appearance/。\n   class 契约：全部沿用工程侧 index.js 生成逻辑中的 sy- 类名，未新增/改名。\n   新增 class：.sy-gate*（密码遮罩）、.sy-expired*（失效页），需工程侧在生成\n   HTML 时带上（详见 siyuan-share-components.md）。\n   --------------------------------------------------------------------------\n   对比度（脚本实算，非估算）：\n     正文 ink/paper 18.88:1 · muted/paper 8.88:1 · subtle/paper 6.03:1\n     强调 accent/paper 7.66:1 · 白字/accent 7.66:1\n     控件边界 border-control：浅色 paper 3.47 / surface 3.32 / sunken 3.04\n     深色 paper 3.71 / surface 3.44 / sunken 3.12（均 ≥3:1，满足 WCAG 1.4.11）\n   ========================================================================== */\n\n/* 0. 主题机制：默认跟随系统，手动切换锁定 data-theme */\n:root { color-scheme: light dark; }\n:root[data-theme=\"light\"] { color-scheme: light; }\n:root[data-theme=\"dark\"]  { color-scheme: dark; }\n\n/* 1. 颜色 · 语义层 */\n:root {\n  --sy-paper:        light-dark(#FFFFFF, #0E0E0F);\n  --sy-surface:      light-dark(#FAFAF8, #171719);\n  --sy-sunken:       light-dark(#F1F0ED, #202023);\n  --sy-overlay:      light-dark(rgba(17,17,17,.52), rgba(0,0,0,.70));\n\n  --sy-ink:          light-dark(#111111, #F5F5F3);      /* 18.88 / 17.68 */\n  --sy-ink-muted:    light-dark(#4A4A48, #B8B8B4);      /* 8.88  / 9.70  */\n  --sy-ink-subtle:   light-dark(#636360, #969692);      /* 6.03  / 6.50  */\n  --sy-ink-invert:   light-dark(#FFFFFF, #0E0E0F);\n\n  /* 装饰性分隔线（不受 WCAG 1.4.11 约束） */\n  --sy-border:        light-dark(#DEDDD9, #2E2E31);\n  --sy-border-strong: light-dark(#BFBEB9, #45454A);\n\n  /* 控件边界专用令牌，≥3:1（WCAG 1.4.11）\n     浅色 #8A8A85：paper 3.47 / surface 3.32 / sunken 3.04\n     深色 #6C6C74：paper 3.71 / surface 3.44 / sunken 3.12 */\n  --sy-border-control: light-dark(#8A8A85, #6C6C74);\n\n  /* 唯一彩色：编辑靛蓝 */\n  --sy-accent:        light-dark(#1B4DB1, #7EA8FF);     /* 7.66 / 8.21 */\n  --sy-accent-hover:  light-dark(#143B8C, #A4C0FF);\n  --sy-accent-soft:   light-dark(#EAF0FC, #16223B);\n  --sy-accent-border: light-dark(#C3D3F5, #2C3E63);\n\n  --sy-selection-bg:  light-dark(#D6E3FF, #26365C);\n  --sy-selection-ink: light-dark(#111111, #F5F5F3);\n\n  --sy-stripe:        light-dark(rgba(17,17,17,.025), rgba(245,245,243,.035));\n  --sy-stripe-strong: light-dark(rgba(17,17,17,.05), rgba(245,245,243,.06));\n\n  /* 代码高亮 token · 浅色（基于 --sy-sunken #F1F0ED） */\n  --sy-code-comment:  #6B6B66;   /* 4.62:1 */\n  --sy-code-keyword:  #9B2C7A;   /* 5.02:1 */\n  --sy-code-string:   #1E6E3C;   /* 4.83:1 */\n  --sy-code-number:   #135E9E;   /* 5.12:1 */\n  --sy-code-func:     #8A5200;   /* 5.07:1 */\n  --sy-code-tag:      #0E6636;   /* 6.31:1 */\n  --sy-code-attr:     #135E9E;\n  --sy-code-punct:    #636360;   /* 5.93:1 */\n  --sy-code-variable: #111111;\n  --sy-code-deleted:  #A12A1E;\n  --sy-code-inserted: #1E6E3C;\n}\n/* 代码高亮 token · 深色（基于 --sy-sunken #202023） */\n:root[data-theme=\"dark\"] {\n  --sy-code-comment: #9A9A96; --sy-code-keyword: #E79ACD; --sy-code-string: #8FD4A6;\n  --sy-code-number: #86C2FF; --sy-code-func: #E8C06A; --sy-code-tag: #7FE5A8;\n  --sy-code-attr: #86C2FF; --sy-code-punct: #B8B8B4; --sy-code-variable: #F5F5F3;\n  --sy-code-deleted: #F09A8C; --sy-code-inserted: #8FD4A6;\n}\n@media (prefers-color-scheme: dark) {\n  :root:not([data-theme=\"light\"]) {\n    --sy-code-comment: #9A9A96; --sy-code-keyword: #E79ACD; --sy-code-string: #8FD4A6;\n    --sy-code-number: #86C2FF; --sy-code-func: #E8C06A; --sy-code-tag: #7FE5A8;\n    --sy-code-attr: #86C2FF; --sy-code-punct: #B8B8B4; --sy-code-variable: #F5F5F3;\n    --sy-code-deleted: #F09A8C; --sy-code-inserted: #8FD4A6;\n  }\n}\n\n/* 语义提示框（Callout）· 6 种 */\n:root {\n  --sy-note-ink:    light-dark(#37506E, #A9C4E6); --sy-note-bg:     light-dark(#EDF1F6, #1A222D); --sy-note-border: light-dark(#CBD8E8, #2C3B4D);\n  --sy-info-ink:    light-dark(#1B4DB1, #93B8FF); --sy-info-bg:     light-dark(#EAF0FC, #151F35); --sy-info-border: light-dark(#C3D3F5, #2A3A5E);\n  --sy-tip-ink:     light-dark(#1C6650, #84D2B2); --sy-tip-bg:      light-dark(#E7F4EE, #12241C); --sy-tip-border:  light-dark(#BEDFD0, #244536);\n  --sy-success-ink: light-dark(#22632C, #92D69C); --sy-success-bg:  light-dark(#EAF4EB, #142415); --sy-success-border: light-dark(#C3DFC7, #28432A);\n  --sy-warning-ink: light-dark(#7A4B08, #E5B45E); --sy-warning-bg:  light-dark(#FBF2DF, #251D10); --sy-warning-border: light-dark(#EBD9AC, #45361C);\n  --sy-error-ink:   light-dark(#A12A1E, #F09A8C); --sy-error-bg:    light-dark(#FCEBE8, #271614); --sy-error-border: light-dark(#F0C9C1, #492723);\n}\n\n/* 2. 字体 —— 系统无衬线与等宽 */\n:root {\n  --sy-font-body: -apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\",\n                  \"Hiragino Sans GB\", \"Microsoft YaHei UI\", \"Microsoft YaHei\",\n                  \"Noto Sans CJK SC\", \"Source Han Sans SC\", \"Noto Sans SC\", system-ui, sans-serif;\n  --sy-font-mono: \"JetBrains Mono\", \"Cascadia Mono\", \"SFMono-Regular\", Menlo,\n                  Consolas, \"Liberation Mono\", \"Sarasa Mono SC\",\n                  \"Source Han Mono SC\", \"Noto Sans Mono CJK SC\", monospace;\n\n  --sy-fs-3xs: 0.6875rem; --sy-fs-2xs: 0.75rem;  --sy-fs-xs: 0.8125rem;\n  --sy-fs-sm:  0.9375rem; --sy-fs-md:  1.0625rem; --sy-fs-lg:  1.25rem;\n  --sy-fs-xl:  1.5rem;    --sy-fs-2xl: 1.875rem;  --sy-fs-3xl: 2.375rem;\n  --sy-fs-4xl: 3rem;      --sy-fs-5xl: 3.75rem;\n\n  --sy-lh-body: 1.78; --sy-lh-tight: 1.15; --sy-lh-heading: 1.25;\n  --sy-lh-code: 1.6;  --sy-lh-caption: 1.5;\n\n  --sy-w-regular: 400; --sy-w-medium: 500; --sy-w-semibold: 600; --sy-w-bold: 700;\n  --sy-track-label: 0.04em;\n}\n\n/* 3. 间距（4px 基准） */\n:root {\n  --sy-sp-1: 4px;  --sy-sp-2: 8px;  --sy-sp-3: 12px; --sy-sp-4: 16px;\n  --sy-sp-5: 20px; --sy-sp-6: 24px; --sy-sp-8: 32px; --sy-sp-10: 40px;\n  --sy-sp-12: 48px; --sy-sp-16: 64px; --sy-sp-20: 80px; --sy-sp-24: 96px;\n  --sy-para-gap: var(--sy-sp-5); --sy-block-gap: var(--sy-sp-8);\n}\n\n/* 4. 圆角 / 阴影 / 层级 —— 近乎直角，锐利编辑感 */\n:root {\n  --sy-r-xs: 2px; --sy-r-sm: 3px; --sy-r-md: 4px; --sy-r-lg: 6px; --sy-r-full: 999px;\n  --sy-shadow-1: 0 1px 2px light-dark(rgba(17,17,17,.07), rgba(0,0,0,.40));\n  --sy-shadow-2: 0 6px 24px light-dark(rgba(17,17,17,.12), rgba(0,0,0,.52));\n  --sy-shadow-3: 0 16px 48px light-dark(rgba(17,17,17,.16), rgba(0,0,0,.60));\n  --sy-z-base: 0; --sy-z-raised: 10; --sy-z-sticky: 100;\n  --sy-z-modal: 300; --sy-z-toast: 400; --sy-z-tooltip: 500;\n}\n\n/* 5. 布局 */\n:root {\n  --sy-content-w: 1120px;\n  --sy-gutter: var(--sy-sp-12);\n  --sy-header-h: 60px; --sy-header-h-sm: 52px;\n}\n\n:root[data-width=\"standard\"] { --sy-content-w: 720px; }\n:root[data-width=\"full\"] { --sy-content-w: 100%; }\n\n/* 6. 动效 */\n:root {\n  --sy-dur-fast: 120ms; --sy-dur-base: 200ms; --sy-dur-slow: 320ms;\n  --sy-ease: cubic-bezier(.2, .6, .3, 1);\n}\n\n/* 7. 基础样式 */\n*, *::before, *::after { box-sizing: border-box; }\nhtml {\n  -webkit-text-size-adjust: 100%; text-size-adjust: 100%; scroll-behavior: smooth;\n  scroll-padding-top: calc(var(--sy-header-h) + var(--sy-sp-6));\n}\nbody {\n  margin: 0; background: var(--sy-paper); color: var(--sy-ink);\n  font-family: var(--sy-font-body); font-size: var(--sy-fs-md);\n  line-height: var(--sy-lh-body); overflow-wrap: break-word;\n}\n::selection { background: var(--sy-selection-bg); color: var(--sy-selection-ink); }\n:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 3px; border-radius: var(--sy-r-xs); }\n.sy-code__body[tabindex], .sy-table-wrap[tabindex], .sy-math[tabindex] { scrollbar-width: thin; }\n.sy-skip {\n  position: absolute; left: -9999px; top: 0; z-index: var(--sy-z-tooltip);\n  padding: var(--sy-sp-2) var(--sy-sp-4); background: var(--sy-surface);\n  color: var(--sy-ink); border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-sm);\n}\n.sy-skip:focus { left: var(--sy-sp-4); top: var(--sy-sp-2); }\n\n/* 8. 文档排版 */\n/* 仅给正文中引用思源内置色板的样式提供浅色和深色回退值。 */\n.sy-doc {\n  margin: 0;\n  --b3-theme-primary: #3575f0;\n  --b3-theme-secondary: light-dark(#ff9200, #f3a92f);\n  --b3-theme-background: light-dark(#fff, #1e1e1e);\n  --b3-theme-surface-lighter: light-dark(#e0e0e0, rgba(230, 230, 230, .1));\n  --b3-theme-error: #d23f31;\n  --b3-theme-on-background: light-dark(#222, #dadada);\n  --b3-theme-on-surface: light-dark(#5f6368, #9aa0a6);\n  --b3-card-error-color: light-dark(#790600, rgb(243, 153, 147));\n  --b3-card-error-background: light-dark(#f5d1cf, #442724);\n  --b3-card-warning-color: light-dark(#8a4f00, rgb(255, 213, 153));\n  --b3-card-warning-background: light-dark(#ffe8c8, #554636);\n  --b3-card-info-color: light-dark(#005599, rgb(166, 213, 250));\n  --b3-card-info-background: light-dark(#d6eaf9, #28405c);\n  --b3-card-success-color: light-dark(#006b04, rgb(183, 223, 185));\n  --b3-card-success-background: light-dark(#d7eed8, #425347);\n  --b3-font-color1: var(--b3-card-error-color);\n  --b3-font-color2: var(--b3-card-warning-color);\n  --b3-font-color3: var(--b3-card-info-color);\n  --b3-font-color4: var(--b3-card-success-color);\n  --b3-font-color5: var(--b3-theme-on-surface);\n  --b3-font-color6: var(--b3-theme-primary);\n  --b3-font-color7: var(--b3-theme-secondary);\n  --b3-font-color8: var(--b3-theme-error);\n  --b3-font-color9: light-dark(#a40074, #f47c9c);\n  --b3-font-color10: light-dark(#007080, #4dd0e1);\n  --b3-font-color11: light-dark(#006e2a, #10df54);\n  --b3-font-color12: light-dark(#6b5a00, #ecd424);\n  --b3-font-color13: var(--b3-theme-background);\n  --b3-font-background1: var(--b3-card-error-background);\n  --b3-font-background2: var(--b3-card-warning-background);\n  --b3-font-background3: var(--b3-card-info-background);\n  --b3-font-background4: var(--b3-card-success-background);\n  --b3-font-background5: light-dark(#e2e3e4, #3a3f42);\n  --b3-font-background6: light-dark(#acd0fc, #031840);\n  --b3-font-background7: light-dark(#fddaab, #593905);\n  --b3-font-background8: light-dark(#ffb0a9, #3a0c09);\n  --b3-font-background9: light-dark(#fdbfff, #4d1b40);\n  --b3-font-background10: light-dark(#b1ffff, #1a5459);\n  --b3-font-background11: light-dark(#affad1, #305415);\n  --b3-font-background12: light-dark(#fff88f, #4a4712);\n  --b3-font-background13: var(--b3-theme-on-background);\n}\n.sy-doc > * + * { margin-top: var(--sy-para-gap); }\n\n/* 文档标题与元信息 */\n.sy-doc-head { margin-bottom: var(--sy-sp-6); }\n.sy-doc .sy-doc-head h1 { font-size: 1.875rem; margin: 0; }\n.sy-doc .sy-doc-head__meta {\n  display: flex; flex-wrap: wrap; align-items: center; gap: var(--sy-sp-2) var(--sy-sp-3);\n  margin: var(--sy-sp-2) 0 0; font-size: var(--sy-fs-xs); color: var(--sy-ink-muted);\n}\n\n.sy-doc h1, .sy-doc h2, .sy-doc h3, .sy-doc h4, .sy-doc h5, .sy-doc h6 {\n  font-weight: var(--sy-w-bold); line-height: 1.4;\n  margin: var(--sy-sp-6) 0 var(--sy-sp-2);\n  scroll-margin-top: calc(var(--sy-header-h) + var(--sy-sp-6));\n}\n.sy-doc h1 { font-size: 1.625rem; }\n.sy-doc h2 { font-size: 1.375rem; }\n.sy-doc h3 { font-size: 1.1875rem; }\n.sy-doc h4 { font-size: 1.125rem; }\n.sy-doc h5 { font-size: var(--sy-fs-md); }\n.sy-doc h6 { font-size: 1rem; color: var(--sy-ink-muted); }\n.sy-doc p { margin: 0 0 var(--sy-sp-3); }\n.sy-doc p.sy-para-indent { text-indent: 2em; }\n.sy-doc .sy-para-leading-space { white-space: break-spaces; }\n.sy-doc blockquote {\n  margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-3) var(--sy-sp-5);\n  border-left: 3px solid var(--sy-ink);\n  background: var(--sy-sunken);\n  color: var(--sy-ink-muted);\n}\n.sy-doc blockquote p { margin: 0; }\n.sy-doc blockquote p + p { margin-top: var(--sy-sp-2); }\n\n.sy-doc a {\n  color: var(--sy-accent); text-decoration: underline; text-decoration-thickness: 1px;\n  text-underline-offset: 3px;\n  text-decoration-color: color-mix(in srgb, var(--sy-accent) 40%, transparent);\n  transition: color var(--sy-dur-fast) var(--sy-ease), text-decoration-color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-doc a:hover { color: var(--sy-accent-hover); text-decoration-color: currentColor; }\n.sy-doc a[rel~=\"external\"]::after {\n  content: \"\\2197\"; display: inline-block; margin-left: 2px; font-size: .85em; vertical-align: 1px; opacity: .6;\n}\n.sy-doc ul, .sy-doc ol { margin: 0; padding-left: 1.7em; }\n.sy-doc li { margin: var(--sy-sp-1) 0; }\n.sy-doc li > ul, .sy-doc li > ol { margin-top: var(--sy-sp-1); }\n.sy-doc ul { list-style: disc; }\n.sy-doc ul ul { list-style: circle; }\n.sy-doc ol { list-style: decimal; }\n.sy-doc ul li::marker, .sy-doc ol li::marker { color: var(--sy-ink-subtle); }\n.sy-doc ol li::marker { font-variant-numeric: tabular-nums; }\n.sy-doc hr { border: 0; border-top: 1px solid var(--sy-border); margin: var(--sy-sp-12) 0; }\n/* 思源文字标记可在同一个 data-type 属性里叠加。 */\n.sy-doc strong,\n.sy-doc span[data-type~=\"strong\"],\n.sy-doc a[data-type~=\"strong\"] { font-weight: bold; }\n.sy-doc em,\n.sy-doc span[data-type~=\"em\"],\n.sy-doc a[data-type~=\"em\"] { font-style: italic; }\n.sy-doc span[data-type~=\"u\"],\n.sy-doc a[data-type~=\"u\"] { text-decoration-line: underline; }\n.sy-doc span[data-type~=\"s\"] { text-decoration-line: line-through; }\n.sy-doc span[data-type~=\"u\"][data-type~=\"s\"],\n.sy-doc a[data-type~=\"s\"] { text-decoration-line: underline line-through; }\n.sy-doc span[data-type~=\"sup\"],\n.sy-doc span[data-type~=\"sub\"] { font-size: 75%; line-height: 0; }\n.sy-doc span[data-type~=\"sup\"] { vertical-align: super; }\n.sy-doc span[data-type~=\"sub\"] { vertical-align: sub; }\n.sy-doc kbd,\n.sy-doc span[data-type~=\"kbd\"] {\n  font-family: var(--sy-font-mono); font-size: .85em; padding: .08em .28em;\n  background-color: var(--sy-sunken); border: 1px solid var(--sy-border); border-radius: var(--sy-r-xs);\n}\n.sy-doc mark,\n.sy-doc span[data-type~=\"mark\"],\n.sy-doc a[data-type~=\"mark\"] { background-color: light-dark(#fcd47e, #b29100); color: #202124; }\n.sy-doc img { max-width: 100%; height: auto; display: block; border-radius: var(--sy-r-sm); background: var(--sy-sunken); }\n.sy-doc figure { margin: var(--sy-block-gap) 0; }\n.sy-doc figcaption {\n  margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption);\n  color: var(--sy-ink-subtle); text-align: left; padding-left: var(--sy-sp-3); border-left: 2px solid var(--sy-accent);\n}\n.sy-doc :not(pre) > code,\n.sy-doc span[data-type~=\"code\"] {\n  font-family: var(--sy-font-mono); font-size: .87em; padding: .12em .34em;\n  border-radius: var(--sy-r-xs); border: 1px solid var(--sy-border);\n}\n.sy-doc :not(pre) > code:not([data-type~=\"mark\"]),\n.sy-doc span[data-type~=\"code\"]:not([data-type~=\"mark\"]) { background-color: var(--sy-sunken); }\n\n/* 沿用加密文件夹的路径与卡片；静态页只提供这些控件用到的主题值。 */\n.sy-folder-share {\n  --b3-theme-primary: #3575f0;\n  --b3-theme-background: light-dark(#fff, #1e1e1e);\n  --b3-theme-surface: light-dark(#f6f6f6, #2c2c2c);\n  --b3-theme-on-background: light-dark(#222, #dadada);\n  --b3-theme-on-surface: light-dark(#5f6368, #9aa0a6);\n  --b3-theme-on-surface-light: light-dark(#73777a, #bababa);\n  --b3-border-color: light-dark(#e0e0e0, #484848);\n  --b3-border-radius: 6px;\n  --b3-border-radius-b: 8px;\n  --b3-list-hover: light-dark(rgba(0, 0, 0, .075), rgba(255, 255, 255, .1));\n  background-color: var(--b3-theme-background);\n  color: var(--b3-theme-on-background);\n}\n.sy-layout.sy-layout--folder { padding-top: var(--sy-sp-2); }\n.sy-doc-head--folder { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }\n.sy-folder-panel { scroll-margin-top: calc(var(--sy-header-h) + var(--sy-sp-4)); }\n.sy-folder-panel[hidden] { display: none; }\n.sy-folder-panel:not([hidden]) ~ .sy-folder-panel:not([hidden]) { margin-top: var(--sy-sp-6); }\n.encrypted-folders__header {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  min-height: 42px;\n  padding-inline: 8px;\n  border-block-end: 1px solid var(--b3-border-color);\n  font-size: 14px;\n}\n.sy-doc .protyle-breadcrumb__item {\n  display: inline-flex;\n  align-items: center;\n  min-width: 0;\n  max-width: 100%;\n  padding: 0 4px;\n  line-height: 24px;\n  min-height: 24px;\n  border-radius: var(--b3-border-radius);\n  margin: 3px 0;\n  color: var(--b3-theme-on-surface);\n  text-decoration: none;\n}\n.sy-doc a.protyle-breadcrumb__item:hover,\n.sy-doc .protyle-breadcrumb__item--active {\n  color: var(--b3-theme-on-background);\n  background-color: var(--b3-list-hover);\n}\n.protyle-breadcrumb__item svg { height: 16px; width: 16px; flex-shrink: 0; }\n.protyle-breadcrumb__text--ellipsis { max-width: 112px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }\n.protyle-breadcrumb__text:not(:first-child) { margin-inline-start: 4px; }\n.protyle-breadcrumb__arrow { height: 14px; width: 14px; margin: 0 2px; flex-shrink: 0; color: var(--b3-theme-on-surface-light); }\n.encrypted-folders__separator { display: inline-flex; }\n.encrypted-folders__separator svg { width: 100%; height: 100%; }\n.encrypted-folders__tile:focus-visible,\n.encrypted-folders__header :focus-visible { outline: 2px solid var(--b3-theme-primary); outline-offset: 2px; }\n@media (pointer: coarse) {\n  .sy-doc a.protyle-breadcrumb__item { min-height: 44px; }\n}\n\n.encrypted-folders__content {\n  padding: clamp(12px, 2vw, 24px);\n}\n\n\n.sy-doc .encrypted-folders__grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(min(100%, 10em), 1fr));\n  gap: 12px;\n  padding: 0;\n  margin: 0;\n  list-style: none;\n}\n\n.sy-doc .encrypted-folders__card {\n  margin: 0;\n  position: relative;\n  display: flex;\n  min-width: 0;\n}\n\n.sy-doc .encrypted-folders__tile.b3-list-item {\n  text-decoration: none;\n  display: flex;\n  flex: 1;\n  flex-direction: column;\n  justify-content: flex-start;\n  align-items: flex-start;\n  min-width: 0;\n  min-height: 104px;\n  margin: 0;\n  padding: 0;\n  overflow: hidden;\n  border: 1px solid var(--b3-border-color, GrayText);\n  border-radius: var(--b3-border-radius-b, 8px);\n  background-color: var(--b3-theme-surface, Canvas);\n  color: var(--b3-theme-on-background, CanvasText);\n  font: inherit;\n}\n\n.sy-doc .encrypted-folders__tile.b3-list-item:hover {\n  background-color: var(--b3-list-hover);\n}\n\n\n.encrypted-folders__cover {\n  width: 100%;\n  height: clamp(44px, 4em, 72px);\n  background-color: var(--b3-theme-background);\n}\n\n.encrypted-folders__card-body {\n  box-sizing: border-box;\n  display: flex;\n  flex: 1;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 8px;\n  width: 100%;\n  min-width: 0;\n  padding: 12px;\n}\n\n.encrypted-folders__card-icon {\n  display: inline-grid;\n  place-items: center;\n  width: 24px;\n  height: 24px;\n  font-size: 20px;\n  line-height: 1;\n  color: var(--b3-theme-on-surface, GrayText);\n}\n\n.encrypted-folders__card-icon svg {\n  width: 100%;\n  height: 100%;\n}\n\n.encrypted-folders__name,\n.encrypted-folders__tag-text {\n  display: block;\n  min-width: 0;\n  max-width: 100%;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.encrypted-folders__name {\n  width: 100%;\n  line-height: 1.4;\n}\n\n.encrypted-folders__footer {\n  box-sizing: border-box;\n  width: 100%;\n  margin-block-start: auto;\n}\n\n.encrypted-folders__tags {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n  min-width: 0;\n}\n\n.encrypted-folders__tag {\n  min-width: 0;\n  max-width: 100%;\n}\n\n.encrypted-folders__kind {\n  color: var(--b3-theme-on-surface, GrayText);\n  font-size: .85em;\n  line-height: 1.3;\n}\n\n\n.encrypted-folders__empty {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 10px;\n  color: var(--b3-theme-on-surface);\n  margin-block: clamp(16px, 4vw, 48px);\n}\n\n.encrypted-folders__empty svg {\n  width: 28px;\n  height: 28px;\n}\n\n\n.encrypted-folders__grid { font-size: 14px; line-height: 1.4; }\n.encrypted-folders__tag {\n  padding: 0 6px; border-radius: var(--b3-border-radius); font-size: 12px; line-height: 18px;\n  color: var(--b3-theme-on-background); background-color: var(--b3-list-hover);\n}\n.encrypted-folders__grid + .sy-folder-body { margin-top: var(--sy-sp-5); }\n.sy-doc .sy-folder-body > h2:first-child { margin-top: 0; }\n\n/* 9.1 引用块：粗竖线 + 大引号 */\n.sy-quote {\n  position: relative; margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-2) 0 var(--sy-sp-2) var(--sy-sp-6);\n  border-left: 4px solid var(--sy-ink); color: var(--sy-ink-muted);\n}\n.sy-quote::before {\n  content: \"\\201C\"; position: absolute; left: var(--sy-sp-3); top: -6px;\n  font-family: var(--sy-font-body); font-size: 2.4em; line-height: 1; color: var(--sy-border-strong);\n}\n.sy-quote > *:first-child { margin-top: 0; }\n.sy-quote > *:last-child  { margin-bottom: 0; }\n.sy-quote cite, .sy-quote .sy-quote__src {\n  display: block; margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs);\n  font-style: normal; letter-spacing: var(--sy-track-label); color: var(--sy-ink-subtle);\n}\n\n/* 9.2 提示框 Callout */\n.sy-callout {\n  --_ink: var(--sy-ink); --_bg: var(--sy-sunken); --_bd: var(--sy-border);\n  display: flex; gap: var(--sy-sp-3); margin: var(--sy-block-gap) 0;\n  padding: var(--sy-sp-4) var(--sy-sp-5);\n  border: 1px solid var(--_bd); border-left-width: 4px; border-radius: var(--sy-r-md);\n  background: var(--_bg); color: var(--sy-ink); font-size: var(--sy-fs-sm); line-height: 1.72;\n}\n.sy-callout__icon { flex: 0 0 auto; width: 18px; height: 18px; margin-top: 3px; color: var(--_ink); }\n.sy-callout__img  { flex: 0 0 auto; max-width: 40px; height: auto; }\n.sy-callout__body, .sy-callout__content { min-width: 0; flex: 1 1 auto; }\n.sy-callout__body > *, .sy-callout__content > * { margin: 0; }\n.sy-callout__body > * + *, .sy-callout__content > * + * { margin-top: var(--sy-sp-2); }\n.sy-callout__title {\n  font-weight: var(--sy-w-bold); color: var(--_ink);\n  letter-spacing: var(--sy-track-label); margin-bottom: var(--sy-sp-1) !important;\n}\n.sy-callout--note    { --_ink: var(--sy-note-ink);    --_bg: var(--sy-note-bg);    --_bd: var(--sy-note-border); }\n.sy-callout--info    { --_ink: var(--sy-info-ink);    --_bg: var(--sy-info-bg);    --_bd: var(--sy-info-border); }\n.sy-callout--tip     { --_ink: var(--sy-tip-ink);     --_bg: var(--sy-tip-bg);     --_bd: var(--sy-tip-border); }\n.sy-callout--success { --_ink: var(--sy-success-ink); --_bg: var(--sy-success-bg); --_bd: var(--sy-success-border); }\n.sy-callout--warning { --_ink: var(--sy-warning-ink); --_bg: var(--sy-warning-bg); --_bd: var(--sy-warning-border); }\n.sy-callout--error   { --_ink: var(--sy-error-ink);   --_bg: var(--sy-error-bg);   --_bd: var(--sy-error-border); }\n\n/* 9.3 代码块 */\n.sy-code {\n  margin: var(--sy-block-gap) 0; border: 1px solid var(--sy-border);\n  border-radius: var(--sy-r-md); background: var(--sy-sunken); overflow: hidden;\n}\n.sy-code__head {\n  display: flex; align-items: center; justify-content: space-between; gap: var(--sy-sp-3);\n  padding: var(--sy-sp-2) var(--sy-sp-2) var(--sy-sp-2) var(--sy-sp-4);\n  border-bottom: 1px solid var(--sy-border);\n  background: color-mix(in srgb, var(--sy-sunken) 65%, var(--sy-paper));\n}\n.sy-code__lang {\n  font-family: var(--sy-font-mono); font-size: var(--sy-fs-3xs);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase; color: var(--sy-ink-subtle);\n}\n.sy-code__tools { display: flex; gap: var(--sy-sp-1); }\n.sy-code__btn {\n  display: inline-flex; align-items: center; justify-content: center;\n  min-width: 28px; min-height: 28px; padding: 0 var(--sy-sp-2);\n  font: inherit; font-size: var(--sy-fs-3xs); color: var(--sy-ink-subtle);\n  background: transparent; border: 1px solid transparent; border-radius: var(--sy-r-xs); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease), color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-code__btn:hover { background: var(--sy-accent-soft); color: var(--sy-accent); }\n.sy-code__btn[data-state=\"done\"] { color: var(--sy-success-ink); }\n.sy-code__btn svg { width: 13px; height: 13px; }\n.sy-code__body {\n  margin: 0; padding: var(--sy-sp-4); overflow-x: auto; overscroll-behavior-x: contain;\n  font-family: var(--sy-font-mono); font-size: var(--sy-fs-xs);\n  line-height: var(--sy-lh-code); tab-size: 2; color: var(--sy-ink);\n}\n.sy-code__body code { font: inherit; background: none; border: 0; padding: 0; }\n.sy-code--wrap .sy-code__body { white-space: pre-wrap; overflow-wrap: anywhere; }\n.sy-code--numbered .sy-code__body code { counter-reset: sy-ln; }\n.sy-code--numbered .sy-code__body .sy-code__line { display: block; counter-increment: sy-ln; }\n.sy-code--numbered .sy-code__body .sy-code__line::before {\n  content: counter(sy-ln); display: inline-block; width: 2.2em; margin-right: 1em;\n  text-align: right; color: var(--sy-ink-subtle); opacity: .6; user-select: none;\n}\n.hljs-comment, .hljs-quote { color: var(--sy-code-comment); font-style: normal; }\n.hljs-keyword, .hljs-selector-tag, .hljs-literal { color: var(--sy-code-keyword); }\n.hljs-string, .hljs-regexp, .hljs-addition { color: var(--sy-code-string); }\n.hljs-number, .hljs-symbol { color: var(--sy-code-number); }\n.hljs-title, .hljs-title.function_, .hljs-section { color: var(--sy-code-func); }\n.hljs-tag, .hljs-name { color: var(--sy-code-tag); }\n.hljs-attr, .hljs-attribute { color: var(--sy-code-attr); }\n.hljs-punctuation, .hljs-operator { color: var(--sy-code-punct); }\n.hljs-variable, .hljs-params { color: var(--sy-code-variable); }\n.hljs-deletion { color: var(--sy-code-deleted); }\n\n/* 9.4 表格 */\n.sy-table-wrap {\n  margin: var(--sy-block-gap) 0; overflow-x: auto; overscroll-behavior-x: contain;\n  border: 1px solid var(--sy-border); border-radius: var(--sy-r-md); background: var(--sy-surface);\n}\n.sy-doc table, .sy-table-wrap table { width: 100%; border-collapse: collapse; font-size: var(--sy-fs-xs); line-height: 1.6; }\n.sy-doc th, .sy-doc td, .sy-table-wrap th, .sy-table-wrap td {\n  padding: var(--sy-sp-2) var(--sy-sp-3); text-align: left;\n  border-bottom: 1px solid var(--sy-border); vertical-align: top;\n}\n.sy-doc thead th, .sy-table-wrap thead th {\n  background: var(--sy-sunken); font-weight: var(--sy-w-bold); font-size: var(--sy-fs-3xs);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase;\n  color: var(--sy-ink-muted); white-space: nowrap; border-bottom: 2px solid var(--sy-ink);\n}\n.sy-doc tbody tr:nth-child(even), .sy-table-wrap tbody tr:nth-child(even) { background: var(--sy-stripe); }\n.sy-doc tbody tr:hover, .sy-table-wrap tbody tr:hover { background: var(--sy-stripe-strong); }\n.sy-doc tbody tr:last-child td, .sy-table-wrap tbody tr:last-child td { border-bottom: 0; }\n.sy-doc td[data-numeric=\"true\"], .sy-doc th[data-numeric=\"true\"],\n.sy-table-wrap td[data-numeric=\"true\"], .sy-table-wrap th[data-numeric=\"true\"] {\n  text-align: right; font-variant-numeric: tabular-nums;\n}\n\n/* 9.5 图片 / 兜底 */\n.sy-figure { margin: var(--sy-block-gap) 0; }\n.sy-figure img {\n  width: 100%; border: 1px solid var(--sy-border); border-radius: var(--sy-r-sm);\n  background: var(--sy-sunken); box-shadow: var(--sy-shadow-1);\n}\n.sy-image-row { display: flex; flex-wrap: wrap; gap: var(--sy-sp-2); align-items: flex-start; margin: var(--sy-block-gap) 0; }\n.sy-image-row img { flex: 1 1 8rem; min-width: 0; width: 0; }\n.sy-image-columns { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--sy-sp-2); margin: var(--sy-block-gap) 0; }\n.sy-image-columns > * { flex: 1 1 8rem; min-width: 0; margin: 0; }\nimg[data-ss-image] { cursor: zoom-in; }\nimg[data-ss-image]:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 3px; }\n.sy-image-preview:not([open]) { display: none; }\n.sy-image-preview[open] { position: fixed; inset: 0; display: grid; grid-template-rows: minmax(0,1fr) auto; justify-items: center;\n  width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0 0 env(safe-area-inset-bottom);\n  border: 0; overflow: hidden; background: transparent; color: #fff; }\n.sy-image-preview::backdrop { background: rgb(0 0 0 / .88); }\n.sy-image-preview .sy-image-preview__viewport { display: grid; place-items: center; width: 100%; height: 100%;\n  overflow: clip; touch-action: none; user-select: none; cursor: zoom-out; }\n.sy-image-preview .sy-image-preview__viewport.can-pan { cursor: grab; }\n.sy-image-preview .sy-image-preview__viewport.is-dragging { cursor: grabbing; }\n.sy-image-preview .sy-image-preview__viewport img { display: block; max-width: none; max-height: none;\n  object-fit: contain; grid-area: 1 / 1; justify-self: center; align-self: center; }\n.sy-image-preview .sy-image-preview__tools { display: flex; flex-wrap: wrap; justify-content: center; gap: 3px;\n  max-width: calc(100% - 12px); margin: 8px 0 16px; padding: 4px; border: 1px solid #666; border-radius: 9px; background: #222; }\n.sy-image-preview .sy-image-preview__tools button { box-sizing: border-box; min-width: 42px; min-height: 44px; padding: 0 6px;\n  border: 0; border-radius: 5px; background: transparent; color: #fff; font: 18px/1 system-ui,sans-serif; cursor: pointer; }\n.sy-image-preview .sy-image-preview__tools button:first-child + button { min-width: 57px; font-size: 14px; }\n.sy-image-preview .sy-image-preview__tools button:hover,.sy-image-preview .sy-image-preview__tools button:focus-visible { background: #454545; outline-color: #fff; }\n@media print { .sy-image-preview[open] { display: none; } }\n.sy-figure--plain img { border: 0; box-shadow: none; }\n.sy-figure__cap {\n  margin-top: var(--sy-sp-2); font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption);\n  color: var(--sy-ink-subtle); text-align: left; padding-left: var(--sy-sp-3); border-left: 2px solid var(--sy-accent);\n}\n.sy-img-fallback {\n  display: flex; flex-direction: column; align-items: center; justify-content: center;\n  gap: var(--sy-sp-2); min-height: 140px; padding: var(--sy-sp-6);\n  border: 1px dashed var(--sy-border-control); border-radius: var(--sy-r-md);\n  background: var(--sy-sunken); color: var(--sy-ink-subtle); font-size: var(--sy-fs-xs); text-align: center;\n}\n.sy-img-fallback svg { width: 28px; height: 28px; opacity: .55; }\n.sy-img-fallback__name { color: var(--sy-ink-muted); word-break: break-all; }\n\n/* 9.6 公式 */\n.sy-math {\n  margin: var(--sy-block-gap) 0; padding: var(--sy-sp-5) var(--sy-sp-4);\n  overflow-x: auto; overscroll-behavior-x: contain; text-align: center;\n  background: var(--sy-sunken); border: 1px solid var(--sy-border);\n  border-left: 4px solid var(--sy-accent); border-radius: var(--sy-r-md); font-size: var(--sy-fs-md);\n}\n.sy-math--inline { display: inline-block; margin: 0; padding: 0 .35em; border: 0; background: none; text-align: left; }\n.sy-math .katex-display { margin: 0; }\n.sy-math .katex { font-size: 1.05em; }\n\n/* 9.7 徽章 */\n.sy-badge {\n  display: inline-flex; align-items: center; gap: 4px; height: 22px;\n  padding: 0 var(--sy-sp-2); font-size: var(--sy-fs-3xs); font-weight: var(--sy-w-bold);\n  line-height: 1; letter-spacing: var(--sy-track-label); text-transform: uppercase;\n  color: var(--sy-accent); background: var(--sy-accent-soft);\n  border: 1px solid var(--sy-accent-border); border-radius: var(--sy-r-full); white-space: nowrap;\n}\n.sy-badge--muted { color: var(--sy-ink-muted); background: var(--sy-sunken); border-color: var(--sy-border); }\n\n/* 9.8 内核结构适配后的组件：脚注 / 任务 / 块 */\n.sy-doc__block { margin: 0; }\n.sy-task { display: flex; align-items: flex-start; gap: var(--sy-sp-2); }\n.sy-task__box {\n  flex: 0 0 auto; width: 16px; height: 16px; margin-top: 4px;\n  display: inline-flex; align-items: center; justify-content: center;\n  border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-xs);\n  background: var(--sy-paper); color: transparent; font-size: 11px; line-height: 1;\n}\n.sy-task__box--checked { background: var(--sy-accent); border-color: var(--sy-accent); color: var(--sy-ink-invert); }\n.sy-task__box--checked::after { content: \"\\2713\"; }\n.sy-task:has(.sy-task__box--checked) > *:not(.sy-task__box) { color: var(--sy-ink-subtle); }\n.sy-footnotes {\n  margin-top: var(--sy-sp-16); padding-top: var(--sy-sp-4);\n  border-top: 1px solid var(--sy-border); font-size: var(--sy-fs-xs); color: var(--sy-ink-muted);\n}\n.sy-footnotes__hr { border: 0; border-top: 2px solid var(--sy-ink); margin: 0 0 var(--sy-sp-4); width: 48px; }\n.sy-footnotes__list { margin: 0; padding-left: 1.6em; }\n.sy-footnotes__list li { margin: var(--sy-sp-1) 0; }\n.sy-footnotes__ref {\n  font-size: .72em; vertical-align: super; color: var(--sy-accent); text-decoration: none; padding: 0 1px;\n}\n.sy-footnotes__ref:hover { text-decoration: underline; }\n\n/* 10. 页眉 / 布局 / 目录 / 页脚 */\n.sy-header {\n  position: sticky; top: 0; z-index: var(--sy-z-sticky); height: var(--sy-header-h);\n  display: flex; align-items: center;\n  background: color-mix(in srgb, var(--sy-paper) 88%, transparent);\n  backdrop-filter: saturate(160%) blur(12px); -webkit-backdrop-filter: saturate(160%) blur(12px);\n  border-bottom: 1px solid transparent;\n  transition: border-color var(--sy-dur-base) var(--sy-ease);\n}\n.sy-header[data-scrolled=\"true\"] { border-bottom-color: var(--sy-border); }\n.sy-header__inner {\n  width: 100%; max-width: calc(var(--sy-content-w) + 2 * var(--sy-gutter)); margin: 0 auto;\n  padding: 0 var(--sy-gutter); display: flex; align-items: center; gap: var(--sy-sp-4);\n}\n.sy-header__actions { display: flex; align-items: center; gap: var(--sy-sp-1); margin-left: auto; }\n.sy-iconbtn {\n  display: inline-flex; align-items: center; justify-content: center;\n  width: 36px; height: 36px; padding: 0; color: var(--sy-ink-muted);\n  background: transparent; border: 1px solid transparent; border-radius: var(--sy-r-sm); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease), color var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-iconbtn:hover { background: var(--sy-accent-soft); color: var(--sy-accent); }\n.sy-iconbtn svg { width: 17px; height: 17px; }\n\n.sy-widthbtn { width: auto; gap: var(--sy-sp-1); padding-inline: var(--sy-sp-2); font: inherit; font-size: var(--sy-fs-2xs); }\n.sy-layout {\n  max-width: calc(var(--sy-content-w) + 2 * var(--sy-gutter)); margin: 0 auto;\n  padding: var(--sy-sp-8) var(--sy-gutter) var(--sy-sp-24);\n}\n.sy-main { min-width: 0; }\n\n.sy-footer {\n  margin: var(--sy-sp-16) auto 0;\n  padding-top: var(--sy-sp-6);\n  font-size: var(--sy-fs-2xs); line-height: var(--sy-lh-caption); color: var(--sy-ink-subtle);\n}\n.sy-footer__row { display: flex; flex-wrap: wrap; gap: var(--sy-sp-2) var(--sy-sp-4); }\n.sy-footer__meta { display: flex; flex-wrap: wrap; gap: var(--sy-sp-1) var(--sy-sp-3); }\n.sy-footer__sep { opacity: .5; }\n\n/* 11. 访问密码遮罩 */\n.sy-gate {\n  position: fixed; inset: 0; z-index: var(--sy-z-modal);\n  display: flex; align-items: center; justify-content: center;\n  padding: var(--sy-sp-6); background: var(--sy-paper);\n}\n.sy-gate[hidden] { display: none; }\n.sy-gate__card {\n  width: min(440px, 100%); padding: var(--sy-sp-10) var(--sy-sp-8);\n  background: var(--sy-surface); border: 1px solid var(--sy-border-control);\n  border-top: 4px solid var(--sy-ink); box-shadow: var(--sy-shadow-3);\n}\n.sy-gate__kicker {\n  margin: 0 0 var(--sy-sp-3); font-size: var(--sy-fs-3xs); font-weight: var(--sy-w-bold);\n  letter-spacing: var(--sy-track-label); text-transform: uppercase; color: var(--sy-accent);\n}\n.sy-gate__title {\n  margin: 0 0 var(--sy-sp-3); font-weight: var(--sy-w-bold);\n  font-size: 1.5rem; line-height: 1.4;\n  color: var(--sy-ink);\n}\n.sy-gate__desc { margin: 0 0 var(--sy-sp-8); font-size: var(--sy-fs-sm); line-height: 1.7; color: var(--sy-ink-muted); }\n.sy-gate__fields { display: flex; gap: var(--sy-sp-2); margin: 0 0 var(--sy-sp-4); }\n.sy-gate__input {\n  flex: 1 1 0; min-width: 0; width: 100%; min-height: 44px; padding: 0 var(--sy-sp-3);\n  font: inherit;\n  color: var(--sy-ink); background: var(--sy-paper);\n  border: 1px solid var(--sy-border-control); border-bottom: 2px solid var(--sy-ink);\n  border-radius: var(--sy-r-sm);\n}\n.sy-gate__toggle {\n  min-height: 44px; padding: 0 var(--sy-sp-3); background: var(--sy-surface); color: var(--sy-ink);\n  border: 1px solid var(--sy-border-control); border-radius: var(--sy-r-sm); font: inherit; cursor: pointer;\n}\n.sy-gate__toggle:hover { color: var(--sy-accent); border-color: var(--sy-accent); }\n.sy-gate__input::-ms-reveal { display: none; }\n.sy-gate__input:focus-visible { outline: 2px solid var(--sy-accent); outline-offset: 2px; }\n.sy-gate__error {\n  display: none; margin: 0 0 var(--sy-sp-4); font-size: var(--sy-fs-xs);\n  color: var(--sy-error-ink); min-height: 1.2em;\n}\n.sy-gate__error[data-show=\"true\"] { display: block; }\n.sy-gate__submit {\n  display: block; width: 100%; min-height: 44px; padding: var(--sy-sp-3) var(--sy-sp-6);\n  font: inherit; font-size: var(--sy-fs-sm); font-weight: var(--sy-w-bold);\n  letter-spacing: var(--sy-track-label); color: var(--sy-ink-invert);\n  background: var(--sy-accent); border: 1px solid var(--sy-accent);\n  border-radius: var(--sy-r-sm); cursor: pointer;\n  transition: background var(--sy-dur-fast) var(--sy-ease);\n}\n.sy-gate__submit:hover { background: var(--sy-accent-hover); }\n.sy-gate__notice {\n  margin: var(--sy-sp-5) 0 0; padding-top: var(--sy-sp-4);\n  border-top: 1px solid var(--sy-border); font-size: var(--sy-fs-2xs);\n  line-height: 1.6; color: var(--sy-ink-subtle);\n}\n\n/* 12. 链接失效页 .sy-expired */\n.sy-expired {\n  min-height: 70vh; display: flex; align-items: center; justify-content: center;\n  padding: var(--sy-sp-16) var(--sy-gutter); text-align: center;\n}\n.sy-expired__inner { max-width: 560px; }\n.sy-expired__code {\n  margin: 0 0 var(--sy-sp-4); font-family: var(--sy-font-mono);\n  font-size: var(--sy-fs-5xl); font-weight: var(--sy-w-bold);\n  line-height: 1; color: var(--sy-accent);\n}\n.sy-expired__title {\n  margin: 0 0 var(--sy-sp-4); padding-top: var(--sy-sp-5);\n  border-top: 2px solid var(--sy-ink); font-family: var(--sy-font-body);\n  font-size: var(--sy-fs-3xl); line-height: var(--sy-lh-tight); color: var(--sy-ink);\n}\n.sy-expired__desc { margin: 0 0 var(--sy-sp-6); font-size: var(--sy-fs-sm); line-height: 1.75; color: var(--sy-ink-muted); }\n.sy-expired__contact {\n  margin: 0; padding: var(--sy-sp-4); background: var(--sy-sunken);\n  border-left: 4px solid var(--sy-accent); font-size: var(--sy-fs-xs);\n  line-height: 1.7; color: var(--sy-ink-muted); text-align: left; overflow-wrap: anywhere;\n}\n.sy-expired__notice { margin: var(--sy-sp-6) 0 0; font-size: var(--sy-fs-2xs); color: var(--sy-ink-subtle); line-height: 1.6; }\n\n/* 13. 响应式 · 六断点 */\n@media (min-width: 1440px) {\n  :root { --sy-gutter: var(--sy-sp-16); }\n}\n@media (max-width: 1439px) {\n  :root { --sy-gutter: var(--sy-sp-8); }\n}\n@media (max-width: 1023px) {\n  :root { --sy-gutter: var(--sy-sp-6); --sy-header-h: var(--sy-header-h-sm); }\n  .sy-layout { padding-top: var(--sy-sp-6); }\n  .sy-code__body { padding: var(--sy-sp-3); }\n}\n@media (max-width: 767px) {\n  :root { --sy-gutter: var(--sy-sp-5); }\n  body { font-size: 1rem; line-height: 1.72; }\n  .sy-doc .sy-doc-head h1 { font-size: 1.5rem; }\n  .sy-doc h1 { font-size: 1.375rem; }\n  .sy-doc h2 { font-size: 1.25rem; }\n  .sy-doc h3 { font-size: 1.125rem; }\n  .sy-layout { padding-bottom: var(--sy-sp-16); }\n  .sy-doc figure, .sy-doc .sy-code, .sy-doc .sy-table-wrap, .sy-doc .sy-math {\n    margin-left: calc(var(--sy-gutter) * -1); margin-right: calc(var(--sy-gutter) * -1);\n  }\n  .sy-doc .sy-code, .sy-doc .sy-math { border-radius: 0; border-left: 0; border-right: 0; }\n  .sy-code__body { font-size: var(--sy-fs-3xs); }\n  .sy-callout { padding: var(--sy-sp-3); }\n  .sy-footer { margin-top: var(--sy-sp-12); }\n  .sy-gate__card { padding: var(--sy-sp-8) var(--sy-sp-6); }\n  .sy-gate__title { font-size: 1.25rem; }\n  .sy-expired__code { font-size: var(--sy-fs-4xl); }\n  .sy-expired__title { font-size: var(--sy-fs-2xl); }\n}\n@media (max-width: 479px) {\n  :root { --sy-gutter: var(--sy-sp-4); }\n}\n@media (pointer: coarse) {\n  .sy-code__btn { min-width: 44px; min-height: 44px; }\n  .sy-iconbtn { width: 44px; height: 44px; }\n  .sy-widthbtn { width: auto; min-width: 44px; }\n  .sy-footnotes__ref { padding: 8px 4px; margin: -8px -4px; }\n}\n\n/* 14. 打印 / 另存 PDF */\n@media print {\n  @page { margin: 18mm 16mm; }\n  :root, :root[data-theme=\"dark\"] {\n    color-scheme: light;\n    --sy-paper: #FFFFFF; --sy-surface: #FFFFFF; --sy-sunken: #F6F6F4;\n    --sy-ink: #111111; --sy-ink-muted: #44443F; --sy-ink-subtle: #5F5F59;\n    --sy-border: #D8D7D2; --sy-border-control: #8A8A85; --sy-accent: #1B4DB1;\n    --sy-accent-soft: #EAF0FC;\n    --sy-code-comment: #6B6B66; --sy-code-keyword: #9B2C7A; --sy-code-string: #1E6E3C;\n    --sy-code-number: #135E9E; --sy-code-func: #8A5200; --sy-code-tag: #0E6636;\n    --sy-code-attr: #135E9E; --sy-code-punct: #4A4A45; --sy-code-variable: #111111;\n  }\n  html, body { background: #fff !important; color: #111; }\n  body { font-size: 10.5pt; line-height: 1.7; }\n  .sy-header, .sy-code__tools,\n  .sy-header__actions, .sy-skip, .sy-no-print, .sy-gate, .sy-expired { display: none !important; }\n  .sy-layout { display: block; max-width: none; padding: 0; }\n  .sy-main, .sy-footer { max-width: none; margin: 0; }\n  .sy-code, .sy-figure, .sy-table-wrap, .sy-callout, .sy-math, .sy-footnotes {\n    break-inside: avoid; page-break-inside: avoid;\n  }\n  .sy-code--long { break-inside: auto; page-break-inside: auto; }\n  .sy-code--long .sy-code__body { overflow: visible; white-space: pre-wrap; }\n  .sy-doc h1, .sy-doc h2, .sy-doc h3, .sy-doc h4 { break-after: avoid; page-break-after: avoid; }\n  .sy-doc img { max-width: 100% !important; break-inside: avoid; }\n  .sy-doc thead { display: table-header-group; }\n  .sy-doc tr { break-inside: avoid; }\n  .sy-doc hr { margin: 12pt 0; }\n  .sy-print-url a[href^=\"http\"]::after { content: \" (\" attr(href) \")\"; font-size: 9pt; color: #5F5F59; }\n}\n\n/* 15. 动效克制 + reduced-motion */\n.sy-lazy { opacity: 0; transition: opacity var(--sy-dur-base) var(--sy-ease); }\n.sy-lazy[data-loaded=\"true\"] { opacity: 1; }\n@media (prefers-reduced-motion: reduce) {\n  html { scroll-behavior: auto; }\n  *, *::before, *::after {\n    animation-duration: .01ms !important; animation-iteration-count: 1 !important;\n    transition-duration: .01ms !important;\n  }\n}\n\n</style>\n{{HEAD_RESOURCES}}\n</head>\n<body>\n\n<a class=\"sy-skip\" href=\"#sy-main\">跳到正文</a>\n\n<!-- ========== 页眉 ========== -->\n<header class=\"sy-header\" data-scrolled=\"false\">\n  <div class=\"sy-header__inner\">\n    <div class=\"sy-header__actions\">\n      <button class=\"sy-iconbtn sy-widthbtn\" type=\"button\" data-action=\"cycle-width\" aria-controls=\"sy-main\"\n              title=\"正文宽度：宽屏\" aria-label=\"正文宽度：宽屏，点击切换\">\n        <svg viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">\n          <path d=\"m4.5 4.5-3 3.5 3 3.5m7-7 3 3.5-3 3.5M2 8h12\"/>\n        </svg>\n        <span data-width-label aria-live=\"polite\">宽屏</span>\n      </button>\n      <!-- 主题切换：跟随系统 → 浅 → 深 循环 -->\n      <button class=\"sy-iconbtn\" type=\"button\" data-action=\"toggle-theme\" title=\"切换主题\" aria-label=\"切换主题\">\n        <svg data-icon=\"theme\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">\n          <circle cx=\"8\" cy=\"8\" r=\"3.2\"/>\n          <path d=\"M8 1v1.6M8 13.4V15M15 8h-1.6M2.6 8H1M12.9 3.1l-1.1 1.1M4.2 11.8l-1.1 1.1M12.9 12.9l-1.1-1.1M4.2 4.2L3.1 3.1\"/>\n        </svg>\n      </button>\n\n      <!-- 复制本页链接 -->\n      <button class=\"sy-iconbtn\" type=\"button\" data-action=\"copy-link\" title=\"复制链接\" aria-label=\"复制链接\">\n        <svg viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">\n          <path d=\"M6.5 9.5a2.8 2.8 0 0 0 4 0l2-2a2.83 2.83 0 0 0-4-4l-1 1\"/>\n          <path d=\"M9.5 6.5a2.8 2.8 0 0 0-4 0l-2 2a2.83 2.83 0 0 0 4 4l1-1\"/>\n        </svg>\n      </button>\n\n      <!-- 打印 / 另存 PDF -->\n      <button class=\"sy-iconbtn\" type=\"button\" data-action=\"print\" title=\"打印 / 另存为 PDF\" aria-label=\"打印\">\n        <svg viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">\n          <path d=\"M4.5 6V2h7v4M4.5 12H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V11a1 1 0 0 1-1 1h-1.5\"/>\n          <path d=\"M4.5 9.5h7V14h-7z\"/>\n        </svg>\n      </button>\n    </div>\n  </div>\n</header>\n\n<div class=\"sy-layout\">\n\n  <!-- 正文 -->\n  <main class=\"sy-main\" id=\"sy-main\" tabindex=\"0\" role=\"region\" aria-label=\"正文\">\n    <article class=\"sy-doc\">\n\n      <!-- 文档元信息条：分享页的信任锚点（不显示笔记本标签） -->\n      <header class=\"sy-doc-head\">\n        <h1>{{DOC_TITLE}}</h1>\n        <p class=\"sy-doc-head__meta\">\n          <span>更新于 {{UPDATED_AT}}</span>\n          <span class=\"sy-footer__sep\">·</span>\n          <span>{{READ_META}}</span>\n        </p>\n      </header>\n\n      <!--\n        正文内容注入点：\n        插件将 POST /api/export/exportHTML 返回的 data.content（正文 HTML 片段）\n        经过「类名归一化」后注入此处。归一化规则见规范文档 §7.2。\n        注意：data.content 不含 <html>/<head>/<style>/<script>，因此本模板必须自带全部样式。\n      -->\n      {{DOC_CONTENT}}\n\n    </article>\n\n    <!-- ========== 页脚 ========== -->\n    <footer class=\"sy-footer\" id=\"sy-footer\">\n      <div class=\"sy-footer__row\">\n        <div class=\"sy-footer__meta\">\n          <span>最后更新 {{UPDATED_AT}}</span>\n          <span class=\"sy-footer__sep\">·</span>\n          <span>{{WORD_COUNT}} 字</span>\n          <span class=\"sy-footer__sep\">·</span>\n          <span>{{FOOTER_BRAND}}</span>\n        </div>\n      </div>\n      <p style=\"margin:var(--sy-sp-4) 0 0\" id=\"sy-footer-note\">\n        {{FOOTER_NOTE}}\n      </p>\n    </footer>\n  </main>\n\n</div>\n\n<!-- ========== 脚本（可选；用于主题切换、复制、宽度切换、KaTeX 渲染） ========== -->\n<script>\n/* 主题：默认跟随系统；用户手动切换后写入 localStorage 并锁定 data-theme */\n(function () {\n  var KEY = 'siyuan-share-theme';\n  var saved = null;\n  try { saved = localStorage.getItem(KEY); } catch (e) {}\n  var root = document.documentElement;\n  if (root.dataset.ssPresentation === 'editor') return;\n  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);\n  else root.removeAttribute('data-theme');\n\n  document.addEventListener('click', function (e) {\n    var btn = e.target.closest('[data-action=\"toggle-theme\"]');\n    if (!btn) return;\n    var cur = root.getAttribute('data-theme');\n    var next = cur === 'dark' ? 'light' : (cur === 'light' ? '' : 'dark');\n    if (next) { root.setAttribute('data-theme', next); } else { root.removeAttribute('data-theme'); }\n    try { if (next) localStorage.setItem(KEY, next); else localStorage.removeItem(KEY); } catch (e) {}\n  });\n})();\n\n/* 页眉滚动分隔线 */\n(function () {\n  var h = document.querySelector('.sy-header');\n  if (!h) return;\n  var onScroll = function () { h.setAttribute('data-scrolled', window.scrollY > 8 ? 'true' : 'false'); };\n  onScroll();\n  window.addEventListener('scroll', onScroll, { passive: true });\n})();\n\n/* 正文宽度循环切换 */\n(function () {\n  var btn = document.querySelector('[data-action=\"cycle-width\"]');\n  if (!btn) return;\n  var widths = ['standard', 'wide', 'full'];\n  var labels = ['标准', '宽屏', '超宽'];\n  var index = widths.indexOf(document.documentElement.dataset.width);\n  if (index < 0) index = 1;\n  function updateWidth() {\n    document.documentElement.dataset.width = widths[index];\n    btn.querySelector('[data-width-label]').textContent = labels[index];\n    btn.title = '正文宽度：' + labels[index];\n    btn.setAttribute('aria-label', btn.title + '，点击切换');\n  }\n  updateWidth();\n  btn.addEventListener('click', function () { index = (index + 1) % widths.length; updateWidth(); });\n})();\n\n/* 复制链接 */\n(function () {\n  document.addEventListener('click', function (e) {\n    var btn = e.target.closest('[data-action=\"copy-link\"]');\n    if (!btn) return;\n    var url = location.href;\n    var done = function () {\n      btn.setAttribute('data-state', 'done');\n      btn.style.color = 'var(--sy-success-ink)';\n      setTimeout(function () { btn.removeAttribute('data-state'); btn.style.color = ''; }, 1400);\n    };\n    if (navigator.clipboard && navigator.clipboard.writeText) {\n      navigator.clipboard.writeText(url).then(done, function () {});\n    } else {\n      var ta = document.createElement('textarea');\n      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';\n      document.body.appendChild(ta); ta.select();\n      try { document.execCommand('copy'); done(); } catch (e) {}\n      document.body.removeChild(ta);\n    }\n  });\n})();\n\n/* 打印 */\n(function () {\n  document.addEventListener('click', function (e) {\n    if (e.target.closest('[data-action=\"print\"]')) window.print();\n  });\n})();\n</script>\n\n\n{{BODY_SCRIPTS}}\n</body>\n</html>\n";

const DEFAULT_SETTINGS = {
  domain: "http://127.0.0.1:6806",
  pathPrefix: "public",
  // local | vps | qiniu
  storageMode: "local",
  slugStyle: "auto",
  slugPrefix: "",
  slugHash: "on",
  merge: false,
  highlight: "shared",
  math: "shared",
  theme: "auto",
  presentation: "editor",
  showUpdated: true,
  imageMode: "folder",
  imageLazy: true,
  staticDir: "_static",
  autoCopyLink: true,
  autoOpenBrowser: false,
  notify: true,
  singleFile: false,
  probeDir: "_probe",
  logLevel: "info",
  onboarded: false,
  password: "",
  linkFormat: "{domain}/{prefix}/{slug}/",
  footerBrand: "由思源笔记导出",
  footerNote: "本页面为静态快照，内容可能与源文档存在差异。",
  // v1.4 远程直传：把页面直接写到 VPS 上的思源（不再等 S3 同步）
  remotePublish: false,
  remoteBase: "",
  remoteToken: "",
  // 七牛 Kodo（静态页直传）
  qiniuBucket: "",
  qiniuAccessKey: "",
  qiniuSecretKey: "",
  qiniuRegion: "z1"
};

const CLASS_REMAP = {
  "protyle-wysiwyg__block": "sy-doc__block",
  "indent--2": "sy-para-indent",
  "protyle-action": "sy-task",
  "protyle-action--task": "sy-task__box",
  "protyle-action--task-checked": "sy-task__box--checked",
  "callout-title": "sy-callout__title",
  "callout-content": "sy-callout__content",
  "callout-icon": "sy-callout__icon",
  "callout-img": "sy-callout__img",
  "footnotes-defs-div": "sy-footnotes",
  "footnotes-defs-hr": "sy-footnotes__hr",
  "footnotes-defs-ol": "sy-footnotes__list",
  "vditor-footnotes__goto-ref": "sy-footnotes__ref"
};

const LANG_LABEL = {
  js: "JavaScript", javascript: "JavaScript", ts: "TypeScript", typescript: "TypeScript",
  jsx: "JSX", tsx: "TSX", py: "Python", python: "Python", sh: "Shell", bash: "Shell",
  shell: "Shell", json: "JSON", yaml: "YAML", yml: "YAML", html: "HTML", css: "CSS",
  scss: "SCSS", less: "Less", sql: "SQL", go: "Go", rust: "Rust", java: "Java",
  c: "C", cpp: "C++", csharp: "C#", php: "PHP", ruby: "Ruby", swift: "Swift",
  kotlin: "Kotlin", markdown: "Markdown", md: "Markdown", diff: "Diff", ini: "INI",
  toml: "TOML", xml: "XML", dockerfile: "Dockerfile", text: "Text"
};

const SVG_WRAP = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2 4h12M2 8h8a2 2 0 0 1 0 4H8M2 12h4"/></svg>';
const SVG_COPY = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="9" rx="1.2"/><path d="M10.5 3.5h-7a1 1 0 0 0-1 1v7"/></svg>';
const SVG_SHARE = '<svg class="b3-menu__icon" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" style="display:block;margin-right:8px" aria-hidden="true"><path d="M2.2 6.4 13.8 2.2 9.6 13.8 7.2 8.9 2.2 6.4Z"/><path d="M7.2 8.9 13.8 2.2"/></svg>';
const SVG_INFO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.2v4M8 4.8v.6"/></svg>';

// 图片加载失败时的自绘兜底：不要用浏览器默认裂图 + alt 文字堆叠

const KATEX_CDN = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/";
const HIGHLIGHT_CDN = "https://cdn.jsdelivr.net/npm/highlight.js@11.10.0/lib/";

const STAGE_HIGHLIGHT = [
  "/stage/protyle/js/highlight.js/highlight.min.js",
  "/stage/protyle/js/highlight/highlight.min.js",
  "/stage/build/lib/highlight.js/highlight.min.js",
  "/stage/build/lib/highlight.min.js"
];
const STAGE_KATEX_CSS = [
  "/stage/protyle/js/katex/katex.min.css",
  "/stage/build/lib/katex/katex.min.css",
  "/stage/protyle/js/katex.css"
];
const STAGE_KATEX_JS = [
  "/stage/protyle/js/katex/katex.min.js",
  "/stage/build/lib/katex/katex.min.js",
  "/stage/protyle/js/katex.js"
];
const STAGE_MHCHEM = [
  "/stage/protyle/js/katex/mhchem.min.js",
  "/stage/build/lib/katex/mhchem.min.js"
];

// ---------------------------------------------------------------- 通用工具

function fmt(template) {
  const args = Array.prototype.slice.call(arguments, 1);
  return String(template || "").replace(/\{(\d+)\}/g, function (match, index) {
    return typeof args[index] === "undefined" ? "" : String(args[index]);
  });
}

function esc(value) {
  return String(value === null || typeof value === "undefined" ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function baseName(path) {
  return String(path || "").split("/").pop() || "file";
}

function mimeOf(name) {
  const ext = String(name).split(".").pop().toLowerCase();
  const map = {
    html: "text/html", css: "text/css", js: "application/javascript", json: "application/json",
    svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    gif: "image/gif", webp: "image/webp", woff2: "font/woff2", woff: "font/woff",
    ttf: "font/ttf", pdf: "application/pdf", zip: "application/zip", txt: "text/plain", csv: "text/csv",
    doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    avif: "image/avif", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav"
  };
  return map[ext] || "application/octet-stream";
}

function bytesToBase64(bytes) {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function decodeUtf8(bytes) {
  try { return new TextDecoder("utf-8").decode(bytes); }
  catch (e) { return ""; }
}

// 纯 JS MD5，用于 docID 末段过短时的稳定短哈希兜底
function md5Hex(input) {
  const source = new TextEncoder().encode(String(input));
  const bitLength = source.length * 8;
  const total = (((source.length + 8) >> 6) + 1) * 64;
  const buffer = new Uint8Array(total);
  buffer.set(source);
  buffer[source.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(total - 8, bitLength >>> 0, true);
  view.setUint32(total - 4, Math.floor(bitLength / 4294967296), true);
  const shift = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
  const rotl = function (x, n) { return (x << n) | (x >>> (32 - n)); };
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < total; off += 64) {
    const m = new Uint32Array(16);
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      f = (f + a + k[i] + m[g]) >>> 0;
      a = d; d = c; c = b;
      b = (b + rotl(f, shift[Math.floor(i / 16) * 4 + (i % 4)])) >>> 0;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const hex = function (n) {
    let s = "";
    for (let i = 0; i < 4; i++) s += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    return s;
  };
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

function shortHash(docId) {
  const parts = String(docId || "").split("-");
  let tail = (parts.length > 1 ? parts[parts.length - 1] : parts[0] || "")
    .toLowerCase().replace(/[^a-z0-9]/g, "0");
  if (tail.length < 4) tail = md5Hex(docId || "").slice(0, 6);
  return tail;
}

function makeSlug(title, docId, settings) {
  let base = String(title || "")
    .normalize("NFKC").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  let prefix = String(settings.slugPrefix || "")
    .normalize("NFKC").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (settings.slugStyle === "short") base = "";
  if (prefix) base = base ? prefix + "-" + base : prefix;
  const hash = shortHash(docId);
  if (settings.slugHash !== "off") base = base ? base + "-" + hash : hash;
  if (!base) base = hash;
  base = base.slice(0, 64).replace(/-+$/g, "");
  if (!SLUG_RE.test(base) || base.length > 64) base = hash;
  return base;
}

function validateSlug(value) {
  const slug = String(value || "").trim();
  if (!slug) return "empty";
  if (/\s/.test(slug)) return "space";
  if (!/^[a-z0-9-]+$/.test(slug)) return "chars";
  if (!SLUG_RE.test(slug) || slug.length > 64) return "chars";
  return "ok";
}

function isKernelPath(value) {
  return /^\/assets\/|\/stage\/|\/appearance\//.test(String(value || ""));
}

// fetchPost 已处理鉴权与 AppID，这里只包装回调风格为 Promise
function postAPI(url, data, timeout) {
  return new Promise(function (resolve, reject) {
    let settled = false;
    const timer = setTimeout(function () {
      if (!settled) { settled = true; reject(new Error("请求超时: " + url)); }
    }, timeout || 60000);
    const done = function (ok, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) resolve(value);
      else reject(Object.assign(new Error((value && value.msg) || "请求失败: " + url), { code: value && value.code }));
    };
    try {
      fetchPost(url, data, function (res) { done(true, res); }, undefined, function (res) { done(false, res); });
    } catch (error) {
      done(false, { msg: error && error.message });
    }
  });
}

// 二进制走原生 fetch：fetchPost 会把非 JSON 响应当文本处理，图片会损坏。
// 这里只带 AppID 标识，不手写 Authorization（会话鉴权由浏览器/宿主处理）。
async function getBytes(url, init, exportedAsset) {
  const options = Object.assign({}, init || {});
  const headers = new Headers(options.headers || {});
  if (Constants && Constants.SIYUAN_APPID) headers.set("X-SiYuan-App-ID", Constants.SIYUAN_APPID);
  options.headers = headers;
  options.credentials = "same-origin";
  const response = await fetch(url, options);
  if (response.status === 202 || !response.ok) throw new Error("HTTP " + response.status + " " + url);
  const type = response.headers.get("content-type") || "";
  const bytes = new Uint8Array(await response.arrayBuffer());
  // 新内核用 attachment 标记原始文件；旧内核的导出附件只把完整 API 错误信封视为失败。
  if (type.indexOf("application/json") > -1 &&
      !/^attachment(?:[;\s]|$)/i.test(response.headers.get("content-disposition") || "")) {
    let jsonError = null;
    try {
      const json = JSON.parse(decodeUtf8(bytes));
      if (json && typeof json.code !== "undefined" && json.code !== 0 &&
          (!exportedAsset || typeof json.msg === "string" && Object.prototype.hasOwnProperty.call(json, "data"))) {
        jsonError = new Error(json.msg || "读取失败 " + url);
      }
    } catch (error) { /* 合法 JSON 文件解析失败时按原始字节返回 */ }
    if (jsonError) throw jsonError;
  }
  if (exportedAsset && (/^(?:text\/html|application\/xhtml\+xml)(?:[;\s]|$)/i.test(type) ||
      /^\s*<(?:!doctype\s+html|!--|\?xml|(?:html|head|script|iframe|style|body|svg|div|font|table|a|b|br|h1|p|img|input|link|meta|title)(?:[\s/>]))/i
        .test(decodeUtf8(bytes.subarray(0, 512))))) {
    if (!/\.svg$/i.test(exportedAsset)) throw new Error("Unsupported active attachment");
  }
  return bytes;
}

async function putBytes(path, content, isDir) {
  const form = new FormData();
  form.append("path", path);
  form.append("isDir", isDir ? "true" : "false");
  form.append("modTime", String(Date.now()));
  if (!isDir) {
    const name = baseName(path);
    const blob = content instanceof Uint8Array
      ? new Blob([content], { type: mimeOf(name) })
      : new Blob([String(content)], { type: mimeOf(name) });
    form.append("file", blob, name);
  }
  const response = await postAPI("/api/file/putFile", form);
  if (!response || response.code !== 0) {
    throw new Error((response && response.msg) || "写入失败 " + path);
  }
  return response;
}

async function removePath(path) {
  const response = await postAPI("/api/file/removeFile", { path: path });
  if (!response || response.code !== 0) {
    throw Object.assign(new Error((response && response.msg) || "删除失败 " + path), { code: response && response.code });
  }
  return response;
}

function ignoreMissingFile(error) {
  if (error.code !== 404) throw error;
}

// ---------------------------------------------------------------- 远程直传（v1.4）
// 背景：默认发布只写本机 data/public，外网要等 S3 同步到 VPS 才生效。
// 当 VPS 端同步暂停时，新链接会一直 404。远程直传把页面直接写到 VPS 的思源内核，
// 绕过同步链路；页面 URL、密码、页脚都不变。

function remoteBaseOf(settings) {
  const base = String((settings && (settings.remoteBase || settings.domain)) || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(base) ? base : "";
}

function storageModeOf(settings) {
  const mode = settings && settings.storageMode;
  if (mode === "vps" || mode === "qiniu" || mode === "local") return mode;
  return settings && settings.remotePublish ? "vps" : "local";
}

function remoteEnabled(settings) {
  return !!(storageModeOf(settings) === "vps" && remoteBaseOf(settings) && settings.remoteToken);
}

function remoteAuthHeaders(settings) {
  const headers = {};
  if (settings && settings.remoteToken) headers.Authorization = "Token " + settings.remoteToken;
  try {
    if (Constants && Constants.SIYUAN_APPID) headers["X-SiYuan-App-ID"] = Constants.SIYUAN_APPID;
  } catch (e) { /* 宿主常量不可用时忽略 */ }
  return headers;
}

async function remoteFetch(settings, path, options, timeout) {
  const base = remoteBaseOf(settings);
  if (!base) throw new Error(t("remote.noBase"));
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(function () { controller.abort(); }, timeout || REMOTE_TIMEOUT) : null;
  const opts = Object.assign({ method: "GET", credentials: "omit", cache: "no-store" }, options || {});
  opts.headers = Object.assign(remoteAuthHeaders(settings), opts.headers || {});
  if (controller) opts.signal = controller.signal;
  try {
    return await fetch(base + path, opts);
  } catch (error) {
    const reason = error && error.name === "AbortError" ? t("remote.timeout") : ((error && error.message) || "");
    throw new Error(t("remote.unreachable", base, reason));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function remotePost(settings, apiPath, data, timeout) {
  const response = await remoteFetch(settings, apiPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data || {})
  }, timeout);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + apiPath);
  const json = await response.json();
  if (!json || json.code !== 0) {
    throw Object.assign(new Error((json && json.msg) || ("远程接口失败: " + apiPath)), { code: json && json.code });
  }
  return json;
}

async function remotePutBytes(settings, path, content, isDir) {
  const form = new FormData();
  form.append("path", path);
  form.append("isDir", isDir ? "true" : "false");
  form.append("modTime", String(Date.now()));
  if (!isDir) {
    const name = baseName(path);
    const blob = content instanceof Uint8Array
      ? new Blob([content], { type: mimeOf(name) })
      : new Blob([String(content)], { type: mimeOf(name) });
    form.append("file", blob, name);
  }
  const response = await remoteFetch(settings, "/api/file/putFile", { method: "POST", body: form }, REMOTE_TIMEOUT);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + path);
  const json = await response.json();
  if (!json || json.code !== 0) throw new Error((json && json.msg) || ("远程写入失败 " + path));
  return json;
}

async function remoteRemovePath(settings, path) {
  try {
    return await remotePost(settings, "/api/file/removeFile", { path: path });
  } catch (error) {
    // 远端目录不存在时不算失败
    return { code: 0, skipped: true, msg: String((error && error.message) || "") };
  }
}

// 用 build stamp 校验外网真的已经是这一版：比只看 200 更可靠
async function remoteVerifyPage(pageUrl, stamp, timeout) {
  if (!pageUrl) return { ok: false, error: "empty url" };
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(function () { controller.abort(); }, timeout || 12000) : null;
  try {
    const sep = pageUrl.indexOf("?") >= 0 ? "&" : "?";
    const response = await fetch(pageUrl + sep + "v=" + encodeURIComponent(stamp || String(Date.now())), {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      signal: controller ? controller.signal : undefined
    });
    if (!response.ok) return { ok: false, status: response.status, error: "HTTP " + response.status };
    const text = await response.text();
    if (stamp && text.indexOf(stamp) < 0) {
      return { ok: false, status: response.status, stale: true, error: t("remote.stale") };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    const reason = error && error.name === "AbortError" ? t("remote.timeout") : ((error && error.message) || t("remote.verifyFail"));
    return { ok: false, error: reason };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function remoteProbe(settings) {
  const json = await remotePost(settings, "/api/notebook/lsNotebooks", {});
  const notebooks = (json && json.data && json.data.notebooks) || [];
  return Array.isArray(notebooks) ? notebooks.length : 0;
}

const QINIU_UPLOAD_HOSTS = {
  z0: "https://upload.qiniup.com",
  z1: "https://up-z1.qiniup.com",
  z2: "https://up-z2.qiniup.com",
  na0: "https://up-na0.qiniup.com",
  as0: "https://up-as0.qiniup.com"
};

function qiniuUploadHost(settings) {
  const region = String((settings && settings.qiniuRegion) || "z1");
  return QINIU_UPLOAD_HOSTS[region] || QINIU_UPLOAD_HOSTS.z1;
}

function qiniuConfigured(settings) {
  return !!(settings && settings.qiniuBucket && settings.qiniuAccessKey && settings.qiniuSecretKey);
}

function qiniuEnabled(settings) {
  return !!(storageModeOf(settings) === "qiniu" && qiniuConfigured(settings));
}

function qiniuKeyOf(settings, path) {
  const prefix = String((settings && settings.pathPrefix) || "public").replace(/^\/+|\/+$/g, "") || "public";
  let p = String(path || "").replace(/^\/+/, "");
  const marker = "data/public/";
  const idx = p.indexOf(marker);
  if (idx >= 0) p = p.slice(idx + marker.length);
  if (!p) return prefix;
  return prefix + "/" + p.replace(/^\/+/, "");
}

function urlSafeBase64(value, keepPadding) {
  let s = String(value || "").replace(/\+/g, "-").replace(/\//g, "_");
  if (!keepPadding) s = s.replace(/=+$/, "");
  return s;
}

function textToBase64Url(text, keepPadding) {
  return urlSafeBase64(bytesToBase64(new TextEncoder().encode(String(text))), keepPadding);
}

async function hmacSha1Base64(key, text) {
  const keyBytes = new TextEncoder().encode(String(key));
  const data = new TextEncoder().encode(String(text));
  if (nodeCrypto) {
    return nodeCrypto.createHmac("sha1", keyBytes).update(data).digest("base64");
  }
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", cryptoKey, data);
    return bytesToBase64(new Uint8Array(signature));
  }
  throw new Error("当前环境不支持 HMAC-SHA1");
}

async function qiniuUploadToken(settings, key) {
  const policy = JSON.stringify({
    scope: String(settings.qiniuBucket) + ":" + String(key),
    deadline: Math.floor(Date.now() / 1000) + 3600
  });
  const encodedPolicy = textToBase64Url(policy, true);
  const sign = urlSafeBase64(await hmacSha1Base64(settings.qiniuSecretKey, encodedPolicy), true);
  return String(settings.qiniuAccessKey) + ":" + sign + ":" + encodedPolicy;
}

async function qiniuUploadBytes(settings, key, content) {
  if (!qiniuConfigured(settings)) throw new Error(t("settings.qiniuNeedConfig"));
  const token = await qiniuUploadToken(settings, key);
  let bytes;
  if (content instanceof Uint8Array) bytes = content;
  else if (content instanceof ArrayBuffer) bytes = new Uint8Array(content);
  else bytes = new TextEncoder().encode(String(content === null || typeof content === "undefined" ? "" : content));
  const name = baseName(key);
  const form = new FormData();
  form.append("token", token);
  form.append("key", key);
  form.append("file", new Blob([bytes], { type: mimeOf(name) }), name);
  const response = await fetch(qiniuUploadHost(settings) + "/", {
    method: "POST",
    body: form,
    credentials: "omit",
    cache: "no-store"
  });
  let json = null;
  try { json = await response.json(); } catch (error) { /* 非 JSON 响应 */ }
  if (!response.ok || (json && json.error)) {
    throw new Error((json && json.error) || ("HTTP " + response.status));
  }
  return json || { ok: true };
}

function qiniuDateUTC() {
  const d = new Date();
  const pad = function (n) { return String(n).padStart(2, "0"); };
  return String(d.getUTCFullYear()) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
    "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
}

async function qiniuManage(settings, method, host, path, allowMissing) {
  const url = "https://" + host + path;
  const parsed = new URL(url);
  const xdate = qiniuDateUTC();
  const contentType = "application/x-www-form-urlencoded";
  let signing = method.toUpperCase() + " " + parsed.pathname + parsed.search;
  signing += "\nHost: " + parsed.host;
  signing += "\nContent-Type: " + contentType;
  signing += "\nX-Qiniu-Date: " + xdate;
  signing += "\n\n";
  const sign = urlSafeBase64(await hmacSha1Base64(settings.qiniuSecretKey, signing), true);
  const response = await fetch(url, {
    method: method,
    headers: {
      Authorization: "Qiniu " + settings.qiniuAccessKey + ":" + sign,
      "X-Qiniu-Date": xdate,
      "Content-Type": contentType
    },
    credentials: "omit",
    cache: "no-store"
  });
  let json = null;
  const text = await response.text();
  try { json = JSON.parse(text); } catch (error) { /* 空响应 */ }
  if (!response.ok) {
    if (allowMissing && (response.status === 612 || response.status === 404)) return { ok: true, missing: true };
    throw new Error((json && json.error) || ("HTTP " + response.status));
  }
  return json || { ok: true };
}

async function qiniuListKeys(settings, prefix) {
  let marker = "";
  let guard = 0;
  const keys = [];
  do {
    const query = "bucket=" + encodeURIComponent(settings.qiniuBucket) +
      "&prefix=" + encodeURIComponent(prefix) +
      "&limit=1000&marker=" + encodeURIComponent(marker);
    const json = await qiniuManage(settings, "POST", "rsf.qiniuapi.com", "/list?" + query);
    (json.items || []).forEach(function (item) { if (item && item.key) keys.push(item.key); });
    marker = json.marker || "";
    guard++;
  } while (marker && guard < 1000);
  return keys;
}

async function qiniuDeleteKey(settings, key) {
  const entry = textToBase64Url(String(settings.qiniuBucket) + ":" + key, true);
  return qiniuManage(settings, "POST", "rs.qiniuapi.com", "/delete/" + entry, true);
}

async function qiniuDeletePrefix(settings, prefix) {
  const keys = await qiniuListKeys(settings, prefix);
  for (const key of keys) await qiniuDeleteKey(settings, key);
  return keys.length;
}

async function listLocalFiles(path) {
  const entries = await listDir(path);
  let files = [];
  for (const entry of entries) {
    const child = path + "/" + entry.name;
    if (entry.isDir) files = files.concat(await listLocalFiles(child));
    else files.push(child);
  }
  return files;
}

async function qiniuUploadTree(settings, localRoot) {
  const files = await listLocalFiles(localRoot);
  if (!files.length) throw new Error("没有可上传的静态资源");
  for (const file of files) {
    const bytes = await getBytes("/api/file/getFile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: file })
    });
    await qiniuUploadBytes(settings, qiniuKeyOf(settings, file), bytes);
  }
  return files.length;
}

async function qiniuProbe(settings) {
  const key = qiniuKeyOf(settings, "/data/public/_probe/qiniu-check.txt");
  await qiniuUploadBytes(settings, key, "ok");
  const base = String((settings && settings.domain) || "").replace(/\/+$/, "");
  return { key: key, url: base ? base + "/" + key : key };
}

function buildStamp() {
  const d = new Date();
  const pad = function (n) { return String(n).padStart(2, "0"); };
  return String(d.getUTCFullYear()) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
    "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) +
    "-" + Math.random().toString(36).slice(2, 8);
}

async function listDir(path) {
  const response = await postAPI("/api/file/readDir", { path: path });
  if (!response || response.code !== 0) return [];
  return response.data || [];
}

async function readText(path) {
  return decodeUtf8(await getBytes("/api/file/getFile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: path })
  }));
}

// 用系统浏览器打开外链：这是「访客视角」的验真动作。
// 当前内核的 platformUtils 没有 openLink，优先 window.open，再退回内核的 openByMobile。
function openExternal(url) {
  try {
    const tab = window.open(url, "_blank", "noopener,noreferrer");
    if (tab) return;
  } catch (e) { /* 弹出窗口被拦截时继续尝试其他方式 */ }
  try {
    if (platformUtils && typeof platformUtils.openByMobile === "function") {
      platformUtils.openByMobile(url);
      return;
    }
  } catch (e) { /* 忽略 */ }
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } catch (e) { /* 忽略 */ }
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
  }
  return Promise.resolve(legacyCopy(text));
}

function legacyCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  try { document.execCommand("copy"); } catch (e) { /* 剪贴板不可用时静默降级 */ }
  document.body.removeChild(area);
}

function formatDateTime(timestamp) {
  const d = new Date(Number(timestamp) || 0);
  const pad = function (n) { return String(n).padStart(2, "0"); };
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
    " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

// v1.1：管理面板里的保护状态徽标（密码 / 限时剩余 / 已过期）
function protectBadge(page, t) {
  const parts = [];
  if (page && page.paused) parts.push('<span class="ss-badge ss-badge--expired">' + esc(t("manage.badgePaused")) + "</span>");
  if (page && page.protected) parts.push('<span class="ss-badge ss-badge--lock">' + esc(t("manage.badgePassword")) + "</span>");
  return parts.join("");
}

// 全局文案入口：i18n 未命中时回退到内置中文键名表
let I18N_FALLBACK = {};
let tImpl = function (key) { return I18N_FALLBACK[key] || key; };
function t(key) {
  const args = Array.prototype.slice.call(arguments, 1);
  // 注意：必须把参数继续传给 fmt，否则 {0}/{1} 会被替换成空串（v1.3 出现的“已写入 张图片”空白文案）
  return fmt.apply(null, [tImpl.apply(null, [key].concat(args))].concat(args));
}

// ---------------------------------------------------------------- 静态页正文归一化

function makeIconButton(doc, action, label, svg) {
  const button = doc.createElement("button");
  button.className = "sy-code__btn";
  button.setAttribute("type", "button");
  button.setAttribute("data-action", action);
  button.setAttribute("aria-label", label);
  button.setAttribute("title", label);
  button.innerHTML = svg;
  return button;
}

function wrapCodeBlocks(root, doc) {
  const blocks = Array.from(root.querySelectorAll("pre"));
  blocks.forEach(function (pre) {
    if (pre.parentElement && pre.parentElement.classList && pre.parentElement.classList.contains("sy-code")) return;
    const code = pre.querySelector("code");
    let lang = "";
    const detect = function (value) {
      const match = /(?:^|\s)language-([A-Za-z0-9_+#.-]+)/.exec(String(value || ""));
      return match ? match[1] : "";
    };
    lang = code ? detect(code.className) : "";
    if (!lang) lang = detect(pre.className);
    const text = code || pre;
    const lines = String(text.textContent || "").split("\n").length;
    const wrapper = doc.createElement("div");
    wrapper.className = "sy-code" + (lines > 40 ? " sy-code--long" : "");
    wrapper.setAttribute("data-lang", lang || "text");

    const head = doc.createElement("div");
    head.className = "sy-code__head";
    const label = doc.createElement("span");
    label.className = "sy-code__lang";
    const lower = String(lang || "text").toLowerCase();
    label.textContent = LANG_LABEL[lower] || String(lang || "text").toUpperCase();
    const tools = doc.createElement("div");
    tools.className = "sy-code__tools";
    tools.appendChild(makeIconButton(doc, "toggle-wrap", "切换自动换行", SVG_WRAP));
    tools.appendChild(makeIconButton(doc, "copy-code", "复制代码", SVG_COPY));
    head.appendChild(label);
    head.appendChild(tools);

    const body = doc.createElement("pre");
    body.className = "sy-code__body";
    let target = code;
    if (!target) {
      target = doc.createElement("code");
      target.textContent = pre.textContent;
    }
    body.appendChild(target);
    wrapper.appendChild(head);
    wrapper.appendChild(body);
    pre.parentNode.replaceChild(wrapper, pre);
  });
}

function convertCallouts(root, doc) {
  const candidates = Array.from(root.querySelectorAll("div[class*='callout'], [data-type='callout']"));
  candidates.forEach(function (el) {
    if (!el.classList || Array.from(el.classList).some(function (c) { return /^sy-callout/.test(c); })) return;
    let type = "info";
    Array.from(el.classList).forEach(function (cls) {
      const match = /^callout-(note|info|tip|success|warning|error)$/.exec(cls);
      if (match) type = match[1];
    });
    const attrType = el.getAttribute("data-callout-type") || el.getAttribute("data-subtype");
    if (attrType && /^(note|info|tip|success|warning|error)$/.test(attrType)) type = attrType;

    const children = Array.from(el.children);
    const titleEl = children.find(function (ch) { return ch.classList && ch.classList.contains("callout-title"); });
    const contentEl = children.find(function (ch) { return ch.classList && ch.classList.contains("callout-content"); });
    const iconEl = children.find(function (ch) { return ch.classList && ch.classList.contains("callout-icon"); });
    const body = doc.createElement("div");
    body.className = "sy-callout__body";

    const sourced = contentEl ? Array.from(contentEl.children) : children;
    sourced.forEach(function (child) {
      if (child === titleEl || child === contentEl) return;
      if (child.classList && child.classList.contains("callout-icon")) return;
      body.appendChild(child);
    });
    if (titleEl) {
      titleEl.classList.remove("callout-title");
      titleEl.classList.add("sy-callout__title");
      body.insertBefore(titleEl, body.firstChild);
    }

    let svg = iconEl ? iconEl.querySelector("svg") : null;
    if (!svg) {
      svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "sy-callout__icon");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.4");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = "<circle cx=\"8\" cy=\"8\" r=\"6\"/><path d=\"M8 7.2v4M8 4.8v.6\"/>";
    } else {
      svg.classList.add("sy-callout__icon");
      svg.setAttribute("aria-hidden", "true");
      svg.removeAttribute("width");
      svg.removeAttribute("height");
    }

    el.innerHTML = "";
    el.appendChild(svg);
    el.appendChild(body);
    el.classList.add("sy-callout", "sy-callout--" + type);
  });
}

function wrapMath(root, doc) {
  const nodes = Array.from(root.querySelectorAll('[data-type="math-block"], [data-type="inline-math"], [data-subtype="math"]'));
  nodes.forEach(function (el) {
    if (el.closest(".sy-code")) return;
    const inline = el.getAttribute("data-type") === "inline-math" || el.classList.contains("sy-math--inline");
    const wrapper = doc.createElement(inline ? "span" : "div");
    wrapper.className = "sy-math" + (inline ? " sy-math--inline" : "");
    el.parentNode.insertBefore(wrapper, el);
    wrapper.appendChild(el);
    if (!String(el.textContent || "").trim()) {
      const raw = String(el.getAttribute("data-content") || "").replace(/^\$\$?|\$\$?$/g, "").trim();
      el.textContent = raw;
    }
  });
}

function wrapTables(root, doc) {
  Array.from(root.querySelectorAll("table")).forEach(function (table) {
    if (table.parentElement && table.parentElement.classList && table.parentElement.classList.contains("sy-table-wrap")) return;
    const wrapper = doc.createElement("div");
    wrapper.className = "sy-table-wrap";
    table.parentNode.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  });
}

// 全部类名重映射与路径清理都走 DOM 遍历；文本节点从不改写，<pre>/<code> 内的示例文本因此完好。
function sanitizeTree(root) {
  const nodes = [root].concat(Array.from(root.querySelectorAll("*")));
  nodes.forEach(function (el) {
    if (!el || !el.classList) return;
    // 思源编辑器专用节点：属性条、悬浮工具、列表/任务标记（任务勾选框保留，后面会重映射）
    if (el.classList.contains("protyle-attr") || el.classList.contains("protyle-icons")) { el.remove(); return; }
    if (el.classList.contains("protyle-action") && !el.classList.contains("protyle-action--task")) { el.remove(); return; }
    const isKernelUrl = function (value) { return /^\/assets\/|\/stage\/|\/appearance\//.test(String(value || "")); };
    Array.from(el.attributes || []).forEach(function (attr) {
      const value = attr.value || "";
      if (attr.name === "style") {
        if (/\/assets\/|\/stage\/|\/appearance\//.test(value)) el.removeAttribute(attr.name);
        return;
      }
      if (isKernelUrl(value)) {
        const fixed = value.replace(/^\/assets\//, "assets/");
        if (attr.name === "src" || attr.name === "srcset" || attr.name === "data-src" || attr.name === "poster") {
          if (/^\/(stage|appearance)\//.test(value)) el.removeAttribute(attr.name);
          else el.setAttribute(attr.name, fixed);
        } else if (attr.name === "href" || attr.name === "xlink:href") {
          el.setAttribute(attr.name, /^\/(stage|appearance)\//.test(value) ? "#" : fixed);
        } else {
          el.removeAttribute(attr.name);
        }
      }
    });

    // 代码块内部的 class 保持原样（language-* 由高亮器使用，示例文本也不受影响）
    if (el.closest("pre, code")) return;
    const next = [];
    Array.from(el.classList).forEach(function (cls) {
      if (cls.indexOf("sy-") === 0 || cls.indexOf("hljs-") === 0 ||
          cls.indexOf("language-") === 0 || cls.indexOf("katex") === 0 || cls === "svg") {
        next.push(cls);
        return;
      }
      if (CLASS_REMAP[cls]) { next.push(CLASS_REMAP[cls]); return; }
      // 其余内核交互痕迹直接丢弃，静态页不依赖思源任何内部类名
    });
    if (el.getAttribute("data-type") === "tag" && next.indexOf("sy-badge") < 0) next.push("sy-badge");
    if (next.length) el.setAttribute("class", next.join(" "));
    else el.removeAttribute("class");
  });
}

// 替换块时仅迁移文字样式，不复制编辑器布局或背景图。
const BLOCK_TEXT_PROPERTIES = [
  "color", "background-color", "font-family", "font-size", "font-weight", "font-style", "line-height",
  "letter-spacing", "text-align", "text-indent", "text-decoration", "text-decoration-line", "text-decoration-style",
  "text-decoration-color", "text-decoration-thickness", "text-shadow", "direction", "-webkit-text-stroke",
  "-webkit-text-stroke-width", "-webkit-text-stroke-color", "-webkit-text-fill-color"
];

function copyBlockTextStyle(from, to) {
  BLOCK_TEXT_PROPERTIES.forEach(function (property) {
    const value = from.style.getPropertyValue(property);
    if (value) to.style.setProperty(property, value);
  });
  const dir = from.getAttribute("dir");
  if (dir === "ltr" || dir === "rtl" || dir === "auto") to.setAttribute("dir", dir);
}

function replaceTextBlock(el, replacement) {
  const first = el.firstElementChild;
  const content = first && first.tagName === "DIV" &&
    (first.hasAttribute("contenteditable") || (!first.hasAttribute("data-type") &&
      Array.from(el.childNodes).every(function (node) {
        return node === first || (node.nodeType === 3 && !node.textContent.trim());
      }))) ? first : el;
  copyBlockTextStyle(el, replacement);
  if (content !== el) copyBlockTextStyle(content, replacement);
  if (replacement.tagName === "P" && (el.classList.contains("sy-para-indent") ||
      content.classList.contains("sy-para-indent"))) replacement.classList.add("sy-para-indent");
  while (content.firstChild) replacement.appendChild(content.firstChild);
  el.parentNode.replaceChild(replacement, el);
}

// 思源导出的正文是 div 结构（NodeHeading / NodeParagraph / NodeBlockquote / NodeList）。
// 静态页需要真实语义标签，否则标题没有样式、列表会变成一段段带大间距的 div。
function convertSemanticBlocks(root, doc) {
  Array.from(root.querySelectorAll("[data-type='NodeHeading']")).forEach(function (el) {
    const sub = String(el.getAttribute("data-subtype") || "").toLowerCase();
    const cls = Array.from(el.classList).find(function (c) { return /^h[1-6]$/.test(c); });
    const level = /^h[1-6]$/.test(sub) ? sub : (cls || "h2");
    const n = Number(level.charAt(1)) || 2;
    const h = doc.createElement("h" + n);
    replaceTextBlock(el, h);
  });

  Array.from(root.querySelectorAll("[data-type='NodeParagraph']")).forEach(function (el) {
    const p = doc.createElement("p");
    replaceTextBlock(el, p);
  });

  Array.from(root.querySelectorAll("[data-type='NodeBlockquote']")).forEach(function (el) {
    const bq = doc.createElement("blockquote");
    copyBlockTextStyle(el, bq);
    Array.from(el.childNodes).forEach(function (node) { bq.appendChild(node); });
    el.parentNode.replaceChild(bq, el);
  });

  // 从最深层开始，嵌套列表先转成 ul/ol
  Array.from(root.querySelectorAll("[data-type='NodeList']")).reverse().forEach(function (list) {
    const ordered = String(list.getAttribute("data-subtype") || "") === "o";
    const ul = doc.createElement(ordered ? "ol" : "ul");
    copyBlockTextStyle(list, ul);
    Array.from(list.children).forEach(function (item) {
      if (item.getAttribute("data-type") !== "NodeListItem") return;
      const li = doc.createElement("li");
      copyBlockTextStyle(item, li);
      Array.from(item.childNodes).forEach(function (child) {
        if (child.nodeType !== 1) return;
        if (child.classList && (child.classList.contains("protyle-action") || child.classList.contains("protyle-attr"))) return;
        if (child.tagName === "P" && !child.hasAttribute("style") && !child.hasAttribute("dir") &&
            !child.classList.contains("sy-para-indent")) {
          while (child.firstChild) li.appendChild(child.firstChild);
          return;
        }
        li.appendChild(child);
      });
      ul.appendChild(li);
    });
    list.parentNode.replaceChild(ul, list);
  });
}

// 替代文字仅用于无障碍，不如正文里的图注一样显示。
function extractImageBlocks(root, doc) {
  root.querySelectorAll("p").forEach(function (para) {
    if (!para.parentNode || para.closest("figure") || para.textContent.replace(/[\u200b\s]/g, "") ||
        para.querySelector("a, picture, video, audio, iframe, br")) return;
    const imgs = Array.from(para.querySelectorAll("img"));
    if (!imgs.length) return;
    const block = doc.createElement(imgs.length === 1 ? "figure" : "div");
    block.className = imgs.length === 1 ? "sy-figure" : "sy-image-row";
    imgs.forEach(function (img) { block.appendChild(img); });
    para.replaceWith(block);
  });
  root.querySelectorAll('[data-type="NodeSuperBlock"][data-sb-layout="col"]').forEach(function (columns) {
    const children = Array.from(columns.children);
    if (children.length > 1 && children.every((el) => el.matches(".sy-figure, .sy-image-row"))) {
      columns.classList.add("sy-image-columns");
    }
  });
}

function exportAssetName(value) {
  if (!/^\/?assets\//.test(value || "")) return null;
  try {
    const parts = value.replace(/^\/?assets\//, "").split(/[?#]/)[0].split("/").map(decodeURIComponent);
    if (parts.some((part) => !part || /[. ]$|[\x00-\x1f\x7f/\\:<>"|?*]/.test(part))) return null;
    return parts.join("/");
  } catch (error) { return null; }
}

function officeShareSource(value, encoded) {
  if (!/^\/?assets\//.test(value || "") || value.includes("#")) return null;
  const match = /^(\/?assets\/[^?]*)(?:\?box=(\d{14}-[a-z0-9]{7}))?$/.exec(value);
  if (!match) return null;
  let name;
  if (encoded) name = exportAssetName(match[1]);
  else {
    const literal = match[1].replace(/^\/?assets\//, "");
    try { name = exportAssetName("assets/" + literal.split("/").map(encodeURIComponent).join("/")); } catch (_) { return null; }
  }
  if (!name || name.length > 2048 || name.split("/").some(part => part.startsWith(".") || part.length > 240)) return null;
  const ext = /\.(docx|xlsx|pptx)$/i.exec(name)?.[1]?.toLowerCase();
  return ext && {name, box:match[2], ext};
}

function isOfficeFrame(el) {
  return /^\/plugins\/siyuan-office-bridge\/editor\.html(?:[?#]|$)/.test(el.getAttribute("src") || "");
}

function convertOfficeCards(root, doc) {
  root.querySelectorAll("iframe[src]").forEach(function (frame) {
    if (!isOfficeFrame(frame)) return;
    const parent = frame.closest('[data-type="NodeIFrame"]') || frame;
    const url = new URL(frame.getAttribute("src"), "https://siyuan.invalid");
    let source, title;
    if (url.pathname === OFFICE_CARD_PATH && url.origin === "https://siyuan.invalid") {
      const original = officeShareSource(url.searchParams.get("asset"), false);
      const originalAttr = parent.getAttribute(OFFICE_CARD_ATTRIBUTES[0]);
      const latestAttr = parent.getAttribute(OFFICE_CARD_ATTRIBUTES[1]);
      const reference = originalAttr && officeShareSource(originalAttr, true);
      const latest = latestAttr && officeShareSource(latestAttr, true);
      if (original && (!originalAttr || reference && reference.name === original.name && reference.box === original.box) &&
          (!latestAttr || original.box && latest && latest.box === original.box && latest.ext === original.ext)) {
        source = latest || original;
        title = (url.searchParams.get("label") || baseName(original.name)).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,150);
      }
    }
    const card = doc.createElement("section");
    card.className = "sy-office";
    if (source) {
      const header = doc.createElement("header");
      const label = doc.createElement("strong");
      label.textContent = title || "Office 附件";
      const download = doc.createElement("a");
      download.setAttribute("href", "assets/" + source.name.split("/").map(encodeURIComponent).join("/"));
      download.setAttribute("data-ss-office-file", source.ext);
      download.setAttribute("data-ss-office-name", label.textContent);
      download.setAttribute("download", label.textContent);
      download.textContent = "下载附件";
      const preview = doc.createElement("button");
      preview.type = "button";
      preview.setAttribute("data-ss-office-open","");
      preview.textContent = "在线预览";
      header.append(label, preview, download);
      card.append(header);
      const status = doc.createElement("p");
      status.setAttribute("aria-live","polite");
      status.setAttribute("data-ss-office-status","");
      card.append(status);
      const panel = doc.createElement("div");
      panel.setAttribute("data-ss-office-panel","");
      card.append(panel);
    } else card.textContent = "此 Office 卡片没有可分享的附件。";
    parent.replaceWith(card);
  });
  // Never send the note's private references to visitors, even for an
  // older or malformed Office block that could not be converted.
  for (const attr of OFFICE_CARD_ATTRIBUTES) root.querySelectorAll("[" + attr + "]").forEach(el => el.removeAttribute(attr));
}

function prepareMedia(root, settings, assetPrefix) {
  const assets = new Map();
  function collect(el, attr, requireFile, allowSvg) {
    const value = (el.getAttribute(attr) || "").trim();
    if (!/^\/?assets\//.test(value)) return null;
    const name = exportAssetName(value);
    if (!name || ACTIVE_ATTACHMENT_RE.test(name) && !(allowSvg && /\.svg$/i.test(name))) {
      el.removeAttribute(attr);
      return null;
    }
    const raw = value.replace(/^\/?assets\//, "").split(/[?#]/)[0];
    const publishedName = (assetPrefix || "") + name;
    const asset = assets.get(publishedName) || { requireFile: false, sources: new Set([name]) };
    if (el.hasAttribute("data-ss-office-file")) asset.office = true;
    asset.requireFile = requireFile || asset.requireFile;
    if (!/[\\:<>"|?*]/.test(raw) || raw === name) asset.sources.add(raw);
    assets.set(publishedName, asset);
    el.setAttribute(attr, "assets/" + publishedName.split("/").map(encodeURIComponent).join("/") + value.slice(value.search(/[?#]|$/)));
    return name;
  }
  root.querySelectorAll("a[href], audio[src], video[src], source[src]").forEach(function (el) {
    const attr = el.tagName === "A" ? "href" : "src";
    const name = collect(el, attr, true, false);
    if (name && attr === "href" && !/\.(?:pdf|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(name)) {
      if (!el.hasAttribute("data-ss-office-file")) el.setAttribute("download", baseName(name));
    }
  });
  root.querySelectorAll("video[poster]").forEach(function (el) { collect(el, "poster", true, false); });
  root.querySelectorAll("img[srcset], picture source[srcset]").forEach(function (el) {
    if (/(?:^|[\s,])\/?assets\//.test(el.getAttribute("srcset"))) el.removeAttribute("srcset");
  });
  root.querySelectorAll("img[src]").forEach(function (img) {
    const src = img.getAttribute("src");
    const name = collect(img, "src", false, true);
    if (!img.hasAttribute("src")) return;
    img.removeAttribute("data-src");
    img.setAttribute("data-name", baseName(name || src));
    if ((name || /^(?:https?:\/\/|data:image\/)/i.test(src)) && !img.closest("a, button")) {
      img.setAttribute("data-ss-image", "");
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute("aria-label", img.getAttribute("alt") || "Image preview");
    }
    img.setAttribute("decoding", "async");
    img.setAttribute("loading", settings.imageLazy ? "lazy" : "eager");
  });
  return assets;
}

const SHARE_SAFE_ELEMENTS = new Set(("div span p br hr a img picture source video audio h1 h2 h3 h4 h5 h6 ul ol li dl dd dt " +
  "pre code blockquote section article header footer figure figcaption table colgroup col thead tbody tfoot tr td th caption " +
  "b strong em i u s del ins small sub sup mark kbd samp details summary abbr time wbr input " +
  "svg g use defs symbol path rect circle ellipse line polyline polygon text tspan title desc").split(" "));
const SHARE_SAFE_ATTR = /^(?:class|id|style|title|dir|lang|alt|width|height|align|colspan|rowspan|start|reversed|span|scope|open|datetime|type|value|checked|selected|disabled|controls|loop|muted|preload|playsinline|role|aria-[\w-]+|custom-[\w-]+|data-(?:type|subtype|node-id|marker|task|sb-layout|content|language|table-cell-node|url|href|col-id|row-id|width|align|heading-level|auto-direction|tab-index|tab-count|label|theme|callout-type|highlight|flag|wrap)|viewbox|d|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|fill-rule|clip-rule|opacity|transform|preserveaspectratio|points|x|y|cx|cy|r|rx|ry|x1|x2|y1|y2|offset|stop-color|font-size|text-anchor|src|href|xlink:href|poster|data-src)$/i;

function safeShareURL(value, tag, attr) {
  value = String(value || "").trim();
  if (!value || /[\x00-\x1f\x7f\\]/.test(value)) return "";
  if (tag === "use") return /^#icon[\w-]+$/.test(value) ? value : "";
  if (attr === "href" && tag === "a" && /^(?:#|mailto:|tel:)/i.test(value)) return value;
  if (/^\/?assets\//.test(value)) return exportAssetName(value) ? value : "";
  if (tag === "img" && (attr === "src" || attr === "data-src") && SHARE_IMAGE_DATA.test(value)) return value;
  if (!/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.username || url.password) return "";
    if (typeof location !== "undefined" && url.origin === location.origin) {
      return /^\/assets\//.test(url.pathname) && exportAssetName(url.pathname) ? url.pathname + url.search + url.hash : "";
    }
    return url.href;
  } catch (_) { return ""; }
}

function sanitizeReadonlyBlocks(root) {
  // Strip page-runtime hooks from imported HTML before creating our own controls.
  root.querySelectorAll("*").forEach(el => Array.from(el.attributes).forEach(attr => {
    if (/^data-(?:ss-|action$)/i.test(attr.name) || attr.name === "id" && /^sy-|^ss-|^icon/i.test(attr.value)) el.removeAttribute(attr.name);
  }));
  convertOfficeCards(root, root.ownerDocument);
  root.querySelectorAll("script,style,link,meta,base,template,object,embed,applet,iframe,foreignObject,form,select,textarea,button:not([data-ss-office-open])").forEach(el => {
    if (el.tagName === "IFRAME") {
      const message = root.ownerDocument.createElement("span");
      message.className = "ss-editor-unavailable";
      message.textContent = t("reader.embeddedUnavailable");
      el.replaceWith(message);
    } else if (el.tagName === "FORM") {
      el.replaceWith(...el.childNodes);
    } else el.remove();
  });
  root.querySelectorAll("*").forEach(el => {
    const tag = el.localName.toLowerCase();
    if (el.hasAttribute("data-ss-office-open")) return; // Created by convertOfficeCards.
    if (!SHARE_SAFE_ELEMENTS.has(tag)) {
      // Do not carry custom elements into the public origin where they could be upgraded.
      el.replaceWith(...el.childNodes);
      return;
    }
    if (tag === "input") {
      if (!/^(?:checkbox|radio)$/i.test(el.getAttribute("type") || "")) { el.remove(); return; }
      el.setAttribute("disabled", "");
    }
    Array.from(el.attributes).forEach(attr => {
      const name = attr.name.toLowerCase(), value = attr.value;
      if (/^data-ss-office-(?:file|name|status|panel)$/.test(name)) return; // plugin-generated only
      if (name === "download" && el.hasAttribute("data-ss-office-file")) return;
      if (!SHARE_SAFE_ATTR.test(name) || /^custom-(?:data-assets-|.*(?:token|secret|password|private))/i.test(name)) {
        el.removeAttribute(attr.name); return;
      }
      if (name === "style") {
        // Keep the editor's block/inline layout and colors, but not fetching or overlays.
        if (!el.style) { el.removeAttribute(name); return; }
        for (const prop of Array.from(el.style)) {
          const decoded = decodeCSSEscapes(el.style.getPropertyValue(prop));
          if (/(?:url|image-set|src|attr|expression)\s*\(/i.test(decoded) ||
              /^(?:z-index|inset|position|(?:pointer|touch)-events|content|behavior|-moz-binding)/i.test(prop)) el.style.removeProperty(prop);
        }
        if (!el.style.length) el.removeAttribute(name);
      } else if (/^(?:src|href|poster|data-src|xlink:href)$/.test(name)) {
        if ((/^(?:href|xlink:href)$/.test(name) && tag !== "a" && tag !== "use") ||
            (/^(?:src|poster|data-src)$/.test(name) && !/^(?:img|audio|video|source)$/.test(tag))) {
          el.removeAttribute(attr.name);
          return;
        }
        const safe = safeShareURL(value, tag, name);
        if (safe) el.setAttribute(attr.name, safe);
        else el.removeAttribute(attr.name);
      } else if (name === "data-href" || name === "data-url") {
        const safe = safeShareURL(value, "a", "href");
        if (safe) el.setAttribute(attr.name, safe);
        else el.removeAttribute(attr.name);
      } else if (/^(?:fill|stroke)$/.test(name) && /url\s*\(/i.test(decodeCSSEscapes(value))) {
        el.removeAttribute(attr.name);
      }
    });
    if (tag === "img" && !el.hasAttribute("src") && el.hasAttribute("data-src")) el.setAttribute("src", el.getAttribute("data-src"));
    if (tag === "video" || tag === "audio") el.setAttribute("controls", "");
    // Some theme and base selectors distinguish the editor's inner text container
    // by the presence of this attribute; preserve the selector, not editability.
    if (!el.hasAttribute("contenteditable") && (el.matches(".p > div:first-child, .h1 > div:first-child, .h2 > div:first-child, .h3 > div:first-child, .h4 > div:first-child, .h5 > div:first-child, .h6 > div:first-child") ||
        el.matches('.code-block .hljs > div:nth-child(2)'))) el.setAttribute("contenteditable", "false");
  });
  root.querySelectorAll('[data-type~="a"][data-href]:not(a)').forEach(el => {
    if (el.closest("a")) return;
    const link = root.ownerDocument.createElement("a");
    for (const attr of Array.from(el.attributes)) link.setAttribute(attr.name, attr.value);
    link.setAttribute("href", el.getAttribute("data-href"));
    link.append(...el.childNodes);
    el.replaceWith(link);
  });
}

function normalizeEditorContent(content, settings, attrs, title) {
  const parsed = new DOMParser().parseFromString("<!doctype html><html><body>" + String(content || "") + "</body></html>", "text/html");
  const root = parsed.body;
  sanitizeReadonlyBlocks(root);
  const coverValue = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]+))\s*\)/i.exec(attrs["title-img"] || "");
  const coverURL = coverValue && safeShareURL(coverValue[1] || coverValue[2] || coverValue[3], "img", "src");
  const details = folderCardDetails(attrs);
  const first = root.firstElementChild;
  const firstImage = first?.querySelector("img");
  const coverImg = coverURL && firstImage && (
    firstImage.getAttribute("src") === coverURL ||
    exportAssetName(coverURL) && exportAssetName(firstImage.getAttribute("src")) === exportAssetName(coverURL)
  ) ? firstImage : null;
  const surface = parsed.createElement("div");
  surface.className = "protyle ss-editor-surface";
  const flow = parsed.createElement("div");
  flow.className = "protyle-content ss-editor-flow";
  if (coverURL || details.cover) {
    const cover = parsed.createElement("div");
    cover.className = "protyle-background ss-editor-cover";
    if (coverURL) {
      const img = coverImg || parsed.createElement("img");
      img.setAttribute("src", coverURL);
      img.setAttribute("alt", title);
      const y = /background-position\s*:\s*[\d.]+%\s+([\d.]+)%/i.exec(attrs["title-img"]);
      if (y) img.style.objectPosition = "50% " + Math.min(100, +y[1]) + "%";
      cover.append(img);
    } else cover.style.backgroundImage = details.cover;
    if (coverImg && !first.textContent.trim() && !first.querySelector("img,audio,video,table")) first.remove();
    flow.append(cover);
  }
  const titleFrame = parsed.createElement("header");
  titleFrame.className = "protyle-title ss-editor-frame";
  if (details.emoji || details.tags.length) {
    const metadata = parsed.createElement("div");
    metadata.className = "protyle-background__ia ss-editor-meta";
    if (details.emoji) {
      const icon = parsed.createElement("span");
      icon.className = "ss-editor-emoji";
      icon.textContent = details.emoji;
      metadata.append(icon);
    }
    details.tags.forEach(tag => {
      const chip = parsed.createElement("span");
      chip.className = "b3-chip";
      chip.textContent = tag;
      metadata.append(chip);
    });
    titleFrame.append(metadata);
  }
  const heading = parsed.createElement("h1");
  heading.className = "protyle-title__input";
  heading.textContent = title;
  titleFrame.append(heading);
  const body = parsed.createElement("div");
  body.className = "protyle-wysiwyg ss-editor-frame";
  body.setAttribute("data-readonly", "true");
  body.setAttribute("contenteditable", "false");
  body.append(...root.childNodes);
  body.querySelectorAll('[data-type="NodeHeading"]').forEach(el => {
    el.setAttribute("role", "heading");
    el.setAttribute("aria-level", (/^h([1-6])$/.exec(el.getAttribute("data-subtype")) || [])[1] || "2");
    if (!el.id && /^[\w-]+$/.test(el.dataset.nodeId || "")) el.id = el.dataset.nodeId;
  });
  body.querySelectorAll('.li[data-subtype="t"] > .protyle-action--task').forEach(el => {
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-disabled", "true");
    el.setAttribute("aria-checked", String(el.parentElement.classList.contains("protyle-task--done") || !!el.querySelector('use[href="#iconCheck"], use[xlink\\:href="#iconCheck"]')));
  });
  body.querySelectorAll(".code-block .protyle-action__copy").forEach(el => {
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-label", t("reader.copyCode"));
  });
  body.querySelectorAll('[data-subtype="math"][data-content]').forEach(el => {
    if (!el.textContent.trim()) el.textContent = el.getAttribute("data-content");
  });
  // No active plugins or widget scripts are shipped to a public page. For
  // renderer-specific blocks, keep readable source rather than an empty spinner.
  body.querySelectorAll(".render-node[data-content]:not([data-subtype=math])").forEach(el => {
    if (el.textContent.trim() || el.querySelector("svg,img,table")) return;
    const source = parsed.createElement("pre");
    source.className = "ss-editor-render-source";
    source.textContent = el.getAttribute("data-content");
    el.append(source);
  });
  flow.append(titleFrame, body);
  surface.append(flow);
  root.append(surface);
  const assets = prepareMedia(root, settings);
  return { root, html: root.innerHTML, assets, words: (body.textContent || "").replace(/\s+/g, "").length };
}

function markHeadings(root) {
  root.querySelectorAll("h1, h2, h3").forEach(function (heading, index) {
    if (!heading.id) heading.id = "sy-h-" + (index + 1);
  });
}

function markTasks(root) {
  Array.from(root.querySelectorAll(".sy-task__box")).forEach(function (el) {
    if (el.tagName === "INPUT") {
      el.setAttribute("disabled", "disabled");
      el.setAttribute("aria-disabled", "true");
    } else {
      el.setAttribute("role", "checkbox");
      el.setAttribute("aria-disabled", "true");
      el.setAttribute("tabindex", "-1");
    }
    const checked = el.classList.contains("sy-task__box--checked") || el.getAttribute("checked") === "checked";
    el.setAttribute("aria-checked", checked ? "true" : "false");
  });
}

// 保留段首人工输入的半角空格，不影响段内的折行和空白。
function preserveParagraphBeginningSpaces(root, doc) {
  root.querySelectorAll("p").forEach(function (para) {
    if (!para.textContent.trim()) return;
    let node = para.firstChild;
    while (node && node.nodeType === 1 && node.matches("span, a, strong, b, em, i, u, s, del, ins, mark")) {
      node = node.firstChild;
    }
    if (!node || node.nodeType !== 3 || /^\s*[\r\n]/.test(node.data)) return;
    const prefix = /^\u200b*[ \t]+/.exec(node.data);
    if (!prefix) return;
    const spaces = doc.createElement("span");
    spaces.className = "sy-para-leading-space";
    spaces.textContent = prefix[0];
    node.deleteData(0, prefix[0].length);
    node.parentNode.insertBefore(spaces, node);
  });
}

const FOLDER_MARKER = "custom-encrypted-folders-directory";
const FOLDER_PAGE_SIZE = 100;
const FOLDER_MAX_ENTRIES = 300;
const FOLDER_MAX_DEPTH = 32;
const FOLDER_NODE_ID = /^\d{14}-[a-z0-9]{7}$/;

function folderPanelId(id) {
  return "sy-folder-" + id;
}

const FOLDER_UI_PATHS = {
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  document: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/>',
  right: '<path d="m9 18 6-6-6-6"/>'
};

function folderIcon(kind) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    FOLDER_UI_PATHS[kind] + '</svg>';
}

function folderEntryKind(entry) {
  return entry.marked || entry.children.length || !entry.parentId ? "folder" : "document";
}

function folderCardDetails(attrs) {
  let emoji = "";
  if (typeof attrs.icon === "string" && /^(?:[0-9a-f]{1,6}-){0,15}[0-9a-f]{1,6}$/i.test(attrs.icon)) {
    try { emoji = String.fromCodePoint(...attrs.icon.split("-").map((hex) => parseInt(hex, 16))); }
    catch (error) { /* 无效码位使用默认图标。 */ }
  }
  const tags = typeof attrs.tags === "string" ? [...new Set(attrs.tags.split(",").map((tag) => tag.trim()).filter(Boolean))] : [];
  let cover = "";
  if (typeof attrs["title-img"] === "string" && attrs["title-img"]) {
    const style = document.createElement("span").style;
    const value = attrs["title-img"];
    style.cssText = (globalThis.Lute && typeof globalThis.Lute.UnEscapeHTMLStr === "function" ?
      globalThis.Lute.UnEscapeHTMLStr(value) : value) || "";
    const image = style.backgroundImage;
    // 只发布渐变，不带出题头的私有或外部地址。
    const flat = image.replace(/(?:rgba?|hsla?|oklch|color)\([\w\s#%,.+\/-]+\)/gi, "color");
    if (/^(?:linear|radial)-gradient\([\w\s#%,.+\/-]+\)$/i.test(flat)) cover = image;
  }
  return { emoji: emoji, tags: tags, cover: cover };
}

function folderPanelLink(entry, current) {
  const name = esc(entry.name);
  const text = '<span class="protyle-breadcrumb__text protyle-breadcrumb__text--ellipsis">' + name + '</span>';
  const icon = !entry.parentId || (current && folderEntryKind(entry) === "document") ? folderIcon(folderEntryKind(entry)) : "";
  return current ? '<span class="protyle-breadcrumb__item protyle-breadcrumb__item--active" aria-current="location" title="' + name + '">' + icon + text + '</span>' :
    '<a class="protyle-breadcrumb__item" title="' + name + '" href="#' + folderPanelId(entry.id) + '">' + icon + text + '</a>';
}

function renderFolderCard(entry) {
  const kind = folderEntryKind(entry);
  const name = esc(entry.name);
  const details = entry.card;
  const cover = details.cover ? '<span class="encrypted-folders__cover" aria-hidden="true" style="background-image:' + esc(details.cover) + '"></span>' : '';
  const icon = '<span class="encrypted-folders__card-icon" aria-hidden="true">' + (details.emoji ? esc(details.emoji) : folderIcon(kind)) + '</span>';
  const tags = details.tags;
  const chip = (tag) => '<span class="b3-chip b3-chip--small encrypted-folders__tag"><span class="encrypted-folders__tag-text">' + esc(tag) + '</span></span>';
  const footer = tags.length ? '<span class="encrypted-folders__tags" title="' + esc(tags.join(" / ")) + '">' +
    tags.slice(0, 2).map(chip).join("") + (tags.length > 2 ? chip("+" + (tags.length - 2)) : "") + '</span>' :
    '<span class="encrypted-folders__kind">' + esc(t(kind === "folder" ? "folder.typeFolder" : "folder.typeDocument")) + '</span>';
  return '<li class="encrypted-folders__card" data-kind="' + kind + '"><a class="b3-list-item encrypted-folders__tile" href="#' + folderPanelId(entry.id) + '" title="' + name + '">' +
    cover + '<span class="encrypted-folders__card-body">' + icon + '<span class="encrypted-folders__name">' + name + '</span>' +
    '<span class="encrypted-folders__footer">' + footer + '</span></span></a></li>';
}

function renderFolderEntry(entry, entries, body) {
  const ancestors = [entry];
  while (ancestors[0].parentId) ancestors.unshift(entries.get(ancestors[0].parentId));
  const separator = '<span class="protyle-breadcrumb__arrow encrypted-folders__separator" aria-hidden="true">' + folderIcon("right") + '</span>';
  const breadcrumbs = '<nav class="protyle-breadcrumb__bar encrypted-folders__header" tabindex="-1" aria-label="' + esc(t("folder.path")) + '">' +
    ancestors.map((item) => folderPanelLink(item, item === entry)).join(separator) + '</nav>';
  const isFolder = folderEntryKind(entry) === "folder";
  const empty = (key) => '<div class="encrypted-folders__empty" role="status">' + folderIcon(isFolder ? "folder" : "document") + '<span>' + esc(t(key)) + '</span></div>';
  const cards = entry.children.length ? '<ul class="encrypted-folders__grid">' + entry.children.map((id) => renderFolderCard(entries.get(id))).join("") + '</ul>' :
    isFolder ? empty("folder.empty") : '';
  const content = body ? '<div class="sy-folder-body"><h2 tabindex="-1">' + esc(entry.name) + '</h2>' + body + '</div>' :
    !isFolder ? empty("folder.emptyDocument") : '';
  return '<section class="sy-folder-panel" id="' + folderPanelId(entry.id) + '">' + breadcrumbs +
    '<div class="encrypted-folders__content">' + cards + content + '</div></section>';
}

// 各篇正文的锚点在同一个页面中保持唯一。
function scopeFolderAnchors(root, id) {
  const ids = new Map();
  root.querySelectorAll("[id]").forEach(function (el, index) {
    const original = el.id;
    el.id = "sy-note-" + id + "-" + (index + 1);
    if (!ids.has(original)) ids.set(original, el.id);
  });
  root.querySelectorAll('a[href^="#"]').forEach(function (link) {
    let original = link.getAttribute("href").slice(1);
    try { original = decodeURIComponent(original); } catch (error) { /* 保留原始锚点。 */ }
    if (ids.has(original)) link.setAttribute("href", "#" + ids.get(original));
  });
}

function folderNavigationRuntime() {
  var container = document.querySelector(".sy-folder-share");
  if (!container) return;
  var panels = Array.from(container.children);
  if (!panels.length) return;
  function showPanel(focus) {
    var id = location.hash.slice(1);
    var target;
    try { target = document.getElementById(decodeURIComponent(id)); } catch (error) { /* 无效的片段回到目录。 */ }
    var panel = target && target.closest(".sy-folder-panel");
    if (panels.indexOf(panel) === -1) panel = panels[0];
    panels.forEach(function (item) { item.hidden = item !== panel; });
    if (focus) {
      var heading = panel.querySelector(".sy-folder-body > h2[tabindex]") || panel.querySelector(".encrypted-folders__header");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
    if (id || focus) {
      var scrollTarget = target && panel.contains(target) ? target : panel;
      if (scrollTarget.scrollIntoView) scrollTarget.scrollIntoView();
    }
  }
  showPanel(false);
  window.addEventListener("hashchange", function () { showPanel(true); });
}


function normalizeContent(content, settings, assetPrefix) {
  const parser = new DOMParser();
  const source = "<!doctype html><html><body><div id=\"ss-root\">" + String(content || "") + "</div></body></html>";
  const parsed = parser.parseFromString(source, "text/html");
  const root = parsed.getElementById("ss-root");
  if (!root) return { html: "", assets: new Map(), words: 0 };

  wrapCodeBlocks(root, parsed);
  convertCallouts(root, parsed);
  wrapMath(root, parsed);
  wrapTables(root, parsed);
  convertOfficeCards(root, parsed);
  sanitizeTree(root);
  convertSemanticBlocks(root, parsed);
  extractImageBlocks(root, parsed);
  preserveParagraphBeginningSpaces(root, parsed);
  const assets = prepareMedia(root, settings, assetPrefix);
  markHeadings(root);
  markTasks(root);

  return {
    root: root,
    html: root.innerHTML,
    assets: assets,
    words: String(root.textContent || "").replace(/\s+/g, "").length
  };
}

// 正文里的第一个标题块若与文档标题完全相同，就是重复标题：页头已经显示过一次
function stripDuplicateTitle(normalized, title) {
  const root = normalized && normalized.root;
  const target = String(title || "").replace(/\s+/g, " ").trim();
  if (!root || !target) return false;
  const first = root.firstElementChild;
  if (!first) return false;
  const subtype = String(first.getAttribute("data-subtype") || "").toLowerCase();
  const type = String(first.getAttribute("data-type") || "");
  const isHeading = first.tagName === "H1" || first.tagName === "H2" ||
    subtype === "h1" || subtype === "h2" || type === "NodeHeading";
  if (!isHeading) return false;
  const text = String(first.textContent || "").replace(/\s+/g, " ").trim();
  if (!text || text !== target) return false;
  first.parentNode.removeChild(first);
  return true;
}

// ---------------------------------------------------------------- 共享资源

// Export the *appearance*, not the live editor or its credentials. The saved document is
// exported separately by the kernel, so scrolling/virtualization and unsaved DOM don't
// determine which blocks are included in the share.
const EDITOR_BASE_STYLE = "/stage/build/export/base.css";
const EDITOR_STYLE_FILE = /^\/(?:appearance\/(?:themes|fonts|custom-fonts)\/|stage\/(?:build\/export|protyle)\/)/i;
const EDITOR_STYLE_MEDIA = /\.(?:woff2?|ttf|otf|svg|png|jpe?g|webp|avif|gif|bmp|ico)$/i;
const SHARE_IMAGE_DATA = /^data:image\/(?:svg\+xml|png|jpe?g|webp|avif|gif|bmp|x-icon)(?:[;,])/i;

function readEditorAppearance(host) {
  const root = host.documentElement;
  const config = host.defaultView?.siyuan?.config || {};
  const appearance = config.appearance || {};
  const editor = config.editor || {};
  const theme = root.dataset.themeMode === "dark" || (!root.dataset.themeMode && appearance.mode === 1) ? "dark" : "light";
  const light = root.dataset.lightTheme || appearance.themeLight || "daylight";
  const dark = root.dataset.darkTheme || appearance.themeDark || "midnight";
  const name = theme === "dark" ? dark : light;
  const builtin = theme === "dark" ? "midnight" : "daylight";
  const themePath = name => "/appearance/themes/" + encodeURIComponent(name) + "/theme.css";
  const attr = (id, key) => host.getElementById(id)?.getAttribute(key);
  const base = new URL(host.baseURI);
  const matchingLink = (id, name) => {
    const value = attr(id, "href");
    try {
      if (value && decodeURIComponent(new URL(value, base).pathname) === decodeURIComponent(themePath(name))) return value;
    } catch (_) { /* Invalid or stale style link; use the configured theme. */ }
    return themePath(name);
  };
  const sheets = [EDITOR_BASE_STYLE + (Constants.SIYUAN_VERSION ? "?v=" + encodeURIComponent(Constants.SIYUAN_VERSION) : ""),
    matchingLink("themeDefaultStyle", builtin)];
  if (name !== builtin) sheets.push(matchingLink("themeStyle", name));
  const inline = Array.from(host.querySelectorAll("style#siyuanStyle, style[id^=snippetCSS]"))
    .filter(el => !el.sheet?.disabled).map(el => el.textContent || "");
  const fontSize = Math.max(10, Math.min(96, Number(editor.fontSize) || 16));
  const fullWidth = editor.fullWidth !== false;
  const frontend = root.dataset.frontend || "";
  const backend = root.dataset.backend || "";
  const language = root.lang || "zh-CN";
  const bodyClasses = Array.from(host.body?.classList || []).filter(name => /^body--(?:windows|mac|linux|android|ios|desktop|mobile|compact|pad|browser)$/.test(name));
  const revision = md5Hex(JSON.stringify([PLUGIN_VERSION, theme, light, dark, sheets, inline, fontSize, fullWidth, frontend, backend, language, bodyClasses]));
  return { base, theme, light, dark, sheets, inline, fontSize, fullWidth, frontend, backend, language, bodyClasses, revision };
}

function decodeCSSEscapes(value) {
  return value.replace(/\\(?:([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\r\n\f])|(.))/gi,
    (_, code, line, char) => code ? String.fromCodePoint(Math.min(0x10ffff, parseInt(code, 16)) || 0xfffd) : line ? "" : char);
}

function cssArgument(value) {
  value = value.trim();
  return decodeCSSEscapes(/^["']/.test(value) ? value.slice(1, -1) : value);
}

function themeAssetURL(value, base, origin, extension) {
  try {
    const url = new URL(value, base);
    const decoded = decodeURIComponent(url.pathname);
    if (url.origin !== origin || url.username || url.password || !EDITOR_STYLE_FILE.test(decoded) ||
        !extension.test(decoded) || /[\\\x00-\x1f]/.test(decoded) || decoded.split("/").some(part => part === "." || part === "..")) return null;
    return url;
  } catch (_) { return null; }
}

async function collectEditorStyles(appearance) {
  const memo = new Map();
  let budget = 5 * 1024 * 1024;
  let requestCount = 0;
  async function read(url, limit) {
    const key = url.pathname + url.search;
    if (memo.has(key)) return memo.get(key);
    if (++requestCount > 80 || budget <= 0) return null;
    const task = (async () => {
      try {
        const headers = Constants.SIYUAN_APPID ? { "X-SiYuan-App-ID": Constants.SIYUAN_APPID } : {};
        const response = await fetch(key, { headers, credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(4000) });
        if (!response.ok || response.status === 202 || Number(response.headers.get("content-length")) > limit ||
            /^(?:text\/html|application\/json)(?:[;\s]|$)/i.test(response.headers.get("content-type") || "")) return null;
        const size = Math.min(limit, budget);
        const reader = response.body?.getReader();
        if (!reader) return null;
        const chunks = [];
        let length = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > size) { await reader.cancel(); return null; }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
        if (length > budget) return null;
        budget -= length;
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        return bytes;
      } catch (_) { return null; }
    })();
    memo.set(key, task);
    return task;
  }
  async function sheet(href, base, ancestors) {
    const url = themeAssetURL(href, base, appearance.base.origin, /\.css$/i);
    if (!url || ancestors.length >= 8 || ancestors.includes(url.pathname)) return "";
    const bytes = await read(url, 2 * 1024 * 1024);
    return bytes ? rewrite(decodeUtf8(bytes), url, ancestors.concat(url.pathname)) : "";
  }
  async function rewrite(css, base, ancestors) {
    // Match CSS comments, strings, escaped identifiers and URL tokens rather than
    // replacing paths in strings/comments. Never forward an unrecognized import/URL.
    const str = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/.source;
    const ident = /(?:[\w-]|\\(?:[\da-f]{1,6}(?:\r\n|[ \t\r\n\f])?|[^\r\n\f]))+/.source;
    const arg = "(?:" + str + "|(?:\\\\[\\s\\S]|[^)\"'\\\\])*)";
    const tokens = new RegExp("/\\*[\\s\\S]*?\\*/|(" + str + ")|(@?" + ident + ")", "gi");
    const out = [];
    let start = 0, match;
    while ((match = tokens.exec(css)) !== null) {
      out.push(css.slice(start, match.index));
      let replacement = match[0];
      const word = match[2] && decodeCSSEscapes(match[2]).toLowerCase();
      if (!match[1] && !word) replacement = "";
      if (word === "@import") {
        const rule = new RegExp("^\\s*(?:(" + str + ")|" + ident + "\\s*\\(\\s*(" + arg + ")\\s*\\))\\s*([^;{}]*);", "i").exec(css.slice(tokens.lastIndex));
        // Only inline unconditional imports and simple media-qualified imports;
        // an unsupported prelude is dropped rather than becoming a network load.
        const end = rule ? rule[0].length : (css.slice(tokens.lastIndex).match(/^[^;{}]*;/) || [""])[0].length;
        tokens.lastIndex += end;
        replacement = "";
        if (rule && (!rule[3] || /^(?:\(|screen\b|all\b|print\b)/i.test(rule[3]))) {
          const nested = await sheet(cssArgument(rule[1] || rule[2]), base, ancestors);
          if (nested) replacement = rule[3] ? "@media " + rule[3] + " {\n" + nested + "\n}\n" : nested;
        }
      } else if (word === "url" || word === "src") {
        const urlToken = new RegExp("^\\s*\\(\\s*(" + arg + ")\\s*\\)").exec(css.slice(tokens.lastIndex));
        if (urlToken) {
          tokens.lastIndex += urlToken[0].length;
          const value = cssArgument(urlToken[1]);
          let source = /^(?:data:(?:image\/|font\/|application\/font-)|#[\w.-]+$)/i.test(value) ? value : "";
          const url = !source && themeAssetURL(value, base, appearance.base.origin, EDITOR_STYLE_MEDIA);
          if (url) {
            const data = await read(url, 2 * 1024 * 1024);
            if (data) source = "data:" + mimeOf(url.pathname) + ";base64," + bytesToBase64(data) + url.hash;
          }
          replacement = source ? "url(" + JSON.stringify(source.replace(/[\r\n\f]/g, "")) + ")" : "none";
        }
      } else if (word === "image" || word === "image-set" || word === "-webkit-image-set") {
        // Unlike url(), bare strings in image-set() can initiate requests.
        // Turning this uncommon helper into an invalid function is safer than copying it.
        replacement = "ss-unsupported-image-set";
      } else if (word === "prefers-color-scheme") {
        const mode = /^\s*:\s*(dark|light)\b/i.exec(css.slice(tokens.lastIndex));
        if (mode) {
          tokens.lastIndex += mode[0].length;
          replacement = mode[1].toLowerCase() === appearance.theme ? "min-width:0px" : "max-width:-1px";
        }
      }
      out.push(replacement);
      start = tokens.lastIndex;
    }
    return out.join("") + css.slice(start);
  }
  const css = [];
  for (const href of appearance.sheets) css.push(await sheet(href, appearance.base, []));
  const noBase = !css[0];
  const fallback = noBase || css.slice(1).some(style => !style);
  for (const inline of appearance.inline) css.push(await rewrite(inline.slice(0, 500000), appearance.base, []));
  return Object.assign({}, appearance, { css: css.join("\n"), fallback, noBase });
}

const EDITOR_SHARE_ICONS = '<svg aria-hidden="true" width="0" height="0" style="position:absolute;overflow:hidden"><defs>' +
  '<symbol id="iconDot" viewBox="0 0 32 32"><circle cx="16" cy="16" r="7"/></symbol>' +
  '<symbol id="iconCheck" viewBox="0 0 32 32"><path d="M3 3h26v26H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="m8 15 5 6 11-12" fill="none" stroke="currentColor" stroke-width="3"/></symbol>' +
  '<symbol id="iconUncheck" viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="3" fill="none" stroke="currentColor" stroke-width="2"/></symbol>' +
  '<symbol id="iconCopy" viewBox="0 0 16 16"><path d="M6 5h7v9H6zM3 11V2h7" fill="none" stroke="currentColor"/></symbol>' +
  '</defs></svg>';

const EDITOR_SHARE_CSS = /* css */ `
:root[data-theme-mode] { --sy-paper: var(--b3-theme-background,light-dark(#fff,#1e1e1e)); --sy-ink: var(--b3-theme-on-background,light-dark(#222,#dadada)); }
html[data-ss-presentation="editor"],html[data-ss-presentation="editor"] body{height:auto;min-height:100%;overflow:visible}
html[data-ss-presentation="editor"] body{margin:0;display:block;background:var(--sy-paper);color:var(--sy-ink)}
[data-ss-presentation="editor"] [data-action="toggle-theme"]{display:none}
[data-ss-presentation="editor"] .sy-layout{padding:0 0 var(--sy-sp-20);max-width:none}
[data-ss-presentation="editor"] .sy-editor-article{--ss-gutter:clamp(24px,7.3vw,112px);--ss-note-width:none;min-width:0;margin:0}
[data-ss-presentation="editor"][data-width="standard"] .sy-editor-article{--ss-note-width:57rem;--ss-gutter:clamp(16px,5vw,48px)}
[data-ss-presentation="editor"][data-width="full"] .sy-editor-article{--ss-gutter:clamp(12px,2vw,32px)}
.ss-editor-surface{display:block;min-width:0;height:auto;overflow:visible;background:var(--sy-paper);font-family:var(--b3-font-family-protyle,var(--b3-font-family,var(--sy-font-body)))}
.ss-editor-surface .ss-editor-flow{height:auto;overflow:visible}
.ss-editor-surface .ss-editor-frame{box-sizing:border-box;max-width:var(--ss-note-width);margin-inline:auto;padding-inline:var(--ss-gutter)}
.ss-editor-surface .protyle-title.ss-editor-frame{display:block;margin-top:0;padding-top:clamp(24px,4vw,64px);margin-bottom:clamp(14px,2vw,36px)}
.ss-editor-surface :where(.protyle-title__input){padding:0 .08em;min-height:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.2;font-size:calc(var(--b3-font-size-editor,var(--ss-editor-size,16px)) * 2.25);font-weight:700}
.ss-editor-surface .protyle-title__input::before{content:none}
.ss-editor-surface .protyle-title__input{margin:0}
.ss-editor-surface .ss-editor-meta{display:flex;flex-wrap:wrap;align-items:center;gap:.5em;margin-bottom:.4em}
.ss-editor-surface .ss-editor-emoji{font-size:1.6em}
.ss-editor-surface .protyle-wysiwyg.ss-editor-frame{padding-top:8px;padding-bottom:24px;min-height:0;overflow-wrap:anywhere;overflow-x:visible;
  font-size:var(--b3-font-size-editor,var(--ss-editor-size,16px))}
.ss-editor-surface .protyle-wysiwyg [data-node-id]{scroll-margin-top:5rem}
.ss-editor-surface :is(img,video){max-width:100%;height:auto}
.ss-editor-surface .table > div:first-child,.ss-editor-surface pre{max-width:100%;overflow:auto}
.ss-editor-surface :is(.protyle-action__drag,.protyle-block-resize,.protyle-icons,.protyle-image-resize,.table__resize,.table__select){display:none!important}
.ss-editor-surface .protyle-action__copy{cursor:pointer}
.ss-editor-surface img[data-ss-image]{cursor:zoom-in}
.ss-editor-surface .protyle-wysiwyg .li > .protyle-action,.ss-editor-surface .protyle-wysiwyg .protyle-attr{pointer-events:none}
.ss-editor-surface .protyle-wysiwyg .hljs [contenteditable=false]{white-space:pre-wrap;overflow-wrap:anywhere}
.ss-editor-surface .ss-editor-render-source{white-space:pre-wrap;padding:.75em;color:var(--b3-theme-on-surface,var(--sy-ink-muted))}
.ss-editor-surface .ss-editor-cover{margin:0;height:clamp(120px,23vw,320px);overflow:hidden}
.ss-editor-surface .ss-editor-cover img{display:block;width:100%;height:100%;object-fit:cover}
[data-ss-presentation="editor"] .sy-footer{max-width:57rem;padding-inline:clamp(16px,5vw,48px)}
.ss-editor-no-base .protyle-wysiwyg{line-height:1.65}
.ss-editor-no-base .protyle-wysiwyg :is(.h1,.h2,.h3,.h4,.h5,.h6){font-weight:700;line-height:1.3;margin-block:1em .45em}
.ss-editor-no-base .protyle-wysiwyg .h1{font-size:1.72em}.ss-editor-no-base .protyle-wysiwyg .h2{font-size:1.48em}.ss-editor-no-base .protyle-wysiwyg .h3{font-size:1.25em}
.ss-editor-no-base .protyle-wysiwyg .p{margin-block:.35em;white-space:pre-wrap}
.ss-editor-no-base .protyle-wysiwyg .bq{border-inline-start:4px solid var(--b3-border-color,#d6d9dd);padding-inline-start:.65em;color:var(--b3-theme-on-surface,#68707b);margin-block:.6em}
.ss-editor-no-base .protyle-wysiwyg .li{position:relative;padding-inline-start:1.45em}
.ss-editor-no-base .protyle-wysiwyg .li .list{border-inline-start:1px solid var(--b3-border-color,#d6d9dd)}
.ss-editor-no-base .protyle-wysiwyg .li > .protyle-action{position:absolute;inset-inline-start:0;top:0;line-height:1.65}
.ss-editor-no-base .protyle-wysiwyg svg{width:1em;height:1em;fill:currentColor}
.ss-editor-no-base .protyle-wysiwyg .hljs{white-space:pre-wrap}
@media print{[data-ss-presentation="editor"] .sy-editor-article{--ss-gutter:0}.ss-editor-surface .protyle-title.ss-editor-frame{padding-top:0}}
`;

async function fetchFirstAvailable(paths) {
  for (let i = 0; i < paths.length; i++) {
    try {
      const bytes = await getBytes(paths[i], { method: "GET" });
      if (bytes && bytes.length > 128) return { bytes: bytes, path: paths[i] };
    } catch (e) { /* 继续尝试下一个候选路径 */ }
  }
  return null;
}

function fontUrlsFromCss(css) {
  const names = [];
  const re = /url\(\s*['"]?(fonts\/[A-Za-z0-9._-]+\.woff2?)['"]?\s*\)/g;
  let match;
  while ((match = re.exec(css)) !== null) {
    if (names.indexOf(match[1]) < 0) names.push(match[1]);
  }
  return names;
}

// 首次发布时把高亮与公式资源写到 public/_static/，后续页面只写自己的正文和图片
async function ensureSharedAssets(settings) {
  const root = "/data/public/" + settings.staticDir;
  const result = {
    ready: false, generated: false, root: root, katex: false, highlight: false,
    katexCssBytes: null, katexJsBytes: null, mhchemBytes: null, highlightBytes: null, fonts: {}
  };
  try {
    const entries = await listDir(root);
    if (entries.some(function (item) { return item.name === "manifest.json"; })) {
      const manifest = JSON.parse(await readText(root + "/manifest.json"));
      if (manifest && manifest.version === PLUGIN_VERSION) {
        result.ready = result.katex = result.highlight = true;
        try {
          result.katexCssBytes = await getBytes(root + "/katex/katex.min.css", { method: "GET" });
          result.katexJsBytes = await getBytes(root + "/katex/katex.min.js", { method: "GET" });
          result.mhchemBytes = await getBytes(root + "/katex/mhchem.min.js", { method: "GET" });
          result.highlightBytes = await getBytes(root + "/highlight/highlight.min.js", { method: "GET" });
        } catch (e) { /* 单文件模式所需字节读取失败时按无资源降级 */ }
        result.mhchemKnown = !!result.mhchemBytes;
        return result;
      }
    }
  } catch (e) { /* 目录不存在时继续发布资源 */ }

  const katexCss = await fetchFirstAvailable(STAGE_KATEX_CSS);
  const katexJs = await fetchFirstAvailable(STAGE_KATEX_JS);
  const mhchem = await fetchFirstAvailable(STAGE_MHCHEM);
  const highlight = await fetchFirstAvailable(STAGE_HIGHLIGHT);

  result.katexCssBytes = katexCss ? katexCss.bytes : null;
  result.katexJsBytes = katexJs ? katexJs.bytes : null;
  result.mhchemBytes = mhchem ? mhchem.bytes : null;
  result.mhchemKnown = !!mhchem;
  result.highlightBytes = highlight ? highlight.bytes : null;

  try {
    await putBytes(root, "", true);
    if (katexCss) {
      await putBytes(root + "/katex", "", true);
      await putBytes(root + "/katex/katex.min.css", katexCss.bytes, false);
      const cssText = decodeUtf8(katexCss.bytes);
      const fonts = fontUrlsFromCss(cssText);
      for (const font of fonts) {
        const found = await fetchFirstAvailable([
          "/stage/protyle/js/katex/" + font,
          "/stage/build/lib/katex/" + font
        ]);
        if (found) {
          result.fonts[font] = found.bytes;
          await putBytes(root + "/katex/" + font, found.bytes, false);
        }
      }
      result.katex = true;
    }
    if (katexJs) { await putBytes(root + "/katex/katex.min.js", katexJs.bytes, false); result.katex = true; }
    if (mhchem) await putBytes(root + "/katex/mhchem.min.js", mhchem.bytes, false);
    if (highlight) {
      await putBytes(root + "/highlight", "", true);
      await putBytes(root + "/highlight/highlight.min.js", highlight.bytes, false);
      result.highlight = true;
    }
    await putBytes(root + "/manifest.json", JSON.stringify({
      version: PLUGIN_VERSION,
      katex: result.katex,
      highlight: result.highlight,
      createdAt: Date.now()
    }, null, 2), false);
    result.ready = true;
    result.generated = true;
  } catch (error) {
    result.error = error && error.message ? error.message : String(error);
  }
  return result;
}

function inlineKatexCss(assets) {
  let css = decodeUtf8(assets.katexCssBytes || new Uint8Array(0));
  Object.keys(assets.fonts || {}).forEach(function (path) {
    const dataUri = "data:font/woff2;base64," + bytesToBase64(assets.fonts[path]);
    css = css.split(path).join(dataUri);
  });
  return css;
}

function safeInlineCss(css) {
  // Style contents are parsed as raw text by HTML, even inside CSS strings.
  return String(css || "").replace(/</g, "\\3c ");
}

function pageResources(settings, assets, pageUrl, gate, slug, editorAppearance) {
  let head = "";
  let scripts = "";
  const single = !!settings.singleFile;
  const useKatex = settings.math !== "off";
  const useHighlight = settings.highlight !== "off";

  if (useKatex && settings.math === "cdn" && !single) {
    head += '<link rel="stylesheet" href="' + KATEX_CDN + 'katex.min.css">\n';
    scripts += '<script defer src="' + KATEX_CDN + 'katex.min.js"><\/script>\n';
    scripts += '<script defer src="' + KATEX_CDN + 'contrib/mhchem.min.js"><\/script>\n';
  } else if (useKatex && single && assets.katexCssBytes && assets.katexJsBytes) {
    head += "<style>\n" + inlineKatexCss(assets) + "\n</style>\n";
    scripts += "<script>\n" + decodeUtf8(assets.katexJsBytes) + "\n<\/script>\n";
    if (assets.mhchemBytes) scripts += "<script>\n" + decodeUtf8(assets.mhchemBytes) + "\n<\/script>\n";
  } else if (useKatex && !single) {
    head += '<link rel="stylesheet" href="../' + esc(settings.staticDir) + '/katex/katex.min.css">\n';
    scripts += '<script defer src="../' + esc(settings.staticDir) + '/katex/katex.min.js"><\/script>\n';
    if (assets.mhchemKnown !== false) {
      scripts += '<script defer src="../' + esc(settings.staticDir) + '/katex/mhchem.min.js"><\/script>\n';
    }
  }

  if (useHighlight && settings.highlight === "cdn" && !single) {
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'common.min.js"><\/script>\n';
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'languages/typescript.min.js"><\/script>\n';
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'languages/javascript.min.js"><\/script>\n';
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'languages/python.min.js"><\/script>\n';
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'languages/bash.min.js"><\/script>\n';
    scripts += '<script defer src="' + HIGHLIGHT_CDN + 'languages/json.min.js"><\/script>\n';
  } else if (useHighlight && single && assets.highlightBytes) {
    scripts += "<script>\n" + decodeUtf8(assets.highlightBytes) + "\n<\/script>\n";
  } else if (useHighlight && !single) {
    scripts += '<script defer src="../' + esc(settings.staticDir) + '/highlight/highlight.min.js"><\/script>\n';
  }

  if (editorAppearance) head += "<style>\n" + safeInlineCss(editorAppearance.css) + "\n" + EDITOR_SHARE_CSS + "\n</style>\n";
  scripts += "<script>\n" + pageRuntimeScript(useKatex, useHighlight, pageUrl, gate, slug) + "\n<\/script>\n";
  return { head: head, scripts: scripts };
}

// v1.1 轻量保护：同步哈希（插件侧与静态页侧算法一致）。
// 仅用于避免密码明文出现在 HTML 中，不能防暴力破解——前端校验本质可绕过。
function gateHash(pin, salt) {
  const input = String(salt || "") + "|" + String(pin || "");
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function randomSalt() {
  try {
    const bytes = new Uint8Array(4);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return b.toString(36); }).join("");
  } catch (e) {
    return String(Date.now()).slice(-6) + Math.floor(Math.random() * 1e6).toString(36);
  }
}

// 计算某篇文档的 gate 配置（v1.3：仅密码保护，限时分享已移除）。无有效密码时返回 null。
const SHARE_PASSWORD_MAX = 128;

function validSharePassword(value) {
  return typeof value === "string" && !!value.trim() && value.length <= SHARE_PASSWORD_MAX && !/[\r\n\x00]/.test(value);
}

function passwordField(id, label) {
  return '<div class="ss-field"><label class="ss-label" for="' + id + '">' + esc(t(label)) + '</label>' +
    '<div class="ss-control ss-password"><input id="' + id + '" class="ss-input" type="password" autocomplete="new-password" ' +
    'spellcheck="false" autocapitalize="none" maxlength="' + SHARE_PASSWORD_MAX + '">' +
    '<button type="button" class="ss-btn" data-ss-show-password="' + id + '" aria-controls="' + id + '" aria-pressed="false">' +
    esc(t("protect.showPassword")) + '</button></div></div>';
}

function bindPasswordField(element, id, clear) {
  const input = element.querySelector("#" + id);
  const toggle = element.querySelector('[data-ss-show-password="' + id + '"]');
  function show(visible) {
    input.type = visible ? "text" : "password";
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.textContent = t(visible ? "protect.hidePassword" : "protect.showPassword");
  }
  toggle.onclick = function () { show(input.type === "password"); };
  if (clear) clear.onchange = function () {
    input.disabled = toggle.disabled = clear.checked;
    if (clear.checked) show(false);
  };
  return input;
}

function makeGate(settings, doc) {
  // 注意：doc.password 为空字符串时不能遮蔽 settings.password（v1.2 取值 bug 修复）
  const docPin = doc && typeof doc.password === "string" && doc.password ? doc.password : "";
  const pin = docPin || settings.password;
  if (!validSharePassword(pin)) return null;
  const passSalt = randomSalt();
  return { passHash: gateHash(pin, passSalt), passSalt: passSalt };
}

// 生成注入静态页的轻量校验脚本字符串（作为字符串数组元素，供 pageRuntimeScript 拼接）
function gateScriptLines(gate, slug) {
  if (!gate) return [];
  const lines = [];
  lines.push("    var gate = " + JSON.stringify(gate) + ";");
  lines.push("    var gateSlug = " + JSON.stringify(String(slug || "")) + ";");
  lines.push("    window.__syGatePassed = false;");
  lines.push("    function gateHashLocal(pin, salt) { var input = String(salt||'')+'|'+String(pin||''); var h=5381; for (var i=0;i<input.length;i++){ h=(((h<<5)+h+input.charCodeAt(i))>>>0); } return h.toString(36); }");
  // 密码判定：把正文先移入 template，显示单输入框遮罩
  lines.push("    if (gate.passHash) {");
  lines.push("      var passKey = 'ss_pass_' + gateSlug;");
  lines.push("      var unlocked = false;");
  lines.push("      try { unlocked = sessionStorage.getItem(passKey) === gate.passHash; } catch(e) {}");
  lines.push("      var gated = document.getElementById('sy-gated-content');");
  lines.push("      var article = document.getElementById('sy-article') || document.querySelector('.sy-doc');");
  lines.push("      function unlock() {");
  lines.push("        if (gated && article) { while (gated.content.firstChild) { var n = gated.content.firstChild; gated.content.removeChild(n); if (n.tagName === 'TEMPLATE') { while (n.content.firstChild) article.appendChild(n.content.firstChild); } else article.appendChild(n); } gated.parentNode && gated.parentNode.removeChild(gated); }");
  lines.push("        var mask = document.querySelector('.sy-gate'); if (mask && mask.parentNode) mask.parentNode.removeChild(mask);");
  lines.push("        document.body.classList.remove('sy-locked');");
  lines.push("        window.__syGatePassed = true;");
  lines.push("        if (window.__syRenderContent) window.__syRenderContent();");
  lines.push("      }");
  lines.push("      if (unlocked) { unlock(); } else {");
  lines.push("        document.body.classList.add('sy-locked');");
  lines.push("        var mask = document.createElement('div');");
  lines.push("        mask.className = 'sy-gate';");
  lines.push("        mask.setAttribute('role','dialog');");
  lines.push("        mask.setAttribute('aria-modal','true');");
  lines.push("        mask.setAttribute('aria-labelledby','sy-gate-title');");
  lines.push("        mask.innerHTML = '<div class=\"sy-gate__card\"><p class=\"sy-gate__kicker\">Protected Article</p><h1 class=\"sy-gate__title\" id=\"sy-gate-title\">这是一篇受保护的分享</h1><p class=\"sy-gate__desc\">请输入发布者提供的访问密码。</p><div class=\"sy-gate__fields\"><input id=\"sy-gate-password\" class=\"sy-gate__input\" type=\"password\" autocomplete=\"current-password\" spellcheck=\"false\" autocapitalize=\"none\" maxlength=\"" + SHARE_PASSWORD_MAX + "\" aria-label=\"访问密码\"><button type=\"button\" class=\"sy-gate__toggle\" aria-controls=\"sy-gate-password\" aria-pressed=\"false\">显示密码</button></div><p class=\"sy-gate__error\" role=\"alert\"></p><button class=\"sy-gate__submit\" type=\"button\">解锁阅读</button></div>';");
  lines.push("        document.body.appendChild(mask);");
  lines.push("        var input = mask.querySelector('.sy-gate__input');");
  lines.push("        var toggle = mask.querySelector('.sy-gate__toggle');");
  lines.push("        var errBox = mask.querySelector('.sy-gate__error');");
  lines.push("        var submit = mask.querySelector('.sy-gate__submit');");
  lines.push("        toggle.addEventListener('click', function () {");
  lines.push("          var reveal = input.type === 'password'; input.type = reveal ? 'text' : 'password';");
  lines.push("          toggle.setAttribute('aria-pressed', String(reveal)); toggle.textContent = reveal ? '隐藏密码' : '显示密码';");
  lines.push("        });");
  lines.push("        function showError(message) { errBox.textContent = message; errBox.dataset.show = String(!!message); }");
  lines.push("        var tryUnlock = function () {");
  lines.push("          var pin = input.value;");
  lines.push("          if (!pin.trim()) { showError('请输入访问密码'); input.focus(); return; }");
  lines.push("          if (gateHashLocal(pin, gate.passSalt) === gate.passHash) { try { sessionStorage.setItem(passKey, gate.passHash); } catch(e) {} input.value = ''; unlock(); }");
  lines.push("          else { showError('密码错误，请重试'); input.focus(); input.select(); }");
  lines.push("        };");
  lines.push("        input.addEventListener('input', function(){ showError(''); });");
  lines.push("        input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.isComposing) tryUnlock(); });");
  lines.push("        submit.addEventListener('click', tryUnlock);");
  lines.push("        setTimeout(function(){ if (input.isConnected) input.focus(); }, 60);");
  lines.push("        return;");
  lines.push("      }");
  lines.push("    }");
  lines.push("    if (!gate.passHash) { window.__syGatePassed = true; }");
  return lines;
}

function imagePreviewRuntime() {
  var article = document.querySelector(".sy-doc, .sy-editor-article");
  if (!article) return;
  var dialog, viewport, image, reset, opener, angle = 0, zoom = 1, x = 0, y = 0, drag;
  var english = /^en\b/i.test(document.documentElement.lang);
  function label(zh, en) { return english ? en : zh; }
  function paint() {
    var w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h || !dialog.open) return;
    var sideways = angle % 180 !== 0;
    var spaceX = Math.max(1, viewport.clientWidth - 32), spaceY = Math.max(1, viewport.clientHeight - 32);
    var fit = Math.min(1, spaceX / (sideways ? h : w), spaceY / (sideways ? w : h));
    var maxX = Math.max(0, ((sideways ? h : w) * fit * zoom - viewport.clientWidth) / 2);
    var maxY = Math.max(0, ((sideways ? w : h) * fit * zoom - viewport.clientHeight) / 2);
    x = Math.min(maxX, Math.max(-maxX, x));
    y = Math.min(maxY, Math.max(-maxY, y));
    image.style.width = w * fit + "px";
    image.style.height = h * fit + "px";
    image.style.transform = "translate(" + x + "px," + y + "px) rotate(" + angle + "deg) scale(" + zoom + ")";
    reset.textContent = Math.round(zoom * 100) + "%";
    viewport.classList.toggle("can-pan", !!(maxX || maxY));
  }
  function scale(factor, cx, cy) {
    var next = Math.max(1, Math.min(8, Math.round(zoom * factor * 100) / 100));
    if (cx != null && cy != null) {
      var rect = viewport.getBoundingClientRect();
      var dx = cx - rect.left - rect.width / 2, dy = cy - rect.top - rect.height / 2;
      x = dx + (x - dx) * next / zoom;
      y = dy + (y - dy) * next / zoom;
    }
    zoom = next;
    paint();
  }
  function turn(degrees) { angle = (angle + degrees + 360) % 360; x = y = 0; paint(); }
  function fit() { angle = x = y = 0; zoom = 1; drag = null; paint(); }
  function failed(img) {
    var box = document.createElement("span"), name = document.createElement("small");
    box.className = "sy-img-fallback";
    box.textContent = label("图片暂不可用", "Image unavailable");
    name.className = "sy-img-fallback__name";
    name.textContent = img.getAttribute("data-name") || img.alt;
    if (name.textContent) box.append(name);
    img.replaceWith(box);
  }
  function open(target) {
    var source = target.currentSrc || target.getAttribute("src");
    if (!source || (target.complete && !target.naturalWidth)) return;
    if (!dialog) {
      dialog = document.createElement("dialog");
      if (typeof dialog.showModal !== "function") { dialog = null; return; }
      dialog.className = "sy-image-preview";
      dialog.setAttribute("aria-label", label("图片预览", "Image preview"));
      viewport = document.createElement("div");
      viewport.className = "sy-image-preview__viewport";
      image = document.createElement("img");
      image.draggable = false;
      image.addEventListener("load", paint);
      viewport.append(image);
      var tools = document.createElement("div");
      tools.className = "sy-image-preview__tools";
      function button(text, name, action) {
        var item = document.createElement("button");
        item.type = "button";
        item.textContent = text;
        item.setAttribute("aria-label", name);
        item.title = name;
        item.addEventListener("click", action);
        tools.append(item);
        return item;
      }
      button("−", label("缩小", "Zoom out"), function () { scale(1 / 1.25); });
      reset = button("100%", label("恢复适合窗口", "Reset zoom and rotation"), fit);
      button("+", label("放大", "Zoom in"), function () { scale(1.25); });
      button("↶", label("向左旋转 90°", "Rotate left 90°"), function () { turn(-90); });
      button("↷", label("向右旋转 90°", "Rotate right 90°"), function () { turn(90); });
      var close = button("×", label("关闭预览", "Close image preview"), function () { dialog.close(); });
      close.autofocus = true;
      dialog.append(viewport, tools);
      document.body.appendChild(dialog);
      dialog.addEventListener("close", function () {
        drag = null;
        viewport.classList.remove("is-dragging");
        image.removeAttribute("src");
        if (opener && opener.isConnected) opener.focus({ preventScroll: true });
      });
      dialog.addEventListener("keydown", function (event) {
        if (event.key === "+" || event.key === "=") scale(1.25);
        else if (event.key === "-") scale(1 / 1.25);
        else if (event.key.toLowerCase() === "r") turn(event.shiftKey ? -90 : 90);
        else if (event.key === "0") fit();
        else return;
        event.preventDefault();
      });
      viewport.addEventListener("click", function (event) {
        if (event.target === viewport && !viewport.classList.contains("can-pan")) dialog.close();
      });
      viewport.addEventListener("wheel", function (event) {
        event.preventDefault();
        scale(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX, event.clientY);
      }, { passive: false });
      viewport.addEventListener("dblclick", function (event) {
        if (zoom > 1) { zoom = 1; x = y = 0; paint(); }
        else scale(2, event.clientX, event.clientY);
      });
      viewport.addEventListener("pointerdown", function (event) {
        if (!viewport.classList.contains("can-pan") || event.button !== 0 || drag) return;
        event.preventDefault();
        viewport.setPointerCapture(event.pointerId);
        viewport.classList.add("is-dragging");
        drag = { id: event.pointerId, cx: event.clientX, cy: event.clientY, x: x, y: y };
      });
      viewport.addEventListener("pointermove", function (event) {
        if (!drag || drag.id !== event.pointerId) return;
        x = drag.x + event.clientX - drag.cx;
        y = drag.y + event.clientY - drag.cy;
        paint();
      });
      viewport.addEventListener("lostpointercapture", function () {
        drag = null;
        viewport.classList.remove("is-dragging");
      });
      window.addEventListener("resize", paint);
    }
    if (dialog.open) return;
    opener = target;
    image.alt = target.alt;
    reset.textContent = "100%";
    image.src = source;
    dialog.showModal();
    fit();
  }
  article.addEventListener("error", function (event) {
    if (event.target.matches && event.target.matches("img[data-name]")) failed(event.target);
  }, true);
  article.querySelectorAll("img[data-name]").forEach(function (img) {
    if (img.complete && !img.naturalWidth && img.getAttribute("src")) failed(img);
  });
  article.addEventListener("click", function (event) {
    if (event.target.matches("img[data-ss-image]")) open(event.target);
  });
  article.addEventListener("keydown", function (event) {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("img[data-ss-image]")) {
      event.preventDefault();
      open(event.target);
    }
  });
}

function officePreviewRuntime() {
  const origin = "https://124.222.193.241:6258";
  const max = 32 * 1024 * 1024;
  const format = {
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation"
  };
  const states = new WeakMap();
  const views = new Set();
  const scope = new URL("./assets/", location.href);

  function localAsset(href) {
    if (!/^assets\//.test(href || "") || /[?#\\]/.test(href)) return null;
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(scope.pathname)) return null;
    return url;
  }
  function report(card, message) { card.querySelector("[data-ss-office-status]").textContent = message; }
  function dispose(state) {
    clearTimeout(state.timer);
    clearTimeout(state.workerTimer);
    state.controller?.abort();
    state.worker?.terminate();
    state.frame?.remove();
    state.panel.replaceChildren();
    states.delete(state.card);
    views.delete(state);
  }
  function returnedError(state, message) {
    dispose(state);
    state.button.textContent = "重新预览";
    report(state.card,message);
  }
  async function loadBytes(url, signal) {
    const r = await fetch(url,{credentials:"omit", redirect:"error", cache:"no-store", signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
    if (!r.ok || /html|json/i.test(r.headers.get("content-type") || "")) throw new Error("共享附件暂不可读取。");
    if (Number(r.headers.get("content-length")) > max) throw new Error("附件超过在线预览上限（32 MB）。可以下载。");
    const reader = r.body.getReader();
    let total = 0;
    const parts = [];
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > max) { void reader.cancel(); throw new Error("附件超过在线预览上限（32 MB）。可以下载。"); }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {bytes.set(part,offset);offset += part.length;}
    return bytes.buffer;
  }
  function askOfficePassword(state, buffer) {
    const url = localAsset(state.link.getAttribute("data-ss-office-worker"));
    if (!url) return returnedError(state,"这个共享副本需要 Office 文件密码。请下载，或请发布者更新分享。");
    const form = document.createElement("form");
    form.autocomplete = "off";
    const label = document.createElement("label");
    label.textContent = "Office 文件打开密码";
    const input = document.createElement("input");
    input.type = "password";
    input.required = true;
    input.maxLength = 255;
    input.autocomplete = "new-password";
    label.append(input);
    const submit = document.createElement("button");
    submit.textContent = "解锁预览";
    form.append(label,submit);
    state.panel.replaceChildren(form);
    report(state.card,"输入 Office 文件密码后预览。密码不会发送到 Office 服务。");
    form.addEventListener("submit",function(event) {
      event.preventDefault();
      if (submit.disabled || !input.value) return;
      const password = input.value;
      input.value = "";
      const worker = state.worker = new Worker(url);
      const candidate = buffer.slice(0);
      submit.disabled = true;
      function stop() { clearTimeout(state.workerTimer); worker.terminate(); state.worker = null; submit.disabled = false; }
      worker.onmessage = ({data}) => {
        stop();
        if (data?.error === "password") { report(state.card,"Office 文件密码不正确，请重试。"); input.focus(); return; }
        if (!(data?.buffer instanceof ArrayBuffer) || data.buffer.byteLength > max) {
          report(state.card,"密码保护格式未能打开，可以下载原文件。"); return;
        }
        show(state,data.buffer);
      };
      worker.onerror = () => { stop(); report(state.card,"预览密码组件加载失败，可以下载原文件。"); };
      state.workerTimer = setTimeout(() => {stop();report(state.card,"处理密码超时，请重试或下载。");},45000);
      worker.postMessage({id:1, op:"unlock", buffer:candidate, password},[candidate]);
    });
  }
  function show(state, buffer) {
    const url = new URL("/editor",origin);
    state.id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,"0")).join("");
    url.search = new URLSearchParams({embed:"1",requestId:state.id,parentOrigin:location.origin,editing:"0",lang:"zh-CN",compactToolbar:"1"}).toString();
    const frame = document.createElement("iframe");
    frame.title = "Office 只读预览";
    frame.setAttribute("sandbox","allow-scripts allow-same-origin");
    frame.referrerPolicy = "no-referrer";
    frame.src = url.href;
    state.frame = frame;
    state.buffer = buffer;
    const full = document.createElement("button");
    full.type = "button";
    full.textContent = "放大预览";
    full.addEventListener("click",function() {
      if (document.fullscreenElement) {void document.exitFullscreen().catch(()=>{}); return;}
      const fallback = () => state.panel.classList.toggle("sy-office--expanded");
      if (state.panel.requestFullscreen) void state.panel.requestFullscreen().catch(fallback);
      else fallback();
    });
    state.panel.replaceChildren(full,frame);
    report(state.card,"正在加载 Office 预览…");
    state.timer = setTimeout(()=>returnedError(state,"Office 预览加载超时，可以重试或下载。"),65000);
  }
  window.addEventListener("message",function(event) {
    if (event.origin !== origin || !event.data) return;
    const state = Array.from(views).find(v=>v.id === event.data.requestId && v.frame?.contentWindow === event.source);
    if (!state) return;
    if (event.data.type === "xinghuo-office-ready" && state.buffer) {
      const buffer = state.buffer;
      delete state.buffer;
      const ext = state.link.getAttribute("data-ss-office-file");
      const label = state.link.getAttribute("data-ss-office-name");
      const fileName = label?.toLowerCase().endsWith("." + ext) ? label : (label || "Office") + "." + ext;
      event.source.postMessage({type:"xinghuo-office-open",requestId:state.id,buffer,fileName,fileType:ext,mimeType:format[ext]},origin,[buffer]);
    }
    if (event.data.type === "xinghuo-office-opened") {
      clearTimeout(state.timer);
      report(state.card,"只读预览 · 不会修改思源里的原附件");
    }
    if (event.data.type === "xinghuo-office-error" || event.data.type === "xinghuo-office-password-required") {
      returnedError(state,"Office 未能打开文件，可以下载原附件。");
    }
  });
  document.querySelectorAll(".sy-office [data-ss-office-open]").forEach(function (button) {
    button.addEventListener("click",async function () {
      const card = button.closest(".sy-office");
      const old = states.get(card);
      if (old) {dispose(old); button.textContent="在线预览"; report(card,""); return;}
      const link = card.querySelector("[data-ss-office-file]");
      const url = link && localAsset(link.getAttribute("href"));
      if (!url || !Object.hasOwn(format,link.getAttribute("data-ss-office-file")) || !/^https?:$/.test(location.protocol)) {
        report(card,"此页面无法在线读取附件，请使用分享链接或下载附件。"); return;
      }
      const state = {card, link, button, panel:card.querySelector("[data-ss-office-panel]"), controller:new AbortController()};
      states.set(card,state);
      views.add(state);
      button.textContent = "关闭预览";
      report(card,"正在读取共享附件…");
      try {
        const bytes = await loadBytes(url,state.controller.signal);
        if (states.get(card) !== state) return;
        const data = new DataView(bytes);
        if (bytes.byteLength > 8 && data.getUint32(0,true) === 0xe011cfd0 && data.getUint32(4,true) === 0xe11ab1a1) askOfficePassword(state,bytes);
        else if (bytes.byteLength > 4 && data.getUint32(0,true) === 0x04034b50) show(state,bytes);
        else returnedError(state,"附件不是可预览的 Office 格式。");
      } catch (err) {
        if (states.get(card) === state) returnedError(state,err?.message || "读取失败，可以下载。");
      }
    });
  });
  window.addEventListener("pagehide",function () {
    for (const state of views) { dispose(state);state.button.textContent="在线预览";report(state.card,""); }
  });
}

function pageRuntimeScript(useKatex, useHighlight, pageUrl, gate, slug) {
  const gateLines = gateScriptLines(gate, slug);
  return [
    "(function () {",
    "  function ready(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }",
    "  ready(function () {",
    "    var renderDone = false;",
    "    window.__syRenderContent = function () {",
    "      if (renderDone) return; renderDone = true;",
    "    (" + imagePreviewRuntime.toString() + ")();",
    "    (" + folderNavigationRuntime.toString() + ")();",
    "    (" + officePreviewRuntime.toString() + ")();",
    "    (" + editorContentRuntime.toString() + ")(" + String(useHighlight) + ");",
    "    document.addEventListener('click', function (e) {",
    "      var btn = e.target.closest('[data-action=\"copy-code\"]');",
    "      if (btn) {",
    "        var code = btn.closest('.sy-code').querySelector('code');",
    "        var done = function () { btn.setAttribute('data-state', 'done'); setTimeout(function () { btn.removeAttribute('data-state'); }, 1400); };",
    "        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.textContent).then(done, function () {});",
    "        else { var ta = document.createElement('textarea'); ta.value = code.textContent; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (err) {} document.body.removeChild(ta); }",
    "        return;",
    "      }",
    "      var wrapBtn = e.target.closest('[data-action=\"toggle-wrap\"]');",
    "      if (wrapBtn) { var box = wrapBtn.closest('.sy-code'); box.classList.toggle('sy-code--wrap'); wrapBtn.setAttribute('aria-pressed', box.classList.contains('sy-code--wrap') ? 'true' : 'false'); }",
    "    });",
    useHighlight
      ? "    if (window.hljs) { document.querySelectorAll('.sy-code__body code').forEach(function (block) { try { window.hljs.highlightElement(block); } catch (err) {} }); }"
      : "",
    useKatex
      ? "    if (window.katex) { document.querySelectorAll('[data-type=\"math-block\"], [data-type=\"inline-math\"], [data-subtype=\"math\"]').forEach(function (el) { try { window.katex.render(el.getAttribute('data-content') || el.textContent || '', el, { displayMode: el.getAttribute('data-type') !== 'inline-math', throwOnError: false }); } catch (err) {} }); }"
      : "",
    "    if (location.protocol === 'file:') { document.documentElement.setAttribute('data-offline', 'true'); }",
    "    };",
    "    window.__syGate = " + (gate ? "true" : "false") + ";"
  ].concat(gateLines).concat([
    "    if (!window.__syGate || window.__syGatePassed) { window.__syRenderContent(); }",
    "  });",
    "})();"
  ]).filter(Boolean).join("\n");
}

function editorContentRuntime(useHighlight) {
  var body = document.querySelector(".sy-editor-article .protyle-wysiwyg");
  if (!body) return;
  if (useHighlight && window.hljs) {
    body.querySelectorAll(".code-block .hljs > [contenteditable=false]").forEach(function (code) {
      var language = code.closest(".code-block").querySelector(".protyle-action__language");
      var lang = language && language.textContent.trim();
      try {
        if (lang && window.hljs.getLanguage(lang)) code.innerHTML = window.hljs.highlight(code.textContent, { language: lang }).value;
      } catch (_) { /* Preserve code as text if the language is unavailable. */ }
    });
    body.querySelectorAll("pre code").forEach(function (code) {
      try { window.hljs.highlightElement(code); } catch (_) {}
    });
  }
  function copy(button) {
    var code = button.closest(".code-block").querySelector(".hljs > [contenteditable=false]");
    if (!code) return;
    var content = code.textContent || "";
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(content).catch(function () {});
    else {
      var field = document.createElement("textarea");
      field.value = content;
      field.style.cssText = "position:fixed;opacity:0";
      document.body.append(field);
      field.select();
      try { document.execCommand("copy"); } catch (_) {}
      field.remove();
      button.focus();
    }
  }
  body.addEventListener("click", function (event) {
    var button = event.target.closest(".code-block .protyle-action__copy");
    if (button) copy(button);
  });
  body.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    var button = event.target.closest(".code-block .protyle-action__copy");
    if (button) { event.preventDefault(); copy(button); }
  });
}

// ---------------------------------------------------------------- 二维码生成（离线、零依赖）
// QR Code Model 2，字节模式，纠错级别 M。仅用于把分享链接渲染成可扫码图形。
const QR_ECC_PER_BLOCK_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const QR_NUM_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];

function qrUtf8Bytes(text) {
  if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(String(text)));
  const s = unescape(encodeURIComponent(String(text)));
  const out = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xFF);
  return out;
}

function qrRawModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function qrDataCodewords(ver) {
  return Math.floor(qrRawModules(ver) / 8) - QR_ECC_PER_BLOCK_M[ver] * QR_NUM_BLOCKS_M[ver];
}

function qrMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11D);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function qrDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = qrMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = qrMul(root, 0x02);
  }
  return result;
}

function qrRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (let k = 0; k < data.length; k++) {
    const factor = (data[k] ^ result[0]) & 0xFF;
    result.shift();
    result.push(0);
    for (let i = 0; i < result.length; i++) result[i] ^= qrMul(divisor[i], factor);
  }
  return result;
}

function qrChooseVersion(byteLength) {
  for (let ver = 1; ver <= 40; ver++) {
    const countBits = ver <= 9 ? 8 : 16;
    const needBits = 4 + countBits + byteLength * 8;
    if (needBits <= qrDataCodewords(ver) * 8) return ver;
  }
  return -1;
}

// 返回 {size, modules:boolean[][]}，供渲染与测试共用
function qrMatrix(text) {
  const data = qrUtf8Bytes(text);
  const ver = qrChooseVersion(data.length);
  if (ver < 0) throw new Error("QR 内容过长");
  const countBits = ver <= 9 ? 8 : 16;
  const bits = [];
  let bitLen = 0;
  function appendBits(value, length) {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
      bitLen++;
    }
  }
  appendBits(0b0100, 4);
  appendBits(data.length, countBits);
  for (let i = 0; i < data.length; i++) appendBits(data[i], 8);
  const capacity = qrDataCodewords(ver) * 8;
  appendBits(0, Math.min(4, capacity - bitLen));
  appendBits(0, (8 - (bitLen % 8)) % 8);
  for (let pad = 0xEC; bitLen < capacity; pad ^= 0xEC ^ 0x11) appendBits(pad, 8);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }

  const numBlocks = QR_NUM_BLOCKS_M[ver];
  const eccLen = QR_ECC_PER_BLOCK_M[ver];
  const rawCodewords = Math.floor(qrRawModules(ver) / 8);
  const dataTotal = rawCodewords - eccLen * numBlocks;
  const blocksInGroup2 = rawCodewords % numBlocks;
  const blocksInGroup1 = numBlocks - blocksInGroup2;
  const dataGroup1 = Math.floor(dataTotal / numBlocks);
  const dataGroup2 = dataGroup1 + 1;
  const divisor = qrDivisor(eccLen);
  const blocks = [];
  let k = 0;
  let maxDataLen = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = i < blocksInGroup1 ? dataGroup1 : dataGroup2;
    const part = codewords.slice(k, k + len);
    k += len;
    if (len > maxDataLen) maxDataLen = len;
    blocks.push({ data: part, ecc: qrRemainder(part, divisor) });
  }
  // 交织：先按列放所有数据码字，再按列放所有纠错码字（两段独立循环）
  const all = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i < blocks[j].data.length) all.push(blocks[j].data[i]);
    }
  }
  for (let i = 0; i < eccLen; i++) {
    for (let j = 0; j < numBlocks; j++) all.push(blocks[j].ecc[i]);
  }

  const size = ver * 4 + 17;
  const modules = [];
  const isFunction = [];
  for (let y = 0; y < size; y++) {
    modules.push(new Array(size).fill(false));
    isFunction.push(new Array(size).fill(false));
  }
  function setFn(x, y, dark) {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y][x] = dark;
    isFunction[y][x] = true;
  }
  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  function finder(cx, cy) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  const numAlign = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4 + numAlign * 2 + 1) / (numAlign * 2 - 2)) * 2;
  const alignPos = [];
  for (let i = 0, pos = 6; i < numAlign; i++) {
    alignPos.push(pos);
    pos = i === 0 ? size - 7 : pos - step;
  }
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
      const ax = alignPos[i], ay = alignPos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const versionBits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = getBit(versionBits, i);
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }
  function formatBits(mask) {
    const d = mask;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((d << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFn(8, i, getBit(bits, i));
    setFn(8, 7, getBit(bits, 6));
    setFn(8, 8, getBit(bits, 7));
    setFn(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, getBit(bits, i));
    setFn(8, size - 8, true);
  }
  // 先放置一次格式信息：把格式区与固定黑点标记为功能位，避免数据位写入这些格子。
  // 掩码循环里会用最终 mask 重画格式位的值（此处仅用于占位/isFunction 标记）。
  formatBits(0);
  let idx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && idx < all.length * 8) {
          modules[y][x] = getBit(all[idx >>> 3], 7 - (idx & 7));
          idx++;
        }
      }
    }
  }
  function applyMask(mask) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (isFunction[y][x]) continue;
        let inv = false;
        switch (mask) {
          case 0: inv = (x + y) % 2 === 0; break;
          case 1: inv = y % 2 === 0; break;
          case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break;
          case 4: inv = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; break;
          case 5: inv = (x * y) % 2 + (x * y) % 3 === 0; break;
          case 6: inv = ((x * y) % 2 + (x * y) % 3) % 2 === 0; break;
          case 7: inv = ((x + y) % 2 + (x * y) % 3) % 2 === 0; break;
        }
        if (inv) modules[y][x] = !modules[y][x];
      }
    }
  }
  function penalty() {
    let score = 0;
    for (let y = 0; y < size; y++) {
      let run = 1;
      for (let x = 1; x < size; x++) {
        if (modules[y][x] === modules[y][x - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let x = 0; x < size; x++) {
      let run = 1;
      for (let y = 1; y < size; y++) {
        if (modules[y][x] === modules[y - 1][x]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (modules[y][x + 1] === c && modules[y + 1][x] === c && modules[y + 1][x + 1] === c) score += 3;
      }
    }
    const p1 = [true, false, true, true, true, false, true, false, false, false, false];
    const p2 = [false, false, false, false, true, false, true, true, true, false, true];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x <= size - 11; x++) {
        let a = true, b = true;
        for (let i = 0; i < 11; i++) {
          if (modules[y][x + i] !== p1[i]) a = false;
          if (modules[y][x + i] !== p2[i]) b = false;
        }
        if (a) score += 40;
        if (b) score += 40;
      }
    }
    for (let x = 0; x < size; x++) {
      for (let y = 0; y <= size - 11; y++) {
        let a = true, b = true;
        for (let i = 0; i < 11; i++) {
          if (modules[y + i][x] !== p1[i]) a = false;
          if (modules[y + i][x] !== p2[i]) b = false;
        }
        if (a) score += 40;
        if (b) score += 40;
      }
    }
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    score += k * 10;
    return score;
  }
  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    formatBits(mask);
    const p = penalty();
    if (p < bestPenalty) { bestPenalty = p; bestMask = mask; }
    applyMask(mask);
  }
  applyMask(bestMask);
  formatBits(bestMask);
  return { size: size, modules: modules };
}

// 生成二维码 SVG 字符串（白底黑块，含 4 格静区）
function qrSvg(text, scale) {
  const qr = qrMatrix(text);
  const border = 4;
  const dim = qr.size + border * 2;
  const px = dim * (scale || 4);
  let rects = "";
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) rects += '<rect x="' + (x + border) + '" y="' + (y + border) + '" width="1" height="1"/>';
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + " " + dim + '" width="' + px + '" height="' + px +
    '" shape-rendering="crispEdges" role="img" aria-label="分享链接二维码"><rect width="' + dim + '" height="' + dim +
    '" fill="#FFFFFF"/><g fill="#0E0E0F">' + rects + "</g></svg>";
}

// 根据设置生成分享 URL（地址格式模板）
function formatPageUrl(settings, slug) {
  const domain = String((settings && settings.domain) || "").replace(/\/+$/, "");
  const prefix = String((settings && settings.pathPrefix) || "public").replace(/^\/+|\/+$/g, "") || "public";
  const tpl = String((settings && settings.linkFormat) || "{domain}/{prefix}/{slug}/");
  let url = tpl.replace(/\{domain\}/g, domain)
    .replace(/\{prefix\}/g, prefix)
    .replace(/\{slug\}/g, String(slug || ""));
  if (url.charAt(url.length - 1) !== "/") url += "/";
  return url;
}

function renderPage(options) {
  let html = PAGE_SKELETON;
  const appearance = options.editorAppearance;
  if (appearance) {
    html = html.replace('<html lang="zh-CN" data-theme="auto" data-width="wide">', () =>
      '<html lang="' + esc(appearance.language || "zh-CN") + '" data-ss-presentation="editor" data-theme="auto" data-width="' + (appearance.fullWidth ? 'wide' : 'standard') +
      '" data-theme-mode="' + esc(appearance.theme) + '" data-light-theme="' + esc(appearance.light) +
      '" data-dark-theme="' + esc(appearance.dark) + '" data-frontend="' + esc(appearance.frontend) +
      '" data-backend="' + esc(appearance.backend) + '" style="--ss-editor-size:' + appearance.fontSize + 'px">');
    html = html.replace("<body>", () => '<body class="' + esc(appearance.bodyClasses.join(" ") + (appearance.noBase ? " ss-editor-no-base" : "")) + '">' + EDITOR_SHARE_ICONS);
    html = html.replace('<article class="sy-doc">', '<article class="sy-editor-article" id="sy-article">')
      .replace(/<header class="sy-doc-head">[\s\S]*?<\/header>/, "");
  }
  if (options.folder) {
    html = html.replace('<div class="sy-layout">', '<div class="sy-layout sy-layout--folder">')
      .replace('<header class="sy-doc-head">', '<header class="sy-doc-head sy-doc-head--folder">');
  }
  const officeStyle = String(options.content || "").includes('class="sy-office"') ? '<style>\n' +
    '.sy-office{border:1px solid var(--sy-border);border-radius:8px;background:var(--sy-surface);padding:12px}\n' +
    '.sy-office header,.sy-office form{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}.sy-office strong{margin-inline-end:auto}\n' +
    '.sy-office button,.sy-office input{font:inherit;padding:4px 9px;border:1px solid var(--sy-border-control);border-radius:5px;background:var(--sy-paper);color:var(--sy-ink)}\n' +
    '.sy-office button{cursor:pointer}.sy-office input{margin-inline-start:8px;max-width:80vw}.sy-office p:empty{display:none}.sy-office p:not(:empty){margin-top:8px}\n' +
    '.sy-office iframe{display:block;width:100%;height:clamp(340px,65vh,720px);border:0;margin-top:8px}.sy-office [data-ss-office-panel]:fullscreen{padding:8px;background:var(--sy-paper)}\n' +
    '.sy-office [data-ss-office-panel]:fullscreen iframe,.sy-office .sy-office--expanded iframe{height:calc(100vh - 56px)}\n</style>' : "";
  // v1.1：受密码保护时正文放入 <template>（不进 DOM、读屏器不读），解锁后由脚本搬入 .sy-doc
  const bodyContent = options.gated
    ? '<template id="sy-gated-content">' + options.content + "</template>"
    : options.content;
  const replacements = new Map([
    ["{{DOC_TITLE}}", esc(options.title)],
    ["{{SITE_NAME}}", "轻态分享"],
    ["{{DOC_SUMMARY}}", esc(options.summary)],
    ["{{DOC_AUTHOR}}", esc(options.author)],
    ["{{PAGE_URL}}", esc(options.pageUrl)],
    ["{{NOTEBOOK_NAME}}", esc(options.notebook)],
    ["{{AUTHOR}}", esc(options.author)],
    ["{{UPDATED_AT}}", esc(options.updatedAt)],
    ["{{READ_META}}", options.folder ? esc(t("folder.summary")) : "约 " + Math.max(1, Math.ceil(options.words / 400)) + " 分钟读完"],
    ["{{WORD_COUNT}}", String(options.words)],
    ["{{HEAD_RESOURCES}}", (options.head || "") + officeStyle],
    ["{{BODY_SCRIPTS}}", options.scripts],
    ["{{DOC_CONTENT}}", bodyContent],
    ["{{FOOTER_BRAND}}", esc(options.footerBrand || "")],
    ["{{FOOTER_NOTE}}", esc(options.footerNote || "")],
    ["{{BUILD_STAMP}}", esc(options.buildStamp || "")]
  ]);
  html = html.replace(/data-theme="auto"/, 'data-theme="' + esc(appearance ? appearance.theme : options.theme || "auto") + '"');
  // Replace only placeholders in the template, never tokens found inside note text or CSS.
  html = html.replace(/\{\{[A-Z_]+\}\}/g, token => replacements.has(token) ? (replacements.get(token) || "") : token);
  return html;
}

// ---------------------------------------------------------------- 插件主体

class StaticSharePlugin extends Plugin {
  constructor(options) {
    super(options);
    this.settings = Object.assign({}, DEFAULT_SETTINGS);
    this.state = { version: 1, pages: {}, slugs: {}, retired: {} };
    this.sharedAssets = null;
    this.toast = null;
    this.cancelled = false;
    this.lastTrigger = null;
    this.logs = [];
    this.busyDocuments = new Set();
    this.autoUpdateRetry = new Map();
    this.autoUpdateStopped = true;
    this.onDocTreeMenu = this.onDocTreeMenu.bind(this);
    I18N_FALLBACK = this.i18n || {};
    tImpl = (function (self) {
      return function (key) {
        const value = self.i18n && self.i18n[key];
        if (typeof value === "string") return value;
        if (typeof I18N_FALLBACK[key] === "string") return I18N_FALLBACK[key];
        return key;
      };
    })(this);
  }

  async onload() {
    try {
      const saved = await this.loadData("settings");
      if (saved && typeof saved === "object") this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    } catch (e) { /* 首次安装尚无配置文件 */ }
    try {
      const state = await this.loadData("state");
      if (state && typeof state === "object") {
        this.state = Object.assign({ version: 1, pages: {}, slugs: {}, retired: {} }, state);
        this.state.pages = this.state.pages || {};
        this.state.slugs = this.state.slugs || {};
        this.state.retired = this.state.retired || {};
      }
    } catch (e) { /* 首次安装尚无发布清单 */ }
  }

  async onLayoutReady() {
    const self = this;
    // v1.5.13：SiYuan 没有内置 iconShare，顶栏会显示空图标；注册插件自己的纸飞机图标。
    try {
      this.addIcons('<symbol id="iconLightShare" viewBox="0 0 32 32"><path d="M4.4 12.8 27.6 4.4 19.2 27.6 14.4 17.8 4.4 12.8Z" fill="currentColor"/></symbol>');
    } catch (error) {
      this.log("注册顶栏图标失败: " + ((error && error.message) || error));
    }
    this.addTopBar({
      id: "staticShare",
      icon: "iconLightShare",
      title: t("topbar.title"),
      position: "right",
      callback: function () { self.publishFromToolbar(); },
      contextMenu: function (menu) { self.buildTopbarMenu(menu); }
    });
    this.eventBus.on("open-menu-doctree", this.onDocTreeMenu);
    this.autoUpdateStopped = false;
    this.scheduleAutoUpdate();
    // v1.1：不再自动弹出引导窗口。引导改为在设置面板内手动触发。
  }

  onunload() {
    this.eventBus.off("open-menu-doctree", this.onDocTreeMenu);
    this.autoUpdateStopped = true;
    clearTimeout(this.autoUpdateTimer);
    if (this.progressGuard) { clearTimeout(this.progressGuard); this.progressGuard = null; }
    if (this.toast && this.toast.parentNode) this.toast.parentNode.removeChild(this.toast);
    this.toast = null;
  }

  log(message) {
    this.logs.push(new Date().toISOString() + " " + message);
    if (this.logs.length > 200) this.logs.shift();
    if (this.settings.logLevel === "debug") console.debug("[static-share]", message);
  }

  async saveSettings() {
    await this.saveData("settings", this.settings);
  }

  async saveState() {
    await this.saveData("state", this.state);
  }

  // ------------------------------------------------------------ 入口与菜单

  onDocTreeMenu(event) {
    const detail = event.detail || {};
    const docs = this.docsFromDetail(detail);
    const menu = detail.menu;
    if (!docs.length || !menu || typeof menu.addItem !== "function") return;
    if (docs.length > 1) {
      menu.addItem({ iconHTML: SVG_SHARE, label: t("menu.exportMany", docs.length),
        click: () => { void this.shareTreeSelection(docs).catch((error) => this.reportShareError(error)); } });
      return;
    }
    const doc = docs[0];
    const page = this.state.pages[this.state.slugs[doc.id]];
    const selection = page && page.kind === "folder" ? Promise.resolve(Object.assign(doc, { kind: "folder" })) :
      this.classifyShareTarget(doc);
    menu.addItem({
      id: "lightShareTreeEntry",
      iconHTML: SVG_SHARE,
      label: t(page && page.kind === "folder" ? "folder.share" : doc.notebookId ? "folder.resolving" : "menu.exportOne"),
      bind: (element) => {
        const label = element.querySelector(".b3-menu__label");
        if (label) void selection.then((target) => {
          label.textContent = t(target.kind === "folder" ? "folder.share" : "menu.exportOne");
        });
      },
      click: () => { void selection.then((target) => this.shareDocument(target)).catch((error) => this.reportShareError(error)); }
    });
  }

  async shareTreeSelection(docs) {
    const targets = [];
    for (const doc of docs) targets.push(await this.classifyShareTarget(doc));
    if (targets.some((doc) => doc.kind === "folder" || this.state.pages[this.state.slugs[doc.id]]?.kind === "folder")) {
      return this.confirmation(t("folder.share"), esc(t("folder.confirm")), false, () => this.publishTargets(targets));
    }
    return this.publishTargets(targets);
  }

  async classifyShareTarget(doc) {
    if (!doc.notebookId) return doc;
    const info = await this.readDocumentInfo(doc);
    const data = info && info.code === 0 && info.data;
    if (data && (data.ial && data.ial[FOLDER_MARKER] === "1" ||
        data.subFileCount > 0 && await this.isUnlockedFolderNotebook(doc.notebookId))) {
      return Object.assign({}, doc, { kind: "folder", name: data.name || doc.name });
    }
    return doc;
  }

  shareCurrentTarget(doc) {
    return this.classifyShareTarget(doc).then((target) => this.shareDocument(target)).catch((error) => this.reportShareError(error));
  }


  docsFromDetail(detail) {
    const type = detail.type || "";
    const items = Array.prototype.slice.call(detail.items || []);
    let docs;
    if (type === "doc" || type === "docs") docs = items;
    else if (type === "notebook" || type === "notebooks") docs = [];
    else {
      // 混合选中：文档项带 childrenSortMode 键或 .sy 路径；笔记本项没有
      docs = items.filter(function (item) {
        return item && (
          Object.prototype.hasOwnProperty.call(item, "childrenSortMode") ||
          (typeof item.path === "string" && /\.sy$/i.test(item.path)) ||
          (typeof item.id === "string" && item.id !== item.notebookId)
        );
      });
    }
    return docs.filter(function (item) { return item && item.id; }).map(function (item) {
      return { id: item.id, notebookId: item.notebookId || "", name: item.name || "" };
    });
  }

  buildTopbarMenu(menu) {
    if (!menu || typeof menu.addItem !== "function") return;
    const self = this;
    const current = this.currentDoc();
    const slug = current && this.state.slugs[current.id];
    const page = slug && this.state.pages[slug];
    if (page) {
      if (page.paused) {
        menu.addItem({ icon: "iconPlay", label: t("menu.openShare"),
          click: function () { self.reopenLegacyShare(slug, current); } });
      } else {
        menu.addItem({ icon: "iconTrashcan", label: t("menu.closeShare"),
          click: function () { self.confirmCloseShare(slug); } });
      }
      menu.addItem({ icon: "iconEye", label: t("menu.viewShare"), disabled: !!page.paused,
        click: function () { openExternal(page.url || self.pageUrlFor(slug)); } });
      menu.addItem({ icon: "iconSettings", label: t("menu.shareInfo"),
        click: function () { self.shareDocument(current); } });
    } else {
      menu.addItem({ iconHTML: SVG_SHARE, label: t("menu.currentDoc"), disabled: !current,
        click: function () { if (current) void self.shareCurrentTarget(current); } });
    }
    menu.addItem({ type: "separator" });
    menu.addItem({
      label: t("menu.manage"),
      click: function () { self.showManager(); }
    });
    menu.addItem({
      label: t("menu.verify"),
      click: function () { self.verifyAllLinks(); }
    });
    menu.addItem({
      label: t("menu.settings"),
      click: function () { self.showSettings(); }
    });
  }

  currentDoc() {
    let editor = null;
    try { editor = getActiveEditor && getActiveEditor(); } catch (e) { /* 无活动编辑器 */ }
    if (!editor) {
      try {
        const all = getAllEditor && getAllEditor() || [];
        editor = all.find(function (item) { return item && item.protyle && item.protyle.block && item.protyle.block.rootID; });
      } catch (e) { /* 忽略 */ }
    }
    const protyle = editor && editor.protyle;
    const rootID = protyle && protyle.block && protyle.block.rootID;
    if (!rootID) return null;
    return { id: rootID, notebookId: protyle.block.boxID || protyle.notebookId || "" };
  }

  publishFromToolbar() {
    const current = this.currentDoc();
    if (!current) {
      showMessage(t("noDoc"), 6000, "info");
      this.log("顶栏触发但未找到当前文档");
      return;
    }
    void this.shareCurrentTarget(current);
  }

  shareDocument(doc) {
    const slug = this.state.slugs[doc.id];
    const page = slug && this.state.pages[slug];
    const kind = page && page.kind === "folder" || doc.kind === "folder" ? "folder" : "document";
    const publish = () => {
      if (!page) return this.publishTargets([doc]);
      if (page.paused) return this.reopenLegacyShare(slug, doc);
      return this.showExistingShare(slug, doc);
    };
    if (kind !== "folder" || page && page.kind === "folder") return publish();
    return this.confirmation(t("folder.share"), esc(t("folder.confirm")), false, publish, t("action.continue"));
  }

  async reopenLegacyShare(slug, doc, rerender) {
    try {
      const page = this.state.pages[slug];
      if (page && page.kind === "folder") doc = { id: doc.id, notebookId: page.notebookId, kind: "folder" };
      await this.closeShare(slug);
      await this.publishTargets([doc]);
      if (rerender) rerender();
    } catch (error) {
      this.reportShareError(error);
    }
  }

  // ------------------------------------------------------------ 发布主链路

  async publishTargets(docs) {
    const self = this;
    this.cancelled = false;
    this.progressStart = Date.now();
    this.lastTrigger = document.activeElement;
    this.showProgress(t("progress.prepare"));
    const results = [];
    for (let i = 0; i < docs.length; i++) {
      if (this.cancelled) break;
      try {
        const result = await this.publishOne(docs[i], i, { slug: docs[i].shareSlug });
        results.push(result);
      } catch (error) {
        this.log("发布失败 " + (docs[i] && docs[i].id) + ": " + (error && error.message));
        results.push({ ok: false, doc: docs[i], error: error });
      }
    }
    if (this.cancelled) {
      const writtenImages = results.reduce(function (sum, item) {
        return sum + (item && item.writtenImages ? item.writtenImages : 0);
      }, 0);
      this.showCancelled(writtenImages);
      return;
    }
    // 成功/失败都要先撤掉进度浮层，否则它会一直停在页面上（v1.3 的“提示关不掉”）
    this.closeToast();
    if (this.progressGuard) { clearTimeout(this.progressGuard); this.progressGuard = null; }
    if (docs.length === 1) {
      const first = results[0];
      if (first && first.ok) this.showSharePanel(first);
      else this.showSingleResult(first);
    } else {
      this.showBatchResult(results, docs);
    }
    if (this.lastTrigger && this.lastTrigger.focus) {
      try { this.lastTrigger.focus(); } catch (e) { /* 焦点已失效 */ }
    }
  }

  async publishOne(doc, index, opts) {
    return this.withShareWrite(doc.id, () => this.publishDocument(doc, opts));
  }

  async withShareWrite(id, callback) {
    if (this.busyDocuments.has(id)) throw new Error(t("error.shareBusy"));
    this.busyDocuments.add(id);
    try {
      const locks = typeof navigator !== "undefined" && navigator.locks;
      if (!locks) return await callback();
      return await locks.request("siyuan-static-share:write", { ifAvailable: true }, (lock) => {
        if (!lock) throw new Error(t("error.shareBusy"));
        return callback();
      });
    } finally {
      this.busyDocuments.delete(id);
    }
  }

  scheduleAutoUpdate() {
    if (this.autoUpdateStopped) return;
    this.autoUpdateTimer = setTimeout(async () => {
      try { await this.checkAutoUpdates(); }
      catch (error) { this.log("\u5206\u4eab\u81ea\u52a8\u66f4\u65b0\u5931\u8d25: " + error.message); }
      finally { this.scheduleAutoUpdate(); }
    }, AUTO_UPDATE_INTERVAL);
  }

  async readDocumentInfo(doc) {
    return postAPI("/api/block/getDocInfo", doc.notebookId
      ? { id: doc.id, notebook: doc.notebookId } : { id: doc.id }, 5000).catch(() => null);
  }

  documentRevision(info) {
    const attrs = info && info.code === 0 && info.data && info.data.ial;
    return attrs && typeof attrs.updated === "string" && attrs.updated
      ? JSON.stringify([attrs.updated, info.data.name || ""]) : "";
  }

  async isUnlockedFolderNotebook(id) {
    const response = await postAPI("/api/notebook/lsNotebooks", {}, 5000).catch(() => null);
    const data = response && response.code === 0 && response.data;
    return !!(data && Array.isArray(data.notebooks) && data.notebooks.some((box) =>
      box.id === id && box.encrypted === true && box.unlocked === true && box.closed === false));
  }

  async readFolderTree(doc) {
    const fail = () => new Error(t("folder.readFailed"));
    if (!FOLDER_NODE_ID.test(doc.id) || !FOLDER_NODE_ID.test(doc.notebookId)) throw fail();
    const info = await this.readDocumentInfo(doc);
    const data = info && info.code === 0 && info.data;
    if (!data || data.id !== doc.id || !data.ial) throw fail();
    const marked = data.ial[FOLDER_MARKER] === "1";
    if (!marked && !await this.isUnlockedFolderNotebook(doc.notebookId)) throw fail();
    const root = { id: doc.id, parentId: "", name: data.name || t("folder.untitled"), marked: marked, children: [],
      mtime: data.ial.updated || "", depth: 0, card: folderCardDetails(data.ial) };
    const entries = new Map([[root.id, root]]);
    // Map 保留插入顺序，遍历时追加子节点即可按层读取目录。
    for (const parent of entries.values()) {
      if (parent !== root && !parent.hasChildren) continue;
      let offset = 0;
      let revision = "";
      let total = 0;
      do {
        const response = await postAPI("/api/filetree/listDocTreeRange", {
          notebook: doc.notebookId, parentID: parent.id, offset: offset, limit: FOLDER_PAGE_SIZE, revision: revision
        }, 8000);
        const page = response && response.code === 0 && response.data;
        if (!page || page.stale || typeof page.revision !== "string" || !page.revision || page.offset !== offset ||
            page.box !== doc.notebookId || page.parentID !== parent.id || (revision && (page.revision !== revision || page.total !== total)) ||
            !Number.isSafeInteger(page.total) || page.total < offset || !Array.isArray(page.files) ||
            page.files.length !== Math.min(FOLDER_PAGE_SIZE, page.total - offset)) throw fail();
        if (entries.size - 1 + page.total - offset > FOLDER_MAX_ENTRIES ||
            (page.total && parent.depth >= FOLDER_MAX_DEPTH)) throw new Error(t("folder.tooLarge", FOLDER_MAX_ENTRIES, FOLDER_MAX_DEPTH));
        total = page.total;
        revision = page.revision;
        const ids = page.files.map((file) => {
          if (!file || !FOLDER_NODE_ID.test(file.id) || file.specTooNew || !Number.isSafeInteger(file.subFileCount) ||
              file.subFileCount < 0 || !Number.isFinite(file.mtime) || entries.has(file.id)) throw fail();
          return file.id;
        });
        if (new Set(ids).size !== ids.length) throw fail();
        const attrsResponse = ids.length ? await postAPI("/api/attr/batchGetBlockAttrs", { ids: ids }, 8000) : null;
        if (ids.length && (!attrsResponse || attrsResponse.code !== 0 || !attrsResponse.data)) throw fail();
        for (const file of page.files) {
          const attrs = attrsResponse.data[file.id];
          if (!attrs || typeof attrs !== "object") throw fail();
          entries.set(file.id, { id: file.id, parentId: parent.id, marked: attrs[FOLDER_MARKER] === "1", children: [],
            hasChildren: file.subFileCount > 0, card: folderCardDetails(attrs), mtime: attrs.updated || file.mtime, depth: parent.depth + 1,
            name: (!file.titleEmpty && file.name) || t("folder.untitled") });
          parent.children.push(file.id);
        }
        offset += ids.length;
      } while (offset < total);
    }
    const revision = JSON.stringify(Array.from(entries.values(), (entry) =>
      [entry.id, entry.parentId, entry.name, entry.marked, entry.mtime, entry.card]));
    return { root: root, entries: entries, revision: revision };
  }

  async exportFolder(doc, tree, settings, quiet) {
    const chunks = [];
    const assets = new Map();
    const generation = "folder-" + buildStamp() + "/";
    let words = 0;
    for (const entry of tree.entries.values()) {
      if (!quiet && this.cancelled) throw new Error("cancelled");
      let body = "";
      if (!entry.marked) {
        const response = await postAPI("/api/export/exportHTML", {
          id: entry.id, notebook: doc.notebookId, pdf: false, merge: false, addTitle: false, keepFold: false, savePath: ""
        }, 120000);
        const data = response && response.code === 0 && response.data;
        if (!data || data.id !== entry.id || typeof data.content !== "string") throw new Error(t("folder.readFailed"));
        const normalized = normalizeContent(data.content, settings, generation + entry.id + "/");
        scopeFolderAnchors(normalized.root, entry.id);
        for (const [name, asset] of normalized.assets) assets.set(name, Object.assign(asset, { folder: data.folder }));
        words += normalized.words;
        body = normalized.root.innerHTML;
      }
      chunks.push(renderFolderEntry(entry, tree.entries, body));
    }
    // 导出期间有新增、移动、重命名或锁定时，不把混合版本发布出去。
    if ((await this.readFolderTree(doc)).revision !== tree.revision) throw new Error(t("folder.changed"));
    const parser = new DOMParser();
    const root = parser.parseFromString('<div class="sy-folder-share">' + chunks.join("") + '</div>', "text/html").body;
    return { root: root, html: root.innerHTML, assets: assets, words: words, generation: generation.slice(0, -1) };
  }


  async checkAutoUpdates() {
    if (storageModeOf(this.settings) === "qiniu") return;
    let appearance;
    for (const [slug, page] of Object.entries(this.state.pages)) {
      if (this.autoUpdateStopped) return;
      if (!page.autoUpdate || page.paused || !page.docId || this.state.slugs[page.docId] !== slug ||
          this.busyDocuments.has(page.docId) || (this.autoUpdateRetry.get(slug) || 0) > Date.now()) continue;
      const folder = page.kind === "folder";
      if (this.settings.merge && !folder) continue;
      const doc = { id: page.docId, notebookId: page.notebookId || "" };
      try {
        const info = folder ? null : await this.readDocumentInfo(doc);
        const tree = folder ? await this.readFolderTree(doc) : null;
        const revision = folder ? tree.revision : this.documentRevision(info);
        const appearanceRevision = !folder && this.settings.presentation === "editor"
          ? (appearance || (appearance = readEditorAppearance(document))).revision : "";
        if (!revision || (revision === page.sourceRevision && appearanceRevision === (page.appearanceRevision || "")) ||
            this.autoUpdateStopped || this.state.pages[slug] !== page ||
            this.settings.merge && !folder || storageModeOf(this.settings) === "qiniu" || this.busyDocuments.has(page.docId)) continue;
        await this.publishOne(doc, 0, { quiet: true, slug: slug, automatic: true, docInfo: info, folderTree: tree, appearance: appearance });
        this.autoUpdateRetry.delete(slug);
      } catch (error) {
        this.autoUpdateRetry.set(slug, Date.now() + 60000);
        this.log("分享自动更新失败 " + slug + ": " + error.message);
      }
    }
  }

  async assertAutoUpdateActive(slug, previous) {
    const saved = await this.loadData("state");
    const active = saved && saved.pages && saved.pages[slug];
    if (this.autoUpdateStopped || !active || !active.autoUpdate || active.paused ||
        !saved.slugs || saved.slugs[previous.docId] !== slug || active.docId !== previous.docId ||
        active.updatedAt !== previous.updatedAt || active.sourceRevision !== previous.sourceRevision ||
        active.url !== previous.url || active.passHash !== previous.passHash || active.passSalt !== previous.passSalt ||
        active.kind !== previous.kind || active.target !== previous.target) throw new Error(t("error.shareNotActive"));
    return saved;
  }

  async editorStyles(appearance, reuse) {
    const cached = this.cachedEditorStyles;
    if (reuse && cached && cached.revision === appearance.revision && !cached.fallback) return cached;
    const styles = await collectEditorStyles(appearance);
    if (styles.fallback) this.log(t("reader.styleFallback"));
    else this.cachedEditorStyles = styles;
    return styles;
  }

  async publishDocument(doc, opts) {
    const self = this;
    const settings = this.settings;
    const quiet = !!(opts && opts.quiet);
    const docId = doc.id;
    const existingSlug = (opts && opts.slug) || this.state.slugs[docId];
    const previous = existingSlug && this.state.pages[existingSlug];
    if (opts && opts.slug && (!previous || previous.docId !== docId || previous.paused)) {
      throw new Error(t("error.shareNotActive"));
    }
    if (previous && previous.paused) throw new Error(t("error.shareNotActive"));
    const target = this.shareTarget(previous);
    const automatic = !!(opts && opts.automatic);
    const notebookId = doc.notebookId || previous && previous.notebookId || "";
    const folder = doc.kind === "folder" || !!(previous && previous.kind === "folder");
    const editorMode = !folder && settings.presentation === "editor";
    const autoUpdate = opts && typeof opts.autoUpdate === "boolean" ? opts.autoUpdate
      : previous ? !!previous.autoUpdate : editorMode && !settings.merge && storageModeOf(settings) !== "qiniu";
    const targetDoc = { id: docId, notebookId: notebookId };
    if (automatic) await this.assertAutoUpdateActive(existingSlug, previous);
    const docInfo = folder ? null : opts && opts.docInfo || await this.readDocumentInfo(targetDoc);
    const folderTree = folder ? (opts && opts.folderTree || await this.readFolderTree(targetDoc)) : null;
    const sourceRevision = folder ? folderTree.revision : this.documentRevision(docInfo);

    if (!quiet) this.updateProgress(t("progress.exporting"));
    let data = {};
    if (!folder) {
      const response = await postAPI("/api/export/exportHTML", {
        id: docId, ...(notebookId ? {notebook: notebookId} : {}), pdf: false, merge: !!settings.merge,
        keepFold: false, addTitle: false, savePath: ""
      }, 120000);
      if (!response || response.code !== 0) throw new Error((response && response.msg) || t("error.exportUnknown"));
      data = response.data || {};
      if (!String(data.content || "").trim()) throw new Error(t("error.empty"));
    }
    if (!quiet && this.cancelled) throw new Error("cancelled");

    // 导出名会替换文件名不支持的字符，优先使用内核返回的文档标题。
    const docTitle = docInfo && docInfo.code === 0 && docInfo.data && docInfo.data.name;
    const title = folder ? folderTree.root.name : (typeof docTitle === "string" && docTitle.trim()) || data.name || "未命名文档";
    const slug = previous ? existingSlug : this.uniqueSlug(makeSlug(title, docId, settings), docId);
    const password = opts && opts.password;
    const hasSavedPassword = previous && previous.passHash && previous.passSalt;
    if (typeof password === "string" && password && !validSharePassword(password)) {
      throw new Error(t("protect.passwordInvalid"));
    }
    if (typeof password !== "string" && previous && previous.protected && !hasSavedPassword) {
      throw new Error(t("error.savedPasswordMissing"));
    }
    // 默认密码仅用于新链接，空字符串明确移除当前密码。
    const gate = typeof password === "string" ? makeGate({ password: password }, {}) : previous
      ? (hasSavedPassword ? { passHash: previous.passHash, passSalt: previous.passSalt } : null)
      : makeGate(settings, doc);

    const editorAppearance = editorMode
      ? await this.editorStyles(opts && opts.appearance || readEditorAppearance(document), automatic) : null;
    if (automatic && editorAppearance?.fallback) throw new Error(t("reader.styleFallback"));
    const normalized = folder ? await this.exportFolder(targetDoc, folderTree, settings, quiet)
      : editorAppearance ? normalizeEditorContent(data.content, settings, docInfo && docInfo.code === 0 && docInfo.data && docInfo.data.ial || {}, title)
      : normalizeContent(data.content, settings);
    if (!normalized.html.trim()) throw new Error(t("error.empty"));
    // 正文第一个块经常就是与页头相同的 H1（用户把标题又写成了一级标题），会与页头标题重复
    while (!folder && !editorMode && stripDuplicateTitle(normalized, title)) normalized.html = normalized.root.innerHTML;
    const summary = folder ? t("folder.summary") : String(normalized.html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").slice(0, 150);

    if (!this.sharedAssets) {
      this.sharedAssets = await ensureSharedAssets(settings);
      if (this.sharedAssets.error) this.log("共享资源写入失败: " + this.sharedAssets.error);
    }

    const pageDir = "/data/public/" + slug;
    const remote = remoteEnabled(settings);
    const qiniu = qiniuEnabled(settings);
    const remoteErrors = [];
    if (qiniu && this.sharedAssets) {
      const needAssets = this.sharedAssets.generated ||
        this.state.qiniuAssetsVersion !== PLUGIN_VERSION ||
        this.state.qiniuAssetsBucket !== settings.qiniuBucket ||
        this.state.qiniuAssetsPrefix !== settings.pathPrefix;
      if (needAssets) {
        try {
          await qiniuUploadTree(settings, "/data/public/" + settings.staticDir);
          this.state.qiniuAssetsVersion = PLUGIN_VERSION;
          this.state.qiniuAssetsBucket = settings.qiniuBucket;
          this.state.qiniuAssetsPrefix = settings.pathPrefix;
        } catch (error) {
          remoteErrors.push("静态资源: " + ((error && error.message) || error));
        }
      }
    }
    if (automatic) await this.assertAutoUpdateActive(slug, previous);
    await putBytes(pageDir, "", true);
    if (remote) {
      try { await remotePutBytes(settings, pageDir, "", true); }
      catch (error) { remoteErrors.push((error && error.message) || String(error)); }
    }

    const discardFolderAssets = async () => {
      if (!folder || !normalized.assets.size) return;
      const path = pageDir + "/assets/" + normalized.generation;
      await removePath(path).catch(ignoreMissingFile).catch(() => {});
      if (remote) await remoteRemovePath(settings, path).catch(() => {});
      if (qiniu) await qiniuDeletePrefix(settings, qiniuKeyOf(settings, path) + "/").catch(() => {});
    };
    let missing = 0;
    let written = 0;
    const files = [];
    const total = normalized.assets.size;
    const inlineSources = new Map();
    const officePublished = new Map();
    if (!quiet && total > 3) this.updateProgress(t("progress.images", 0, total));
    for (const [name, asset] of normalized.assets) {
      if (!quiet && this.cancelled) break;
      try {
        const exportFolder = folder ? asset.folder : data.folder;
        if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(exportFolder || "")) throw new Error("Invalid export folder");
        let bytes, readError;
        for (const source of asset.sources) {
          try {
            bytes = await getBytes("/api/file/getFile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ path: "/temp/export/" + exportFolder + "/assets/" + source })
            }, name);
            break;
          } catch (error) { readError = error; }
        }
        if (!bytes) throw readError;
        let officeProtected = false;
        if (asset.office) {
          const signature = bytes.length >= 8 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          officeProtected = !!signature && signature.getUint32(0,true) === 0xe011cfd0 && signature.getUint32(4,true) === 0xe11ab1a1;
          if (!officeProtected && !(signature && signature.getUint32(0,true) === 0x04034b50)) {
            throw new Error("共享 Office 附件不是可识别的文件格式。");
          }
        }
        if (!asset.requireFile && (settings.imageMode === "inline" || /\.svg$/i.test(name))) {
          // 单文件模式：只在 img 节点上改成 data URI，绝不对 HTML 字符串做全局替换，
          // 否则代码示例里出现的 assets/xxx.png 字样也会被误改。
          inlineSources.set(name, "data:" + mimeOf(name) + ";base64," + bytesToBase64(bytes));
        } else {
          await putBytes(pageDir + "/assets/" + name, bytes, false);
          files.push(name);
          if (remote) {
            try { await remotePutBytes(settings, pageDir + "/assets/" + name, bytes, false); }
            catch (error) { remoteErrors.push(name + ": " + ((error && error.message) || error)); }
          } else if (qiniu) {
            try { await qiniuUploadBytes(settings, qiniuKeyOf(settings, pageDir + "/assets/" + name), bytes); }
            catch (error) { remoteErrors.push(name + ": " + ((error && error.message) || error)); }
          }
        }
        if (asset.office) officePublished.set(name,officeProtected);
        written++;
      } catch (error) {
        missing++;
        this.log("资源写入失败 " + name + ": " + (error && error.message));
      }
      if (!quiet && total) this.updateProgress(t("progress.images", written + missing, total));
    }
    const cards = normalized.root.querySelectorAll(".sy-office [data-ss-office-file]");
    if (cards.length) {
      let workerURL;
      if ([...officePublished.values()].includes(true)) {
        const workerName = (folder ? normalized.generation + "/" : "") + OFFICE_WORKER;
        const workerFile = pageDir + "/assets/" + workerName;
        try {
          const worker = await getBytes(OFFICE_PLUGIN_ROOT + "resources/" + OFFICE_WORKER);
          if (!worker.length || worker.length > 2 * 1024 * 1024 ||
              !decodeUtf8(worker.subarray(0,96)).includes("(()=>")) throw new Error("Office worker unavailable");
          await putBytes(workerFile,worker,false);
          files.push(workerName);
          if (remote) await remotePutBytes(settings,workerFile,worker,false);
          else if (qiniu) await qiniuUploadBytes(settings,qiniuKeyOf(settings,workerFile),worker);
          workerURL = "assets/" + workerName;
        } catch (error) {
          const message = "Office 密码组件: " + ((error && error.message) || error);
          if (remote || qiniu) remoteErrors.push(message);
          else this.log(message);
        }
      }
      cards.forEach(function(link) {
        const name = exportAssetName(link.getAttribute("href"));
        if (!officePublished.has(name)) {
          const card = link.closest(".sy-office");
          card.querySelector("[data-ss-office-open]").remove();
          link.remove();
          card.querySelector("[data-ss-office-status]").textContent = "此附件未能随页面发布。请联系分享者。";
        } else if (officePublished.get(name) && workerURL) link.setAttribute("data-ss-office-worker",workerURL);
      });
      normalized.html = normalized.root.innerHTML;
    }
    if (inlineSources.size) {
      Array.prototype.forEach.call(normalized.root.querySelectorAll("img"), function (img) {
        const src = img.getAttribute("src") || "";
        if (src.indexOf("assets/") !== 0) return;
        const name = exportAssetName(src);
        if (inlineSources.has(name)) {
          img.setAttribute("src", inlineSources.get(name));
          img.removeAttribute("data-src");
        }
      });
      normalized.html = normalized.root.innerHTML;
    }
    try {
      if (!quiet && this.cancelled) throw new Error("cancelled");
      if ((folder || automatic) && (automatic && this.autoUpdateStopped || missing || remoteErrors.length)) {
        throw new Error(remoteErrors[0] || (missing ? t("result.partial", missing) : "cancelled"));
      }
      if (automatic) await this.assertAutoUpdateActive(slug, previous);
    } catch (error) {
      await discardFolderAssets();
      throw error;
    }
    if (!quiet) this.updateProgress(t("progress.writing"));
    const pageUrl = (previous && previous.url) || formatPageUrl(settings, slug);
    const stamp = buildStamp();
    const resources = pageResources(settings, this.sharedAssets, pageUrl, gate, slug, editorAppearance);
    const notebook = folder ? "" : this.notebookName(doc.notebookId);
    const html = renderPage({
      folder: folder,
      title: title,
      summary: summary,
      author: "",
      pageUrl: pageUrl,
      notebook: notebook,
      updatedAt: new Date().toISOString().slice(0, 10),
      words: normalized.words,
      head: resources.head,
      scripts: resources.scripts,
      content: normalized.html,
      gated: !!(gate && gate.passHash),
      theme: settings.theme === "auto" ? "auto" : settings.theme,
      editorAppearance: editorAppearance,
      footerBrand: settings.footerBrand,
      footerNote: settings.footerNote,
      buildStamp: stamp
    });

    try {
      await putBytes(pageDir + "/index.html", html, false);
    } catch (error) {
      await discardFolderAssets();
      throw new Error(t("error.disk") + " " + (error && error.message ? error.message : ""));
    }

    // 远程直传 / 七牛直传：先传图片，最后传 index.html，再回读校验，确保外网真的是这一版
    let remoteState = null;
    if (remote || qiniu) {
      try {
        if (remoteErrors.length) throw new Error(remoteErrors[0]);
        if (remote) {
          await remotePutBytes(settings, pageDir + "/index.html", html, false);
        } else {
          await qiniuUploadBytes(settings, qiniuKeyOf(settings, pageDir + "/index.html"), html);
        }
        const verify = await remoteVerifyPage(pageUrl, stamp);
        remoteState = verify.ok
          ? { ok: true, status: verify.status, at: Date.now() }
          : { ok: false, status: verify.status || 0, stale: !!verify.stale, error: verify.error || t("remote.verifyFail"), at: Date.now() };
      } catch (error) {
        remoteState = { ok: false, error: (error && error.message) || String(error), at: Date.now() };
      }
      if (!remoteState.ok) this.log((qiniu ? "七牛上传失败: " : "远程直传失败: ") + remoteState.error);
    }

    if (previous && Array.isArray(previous.files) && !missing && (!remoteState || remoteState.ok)) {
      const retained = new Set(files);
      for (const name of previous.files) {
        if (retained.has(name) || exportAssetName("assets/" + name.split("/").map(encodeURIComponent).join("/")) !== name) continue;
        const filePath = pageDir + "/assets/" + name;
        try {
          if (remote) await remotePost(settings, "/api/file/removeFile", { path: filePath }).catch(ignoreMissingFile);
          else if (qiniu) await qiniuDeleteKey(settings, qiniuKeyOf(settings, filePath)).catch(ignoreMissingFile);
          await removePath(filePath).catch(ignoreMissingFile);
        } catch (e) {
          files.push(name);
          this.log("资源清理失败 " + filePath + ": " + e.message);
        }
      }
    }
    const pageState = {
      docId: docId,
      kind: folder ? "folder" : "document",
      docName: title,
      publishedAt: previous && previous.publishedAt ? previous.publishedAt : Date.now(),
      updatedAt: Date.now(),
      images: written,
      missingImages: missing,
      files: missing || remoteState && !remoteState.ok ? Array.from(new Set(files.concat(previous && previous.files || []))) : files,
      bytes: html.length,
      reachable: null,
      url: pageUrl,
      protected: !!(gate && gate.passHash),
      passHash: gate && gate.passHash ? gate.passHash : "",
      passSalt: gate && gate.passSalt ? gate.passSalt : "",
      remote: remoteState ? !!remoteState.ok : null,
      remoteError: remoteState && !remoteState.ok ? remoteState.error : "",
      remoteAt: remoteState ? remoteState.at : 0,
      target: target,
      notebookId: notebookId,
      autoUpdate: autoUpdate,
      appearanceRevision: editorAppearance && !editorAppearance.fallback ? editorAppearance.revision : "",
      sourceRevision: !missing && (!remoteState || remoteState.ok) && sourceRevision || previous && previous.sourceRevision || ""
    };
    if (automatic) {
      const saved = await this.assertAutoUpdateActive(slug, previous);
      saved.pages[slug] = pageState;
      await this.saveData("state", saved);
      this.state.pages[slug] = pageState;
    } else {
      this.state.pages[slug] = pageState;
      if (!(opts && opts.slug)) this.state.slugs[docId] = slug;
      await this.saveState();
      this.autoUpdateRetry.delete(slug);
    }

    if (automatic && remoteState && !remoteState.ok) throw new Error(remoteState.error);
    if (quiet) {
      return {
        ok: true, doc: doc, slug: slug, url: pageUrl, title: title,
        missing: missing, writtenImages: written, html: html, remote: remoteState, appearanceFallback: !!editorAppearance?.fallback
      };
    }
    if (settings.autoCopyLink) {
      try { await copyText(pageUrl); } catch (e) { /* 剪贴板不可用时用户仍可手动复制 */ }
    }
    if (settings.autoOpenBrowser) openExternal(pageUrl);
    if (settings.notify && showMessage) {
      try { showMessage(t("result.title") + " · " + slug, 3000); } catch (e) { /* 忽略通知失败 */ }
    }

    return {
      ok: true, doc: doc, slug: slug, url: pageUrl, title: title,
      missing: missing, writtenImages: written, html: html, remote: remoteState, appearanceFallback: !!editorAppearance?.fallback,
      renderArgs: {
        folder: folder,
        title: title,
        summary: summary,
        notebook: notebook,
        updatedAt: new Date().toISOString().slice(0, 10),
        words: normalized.words,
        content: normalized.html,
        editorAppearance: editorAppearance,
        pageUrl: pageUrl,
        theme: settings.theme === "auto" ? "auto" : settings.theme,
        footerBrand: settings.footerBrand,
        footerNote: settings.footerNote,
        buildStamp: stamp,
        slug: slug,
        pageDir: pageDir
      }
    };
  }

  uniqueSlug(base, docId) {
    const retired = this.state.retired || {};
    const occupied = (slug) => Object.hasOwn(this.state.pages, slug) || Object.hasOwn(retired, slug) ||
      slug === this.settings.staticDir || slug === this.settings.probeDir;
    if (!occupied(base) && !Object.values(retired).includes(docId)) return base;
    const prefix = base.slice(0, 47).replace(/-+$/g, "");
    let next;
    do {
      const bytes = window.crypto.getRandomValues(new Uint8Array(8));
      next = prefix + "-" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    } while (occupied(next));
    return next;
  }

  shareTarget(page) {
    const settings = this.settings;
    const mode = storageModeOf(settings);
    const target = mode === "vps" && remoteEnabled(settings) ? "vps:" + remoteBaseOf(settings)
      : mode === "qiniu" && qiniuEnabled(settings) ? "qiniu:" + settings.qiniuBucket + ":" + qiniuKeyOf(settings, "/data/public/")
      : mode === "local" ? "local" : "";
    if (!target || page && ((page.target && page.target !== target) ||
      (!page.target && typeof page.remote === "boolean" && target === "local"))) {
      throw new Error(t("error.shareTargetChanged"));
    }
    return target;
  }

  notebookName(notebookId) {
    try {
      const notebooks = (window.siyuan && window.siyuan.notebooks) || [];
      const found = notebooks.find(function (item) { return item.id === notebookId; });
      return found ? found.name : "";
    } catch (e) { return ""; }
  }

  // ------------------------------------------------------------ 浮层与弹窗

  ensureToast() {
    if (this.toast && this.toast.parentNode) return this.toast;
    const toast = document.createElement("div");
    toast.className = "ss-toast ss-plugin";
    toast.setAttribute("role", "status");
    toast.innerHTML = '<div class="ss-live" aria-live="polite"></div><div class="ss-toast__body"></div>';
    document.body.appendChild(toast);
    this.toast = toast;
    return toast;
  }

  setToast(state, titleHtml, bodyHtml) {
    const toast = this.ensureToast();
    toast.setAttribute("data-state", state);
    toast.querySelector(".ss-toast__body").innerHTML = bodyHtml;
    const live = toast.querySelector(".ss-live");
    live.textContent = String(titleHtml || "").replace(/<[^>]*>/g, "");
  }

  closeToast() {
    if (this.toast && this.toast.parentNode) this.toast.parentNode.removeChild(this.toast);
    this.toast = null;
  }

  showProgress(message) {
    this.cancelled = false;
    this.progressStart = Date.now();
    this.setToast("running", message,
      '<div class="ss-toast__head"><span class="ss-spinner" aria-hidden="true"></span>' +
      '<span class="ss-toast__title">' + esc(message) + '</span>' +
      '<button class="ss-toast__close" type="button" data-ss-action="cancel" aria-label="' + esc(t("action.cancel")) + '">×</button></div>' +
      '<p class="ss-toast__note">' + esc(t("progress.long")) + '</p>');
    const toast = this.toast;
    const button = toast.querySelector('[data-ss-action="cancel"]');
    if (button) button.onclick = () => {
      // 取消是协作式的，但浮层必须立刻可关闭，且不能被后续进度文案覆盖
      if (this.cancelled) { this.closeToast(); return; }
      this.cancelled = true;
      this.showCancelled(0);
    };
    // 兜底：内核请求卡死时，也不允许进度浮层永久停留
    if (this.progressGuard) clearTimeout(this.progressGuard);
    this.progressGuard = setTimeout(() => {
      if (!this.toast || this.toast.getAttribute("data-state") !== "running") return;
      this.showFailure(new Error(t("error.timeout")));
    }, PROGRESS_HARD_TIMEOUT);
  }

  updateProgress(message) {
    if (!this.toast || this.cancelled) return;
    if (this.toast.getAttribute("data-state") !== "running") return;
    const elapsed = Date.now() - (this.progressStart || (this.progressStart = Date.now()));
    let text = message;
    if (elapsed > 30000) text = t("progress.veryLong") + " · " + message;
    else if (elapsed > 10000) text = t("progress.long") + " · " + message;
    const title = this.toast.querySelector(".ss-toast__title");
    if (title) title.textContent = text;
  }

  showCancelled(count) {
    const written = Math.max(0, Number(count) || 0);
    const title = t("progress.cancelled", written);
    this.setToast("partial", title,
      '<div class="ss-toast__head"><span class="ss-toast__title">' + esc(title) + '</span>' +
      '<button class="ss-toast__close" type="button" data-ss-action="close" aria-label="' + esc(t("action.close")) + '">×</button></div>' +
      '<p class="ss-toast__note">' + esc(t("progress.cancelledNote")) + '</p>' +
      '<div class="ss-toast__actions"><button class="ss-btn" type="button" data-ss-action="close">' + esc(t("action.close")) + "</button></div>");
    this.bindClose();
  }

  // 统一分享面板：上半分享链接 + 二维码，下半分享权限（v1.3：仅密码，限时分享已移除）
  showSharePanel(result) {
    if (!result || !result.ok) return;
    const self = this;
    const slug = result.slug;
    const url = result.url || this.pageUrlFor(slug);
    const page = this.state.pages[slug] || {};

    const hasPassword = !!page.protected;

    const content =
      '<div class="ss-share">' +
      // ---- 上半：分享链接 + 二维码 ----
      '<div class="ss-share__top">' +
      '<div class="ss-share__left">' +
      '<div class="ss-share__label">' + esc(t("share.linkLabel")) + "</div>" +
      '<div class="ss-share__linkrow">' +
      '<input class="ss-input ss-share__url" type="text" readonly value="' + esc(url) + '">' +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-share="copy">' + esc(t("share.copy")) + "</button>" +
      "</div>" +
      '<div class="ss-share__linkacts">' +
      '<button class="ss-btn" type="button" data-ss-share="open">' + esc(t("share.openBrowser")) + "</button>" +
      '<button class="ss-btn" type="button" data-ss-share="preview">' + esc(t("result.openPreview")) + "</button>" +
      "</div>" +
      '<p class="ss-help">' + esc(t("notice.public")) + "</p>" +
      (page.autoUpdate && this.settings.presentation === "editor" && page.kind !== "folder" ?
        '<p class="ss-help">' + esc(t("share.autoUpdateTheme")) + "</p>" : "") +
      (result.appearanceFallback ? '<p class="ss-warn">' + esc(t("reader.styleFallback")) + "</p>" : "") +
      (result.missing ? '<p class="ss-help">' + esc(t("result.partial", result.missing)) + "</p>" : "") +
      (page.remote === true ? '<p class="ss-help">✓ ' + esc(t("share.remoteOk")) + "</p>" : "") +
      (page.remote === false ? '<p class="ss-warn">' + esc(t("share.remoteFail", page.remoteError || "")) + "</p>" : "") +
      "</div>" +
      '<div class="ss-share__qr"><div class="ss-share__qrbox" data-ss-share="qr" title="' + esc(t("share.qrHint")) + '">' + qrSvg(url, 5) + "</div>" +
      '<p class="ss-help">' + esc(t("share.qrHint")) + "</p></div>" +
      "</div>" +
      // ---- 下半：分享权限 ----
      '<div class="ss-share__bottom">' +
      '<h3 class="ss-group">' + esc(t("share.permTitle")) + "</h3>" +
      '<fieldset class="ss-fs"><legend>' + esc(t("protect.passLegend")) + "</legend>" +
      passwordField("ss-share-password", "protect.password") +
      (hasPassword ? '<label class="ss-switch-line"><input type="checkbox" data-ss-remove-result-password>' + esc(t("share.clearPassword")) + '</label>' : "") +
      '<p class="ss-help">' + esc(t("share.passwordKeepHint")) + "</p></fieldset>" +
      '<p class="ss-warn">' + esc(t("protect.disclaimer")) + "</p>" +
      "</div>" +
      '<div class="ss-actions">' +
      '<button class="ss-btn" type="button" data-ss-share="cancel">' + esc(t("action.close")) + "</button>" +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-share="apply">' + esc(t("share.apply")) + "</button>" +
      "</div></div>";

    const dialog = this.openDialog(t(page.kind === "folder" ? "folder.settings" : "share.title"), content, "min(620px, calc(100vw - 32px))");
    const el = dialog.element;
    const clear = el.querySelector("[data-ss-remove-result-password]");
    const passInput = bindPasswordField(el, "ss-share-password", clear);

    Array.prototype.forEach.call(el.querySelectorAll("[data-ss-share]"), function (btn) {
      btn.onclick = function () {
        const a = btn.getAttribute("data-ss-share");
        if (a === "copy") {
          copyText(url).then(function () { self.setButtonDone(btn, t("result.copied")); });
        } else if (a === "open") {
          openExternal(url);
        } else if (a === "preview") {
          self.showPreview(url, result.title);
        } else if (a === "qr") {
          self.showQrDialog(url);
        } else if (a === "cancel") {
          dialog.destroy();
        } else if (a === "apply") {
          const pin = clear && clear.checked ? "" : passInput.value || undefined;
          if (pin && !validSharePassword(pin)) {
            showMessage(t("protect.passwordInvalid"), 4000, "error");
            passInput.focus();
            return;
          }
          self.applyShareProtection(result, { password: pin }).then(function (ok) {
            if (ok) { dialog.destroy(); showMessage(t("share.applied"), 3000); }
          });
        }
      };
    });
  }

  // 就地重渲染：用缓存的正文 + 新密码状态重新生成页面，链接（slug）保持不变
  async applyShareProtection(result, overrides) {
    try {
      const page = this.state.pages[result.slug];
      if (!page || page.paused) throw new Error(t("error.shareNotActive"));
      return await this.withShareWrite(page.docId, () => this.rewriteShareProtection(result, overrides));
    } catch (error) {
      this.reportShareError(error);
      return false;
    }
  }

  async rewriteShareProtection(result, overrides) {
    try {
      const current = this.state.pages[result.slug];
      this.shareTarget(current);
      const args = result.renderArgs;
      if (!args) { showMessage(t("error.exportUnknown"), 4000, "error"); return false; }
      const settings = this.settings;
      const password = overrides && overrides.password;
      if (password && !validSharePassword(password)) throw new Error(t("protect.passwordInvalid"));
      if (typeof password === "undefined" && current.protected && (!current.passHash || !current.passSalt)) {
        throw new Error(t("error.savedPasswordMissing"));
      }
      const gate = typeof password === "string" ? makeGate({ password: password }, {})
        : current.passHash && current.passSalt ? { passHash: current.passHash, passSalt: current.passSalt } : null;
      const gated = !!(gate && gate.passHash);
      const resources = pageResources(settings, this.sharedAssets, args.pageUrl, gate, result.slug, args.editorAppearance);
      const stamp = buildStamp();
      // 注意：template 包裹由 renderPage 根据 gated 标志完成，这里传原始正文，避免双重包裹
      const html = renderPage({
        folder: args.folder, title: args.title, summary: args.summary, author: "", pageUrl: args.pageUrl,
        notebook: args.notebook, updatedAt: args.updatedAt, words: args.words,
        head: resources.head, scripts: resources.scripts, content: args.content,
        gated: gated, theme: args.theme, editorAppearance: args.editorAppearance, footerBrand: args.footerBrand, footerNote: args.footerNote,
        buildStamp: stamp
      });
      await putBytes(args.pageDir + "/index.html", html, false);
      let remoteState = null;
      const updateRemote = remoteEnabled(settings);
      const updateQiniu = qiniuEnabled(settings);
      if (updateRemote || updateQiniu) {
        try {
          if (updateRemote) {
            await remotePutBytes(settings, args.pageDir + "/index.html", html, false);
          } else {
            await qiniuUploadBytes(settings, qiniuKeyOf(settings, args.pageDir + "/index.html"), html);
          }
          const verify = await remoteVerifyPage(args.pageUrl, stamp);
          remoteState = verify.ok
            ? { ok: true, status: verify.status, at: Date.now() }
            : { ok: false, stale: !!verify.stale, error: verify.error || t("remote.verifyFail"), at: Date.now() };
        } catch (error) {
          remoteState = { ok: false, error: (error && error.message) || String(error), at: Date.now() };
        }
        if (!remoteState.ok) this.log((updateQiniu ? "七牛上传（权限）失败: " : "远程直传（权限）失败: ") + remoteState.error);
      }
      const page = this.state.pages[result.slug];
      if (page) {
        page.protected = gated;
        page.bytes = html.length;
        page.updatedAt = Date.now();
        if (remoteState) {
          page.remote = !!remoteState.ok;
          page.remoteError = remoteState.ok ? "" : (remoteState.error || "");
          page.remoteAt = remoteState.at;
        }
        if (gate && gate.passHash) { page.passHash = gate.passHash; page.passSalt = gate.passSalt; }
        else { delete page.passHash; delete page.passSalt; }
      }
      await this.saveState();
      return true;
    } catch (error) {
      this.log("应用分享权限失败: " + (error && error.message));
      showMessage(t("error.title") + ": " + (error && error.message || ""), 5000, "error");
      return false;
    }
  }

  showQrDialog(url) {
    const content = '<div class="ss-qr-dialog">' + qrSvg(url, 8) +
      '<p class="ss-help">' + esc(t("share.qrHint")) + "</p>" +
      '<div class="ss-share__linkrow"><input class="ss-input ss-share__url" type="text" readonly value="' + esc(url) + '">' +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-share="copy">' + esc(t("share.copy")) + "</button></div></div>";
    const dialog = this.openDialog(t("share.qrTitle"), content, "min(360px, calc(100vw - 32px))");
    const btn = dialog.element.querySelector('[data-ss-share="copy"]');
    if (btn) btn.onclick = function () { copyText(url).then(function () { btn.textContent = t("result.copied"); }); };
  }

  showSingleResult(result) {
    if (!result) return;
    if (!result.ok) { this.showFailure(result.error); return; }
    const self = this;
    const body =
      '<div class="ss-toast__head"><span class="ss-status" aria-hidden="true">✓</span>' +
      '<span class="ss-toast__title">' + esc(t("result.title")) + '</span>' +
      '<button class="ss-toast__close" type="button" data-ss-action="close" aria-label="' + esc(t("action.close")) + '">×</button></div>' +
      '<div class="ss-toast__link">' + esc(result.url) + '</div>' +
      (result.missing ? '<p class="ss-toast__note">' + esc(t("result.partial", result.missing)) + "</p>" : "") +
      '<div class="ss-toast__actions">' +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-action="copy">' + esc(t("result.copyLink")) + '</button>' +
      '<button class="ss-btn" type="button" data-ss-action="preview">' + esc(t("result.openPreview")) + '</button>' +
      '<button class="ss-btn" type="button" data-ss-action="browser">' + esc(t("result.openBrowser")) + '</button>' +
      '<button class="ss-btn" type="button" data-ss-action="html">' + esc(t("result.exportHtml")) + '</button>' +
      "</div>" +
      '<p class="ss-toast__note">' + esc(t("notice.public")) + "</p>";
    this.setToast(result.missing ? "partial" : "success", t("result.title"), body);
    this.bindClose();
    const toast = this.toast;
    toast.querySelector('[data-ss-action="copy"]').onclick = function () {
      copyText(result.url).then(function () {
        self.setButtonDone(this, t("result.copied"));
      }.bind(this));
    };
    toast.querySelector('[data-ss-action="preview"]').onclick = function () { self.showPreview(result.url, result.title); };
    toast.querySelector('[data-ss-action="browser"]').onclick = function () {
      openExternal(result.url);
    };
    toast.querySelector('[data-ss-action="html"]').onclick = function () { self.downloadHtml(result.html, result.slug); };
  }

  showBatchResult(results, docs) {
    const ok = results.filter(function (r) { return r.ok; });
    const failed = results.filter(function (r) { return !r.ok; });
    const self = this;
    const links = ok.map(function (r) { return r.url; }).join("\n");
    const body =
      '<div class="ss-toast__head"><span class="ss-status" aria-hidden="true">✓</span>' +
      '<span class="ss-toast__title">' + esc(t("result.batchSummary", ok.length, failed.length)) + '</span>' +
      '<button class="ss-toast__close" type="button" data-ss-action="close" aria-label="' + esc(t("action.close")) + '">×</button></div>' +
      '<div class="ss-toast__links">' + ok.map(function (r) {
        return '<div class="ss-toast__link">' + esc(r.title) + "<br>" + esc(r.url) + "</div>";
      }).join("") + "</div>" +
      '<div class="ss-toast__actions">' +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-action="copyall">' + esc(t("result.copyAll")) + '</button>' +
      (failed.length ? '<button class="ss-btn" type="button" data-ss-action="retry">' + esc(t("result.retryFailed")) + "</button>" : "") +
      "</div>" +
      '<p class="ss-toast__note">' + esc(t("notice.public")) + "</p>";
    this.setToast(failed.length ? "partial" : "success", t("result.batchSummary", ok.length, failed.length), body);
    this.bindClose();
    this.toast.querySelector('[data-ss-action="copyall"]').onclick = function () {
      copyText(links).then(function () { self.setButtonDone(this, t("result.copied")); }.bind(this));
    };
    const retry = this.toast.querySelector('[data-ss-action="retry"]');
    if (retry) retry.onclick = function () {
      const retryDocs = failed.map(function (r) { return r.doc; }).filter(Boolean);
      self.publishTargets(retryDocs);
    };
  }

  showFailure(error) {
    const message = this.friendlyError(error);
    const self = this;
    const body =
      '<div class="ss-toast__head"><span class="ss-status" aria-hidden="true">!</span>' +
      '<span class="ss-toast__title">' + esc(t("error.title")) + '</span>' +
      '<button class="ss-toast__close" type="button" data-ss-action="close" aria-label="' + esc(t("action.close")) + '">×</button></div>' +
      '<p>' + esc(message) + '</p>' +
      '<div class="ss-toast__actions">' +
      '<button class="ss-btn" type="button" data-ss-action="log">' + esc(t("result.viewLog")) + '</button>' +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-action="close">' + esc(t("action.close")) + "</button></div>" +
      '<pre class="ss-toast__log" hidden>' + esc(this.logs.slice(-12).join("\n")) + "</pre>";
    this.setToast("error", t("error.title"), body);
    this.bindClose();
    this.toast.querySelector('[data-ss-action="log"]').onclick = function () {
      const log = self.toast.querySelector(".ss-toast__log");
      log.hidden = !log.hidden;
    };
  }

  friendlyError(error) {
    const message = String((error && error.message) || error || "");
    if (!message) return t("error.exportUnknown");
    if (message === "cancelled") return t("progress.cancelled", 0);
    if (/getDocInfo|not found|不存在/i.test(message)) return t("error.notFound");
    if (/permission|denied|putFile|写入/i.test(message)) return t("error.disk");
    if (/没有可导出|empty/i.test(message)) return t("error.empty");
    return message;
  }

  setButtonDone(button, text) {
    const original = button.textContent;
    button.textContent = text;
    button.setAttribute("data-state", "done");
    setTimeout(function () {
      button.textContent = original;
      button.removeAttribute("data-state");
    }, 2000);
  }

  bindClose() {
    const self = this;
    if (!this.toast) return;
    Array.prototype.forEach.call(this.toast.querySelectorAll('[data-ss-action="close"]'), function (button) {
      button.onclick = function () { self.closeToast(); };
    });
    if (this.toast.__closeBound) return;
    this.toast.__closeBound = true;
  }

  showPreview(url, title) {
    const iframe = document.createElement("iframe");
    iframe.src = url;
    iframe.style.width = "100%";
    iframe.style.height = "70vh";
    iframe.style.border = "0";
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups");
    iframe.setAttribute("title", title || "预览");
    const dialog = new Dialog({
      title: title || t("result.openPreview"),
      content: '<div class="b3-dialog__content">' + iframe.outerHTML + "</div>",
      width: "920px",
      height: "80vh"
    });
    return dialog;
  }

  downloadHtml(html, slug) {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = slug + ".html";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 5000);
  }

  openDialog(title, content, width) {
    return new Dialog({
      title: title,
      content: '<div class="b3-dialog__content ss-panel ss-plugin">' + content + "</div>",
      width: width || "560px",
      height: "auto"
    });
  }

  setDialogTitle(dialog, text) {
    const root = dialog && dialog.element;
    if (!root) return;
    const title = root.querySelector(".b3-dialog__title") ||
      root.querySelector(".b3-dialog__header") || root.querySelector("header");
    if (title) title.textContent = text;
  }

  showExistingShare(slug, doc, rerender) {
    const page = this.state.pages[slug];
    const url = page.url || this.pageUrlFor(slug);
    const hasPassword = !!page.protected;
    const folder = page.kind === "folder" || doc.kind === "folder";
    const autoAvailable = (folder || !this.settings.merge) && storageModeOf(this.settings) !== "qiniu";
    const autoHint = !autoAvailable ? "share.autoUpdateUnavailable" : folder ? "folder.autoUpdate"
      : this.settings.presentation === "editor" ? "share.autoUpdateTheme" : "share.autoUpdateHint";
    const dialog = this.openDialog(t(folder ? "folder.settings" : "menu.shareInfo"),
      '<label class="ss-share__label" for="ss-existing-url">' + esc(t("share.linkLabel")) + "</label>" +
      '<div class="ss-share__linkrow">' +
      '<input id="ss-existing-url" class="ss-input ss-share__url" type="text" readonly value="' + esc(url) + '">' +
      '<button class="ss-btn" type="button" data-ss-existing="copy">' + esc(t("share.copy")) + "</button></div>" +
      '<div class="ss-share__linkacts"><button class="ss-btn" type="button" data-ss-existing="open">' +
      esc(t("share.openBrowser")) + "</button></div>" +
      (page.updatedAt ? '<p class="ss-help">' + esc(t("confirm.lastUpdated", formatDateTime(page.updatedAt))) + "</p>" : "") +
      '<div class="ss-share__bottom"><label class="ss-switch-line"><input type="checkbox" data-ss-auto-update' +
      (page.autoUpdate ? " checked" : "") + (autoAvailable ? "" : " disabled") + '>' + esc(t("share.autoUpdate")) + '</label>' +
      '<p class="ss-help">' + esc(t(autoHint)) + '</p></div>' +
      '<div class="ss-share__bottom"><fieldset class="ss-fs"><legend>' + esc(t("protect.passLegend")) + '</legend>' +
      '<p class="ss-help">' + esc(t(hasPassword ? "share.passwordSet" : "share.passwordNone")) + '</p>' +
      passwordField("ss-existing-password", "share.newPassword") +
      (hasPassword ? '<label class="ss-switch-line"><input type="checkbox" data-ss-clear-password>' + esc(t("share.clearPassword")) + '</label>' : "") +
      '<p class="ss-help">' + esc(t("share.updateHint")) + '</p></fieldset>' +
      '<p class="ss-warn">' + esc(t("protect.disclaimer")) + '</p></div>' +
      '<div class="ss-actions"><button class="ss-btn ss-btn--danger" type="button" data-ss-existing="revoke">' +
      esc(t("menu.closeShare")) + '</button><button class="ss-btn" type="button" data-ss-existing="dismiss">' +
      esc(t("action.close")) + '</button><button class="ss-btn ss-btn--primary" type="button" data-ss-existing="save">' +
      esc(t(folder ? "folder.update" : "share.updatePage")) + '</button></div>', "min(600px, calc(100vw - 32px))");
    const element = dialog.element;
    const autoUpdate = element.querySelector("[data-ss-auto-update]");
    const clear = element.querySelector("[data-ss-clear-password]");
    const input = bindPasswordField(element, "ss-existing-password", clear);
    const button = (action) => element.querySelector('[data-ss-existing="' + action + '"]');
    button("copy").onclick = () => copyText(url).then(() => this.setButtonDone(button("copy"), t("result.copied")));
    button("open").onclick = () => openExternal(url);
    button("dismiss").onclick = () => dialog.destroy();
    button("revoke").onclick = () => this.confirmCloseShare(slug, () => { dialog.destroy(); if (rerender) rerender(); });
    button("save").onclick = async () => {
      const pin = clear && clear.checked ? "" : input.value;
      if (pin && !validSharePassword(pin)) {
        showMessage(t("protect.passwordInvalid"), 4000, "error");
        input.focus();
        return;
      }
      button("save").disabled = true;
      try {
        const result = await this.publishOne(doc, 0, {
          quiet: true, slug: slug, password: pin || (clear && clear.checked ? "" : undefined),
          autoUpdate: autoUpdate.disabled ? undefined : autoUpdate.checked
        });
        if (result.remote && !result.remote.ok) showMessage(t("share.remoteFail", result.remote.error), 6000, "error");
        else if (result.missing) showMessage(t("result.partial", result.missing), 6000, "error");
        else if (result.appearanceFallback) showMessage(t("reader.styleFallback"), 6000);
        else showMessage(t("share.updated"), 3000);
        dialog.destroy();
        if (rerender) rerender();
      } catch (error) {
        this.reportShareError(error);
      } finally {
        button("save").disabled = false;
      }
    };
    return dialog;
  }

  // ------------------------------------------------------------ 设置面板

  fieldSelect(key, label, options, current) {
    const html = options.map(function (option) {
      return '<option value="' + esc(option[0]) + '"' + (option[0] === current ? " selected" : "") + ">" +
        esc(t(option[1])) + "</option>";
    }).join("");
    return '<div class="ss-field"><label class="ss-label">' + esc(t(label)) + '</label><div class="ss-control">' +
      '<select class="ss-select" data-setting="' + key + '">' + html + "</select></div></div>";
  }

  fieldText(key, label, value) {
    return '<div class="ss-field"><label class="ss-label">' + esc(t(label)) + '</label><div class="ss-control">' +
      '<input class="ss-input" type="text" data-setting="' + key + '" value="' + esc(value) + '"></div></div>';
  }

  fieldSecret(key, label, value) {
    return '<div class="ss-field"><label class="ss-label">' + esc(t(label)) + '</label><div class="ss-control">' +
      '<input class="ss-input" type="password" autocomplete="off" spellcheck="false" data-setting="' + key +
      '" value="' + esc(value) + '"></div></div>';
  }

  fieldSwitch(key, label) {
    return '<div class="ss-field"><div class="ss-control"><label class="ss-switch-line">' +
      '<span class="ss-switch" data-on="' + (this.settings[key] ? "true" : "false") + '">' +
      '<input type="checkbox" data-setting="' + key + '"' + (this.settings[key] ? " checked" : "") + ' hidden>' +
      "</span><span>" + esc(t(label)) + "</span></label></div></div>";
  }

  // 官方设置入口：重写 openSetting 后，思源插件管理页的「配置」齿轮会自动出现，
  // 点击齿轮直接进入分享页面的后台管理（已核实内核 hasPluginSetting / openSetting 机制）
  openSetting() {
    this.showManager();
  }

  showSettings() {
    const self = this;
    const s = this.settings;
    const content =
      (!s.onboarded ? '<div class="ss-notice ss-dismissible" data-ss-action="dismissNotice"><span>' + esc(t("settings.firstHint")) + '</span><button class="ss-notice__x" type="button" data-ss-action="dismissNotice" aria-label="' + esc(t("action.close")) + '">×</button></div>' : "") +
      '<div class="ss-guide-entry"><div><strong>' + esc(t("settings.guideEntryTitle")) + "</strong><p class=\"ss-help\">" + esc(t("settings.guideEntryBody")) + "</p></div>" +
      '<button class="ss-btn" type="button" data-ss-action="guide">' + esc(t("settings.rerunGuide")) + "</button></div>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupLink")) + "</h3>" +
      this.fieldText("domain", "settings.domain", s.domain) +
      this.fieldText("pathPrefix", "settings.prefix", s.pathPrefix) +
      this.fieldText("linkFormat", "settings.linkFormat", s.linkFormat || DEFAULT_SETTINGS.linkFormat) +
      '<p class="ss-help">' + esc(t("settings.linkFormatHint")) + "</p>" +
      '<p class="ss-help">' + esc(fmt(t("settings.linkHint"), formatPageUrl(s, "示例链接"))) + "</p></section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupRemote")) + "</h3>" +
      this.fieldSelect("storageMode", "settings.storageMode", [["local", "settings.opt.local"], ["vps", "settings.opt.vps"], ["qiniu", "settings.opt.qiniu"]], storageModeOf(s)) +
      '<p class="ss-help">' + esc(t("settings.storageHint")) + "</p>" +
      "<h4 class=\"ss-subhead\">" + esc(t("settings.vpsSubhead")) + "</h4>" +
      this.fieldText("remoteBase", "settings.remoteBase", s.remoteBase || s.domain || "") +
      this.fieldSecret("remoteToken", "settings.remoteToken", s.remoteToken || "") +
      '<p class="ss-help">' + esc(t("settings.remoteHint")) + "</p>" +
      '<button class="ss-btn" type="button" data-ss-action="testRemote">' + esc(t("settings.remoteTest")) + "</button>" +
      '<p class="ss-help" data-remote-result hidden></p>' +
      "<h4 class=\"ss-subhead\">" + esc(t("settings.qiniuSubhead")) + "</h4>" +
      this.fieldText("qiniuBucket", "settings.qiniuBucket", s.qiniuBucket || "") +
      this.fieldSecret("qiniuAccessKey", "settings.qiniuAccessKey", s.qiniuAccessKey || "") +
      this.fieldSecret("qiniuSecretKey", "settings.qiniuSecretKey", s.qiniuSecretKey || "") +
      this.fieldSelect("qiniuRegion", "settings.qiniuRegion", [["z0", "settings.opt.regionZ0"], ["z1", "settings.opt.regionZ1"], ["z2", "settings.opt.regionZ2"], ["na0", "settings.opt.regionNA0"], ["as0", "settings.opt.regionAS0"]], s.qiniuRegion || "z1") +
      '<p class="ss-help">' + esc(t("settings.qiniuHint")) + "</p>" +
      '<button class="ss-btn" type="button" data-ss-action="testQiniu">' + esc(t("settings.qiniuTest")) + "</button>" +
      '<p class="ss-help" data-qiniu-result hidden></p></section>' +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupFooter")) + "</h3>" +
      this.fieldText("footerBrand", "settings.footerBrand", s.footerBrand || "") +
      this.fieldText("footerNote", "settings.footerNote", s.footerNote || "") +
      '<p class="ss-help">' + esc(t("settings.footerHint")) + "</p></section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupSlug")) + "</h3>" +
      this.fieldSelect("slugStyle", "settings.slugStyle", [["auto", "settings.opt.auto"], ["short", "settings.opt.short"]], s.slugStyle) +
      this.fieldText("slugPrefix", "settings.slugPrefix", s.slugPrefix) +
      this.fieldSelect("slugHash", "settings.slugHash", [["on", "settings.opt.on"], ["off", "settings.opt.off"]], s.slugHash) +
      '<p class="ss-help">' + esc(t("settings.slugHint")) + "</p></section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupContent")) + "</h3>" +
      this.fieldSelect("presentation", "settings.presentation", [["editor", "settings.opt.editor"], ["editorial", "settings.opt.editorial"]], s.presentation) +
      '<p class="ss-help">' + esc(t("settings.presentationHint")) + "</p>" +
      this.fieldSwitch("merge", "settings.merge") +
      '<p class="ss-help">' + esc(t("settings.mergeHint")) + "</p>" +
      this.fieldSelect("highlight", "settings.highlight", [["shared", "settings.opt.shared"], ["cdn", "settings.opt.cdn"], ["off", "settings.opt.off"]], s.highlight) +
      this.fieldSelect("math", "settings.math", [["shared", "settings.opt.shared"], ["cdn", "settings.opt.cdn"], ["off", "settings.opt.off"]], s.math) +
      this.fieldSelect("theme", "settings.theme", [["auto", "settings.opt.auto"], ["light", "settings.opt.light"], ["dark", "settings.opt.dark"]], s.theme) +
      this.fieldSwitch("showUpdated", "settings.showUpdated") + "</section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupAssets")) + "</h3>" +
      this.fieldSelect("imageMode", "settings.imageMode", [["folder", "settings.opt.folder"], ["inline", "settings.opt.inline"]], s.imageMode) +
      '<p class="ss-help">' + esc(t("settings.imageModeHint")) + "</p>" +
      this.fieldSwitch("imageLazy", "settings.imageLazy") +
      this.fieldText("staticDir", "settings.staticDir", s.staticDir) +
      this.fieldSwitch("singleFile", "settings.singleFile") +
      '<p class="ss-help">' + esc(t("settings.singleFileHint")) + "</p></section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupBehavior")) + "</h3>" +
      this.fieldSwitch("autoCopyLink", "settings.autoCopy") +
      this.fieldSwitch("autoOpenBrowser", "settings.autoOpen") +
      this.fieldSwitch("notify", "settings.notify") +
      "</section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupProtect")) + "</h3>" +
      passwordField("ss-default-password", "settings.passwordDefault") +
      (s.password ? '<label class="ss-switch-line"><input type="checkbox" data-ss-default-clear-password>' + esc(t("share.clearPassword")) + '</label>' : "") +
      '<p class="ss-help">' + esc(t("settings.protectHint")) + "</p>" +
      '<p class="ss-warn">' + esc(t("protect.disclaimer")) + "</p></section>" +
      "<section><h3 class=\"ss-group\">" + esc(t("settings.groupDiag")) + "</h3>" +
      this.fieldText("probeDir", "settings.probeDir", s.probeDir) +
      this.fieldSelect("logLevel", "settings.logLevel", [["info", "settings.opt.on"], ["debug", "settings.opt.inline"]], s.logLevel) +
      '<button class="ss-btn ss-btn--danger" type="button" data-ss-action="clean">' + esc(t("settings.clean")) + "</button>" +
      "</section>" +
      '<div class="ss-actions">' +
      '<button class="ss-btn" type="button" data-ss-action="cancel">' + esc(t("action.cancel")) + "</button>" +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-action="save">' + esc(t("action.save")) + "</button></div>";

    const dialog = this.openDialog(t("settings.title"), content, "620px");
    const element = dialog.element;
    const draft = Object.assign({}, s);
    const clearPassword = element.querySelector("[data-ss-default-clear-password]");
    const defaultPassword = bindPasswordField(element, "ss-default-password", clearPassword);

    Array.prototype.forEach.call(element.querySelectorAll("[data-setting]"), function (input) {
      const key = input.getAttribute("data-setting");
      if (input.type === "checkbox") {
        input.onchange = function () {
          draft[key] = input.checked;
          const track = input.parentElement;
          if (track && track.classList.contains("ss-switch")) track.setAttribute("data-on", input.checked ? "true" : "false");
        };
      } else {
        input.onchange = function () { draft[key] = input.value; };
      }
    });

    Array.prototype.forEach.call(element.querySelectorAll("[data-ss-action]"), function (button) {
      button.onclick = function () {
        const action = button.getAttribute("data-ss-action");
        if (action === "save") {
          if (draft.slugPrefix && validateSlug(String(draft.slugPrefix).trim()) !== "ok") {
            showMessage(t("slug.invalidChars"), 4000, "error");
            return;
          }
          const password = clearPassword && clearPassword.checked ? "" : defaultPassword.value;
          if (password && !validSharePassword(password)) {
            showMessage(t("protect.passwordInvalid"), 4000, "error");
            defaultPassword.focus();
            return;
          }
          draft.password = clearPassword && clearPassword.checked ? "" : password || s.password || "";
          const fmtRaw = String(draft.linkFormat || "").trim();
          if (!fmtRaw || fmtRaw.indexOf("{slug}") < 0) {
            showMessage(t("settings.linkFormatInvalid"), 4000, "error");
            return;
          }
          draft.linkFormat = fmtRaw;
          draft.remoteBase = String(draft.remoteBase || draft.domain || "").trim().replace(/\/+$/, "");
          draft.remoteToken = String(draft.remoteToken || "").trim();
          draft.storageMode = storageModeOf(draft);
          draft.remotePublish = draft.storageMode === "vps";
          draft.qiniuBucket = String(draft.qiniuBucket || "").trim();
          draft.qiniuAccessKey = String(draft.qiniuAccessKey || "").trim();
          draft.qiniuSecretKey = String(draft.qiniuSecretKey || "").trim();
          draft.qiniuRegion = String(draft.qiniuRegion || "z1");
          if (draft.remotePublish && (!/^https?:\/\//i.test(draft.remoteBase) || !draft.remoteToken)) {
            showMessage(t("settings.remoteNeedToken"), 5000, "error");
            return;
          }
          if (draft.storageMode === "qiniu" && (!draft.qiniuBucket || !draft.qiniuAccessKey || !draft.qiniuSecretKey)) {
            showMessage(t("settings.qiniuNeedConfig"), 5000, "error");
            return;
          }
          const prevFooterBrand = s.footerBrand;
          const prevFooterNote = s.footerNote;
          self.settings = Object.assign({}, DEFAULT_SETTINGS, draft);
          self.settings.domain = self.settings.domain.replace(/\/+$/, "");
          self.settings.pathPrefix = String(self.settings.pathPrefix || "public").replace(/^\/+|\/+$/g, "") || "public";
          self.settings.staticDir = String(self.settings.staticDir || "_static").replace(/[^a-zA-Z0-9_-]/g, "") || "_static";
          self.settings.linkFormat = String(self.settings.linkFormat || DEFAULT_SETTINGS.linkFormat).trim() || DEFAULT_SETTINGS.linkFormat;
          self.saveSettings().then(function () {
            showMessage(t("settings.saved"), 2500);
            dialog.destroy();
            // 页脚改了就立刻问“要不要应用到已发布页面”，避免“改了没效果”
            self.offerFooterApply(prevFooterBrand, prevFooterNote);
          });
        } else if (action === "testRemote") {
          const box = element.querySelector("[data-remote-result]");
          const probeSettings = {
            remoteBase: String(draft.remoteBase || draft.domain || "").trim().replace(/\/+$/, ""),
            remoteToken: String(draft.remoteToken || "").trim()
          };
          if (box) { box.hidden = false; box.textContent = t("settings.remoteTesting"); }
          remoteProbe(probeSettings).then(function (count) {
            if (box) box.textContent = t("settings.remoteOk", count);
            showMessage(t("settings.remoteOk", count), 3000);
          }).catch(function (error) {
            const msg = (error && error.message) || String(error);
            if (box) box.textContent = t("settings.remoteFail", msg);
            showMessage(msg, 5000, "error");
          });
        } else if (action === "testQiniu") {
          const box = element.querySelector("[data-qiniu-result]");
          const probeSettings = Object.assign({}, self.settings, {
            storageMode: "qiniu",
            domain: String(draft.domain || "").trim().replace(/\/+$/, ""),
            pathPrefix: String(draft.pathPrefix || "public").trim(),
            qiniuBucket: String(draft.qiniuBucket || "").trim(),
            qiniuAccessKey: String(draft.qiniuAccessKey || "").trim(),
            qiniuSecretKey: String(draft.qiniuSecretKey || "").trim(),
            qiniuRegion: String(draft.qiniuRegion || "z1")
          });
          if (!qiniuConfigured(probeSettings)) {
            if (box) { box.hidden = false; box.textContent = t("settings.qiniuNeedConfig"); }
            showMessage(t("settings.qiniuNeedConfig"), 5000, "error");
            return;
          }
          if (box) { box.hidden = false; box.textContent = t("settings.qiniuTesting"); }
          qiniuProbe(probeSettings).then(function (result) {
            if (box) box.textContent = t("settings.qiniuOk", result.url);
            showMessage(t("settings.qiniuOk", result.url), 5000);
          }).catch(function (error) {
            const msg = (error && error.message) || String(error);
            if (box) box.textContent = t("settings.qiniuFail", msg);
            showMessage(msg, 5000, "error");
          });
        } else if (action === "dismissNotice") {
          self.settings.onboarded = true;
          self.saveSettings();
          element.querySelector(".ss-notice") && element.querySelector(".ss-notice").remove();
        } else if (action === "cancel") {
          dialog.destroy();
        } else if (action === "guide") {
          dialog.destroy();
          self.showGuide();
        } else if (action === "clean") {
          self.confirmClean();
        }
      };
    });
  }

  // ------------------------------------------------------------ 已发布页面管理（v1.3：后台管理）

  // 「已发布页面管理」使用弹窗：只负责页面管理，页脚与插件设置留在设置面板
  showManager() {
    const dialog = this.openDialog(t("manage.title"), '<div class="ss-manager__host"></div>', "920px");
    this.renderManager(dialog.element.querySelector(".ss-manager__host"), { dialog: dialog });
  }

  managerMarkup() {
    return '<div class="ss-manage__tools">' +
      '<input class="ss-input" type="search" data-ss-search placeholder="' + esc(t("manage.search")) + '">' +
      '<button class="ss-btn" type="button" data-ss-action="refresh">' + esc(t("manage.refresh")) + "</button>" +
      '<button class="ss-btn" type="button" data-ss-action="verify">' + esc(t("manage.verifyAll")) + "</button>" +
      '<button class="ss-btn" type="button" data-ss-action="republish">' + esc(t("manage.republishAll")) + "</button>" +
      '<button class="ss-btn" type="button" data-ss-action="openSettings">' + esc(t("manage.openSettings")) + "</button></div>" +
      '<div class="ss-manage__list"></div>';
  }

  renderManager(container, opts) {
    const self = this;
    const dialog = opts && opts.dialog;
    container.innerHTML = '<div class="ss-manager__inner">' + this.managerMarkup() + "</div>";
    const root = container.querySelector(".ss-manager__inner");
    const list = root.querySelector(".ss-manage__list");
    const search = root.querySelector("[data-ss-search]");

    const render = function () {
      const keyword = (search.value || "").toLowerCase();
      const pages = Object.keys(self.state.pages).filter(function (slug) {
        const page = self.state.pages[slug];
        return !keyword || (page.docName || "").toLowerCase().indexOf(keyword) >= 0 || slug.indexOf(keyword) >= 0;
      }).sort(function (a, b) { return self.state.pages[b].updatedAt - self.state.pages[a].updatedAt; });
      if (!pages.length) {
        list.innerHTML = '<div class="ss-empty">' + esc(t("manage.empty")) + "</div>";
        return;
      }
      list.innerHTML = pages.map(function (slug) {
        const page = self.state.pages[slug];
        const url = page.url || self.pageUrlFor(slug);
        const reachable = typeof page.reachable === "boolean" ? String(page.reachable) : "unknown";
        const statusKey = reachable === "unknown" ? "manage.unknown" : (reachable === "true" ? "manage.reachable" : "manage.unreachable");
        const buttons =
          '<button class="ss-btn" type="button" data-ss-page="copy">' + esc(t("manage.copy")) + "</button>" +
          '<button class="ss-btn" type="button" data-ss-page="open">' + esc(t("manage.open")) + "</button>" +
          '<button class="ss-btn" type="button" data-ss-page="check">' + esc(t("manage.verify")) + "</button>" +
          (page.paused
            ? '<button class="ss-btn ss-btn--primary" type="button" data-ss-page="reopen">' + esc(t("menu.openShare")) + "</button>"
            : '<button class="ss-btn" type="button" data-ss-page="settings">' + esc(t("menu.shareInfo")) + "</button>") +
          '<button class="ss-btn ss-btn--danger" type="button" data-ss-page="close">' + esc(t("menu.closeShare")) + "</button>";
        return '<div class="ss-page' + (page.paused ? " ss-page--paused" : "") + '" data-slug="' + esc(slug) + '">' +
          '<div class="ss-page__main">' +
          '<div class="ss-page__title" title="' + esc(page.docName || slug) + '">' + esc(page.docName || slug) + "</div>" +
          '<div class="ss-page__url" title="' + esc(url) + '">' + esc(url) + "</div>" +
          "</div>" +
          '<div class="ss-page__meta">' +
          '<div class="ss-page__meta-row">' +
          '<span class="ss-page__dot" data-reachable="' + reachable + '" title="' + esc(t(statusKey)) + '"></span>' +
          '<span class="ss-page__time">' + esc(formatDateTime(page.publishedAt)) + "</span>" +
          "</div>" +
          '<div class="ss-page__meta-row">' +
          '<code class="ss-page__slug">' + esc(slug) + "</code>" +
          protectBadge(page, t) +
          (page.protected ? "" : '<span class="ss-badge ss-badge--muted">' + esc(t("manage.publicBadge")) + "</span>") +
          "</div></div>" +
          '<div class="ss-page__actions">' + buttons + "</div>" +
          "</div>";
      }).join("");
      Array.prototype.forEach.call(list.querySelectorAll(".ss-page"), function (row) {
        const slug = row.getAttribute("data-slug");
        const page = self.state.pages[slug];
        Array.prototype.forEach.call(row.querySelectorAll("[data-ss-page]"), function (button) {
          button.onclick = function () { self.pageAction(button.getAttribute("data-ss-page"), slug, page, render); };
        });
      });
    };

    search.oninput = render;
    Array.prototype.forEach.call(root.querySelectorAll("[data-ss-action]"), function (button) {
      button.onclick = function () {
        const action = button.getAttribute("data-ss-action");
        if (action === "refresh") {
          render();
          showMessage(t("manage.refreshed"), 1600);
        } else if (action === "verify") {
          self.verifyAllLinks().then(render);
        } else if (action === "republish") {
          const targets = Object.keys(self.state.pages).filter((slug) => !self.state.pages[slug].paused).map((slug) => ({
            id: self.state.pages[slug].docId, shareSlug: slug
          })).filter((doc) => doc.id);
          if (dialog) dialog.destroy();
          if (targets.length) self.publishTargets(targets);
        } else if (action === "openSettings") {
          if (dialog) dialog.destroy();
          self.showSettings();
        }
      };
    });
    render();
    return render;
  }

  // 把页脚署名/说明保存为全局默认，并逐页重新导出（静默，保持 slug 与密码不变）
  async applyFooterToAll(brand, note) {
    this.settings.footerBrand = String(brand || "");
    this.settings.footerNote = String(note || "");
    await this.saveSettings();
    const slugs = Object.keys(this.state.pages).filter(function (slug) {
      const page = this.state.pages[slug];
      return page.docId && !page.paused; // 暂停中的页面无需更新，恢复时自然带上新页脚
    }, this);
    let done = 0;
    let failed = 0;
    for (const slug of slugs) {
      const page = this.state.pages[slug];
      try {
        const result = await this.publishOne({ id: page.docId }, 0, { quiet: true, slug: slug });
        if (result && result.ok) done++; else failed++;
      } catch (e) {
        failed++;
        this.log("页脚应用失败 " + slug + ": " + (e && e.message));
      }
    }
    return { done: done, failed: failed };
  }

  // 页脚设置保存后询问是否应用到已发布页面，避免“改了页脚但页面没变化”
  offerFooterApply(prevBrand, prevNote) {
    const brand = String(this.settings.footerBrand || "");
    const note = String(this.settings.footerNote || "");
    if (brand === String(prevBrand || "") && note === String(prevNote || "")) return;
    const slugs = Object.keys(this.state.pages).filter(function (slug) {
      const page = this.state.pages[slug];
      return page && page.docId && !page.paused;
    }, this);
    if (!slugs.length) return;
    const self = this;
    const dialog = this.openDialog(t("footer.applyTitle"),
      "<p>" + esc(fmt(t("footer.applyBody"), slugs.length)) + "</p>" +
      '<p class="ss-help">' + esc(t("footer.applyHint")) + "</p>" +
      '<div class="ss-actions">' +
      '<button class="ss-btn" type="button" data-footer-action="later">' + esc(t("footer.later")) + "</button>" +
      '<button class="ss-btn ss-btn--primary" type="button" data-footer-action="apply">' + esc(t("footer.apply")) + "</button>" +
      "</div>");
    const element = dialog.element;
    Array.prototype.forEach.call(element.querySelectorAll("[data-footer-action]"), function (button) {
      button.onclick = function () {
        const apply = button.getAttribute("data-footer-action") === "apply";
        dialog.destroy();
        if (!apply) return;
        showMessage(t("footer.applying"), 2500);
        self.applyFooterToAll(brand, note).then(function (summary) {
          showMessage(fmt(t("manage.footerApplied"), summary.done, summary.failed), 5000);
        });
      };
    });
  }

  async closeShare(slug) {
    const page = this.state.pages[slug];
    if (!page) return;
    const settings = this.settings;
    const path = "/data/public/" + slug;
    return this.withShareWrite(page.docId, async () => {
      this.shareTarget(page);
      const removeIfPresent = async (remove) => {
        try { await remove(); } catch (error) { if (!error || error.code !== 404) throw error; }
      };
      if (remoteEnabled(settings)) await removeIfPresent(() => remotePost(settings, "/api/file/removeFile", { path: path }));
      else if (qiniuEnabled(settings)) await qiniuDeletePrefix(settings, qiniuKeyOf(settings, path) + "/");
      await removeIfPresent(async () => {
        const response = await postAPI("/api/file/removeFile", { path: path });
        if (response && response.code !== 0) throw Object.assign(new Error(response.msg), { code: response.code });
      });
      // 已关闭的路径不再分配，避免旧的外链意外恢复访问。
      this.state.retired = Object.assign({}, this.state.retired, { [slug]: page.docId });
      delete this.state.pages[slug];
      this.autoUpdateRetry.delete(slug);
      if (this.state.slugs[page.docId] === slug) delete this.state.slugs[page.docId];
      await this.saveState();
    });
  }

  reportShareError(error) {
    const message = error && error.message || "";
    this.log(message);
    showMessage(t("error.title") + ": " + message, 6000, "error");
  }

  pageUrlFor(slug) {
    return formatPageUrl(this.settings, slug);
  }

  async checkLink(slug) {
    const page = this.state.pages[slug];
    if (!page) return null;
    const url = page.url || this.pageUrlFor(slug);
    try {
      const response = await fetch(url + "?t=" + Date.now(), { method: "HEAD", cache: "no-store" });
      page.reachable = response.ok;
    } catch (e) {
      page.reachable = false;
    }
    await this.saveState();
    return page.reachable;
  }

  async verifyAllLinks() {
    const slugs = Object.keys(this.state.pages);
    for (const slug of slugs) await this.checkLink(slug);
    const unreachable = slugs.filter(function (slug) { return this.state.pages[slug].reachable === false; }, this);
    if (unreachable.length) showMessage(t("error.reachability"), 7000, "error");
    else if (slugs.length) showMessage(t("manage.reachable"), 2500);
    return slugs;
  }

  async pageAction(action, slug, page, rerender) {
    const self = this;
    const url = page.url || this.pageUrlFor(slug);
    if (action === "copy") {
      await copyText(url);
      showMessage(t("result.copied"), 2000);
    } else if (action === "open") {
      openExternal(url);
    } else if (action === "check") {
      await this.checkLink(slug);
      rerender();
    } else if (action === "settings") {
      this.showExistingShare(slug, { id: page.docId }, rerender);
    } else if (action === "reopen") {
      await this.reopenLegacyShare(slug, { id: page.docId }, rerender);
    } else if (action === "close") {
      this.confirmCloseShare(slug, rerender);
    }
  }

  confirmation(title, body, danger, onConfirm, confirmLabel) {
    const dialog = this.openDialog(title,
      "<p>" + body + '</p><div class="ss-actions">' +
      '<button class="ss-btn" type="button" data-ss-confirm="no">' + esc(t("action.cancel")) + "</button>" +
      '<button class="ss-btn ' + (danger ? "ss-btn--danger" : "ss-btn--primary") + '" type="button" data-ss-confirm="yes">' +
      esc(confirmLabel || (danger ? t("confirm.deleteBtn") : t("action.continue"))) + "</button></div>");
    const cancel = dialog.element.querySelector('[data-ss-confirm="no"]');
    if (cancel) cancel.focus();
    Array.prototype.forEach.call(dialog.element.querySelectorAll("[data-ss-confirm]"), function (button) {
      button.onclick = function () {
        const yes = button.getAttribute("data-ss-confirm") === "yes";
        dialog.destroy();
        if (yes) onConfirm();
      };
    });
    return dialog;
  }

  confirmCloseShare(slug, rerender) {
    return this.confirmation(t("menu.closeShare"), esc(t("share.closeHint")), true, async () => {
      try {
        await this.closeShare(slug);
        showMessage(t("share.closed"), 3000);
        if (rerender) rerender();
      } catch (error) {
        this.reportShareError(error);
      }
    }, t("menu.closeShare"));
  }

  confirmClean() {
    const self = this;
    this.confirmation(t("confirm.cleanTitle"), esc(t("confirm.cleanBody")), true, async function () {
      const entries = await listDir("/data/public");
      const reserved = [self.settings.staticDir, self.settings.probeDir];
      let removed = 0;
      for (const entry of entries) {
        if (!entry.isDir || reserved.indexOf(entry.name) >= 0 || self.state.pages[entry.name]) continue;
        try { await removePath("/data/public/" + entry.name); removed++; }
        catch (e) { self.log("清理失败 " + entry.name + ": " + e.message); }
      }
      showMessage(fmt(t("settings.cleaned"), removed), 3000);
    });
  }

  // ------------------------------------------------------------ 首次引导

  async runProbe(domain, prefix) {
    const dir = "/data/public/" + this.settings.probeDir;
    const marker = "siyuan-share-probe:" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const url = domain.replace(/\/+$/, "") + "/" + prefix + "/" + this.settings.probeDir + "/?t=" + Date.now();
    let result = "timeout";
    try {
      await putBytes(dir, "", true);
      await putBytes(dir + "/index.html", "<!doctype html><html><body>" + marker + "</body></html>", false);
      const response = await fetch(url, { method: "GET", cache: "no-store" });
      if (response.status === 403) result = "forbidden";
      else if (response.status === 404) result = "notfound";
      else {
        const text = await response.text();
        result = text.indexOf(marker) >= 0 ? "ok" : "notfound";
      }
    } catch (e) {
      result = /403/.test(e && e.message) ? "forbidden" : "timeout";
      this.log("探针失败: " + (e && e.message));
    }
    try { await removePath(dir); } catch (e) { /* 探针目录清理失败不阻断引导 */ }
    return result;
  }

  showGuide() {
    const self = this;
    let step = 1;
    const draft = {
      domain: this.settings.domain,
      pathPrefix: this.settings.pathPrefix
    };
    const dialog = this.openDialog(fmt(t("guide.step"), 1),
      '<div class="ss-guide"></div>', "560px");
    const body = dialog.element.querySelector(".ss-guide");

    const actions = function (html) {
      body.innerHTML = html;
      Array.prototype.forEach.call(body.querySelectorAll("[data-ss-guide]"), function (button) {
        button.onclick = function () { handle(button.getAttribute("data-ss-guide")); };
      });
    };

    const finish = async function () {
      self.settings.domain = draft.domain.replace(/\/+$/, "");
      self.settings.pathPrefix = draft.pathPrefix.replace(/^\/+|\/+$/g, "") || "public";
      self.settings.onboarded = true;
      await self.saveSettings();
      dialog.destroy();
    };

    const handle = async function (action) {
      if (action === "skip") {
        await finish();
        return;
      }
      if (action === "next") {
        const domainInput = body.querySelector("[data-guide-domain]");
        const prefixInput = body.querySelector("[data-guide-prefix]");
        if (domainInput) draft.domain = domainInput.value.trim();
        if (prefixInput) draft.pathPrefix = prefixInput.value.trim();
        if (!/^https?:\/\//.test(draft.domain)) {
          showMessage(t("guide.failTimeout", draft.domain || "-"), 5000, "error");
          return;
        }
        step = 2;
        self.setDialogTitle(dialog, fmt(t("guide.step"), 2));
        actions(
          "<h3>" + esc(t("guide.testTitle")) + "</h3>" +
          "<p>" + esc(t("guide.testBody")) + "</p>" +
          '<p class="ss-guide__result" data-guide-status><span class="ss-spinner"></span> ' + esc(t("guide.testing")) + "</p>" +
          '<div class="ss-actions">' +
          '<button class="ss-btn" type="button" data-ss-guide="skipandcontinue">' + esc(t("guide.skipContinue")) + "</button>" +
          '<button class="ss-btn ss-btn--primary" type="button" data-ss-guide="done" disabled>' + esc(t("guide.done")) + "</button></div>"
        );
        const result = await self.runProbe(draft.domain, draft.pathPrefix);
        const status = body.querySelector("[data-guide-status]");
        const done = body.querySelector('[data-ss-guide="done"]');
        if (done) done.disabled = false;
        if (result === "ok") {
          if (status) status.innerHTML = "<strong>✓ " + esc(t("guide.okTitle")) + "</strong>";
          body.__probeOk = true;
        } else {
          const message = result === "notfound" ? t("guide.fail404")
            : result === "forbidden" ? t("guide.fail403") : t("guide.failTimeout", draft.domain);
          if (status) status.innerHTML = '<span style="color:var(--ss-warning)">' + esc(message) + "</span>";
          body.__probeOk = false;
        }
        return;
      }
      if (action === "skipandcontinue") {
        step = 3;
        self.setDialogTitle(dialog, fmt(t("guide.step"), 3));
        actions(stepThree(self.pageUrlFor(self.settings.probeDir), false));
        return;
      }
      if (action === "done") {
        if (step === 2) {
          step = 3;
          self.setDialogTitle(dialog, fmt(t("guide.step"), 3));
          actions(stepThree(self.pageUrlFor(self.settings.probeDir), !!body.__probeOk));
        } else {
          await finish();
        }
      }
    };

    const stepThree = function (probeUrl, ok) {
      return '<h3>' + (ok ? "✓ " + esc(t("guide.okTitle")) : esc(t("guide.title"))) + "</h3>" +
        (ok ? "<p>" + esc(fmt(t("guide.okBody"), probeUrl)) + "</p>" : "") +
        '<p class="ss-guide__result">' + esc(t("guide.nextSteps")).replace(/\n/g, "<br>") + "</p>" +
        '<p class="ss-guide__warn">' + esc(t("guide.warn")) + "</p>" +
        '<div class="ss-actions">' +
        '<button class="ss-btn" type="button" data-ss-guide="skip">' + esc(t("guide.later")) + "</button>" +
        '<button class="ss-btn ss-btn--primary" type="button" data-ss-guide="done">' + esc(t("guide.tryIt")) + "</button></div>";
    };

    actions(
      "<h3>" + esc(t("guide.title")) + "</h3>" +
      "<p class=\"ss-guide__intro\">" + esc(t("guide.intro")) + "</p>" +
      '<div class="ss-guide__field ss-field"><label class="ss-label">' + esc(t("settings.domain")) + "</label>" +
      '<div class="ss-control"><input class="ss-input" type="text" data-guide-domain value="' + esc(draft.domain) + '"></div></div>' +
      '<div class="ss-guide__field ss-field"><label class="ss-label">' + esc(t("settings.prefix")) + "</label>" +
      '<div class="ss-control"><input class="ss-input" type="text" data-guide-prefix value="' + esc(draft.pathPrefix) + '"></div></div>' +
      '<p class="ss-guide__warn">' + esc(t("guide.warn")) + "</p>" +
      '<div class="ss-actions">' +
      '<button class="ss-btn" type="button" data-ss-guide="skip">' + esc(t("guide.skip")) + "</button>" +
      '<button class="ss-btn ss-btn--primary" type="button" data-ss-guide="next">' + esc(t("guide.next")) + "</button></div>"
    );
  }
}

exports.default = StaticSharePlugin;
