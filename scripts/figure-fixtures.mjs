// Dev-only: an in-memory session that exercises every figure feature, so the
// look of figures can be checked without a model call. Nothing here touches disk.
//
// Usage, while `pnpm dev` runs (renderer on :5173, CDP on :9222). The renderer
// cannot import this file, so build the session in Node and hand it over as JSON:
//
//   const { buildFixtureSession } = await import('./scripts/figure-fixtures.mjs')
//   const json = JSON.stringify(buildFixtureSession())
//   // in the renderer (DevTools console, or Runtime.evaluate over CDP):
//   import('/src/store.ts').then(({ useChat }) => {
//     useChat.setState({ session: <json>, focusThreadId: null, stream: null })  // main column
//     // focusThreadId: 'b1' puts the same figures in the narrow branch panel
//   })
//
// Streaming: setState `stream: { requestId: 'fx', nodeId }`, then setState the
// node's `content` as growing prefixes (see `chunks()`), and end with
// `stream: null`. Use setState only; the store's actions persist to disk.

const F = '```'
const now = 1_700_000_000_000

/** Each figure as an answer body, so it can be placed in a main or branch node. */
export const FIGURES = {
  link: String.raw`梯度下降每一步沿负梯度走一段：<span class="t1" data-link="lr">学习率 η</span> 决定这一段多长，<span class="t4" data-link="grad">梯度</span> 决定朝哪边走。

$$\theta_{t+1} = \theta_t - \htmlClass{t1}{\htmlData{link=lr}{\eta}}\,\htmlClass{t4}{\htmlData{link=grad}{\nabla L(\theta_t)}}$$

${F}html
<svg viewBox="0 0 480 150" width="480">
  <path d="M30 20Q240 200 450 20" fill="none" stroke="currentColor" opacity=".45"/>
  <line class="t4" data-link="grad" x1="60" y1="43" x2="170" y2="114" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 3"/>
  <line class="t1" data-link="lr" x1="114" y1="78" x2="177" y2="102" stroke="currentColor" stroke-width="2.5"/>
  <circle cx="114" cy="78" r="4.5"/>
  <circle class="t1" data-link="lr" cx="177" cy="102" r="4.5"/>
  <text class="t4" data-link="grad" x="40" y="36">梯度</text>
  <text class="t1" data-link="lr" x="150" y="130">步长 η</text>
</svg>
${F}

步长太大就会越过谷底，太小则走得很慢。`,

  plot: String.raw`波形由<span class="t4" data-link="a">振幅</span>和<span class="t3" data-link="k">频率</span>决定。拖动滑块，曲线会跟着变：

${F}html
<div style="display:flex;gap:28px;flex-wrap:wrap;margin-bottom:6px">
  <label>频率 <output data-show="k"></output> <input type="range" min="1" max="6" step="0.5" value="2" data-var="k"></label>
  <label>振幅 <output data-show="a"></output> <input type="range" min="0.2" max="1.5" step="0.1" value="1" data-var="a"></label>
</div>
<svg viewBox="0 0 480 160" width="480" data-axes>
  <path class="t4" data-plot="a*sin(k*x)" data-x="-6.28,6.28" data-y="-1.6,1.6"/>
</svg>
<div style="height:3px;width:calc(var(--a) * 160px);background:var(--accent)"></div>
${F}

下面这张图用的是同一对变量，但画的是 $a\sin(kx)$ 的包络。`,

  steps: String.raw`反向传播可以拆成五步看：

${F}html
<div class="steps">
  <div><p><span class="chip t1">1</span> 前向：输入逐层算出预测，每一层把<b>中间值</b>记下来。</p></div>
  <div><p><span class="chip t2">2</span> 损失：预测和标签比较，得到一个标量 $L$。</p></div>
  <div><p><span class="chip t3">3</span> 回传：从输出层开始，用链式法则把 $\partial L/\partial z$ 往前一层一层传。</p><p>这一步复用了第一步记下的中间值，所以前向的内存不能省。</p></div>
  <div><p><span class="chip t4">4</span> 累加：每个参数拿到自己的梯度。</p></div>
  <div><p><span class="chip t5">5</span> 更新：优化器按梯度改参数，下一轮重新开始。</p></div>
</div>
${F}

每一步都不复杂，难的是记账。`,

  parts: String.raw`几种常见的组织方式放在一起看：

${F}html
<div class="cols">
  <div><span class="chip t1">按范数</span><p>整体缩放，方向不变。</p></div>
  <div><span class="chip t4">按值</span><p>逐元素限幅，方向会变。</p></div>
  <div><span class="chip t3">自适应</span><p>按历史范数调阈值。</p></div>
</div>

<div class="compare">
  <div><p class="t1">过拟合</p><p>训练集上很准，换一批数据就差。</p></div>
  <div><p class="t4">欠拟合</p><p>训练集上也不准，模型太简单。</p></div>
</div>

<div class="kv">
  <span>学习率</span><span>1e-3</span>
  <span>批大小</span><span>64</span>
  <span>优化器</span><span>AdamW，<span class="t2">权重衰减</span> 0.01</span>
</div>

<div class="flow">
  <div class="t4"><p>输入</p></div>
  <div class="t1"><p>编码器</p></div>
  <div class="t3"><p>注意力</p></div>
  <div class="t5"><p>输出</p></div>
</div>

<ol class="timeline">
  <li class="t1"><b>2012</b> AlexNet，GPU 训练卷积网络。</li>
  <li class="t4"><b>2017</b> Transformer，注意力取代循环。</li>
  <li class="t3"><b>2020</b> 规模定律，模型越大越好用。</li>
</ol>

<div class="note"><p>表里的数字是示意，不代表某次实验的结果。</p></div>
${F}

标签也可以直接放在句子里，比如 <span class="chip t2">实验性</span> 或 <span class="chip">默认</span>。`,

  widget: String.raw`下面是一个必须写脚本的例子，粒子绕着中心转：

${F}widget
<canvas id="c" style="width:100%;height:150px;display:block"></canvas>
<script>
  const cv = document.getElementById('c'), cs = getComputedStyle(document.documentElement)
  const ctx = cv.getContext('2d'), ink = cs.getPropertyValue('--ink-3'), acc = cs.getPropertyValue('--accent')
  const t1 = cs.getPropertyValue('--tone-1')
  const fit = () => { cv.width = cv.clientWidth * 2; cv.height = 300 }
  fit(); addEventListener('resize', fit)
  let t = 0
  const loop = () => {
    t += 0.02; ctx.clearRect(0, 0, cv.width, cv.height)
    ctx.strokeStyle = ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cv.width/2, 150, 90, 0, 7); ctx.stroke()
    for (let i = 0; i < 5; i++) {
      const a = t + i * 1.2566
      ctx.fillStyle = i === 0 ? t1 : acc
      ctx.beginPath(); ctx.arc(cv.width/2 + Math.cos(a) * 90, 150 + Math.sin(a) * 90, 9, 0, 7); ctx.fill()
    }
    requestAnimationFrame(loop)
  }
  loop()
</script>
${F}

动画的颜色取自页面的变量。`
}

