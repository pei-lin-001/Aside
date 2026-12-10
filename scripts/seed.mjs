// Dev-only: seeds a demo session into the development userData dir (`study-chat-dev`,
// what an unpackaged run uses; never the installed app's `study-chat`) so the UI can be
// screenshotted without a model call. Run with `node scripts/seed.mjs`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// `node scripts/seed.mjs <sessions-dir>` for any platform or profile.
const defaultDir =
  process.platform === 'darwin'
    ? join(homedir(), 'Library/Application Support/study-chat-dev/sessions')
    : process.platform === 'win32'
      ? join(process.env.APPDATA ?? homedir(), 'study-chat-dev/sessions')
      : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'study-chat-dev/sessions')
const dir = process.argv[2] ?? defaultDir
mkdirSync(dir, { recursive: true })

const now = Date.now()
const id = 'demo'
const mainId = 't-main'
const b1 = 't-b1'
const b2 = 't-b2'

const nodes = {
  u1: {
    id: 'u1',
    role: 'user',
    content: '梯度裁剪到底在解决什么问题？为什么要手动限制梯度范数？',
    createdAt: now
  },
  a1: {
    id: 'a1',
    role: 'assistant',
    content: `梯度裁剪防的是**梯度爆炸**：在某些参数化或长序列模型里，反向传播连乘的雅可比矩阵会让梯度范数指数级放大，一次更新就能把权重推到不可恢复的位置。

做法很朴素，设当前梯度为 $g$，阈值 $c$：

$$g \\leftarrow g \\cdot \\min\\left(1, \\frac{c}{\\lVert g\\rVert}\\right)$$

要点是**只缩放方向，不改方向**——梯度朝向不变，只是把步长按比例缩回来。

| 方式 | 何时用 | 代价 |
| --- | --- | --- |
| 按范数裁剪 | 默认选择，对整体爆炸有效 | 几乎为零 |
| 按值裁剪 | 梯度有离群点、想限幅 | 会改变方向 |

\`\`\`python
torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
\`\`\`

它不改变损失曲面，也不保证收敛，只是把一次更新的半径压回可控范围。`,
    presetId: 'main',
    reasoning: `先确认问题指向：为什么需要手动限制梯度范数。
反向传播是链式法则的连乘，深层网络里雅可比矩阵连乘会让范数随层数指数增长。
一旦某一步的梯度范数远超权重尺度，一次 SGD 更新就能把参数推到饱和区，之后梯度长期接近零。
所以限幅不是优化收敛，是防止不可恢复的更新。
三种常见做法：按范数裁剪、按值裁剪、梯度噪声。第一种不改方向，所以是默认。`,
    createdAt: now
  },
  u2: {
    id: 'u2',
    role: 'user',
    content: '所以它和“学习率调小”不是一回事？',
    createdAt: now
  },
  a2: {
    id: 'a2',
    role: 'assistant',
    content: `不是一回事，但方向相反地在起作用。

学习率是**全局常量**：所有参数、所有时刻都按同一比例缩放，正常更新也一起变慢。

裁剪是**状态相关的限幅**：只有这一批梯度长得特别大的时候才介入，平时完全不插手。

一个粗糙的判据：如果训练损失偶尔尖峰然后掉进坏区域，先试裁剪；如果整体收敛就是慢，调学习率或调度器。`,
    presetId: 'main',
    createdAt: now
  },
  u3: {
    id: 'u3',
    role: 'user',
    content: '那阈值为什么总是 1.0 或者 5.0 这种整数？',
    createdAt: now
  },
  a3: {
    id: 'a3',
    role: 'assistant',
    content: `因为阈值不是从模型里推出来的量，它是**经验常数**，1.0 只是最常见的历史默认值（来自 RNN 时代）。

真正决定该取多少的是你的梯度范数分布：先不打裁剪跑一小段，打印梯度范数，看它的中位数和 P99。阈值取在 P99 略上方，既能拦住尖峰，又几乎不干预正常步。

如果 1.0 会让大部分步骤都被缩放，说明模型本身的梯度尺度就偏大，这时候更该调初始化或者学习率，而不是把阈值调大。`,
    presetId: 'quick',
    createdAt: now
  },
  u4: {
    id: 'u4',
    role: 'user',
    content: 'P99 那个做法在 Transformer 上也好用吗？',
    createdAt: now
  },
  a4: {
    id: 'a4',
    role: 'assistant',
    content: `好用，但 Transformer 上梯度范数的分布更宽，前期热身阶段的尖峰很容易污染统计。

更稳的做法是只看**热身结束之后**的分布，或者用滑动窗口的 P95。Adam 系列本身有逐参数的二阶矩归一化，比 SGD 更不敏感，所以很多现代实现干脆用 1.0 也就够了。`,
    presetId: 'quick',
    createdAt: now
  }
}

