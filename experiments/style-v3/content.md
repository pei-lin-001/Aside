# 样张统一内容

三个方向用同一份文字。各个界面要哪段就取哪段；数据和名称不要改。

## 左栏

**对话**
- 温度与缩放（当前）
- 为什么除以 √d_k
- 长上下文的代价
- 位置编码的两种写法
- 稀疏注意力笔记
- 重参数化与秩

**项目**
- Transformer 精读（展开）
  - 多头到底在学什么
  - 残差流的加法
  - LayerNorm 的位置
  - 文件：notes.md、attention.pdf
- 推理优化（收起）

左栏底部：设置

## 主对话「温度与缩放」

这个对话共 5 轮，有 2 条分支。

第 1 轮，较早，可以只露出末尾：
- 问：温度调低时，为什么输出反而更呆？
- 答：低温度把分布压尖，采样几乎总落在概率最高的一小撮 token 上。重复和套路化不是模型变笨，而是随机性被拿走了。

第 5 轮，当前轮：
- 问：既然缩放能稳定 softmax，为什么一定要除以 √d_k？温度已经能做类似的事。
- 答：

  > 缩放和温度作用的位置不同。温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差：如果不修，softmax 会在高维下饱和，梯度几乎消失。原论文在[第 3.2.1 节](#)给了这个解释。
  >
  > 设 q、k 的每一维独立、均值 0、方差 1，则点积 $q\cdot k=\sum_{i=1}^{d_k} q_i k_i$ 的方差是 $d_k$。除以 $\sqrt{d_k}$ 后方差回到 1。
  >
  > ### 两件事的区别
  >
  > | 手段 | 改动 | 结果 |
  > |---|---|---|
  > | 除以 √d_k | logits 的方差 | softmax 不饱和 |
  > | 温度 T | 分布的陡峭度 | 采样更集中 |
  > | 长度惩罚 | 重复的概率 | 减少复读 |
  >
  > ```python
  > scores = q @ k.transpose(-2, -1) / math.sqrt(d_k)
  > weights = scores.softmax(dim=-1)
  > out = weights @ v
  > ```
  >
  > 除以 √d_k 只改 logits 的尺度，**不改变注意力的排序**。

选中的句子是「不改变注意力的排序」。

回答元数据：主思考 · e2e-model · 用时 6.2s · 1,284 token · 28 tok/s · 缓存 81%

## 分支「温度与缩放」

来源句：温度改的是分布的陡峭程度，√d_k 修的是点积随维度增长的方差。

继承 10 条消息。

第 1 轮：
- 问：那温度调到 0 是不是等价于取 argmax？
- 答：采样时近似是；但实现里通常把 0 换成极小值，避免除以零。训练里的 softmax 不受这个参数影响。

第 2 轮，正在生成：
- 问：top-p 和温度一起用时，先后顺序有影响吗？
- 答（流式进行中）：有。多数实现先除以温度，再按 top-p 截断，所以温度会改变落进

过程行：思考中 · 3.1s

第 2 条分支，收起状态：
- 来源句：不改变注意力的排序
- 状态：空分支，还没有提问

## 生成中（主线）

- 问：如果 d_k 很小，比如 8，还需要缩放吗？
- 答（流式进行中）：影响会小很多。d_k = 8 时点积的标准差约为 2.8，softmax 还不至于

过程行：思考中 · 读取 1 个文件 · 4.7s

## 预设菜单

- 主思考（当前）
- 快速回答
- 精读
- 数学
- 自定义…

输入框底部的控件：预设「主思考」、思考档位「默认」、附件按钮、发送按钮。

## 右键菜单（左栏对话）

重命名、移到项目 ▸（子菜单：Transformer 精读、推理优化）、导出为 Markdown、分隔、删除（危险色）。

## 项目文件 notes.md

```markdown
# Transformer 精读笔记

## 注意力
- 缩放点积：scores / √d_k，防止 softmax 饱和
- 多头 = 多组投影并行，再拼接
- 因果掩码：上三角置 −∞

## 待查
- [ ] ALiBi 与 RoPE 的外推对比
- [x] Pre-LN 为什么更稳
- [ ] FlashAttention 的分块方式

> 读第 3.2 节时的疑问：缩放因子能不能学出来？
```

## PDF 论文

- 标题：Attention Is All You Need
- 作者：Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Łukasz Kaiser, Illia Polosukhin
- 摘要：The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. The best performing models also connect the encoder and decoder through an attention mechanism. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.
- 正文：两栏。节标题「3.2.1 Scaled Dot-Product Attention」。可以用占位英文段落，但段落要像论文。
- 图：画一张简化的 Scaled Dot-Product Attention 框图，用 SVG 或灰色方块都行。
- 选中的句子：We suspect that for large values of d_k, the dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.
- 右侧主对话里的提问：这句话里的 "extremely small gradients" 是怎么来的？

## 笔记（3 条）

1. 「除以 √d_k 只改尺度，不改排序」（来自 温度与缩放，荧光黄标记）
2. 「温度 0 在实现里是极小值，不是真的 0」（来自分支）
3. 「Pre-LN：残差路径上没有归一化，梯度直通」（来自 LayerNorm 的位置）

## 设置

字段和标签以 `src/renderer/src/settings/*.tsx` 为准，下面是要填的示例数据。

- **模型预设**
  - 默认：主对话 = 主思考 · claude-opus；分支与命名 = 速答 · deepseek-chat；权限模式 = 工作区可改。
  - 预设列表：
    - 主思考：Anthropic · claude-opus · 温度 1 · 思考 高 · 上下文 按模型
    - 速答：DeepSeek · deepseek-chat · 温度 0.7 · 思考 关 · 上下文 32k
    - 精读：Anthropic · claude-sonnet · 温度 0.3 · 思考 中
- **供应商**：Anthropic（已连接，3 个模型）、DeepSeek（已连接，2 个模型）、OpenRouter（Key 不可用，显示错误状态）、添加供应商。
- **指令**：主对话（内置，约 780 token）、分支（已修改，约 212 token）、命名（内置）、翻译（有新的内置版本）。
- **阅读**：
  - 外观：跟随系统 / 浅色 / 深色
  - 字体：系统字体 / 霞鹜文楷 / 思源宋体 / 思源黑体
  - 字号：标准
  - 行距：标准
  - 栏宽：标准 700
  - 预览一段正文（含公式和行内代码）
  - 论文：MinerU key（已保存）、供应商 DeepSeek、翻译模型 deepseek-chat
- **用量**：
  - 统计范围：近 7 天 / 近 30 天（当前）/ 全部
  - 总输入 2.41M、总输出 318K、缓存命中率 81%、回答次数 412
  - 每日 token 柱状图共 30 天，堆叠显示缓存读、缓存写、新输入三段，叠一条缓存命中率折线
  - 按模型的表格：claude-opus 61%、deepseek-chat 32%、claude-sonnet 7%
- **数据**：
  - 数据位置：~/Library/Application Support/旁问
  - 会话文件：128 场 · 14.2 MB
  - 附件：37 个 · 82 MB
  - 模型能力缓存：12 条 · 4 KB
  - 操作：打开文件夹、导出全部、清除缓存
  - 删除全部数据（危险）

## 搜索 / 命令面板

输入「温度」后，结果按以下分组：
- **对话**：温度与缩放（命中标题）、为什么除以 √d_k（命中正文：「……温度改的是分布的陡峭程度……」）
- **项目文件**：notes.md（Transformer 精读）
- **命令**：新建对话 ⌘N、切换主题、打开设置 ⌘,
