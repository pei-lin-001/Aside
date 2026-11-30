# 设计方向样张 · style-tiles

三个视觉方向（A 暖纸 · B Apple 中性 · C 混合）的静态样张，不改产品代码。
方向 C 另有六套配色（雾蓝 / 石墨 / 靛青 / 青瓷 / 石榴红 / 黛紫），只换色相与强调色。

打开：`open experiments/style-tiles/index.html`
顶部控制条切换方向、配色、主题、界面字体、材质、弹性、减少动态效果；「并排」把三份方向缩到一屏，「配色」把六套配色按 2×3 排开比较。

配色由 `node experiments/style-tiles/palettes.mjs` 生成到 `palettes.css`（已提交，结果确定）；雾蓝是 `tiles.css` 里手调的基准块，不由脚本覆盖。

截图与自检：`node experiments/style-tiles/check.mjs`
输出到 `experiments/style-tiles/shots/`：A/B/C × 浅/深、六套配色整页、两张配色并排、三张材质、一张方向并排，以及 `contrast.csv`（全部对比度数值）。
有任何 console 报错、对比度不达标（32 种组合、512 个配对）或结构性回归（浮层压住原文卡、纸面溢出窗口、配色块没生效）时以非零码退出。
