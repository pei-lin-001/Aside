# 设计方向样张 · style-tiles

三个视觉方向（A 暖纸 · B Apple 中性 · C 混合）的静态样张，不改产品代码。
方向 C 在米白底上另有五套配色（墨 / 石板 / 松烟 / 黛蓝 / 钢青），以及在同一个底上比较四个图标库的「图标」视图。

打开：`open experiments/style-tiles/index.html`
顶部控制条切换方向、配色、米白深浅、主题、界面字体、材质、弹性、减少动态效果；「并排」把三份方向缩到一屏，「配色」把五套配色排开比较，「图标」比较图标库。

## 米白配色

三层表面就是立体感的来源：桌面（canvas）最深，外框（侧栏、标签栏、分支栏）略亮，纸面（sheet）最亮并靠阴影浮起。浅色基准 canvas L≈0.945 / 外框 0.962 / 纸面 0.988，色相 85，彩度由「米白深浅」三档决定（0.004 / 0.007 / 0.011，默认 0.007；纸面取一半）。深色 canvas 0.17 / 外框 0.19 / 纸面 0.225，彩度按比例降，不服褐。

一套配色只换强调色和分支标记；文字墨色保留原有明度，色相跟随强调色，彩度不超过 0.01。wash、ink、on-accent、desk、hair 全部由这两组颜色按同一套规则推导，没有手写值。

配色与所有变量由 `node experiments/style-tiles/palettes.mjs` 生成到 `palettes.css`（已提交，结果确定；重复运行结果一致）。脚本末尾自检每套配色 × 三档深浅 × 两套主题的对照度。

## 图标

`icons-map.json` 记录 46 个自绘图标在五个库（Lucide、Phosphor thin/light/regular、Tabler）里的对应文件，每格标注 `good` / `fair` / `weak`。
`node experiments/style-tiles/icons.mjs` 按这张表把用到的 SVG 和 LICENSE 复制到 `icons/<库名>/`（这个目录提交；`vendor/` 不提交），并生成页面读取的 `icons-data.js`。改完映射表要重跑。

「图标」视图上半是对照表（每格 16px 和 20px，颜色取当前墨色；Lucide、Tabler 另有描边 1.5 的列），下半是六条真实界面：左栏一行、输入框工具行、回答操作行、笔记标题栏。

## 截图与自检

`node experiments/style-tiles/check.mjs`
输出到 `experiments/style-tiles/shots/`：A/B/C × 浅/深、五套配色整页、三档米白深浅整页、一张方向并排、两张配色并排、三张材质、浅色/深色各一张图标对照表和实景，以及 `contrast.csv`（全部对比度数值）。
有任何 console 报错、对比度不达标（68 种组合、1292 个配对）或结构性回归（浮层压住原文卡、纸面溢出窗口、配色块没生效、图标缺格或没用当前墨色）时以非零码退出。