const thread = (tid, parent, forkFrom, nodeIds, presetId) => ({
  id: tid,
  parentThreadId: parent,
  forkFromNodeId: forkFrom,
  nodeIds,
  presetId,
  createdAt: now
})

const session = {
  id,
  title: '梯度裁剪：阈值、方向与学习率的区别',
  createdAt: now,
  updatedAt: now,
  nodes,
  threads: {
    [mainId]: thread(mainId, null, null, ['u1', 'a1', 'u2', 'a2'], 'main'),
    [b1]: thread(b1, mainId, 'a1', ['u3', 'a3'], 'quick'),
    [b2]: thread(b2, b1, 'a3', ['u4', 'a4'], 'quick')
  },
  mainThreadId: mainId
}

writeFileSync(join(dir, `${id}.json`), JSON.stringify(session, null, 2))
console.log('seeded', join(dir, `${id}.json`))

// A second, separate session for the in-DOM figure renderer (`figureFence`): bare
// elements that inherit prose, a <style> using body/.box/var(--accent), an
// @keyframes animation, and KaTeX inside the figure. Safe to delete this block.
const figId = 'demo-figure'
const figMain = 't-fig-main'
const figSession = {
  id: figId,
  title: '图示渲染：继承、作用域、动画、公式',
  createdAt: now,
  updatedAt: now,
  nodes: {
    fu1: { id: 'fu1', role: 'user', content: '用一张图示演示 html 围栏的渲染。', createdAt: now },
    fa1: {
      id: 'fa1',
      role: 'assistant',
      presetId: 'main',
      createdAt: now,
      content: `先是第一块 \`html\` 围栏：没有任何样式的裸 \`<p>\` 和 \`<table>\`，字体、行高、表格线应当和这段正文一模一样，\`$E=mc^2$\` 也会排成公式。

\`\`\`html
<p>这一段没有写任何样式，所以就是正文。行内公式：$E=mc^2$。</p>
<table>
  <tr><th>量</th><th>式</th></tr>
  <tr><td>质能</td><td>$E=mc^2$</td></tr>
  <tr><td>高斯积分</td><td>$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx=\\sqrt{\\pi}$</td></tr>
</table>
<p>独立公式：$$g \\leftarrow g\\cdot\\min\\left(1,\\frac{c}{\\lVert g\\rVert}\\right)$$</p>
\`\`\`

第二块自己写了 \`<style>\`：\`body\` 改成 Arial，\`.box\` 用 \`var(--accent)\`，圆点带一个 \`@keyframes\` 动画（流式时不应重播）。

\`\`\`html
<style>
  body { font-family: Arial; }
  .box { color: var(--accent); border: 1px solid currentColor; border-radius: 6px; padding: 8px 12px; margin: 8px 0; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); animation: pulse 1.2s ease-in-out infinite; }
  @keyframes pulse { 50% { transform: scale(1.8); opacity: 0.3; } }
</style>
<p>这一段被 body 规则改成了 Arial。</p>
<div class="box"><span class="dot"></span> 这个框用 var(--accent) 着色。</div>
\`\`\`

围栏外的 \`.box\` 不会被上面的样式命中，正文的 \`p\` 也不会变成 Arial。

<p class="box" style="color:red">这是围栏之外的裸 HTML：class 被 sanitize 剥掉，不受图内样式影响。</p>`
    }
  },
  threads: {
    [figMain]: thread(figMain, null, null, ['fu1', 'fa1'], 'main')
  },
  mainThreadId: figMain
}
writeFileSync(join(dir, `${figId}.json`), JSON.stringify(figSession, null, 2))
console.log('seeded', join(dir, `${figId}.json`))
