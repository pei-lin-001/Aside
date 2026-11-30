# 界面资产

旁问的界面资产总表：每一样东西在哪、从哪来、用什么许可、现在定没定。做界面前先看这里；每一轮改了界面资产，都要同一轮更新这份表。

> 状态说明：**在用**＝产品里正在用；**候选**＝在样张页里比较，还没进产品；**待定**＝需要用户选。

## 一、规范文档

| 文档 | 内容 |
|---|---|
| [design.md](design.md) | 现行设计规则：纸面层次、一行文字、读者自己写的话等 |
| [plan/design-system.md](plan/design-system.md) | 设计体系：对齐 Apple HIG、借用的资源、保证统一的机制、设计方向 |
| [plan/layout.md](plan/layout.md) | 布局骨架：四个区域、尺寸、窄窗口行为、标签页与并排、左栏按类型组织、新功能放在哪 |
| [plan/motion.md](plan/motion.md) | 动效方案：手感、变量、动效清单、实现方式 |
| [plan/motion-audit.md](plan/motion-audit.md) | 动效盘点：117 处界面变化的现状 |
| [plan/icons.md](plan/icons.md) | 自绘图标的盘点与迁移记录 |
| [figures.md](figures.md) | 回答里的图示（figure）规范 |

## 二、设计方向与配色

| 项 | 状态 | 说明 |
|---|---|---|
| 方向 | 已定：**C** | 中性外框、浮起的纸面、宋体正文。2026-11-30 定 |
| 配色 | 已定：**松烟 · 米白淡** | 2026-11-30 定。米白底（C=0.004），强调色深墨绿，分支标记灰蓝；立体感靠三层表面（桌面、外框、纸面）的明度和阴影。色值见样张页 `palettes.css` 的 `pine` / `cream=1`。尚未换进产品 |
| 现行颜色 | 在用（旧） | `src/renderer/src/styles.css` 里 `:root` 和深色块的颜色变量还是方向 A 的暖纸配色：`--paper`、`--ink*`、`--accent*`（墨绿）、`--aside*`（朱色）、`--rule*`、`--tone-1..5`、`--series-*`。配色定下后整体替换 |
| 笔记标记色 | 在用 | 马克笔 `--mark-yellow/green/blue/pink/purple`；字色 `--fg-red/orange/green/blue/purple/gray`。浅色和深色各一套，对比度测试守着 |
| 对比度 | 在用 | `tests/themeContrast.test.mjs`；样张页的 `check.mjs` 做全组合审查 |

## 三、字体

| 用途 | 字体 | 来源与许可 | 状态 |
|---|---|---|---|
| 界面 | Inter Variable（中文落到系统字体） | `@fontsource-variable/inter`，OFL | 在用；2026-11-30 定为改用**系统字体**（SF），换进产品时撤掉 |
| 正文（宋体） | 思源宋体 Noto Serif SC | `@fontsource/noto-serif-sc`，OFL | 在用；方向 C 的正文字体 |
| 正文（黑体） | 思源黑体 Noto Sans SC | `@fontsource/noto-sans-sc`，OFL | 在用（阅读设置可选） |
| 正文（楷体） | 霞鹜文楷 屏幕版 | `lxgw-wenkai-screen-webfont`，OFL，按需加载（`webfonts.ts`） | 在用（阅读设置可选） |
| 等宽 | SF Mono，回退到 JetBrains Mono、Menlo | 系统自带 | 在用 |

声明在 `src/renderer/src/fonts.css`（只用 woff2），字体栈变量是 `--ui`、`--read`、`--stack-*`、`--mono`。

## 四、图标

| 项 | 状态 | 说明 |
|---|---|---|
| 自绘图标 | 在用 | `src/renderer/src/icons/icons.ts`（46 个）和 `Icon.tsx`：24 格，描边 1.6，圆头。三档尺寸 `--icon-sm/md/lg` = 16/18/22px |
| Lucide | 候选 | ISC。样张页 `experiments/style-tiles/icons/lucide/` |
| Phosphor thin / light / regular | 候选 | MIT。`icons/phosphor-*/` |
| Tabler outline | 候选 | MIT。`icons/tabler/` |
| 对照表 | 候选 | `experiments/style-tiles/icons-map.json` 记录每个名字在各库里的对应图标；页面上的「图标」视图有对照表和实际界面效果 |
| 图标库选择 | 已定：**继续用自绘** | 2026-11-30 定。保持圆润风格，加立体感；做法先在样张页比较。Lucide / Phosphor / Tabler 的对照留作参考 |
| SF Symbols | 不用 | 许可只允许在 Apple 平台的原生应用里用 |
| 应用图标 | 在用 | `build/icon.svg`、`build/icon.png` |

