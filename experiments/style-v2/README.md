# 旁问 · 视觉方向样张 v2

两个方向（A · macOS 原生 / B · 专业工具冷静）× 浅色 / 深色，共用同一套真实界面结构；`src/` 未改动。
画布 1440×900，右上角控制条在画布之外，可以切换方向、主题、播放动效、并排、减少动态效果。

## 打开与截图

打开：`open experiments/style-v2/index.html`（URL 参数 `?dir=a|b&theme=light|dark&view=compare&rm=1`）。

截图：在仓库根目录运行 `./node_modules/.bin/electron experiments/style-v2/shoot.mjs`，输出到 `shots/`：`a-light` / `a-dark` / `b-light` / `b-dark` 各一张对话页、一张设置页，另加 `compare.png`（2×2）和 `branch-mid.png`（分支卡片出现的中段帧）。

隐藏窗口以 1440×900 截图；有 console 报错、对比度不达标或元素溢出画布时以非零码退出。对比度明细写在 `shots/contrast.csv`。`branch-mid` 这一帧隐去顶部提示，避免它跨过正在移动的标题。

## 校准记录

参考：`refs/apple.DESIGN.md`、`refs/raycast.DESIGN.md`、`refs/linear.app.DESIGN.md`。只取产品界面适用的规则，不照搬营销页的大标题和整面色块。

| 值 | 原值 | 现值 | 依据 |
| --- | --- | --- | --- |
| A 浅 text-2 | `#6E6E73` | `#68686D` | 原值在 win 上 4.18:1，低于要求的 4.5；调到最低达标值后 4.57:1 |
| A 浅 text-3 | `#A1A1A6` | `#838388` | 原值 sheet 2.58 / win 2.13；达标后 3.77 / 3.11 |
| A 深 text-3 | `#6E6E73` | `#717176` | 原值在 sheet 2.94；达标后 3.11 |
| B 浅 text-3 | `#9A9EA7` | `#878A93` | 原值 sheet 2.70 / win 2.47；达标后 3.45 / 3.13 |
| B 深 text-3 | `#5F636C` | `#61656E` | 原值在 sheet 2.95；达标后 3.09 |
| A 22px 标题字距 | `0` | `-0.2px` | apple：display 字号使用负字距（“negative letter-spacing at display sizes”） |
| B 卡片立体感 | 三层阴影 | 0.5px 深色外圈 + 1px 顶部高光 + 三层浅阴影 | raycast：“no drop shadows”，层级主要靠 surface ladder；任务要求保留立体感，所以把阴影压到最浅，硬边交给 hairline/高光 |
| B 13px 字距 | 未指定 | `0` | linear 正文 `-0.05px`、raycast 正文 `+0.1~0.4px` 取中间 |

未改但相关的取舍：A 的强调色保留规范给的 macOS 系统蓝 `#0A6CFF`，没有换成 apple 官网的 `#0066CC`（那是营销页 Action Blue，界面里用系统蓝更自然）；B 的 12px 卡片圆角与 linear 的 `{rounded.lg}` 一致，输入框 16px 与 raycast 的 hero 容器半径一致。

已知偏差：B 浅色的 `--accent-fg` 白色放在 `#0E9F82` 上约 3.3:1。这一对不在任务指定的 text-1/text-2/text-3 检查范围内，颜色按规范原样保留，没有自动判失败。

## 对比度

24 个必需配对全部通过（A/B × 浅/深 × sheet/win × text-1/text-2/text-3）：

- text-1 最低 13.87:1，text-2 最低 4.57:1（A 浅色 win 上，刚好达标），text-3 最低 3.09:1（B 深色 sheet 上）。
- text-3 只用于图标、11px 说明文字、占位文字和分组标题；导航标题、面包屑非当前项、未配置值都改成了 text-2。

## 动效

控制条的「播放动效」可反复播放：分支卡片从主卡片右沿滑出（0.36s，无回弹）；菜单先以 0.14s ease-in 收起，再从「主思考」按钮下方以 0.22s、scale .96→1 长出；设置页分段控件的滑块用 translateX 滑到「深色」再回来（0.18s）；发送图标交叉淡化成停止；侧栏行悬停底色 0.1s 出现；统计数字按 sliding-number 的纵向滚轮换到 31 再回 28；分支落位后「已保存」逐字浮现（text-morph），设置页的「保存」点击后也逐字变成「已保存」再回来。「减少动态效果」打开后只保留透明度过渡。

## 文件

- `index.html` / `style.css` / `app.js`：样张、两套 token、控制条、对比度与溢出自检。
- `shoot.mjs`：隐藏 Electron 窗口截图与验收。
- `shots/`：十张 1440×900 PNG + `contrast.csv`。
- `refs/`：只读的校准参考（MIT，VoltAgent/awesome-design-md）。
- 动效做法参考 ibelick/motion-primitives（MIT）：分段滑块与侧栏悬停底的共享位移、发送/停止的叠放淡化、统计数字的纵向滚轮、菜单从触发点长出；只取曲线与叠放关系，未复制代码。