const user = (id, content) => ({ id, role: 'user', content, createdAt: now })
const reply = (id, content) => ({ id, role: 'assistant', content, presetId: 'main', createdAt: now })

/** Everything the screenshots need: one column of figures and one branch beside it. */
export function buildFixtureSession() {
  const nodes = {
    u1: user('u1', '梯度下降里学习率到底管什么？'),
    a1: reply('a1', FIGURES.link),
    u2: user('u2', '给我一个能拖动的例子'),
    a2: reply('a2', FIGURES.plot),
    u3: user('u3', '把反向传播拆开讲'),
    a3: reply('a3', FIGURES.steps),
    u4: user('u4', '常见的几种组织方式？'),
    a4: reply('a4', FIGURES.parts),
    u5: user('u5', '有没有动起来的？'),
    a5: reply('a5', FIGURES.widget),
    bu1: user('bu1', '同样的图在窄栏里怎么样'),
    ba1: reply('ba1', FIGURES.link + '\n\n' + FIGURES.plot + '\n\n' + FIGURES.steps + '\n\n' + FIGURES.parts)
  }
  return {
    id: 'fixture-figures',
    title: '图示夹具',
    createdAt: now,
    updatedAt: now,
    nodes,
    mainThreadId: 'main',
    threads: {
      main: {
        id: 'main',
        parentThreadId: null,
        forkFromNodeId: null,
        nodeIds: ['u1', 'a1', 'u2', 'a2', 'u3', 'a3', 'u4', 'a4', 'u5', 'a5'],
        createdAt: now
      },
      b1: {
        id: 'b1',
        parentThreadId: 'main',
        forkFromNodeId: 'a1',
        quote: '步长太大就会越过谷底',
        nodeIds: ['bu1', 'ba1'],
        createdAt: now
      }
    },
    named: true
  }
}

/** Growing prefixes of `text`, for simulating a stream; cut inside tags on purpose. */
export function chunks(text, size = 40) {
  const out = []
  for (let at = size; at < text.length; at += size) out.push(text.slice(0, at))
  out.push(text)
  return out
}