完整的库只放在 `experiments/style-tiles/vendor/`，不提交；用到的 SVG 连同 LICENSE 复制到 `icons/<库>/`，这部分提交。

## 五、动效

| 项 | 位置 | 说明 |
|---|---|---|
| 手感 | — | 只用 smooth，弹簧 bounce = 0。用户在样张页上认可了这一档 |
| 弹簧求解和预设 | `src/renderer/src/motion.ts` | quick、pop、layout、panel、content 五组预设；Motion 用的 transition；`prefersReducedMotion()` |
| CSS 变量 | `styles.css` 的 `:root`（由 `pnpm motion:tokens` 生成） | `--motion-instant/quick/pop-in/pop-out/layout/panel-in/panel-out/content/wash-hold/wash-fade/spin/pulse/blink`，`--ease-spring-quick/pop/layout/panel`，`--ease-out/in` |
| 关键帧 | `styles.css` | `pop`（浮层）、`panel-right`（右栏）、`rise`（新内容）、`spin`（转圈）、`jump-mark`、`blink`、`process-pulse` |
| 退场组件 | `src/renderer/src/Presence.tsx` | 包了一层 Motion 的 AnimatePresence；变体有 pop、panel、rise、collapse、fade；开启「减少动态效果」时自动只剩 fade |
| 动效库 | `motion` 14.14，MIT | 用于退场和布局动画 |
| 统一性测试 | `tests/motionTokens.test.mjs`、`tests/motion.test.mjs` | 写死时长或曲线就失败；例外写在测试里，并注明原因 |
| 截图工具 | `e2e/motionShots.mjs` | 截入场中途、终态，以及开启「减少动态效果」时的帧 |

## 六、形状、尺寸、层次

| 变量 | 值 |
|---|---|
| 圆角 `--r-xs/sm/md/lg/xl` | 4 / 6 / 10 / 14 / 22px（嵌套时按同心规则取：内圆角 = 外圆角 − 间距） |
| 阴影 `--shadow-1/pop/sheet`、`--scrim` | 由 `--shade` 派生；纸面层次靠 `--shadow-sheet` |
| 控件高度 `--ctl/ctl-sm/ctl-xs` | 30 / 26 / 20px |
| 字号 `--fs-2xs..lg` | 12–16px；正文 `--fs-read` 随阅读缩放 |
| 布局 | `--rail-w` 220px；笔记启动钮 `--note-dock-*` |

## 七、共用组件

| 组件 | 用途 |
|---|---|
| `Icon` | 所有图标 |
| `Spinner` | 进行中的转圈 |
| `Select`、`ThinkSelect` | 模型、思考、权限三个选择器 |
| `Confirm` | 二次确认 |
| `Notice`、`ErrorNote` | 短暂提示和错误 |
| `QuickOpen` | 快速打开 |
| `HoverNames` | 悬停名字提示 |
| `NoteFormatBar` | 笔记格式浮层（马克笔、字色） |
| `InlineText`（`inlineRender.tsx`） | 标题和预览里的单行文字与公式 |
| `Presence` | 退场和布局动画 |
| `MarkdownView`、`Figure` | 回答和笔记的同一套渲染 |

## 八、样张与截图

| 项 | 位置 |
|---|---|
| 设计方向样张页 | `experiments/style-tiles/index.html`：方向、配色、米白深浅、主题、界面字体、材质、弹性、减少动态效果、图标视图 |
| 配色生成 | `experiments/style-tiles/palettes.mjs` 生成 `palettes.css` |
| 样张自查 | `node experiments/style-tiles/check.mjs`：截图写到 `shots/`（不提交），附对比度 CSV |

## 九、待定事项（等用户选）

1. 自绘图标加立体感的具体做法（样张页比较后定）。

已定（2026-11-30）：配色松烟 · 米白淡；界面字体用系统字体；侧栏不用半透明材质；图标继续用自绘。
