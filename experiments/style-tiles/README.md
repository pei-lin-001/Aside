# 设计方向样张 · style-tiles

三个视觉方向（A 暖纸 · B Apple 中性 · C 混合）的静态样张，不改产品代码。

打开：`open experiments/style-tiles/index.html`
顶部控制条切换方向、主题、界面字体、材质、弹性、减少动态效果；「并排」把三份样张缩到一屏比较。

截图与自检：`node experiments/style-tiles/check.mjs`
输出到 `experiments/style-tiles/shots/`（A/B/C × 浅/深、三张材质、一张并排）。
有任何 console 报错、对比度不达标或结构性回归（浮层压住原文卡、纸面溢出窗口）时以非零码退出。
