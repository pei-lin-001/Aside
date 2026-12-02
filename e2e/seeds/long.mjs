/**
 * One conversation of 200 rounds: the shape a real long thread has after a
 * reader has been working in it for a week.
 *
 * The point is length, not prose: a 400-node thread is what the rail's row, the
 * thread tree, the composer's context count and every `scrollIntoView` have to
 * survive. The answers carry markdown, code, a formula and a table the way a
 * model's own do, because a thread of plain sentences would not exercise the
 * message list.
 *
 * Written straight to `sessions/<id>.json`, the way the app stores it.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'

export const LONG = {
  projectId: 'p-long',
  projectName: '长会话',
  session: 'tour-long-200',
  rounds: 200
}

const TOPICS = [
  {
    q: '高光谱超分为什么不能对每个波段各自插值？',
    a: [
      '逐波段插值把每个输出像元写成周围低分辨率光谱的加权平均。加权平均不改变光谱的形状，只把相邻像元的光谱混在一起：空间上边缘变软，光谱上混合像元变多。',
      '',
      '缺失的高频分量不是零均值噪声，而是场景结构。插值假设邻域内平滑，这个假设在平坦区域成立，在材质边界上恰好不成立。'
    ].join('\n')
  },
  {
    q: '耦合 NMF 的初始化为什么用双三次的结果，而不是随机？',
    a: [
      '目标函数非凸，随机初始化在低信噪比数据上经常收敛到退化字典：一组端元退化成同一个宽分量，之后怎么迭代都出不来。',
      '',
      '用双三次上采样的结果做 $\\mathbf{X}_0$，相当于把“空间上大致对”的起点交给迭代，字典用一次粗解混得到：',
      '',
      '```python',
      'X0 = bicubic_upsample(Y, scale=4)',
      'S0 = unmix(X0, n_endmembers=12)',
      'X, A = coupled_nmf(Y, Z, X0=X0, S0=S0, lam=0.02)',
      '```'
    ].join('\n')
  },
  {
    q: '空间全变差和光谱保真两项，权重该怎么调？',
    a: [
      '两个权重的作用不同，所以不要一起调。',
      '',
      '| 项 | 影响 | 取值 |',
      '| --- | --- | --- |',
      '| $\\lambda$ 全变差 | 边缘锐度 | 0.01 到 0.05 |',
      '| $\\mu$ 锚定 | 迭代稳定性 | 只影响最坏情况 |',
      '',
      '先固定 $\\mu$，在验证场景上扫 $\\lambda$；$\\lambda$ 定下来之后再把 $\\mu$ 调到一个让迭代不飘的值。'
    ].join('\n')
  },
  {
    q: '换一台仪器时，重调参的时间能压到一周吗？',
    a: [
      '能，但前提是不要重新训练任何东西。字典共享、先验只作用在丰度图上，所以换仪器改的是传感器响应 $\\mathbf{H}$ 与下采样算子 $\\mathbf{S}$，不是方法本身。',
      '',
      '第一天做配准与退化估计，第二天跑通基线，剩下的时间用来确认 SAM 没有变差。'
    ].join('\n')
  },
  {
    q: 'SAM 与 PSNR 冲突的时候，以哪个为准？',
    a: [
      '看下游。分类与解混关心光谱形状，SAM 更接近实际损失；只给人看的时候，边缘锐度与 PSNR 更贴近观感。',
      '',
      '指标应该在方法之前定下来，否则每次都会挑对自己有利的那个。'
    ].join('\n')
  },
  {
    q: '盲设定下监督只来自退化后的重建误差，误差会不会被锁死？',
    a: [
      '不会锁死，但会把可达的固定点限制在一个集合里。',
      '',
      '$$ \\mathcal{L}(\\mathbf{X}) = \\lVert \\mathbf{Y} - \\mathbf{X}\\mathbf{H}\\mathbf{S} \\rVert_F^2 $$',
      '',
      '限制在于退化算子本身的误差不会被这个损失看见：$\\mathbf{H}$ 估小了，重建光谱被压平，损失仍然很小。'
    ].join('\n')
  }
]

/** One answer, in the stored shape: parts, usage, the model that wrote it. */
function answer(id, content, reasoning, at) {
  return {
    id,
    role: 'assistant',
    content,
    reasoning,
    parts: [...(reasoning ? [{ kind: 'reasoning', text: reasoning }] : []), { kind: 'text', text: content }],
    model: 'claude-sonnet-4-5',
    providerId: 'anthropic',
    presetId: 'main',
    usage: { input: 4200 + (id.length % 7) * 300, output: 180 + (id.length % 5) * 60, cached: 2048 },
    processMs: 8200 + (id.length % 6) * 900,
    createdAt: at
  }
}

/**
 * The thread: `rounds` question/answer pairs. The questions cycle the topics
 * above with a number, so the rail's preview, the search and a jump-to-message
 * have 200 distinguishable rows to point at.
 */
export function longSession(now, rounds = LONG.rounds) {
  const createdAt = now - 9 * 24 * 60 * 60 * 1000
  const nodes = {}
  const nodeIds = []
  for (let round = 1; round <= rounds; round += 1) {
    const topic = TOPICS[(round - 1) % TOPICS.length]
    const at = createdAt + round * 65 * 60 * 1000
    const userId = `u${round}`
    const answerId = `a${round}`
    nodes[userId] = {
      id: userId,
      role: 'user',
      content: `${topic.q}（第 ${round} 次追问）`,
      createdAt: at
    }
    nodes[answerId] = answer(
      answerId,
      round % 6 === 0
        ? `${topic.a}\n\n第 ${round} 轮的补充：这一条在三个场景上的表现一致，所以可以写进结论。`
        : topic.a,
      round % 4 === 1 ? '先给现象，再给机制；读者问的是能不能，不是为什么。' : '',
      at + 41_000
    )
    nodeIds.push(userId, answerId)
  }
  return {
    id: LONG.session,
    title: '高光谱超分的两百轮追问',
    projectId: LONG.projectId,
    createdAt,
    updatedAt: createdAt + rounds * 65 * 60 * 1000 + 41_000,
    nodes,
    threads: {
      'th-main': {
        id: 'th-main',
        parentThreadId: null,
        nodeIds,
        createdAt,
        forkFromNodeId: null
      }
    },
    mainThreadId: 'th-main'
  }
}

/**
 * Writes the long thread, in `sessions/<id>.json`, plus the project it belongs
 * to and the one project file the file view can open from it.
 */
export async function seedLong({ userData, folder, fake }) {
  const now = Date.now()
  const settings = settingsFor({ baseURL: fake.baseURL, providerId: 'anthropic', model: 'claude-sonnet-4-5' })
  settings.mainPresetId = 'main'
  settings.branchPresetId = 'quick'
  settings.activeSessionId = LONG.session
  settings.preferences = { theme: 'light' }
  await writeSettings(userData, settings)
  await writeProject(userData, projectRow({ id: LONG.projectId, name: LONG.projectName, root: folder }))
  await mkdir(join(folder, 'notes'), { recursive: true })
  await writeFile(join(folder, '阅读笔记.md'), '# 阅读笔记\n\n长会话用的项目文件。\n')
  const session = longSession(now)
  await writeSession(userData, session)
  return { session: session.id, rounds: LONG.rounds }
}

export const long = {
  name: 'long',
  launch: { theme: 'light' },
  write: seedLong
}
