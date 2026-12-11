/**
 * The complete manuscript and its reference list, as `e2e/seeds/tour.mjs`
 * writes them. Kept as a fixture so the exporter tests do not load the whole tour
 * seed (papers, sessions, notes) just for one document.
 */
const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value })
const mathInline = (latex) => ({ type: 'math_inline', attrs: { latex } })
const citation = (...ids) => ({ type: 'citation', attrs: { ids, locator: null, label: null, prefix: null, suffix: null } })
const paragraph = (...content) => ({ type: 'paragraph', content })
const heading = (level, id, value, numbered = true) => ({
  type: 'heading',
  attrs: { level, id, numbered },
  content: [text(value)]
})

/** One suggestion mark: the model proposed a shorter ending to that sentence. */
const SUGGESTION = {
  type: 'suggestion_insert',
  attrs: { id: 'sug-1', author: '模型', time: '2026-12-03T08:20:00.000Z' }
}

/** The complete manuscript: every block the editor has, with one pending suggestion. */
export function hsisrManuscript() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [text('结合光谱先验的高光谱图像超分辨率方法')] },
        { type: 'toc' },
        heading(1, 'h-abs', '摘要', false),
        paragraph(
          text('高光谱图像的光谱分辨率由成像光谱仪的分光能力决定，空间分辨率却受限于入瞳能量与探测器像元面积，两者在同一台仪器上难以同时提高。'),
          text('本文把低分辨率高光谱立方体与高分辨率多光谱图像放在同一个非负矩阵分解框架里求解：两者共享一组光谱字典，各自的丰度图在空间平滑先验下独立更新。'),
          text('这样既不需要单独的反演阶段，也不会在字典估计时忽略空间细节。', [SUGGESTION])
        ),
        paragraph(text('关键词：高光谱成像；超分辨率；非负矩阵分解；光谱保真；耦合分解')),
        heading(1, 'h-1', '引言'),
        paragraph(
          text('高光谱传感器的空间分辨率与光谱分辨率之间存在直接的取舍。要在一个像元里同时采到上百个窄波段，每个波段能分到的光子数就会下降；把像元做大可以补回信噪比，代价是空间细节。'),
          text('多光谱相机的情形正好相反：空间采样密，光谱采样粗。两类数据在几何上配准之后，融合就成为一个有意义的问题。', [])
        ),
        paragraph(
          text('经典的融合流程分两步。先从低分辨率立方体估计端元字典与丰度图，再把同一组字典用于高分辨率图像。'),
          text('这一步之差看起来无害，实际上把误差固定了下来：字典在第一阶段从未见过它要解释的高分辨率细节'),
          citation('keshava2002'),
          text('。')
        ),
        paragraph(
          text('耦合分解把两个观测写进同一个目标函数，共享字典，分别持有丰度图，联合求解。它的问题是目标函数非凸、驻点很多，必须靠先验选择其中一个。'),
          text('本文的贡献是给出一个可解释、可复现的先验组合，并在三个公开数据集上报告它的代价。'),
          citation('qi2024', 'lasserre2022')
        ),
        heading(1, 'h-2', '相关工作'),
        heading(2, 'h-2-1', '基于矩阵分解的方法'),
        paragraph(
          text('稀疏编码限制每个像元中活跃端元的个数，图正则化要求相邻丰度向量接近，深度先验则用一个去噪网络代替显式约束。'),
          text('三者的共同假设是：缺失的高频内容不是任意的，先验足够强时不会造出场景里不存在的光谱。'),
          citation('hong2024')
        ),
        paragraph(
          text('非负约束在这里多给了一层含义：因子非负，分量就是“以某种比例存在的一种材料”，而不是两种光谱之差。融合后的立方体因此可以逐波段与低分辨率数据比较，不需要额外的偏置项。')
        ),
        heading(2, 'h-2-2', '基于深度学习的方法'),
        paragraph(
          text('深度网络在训练分布覆盖的传感器上明显更好，这一点无需回避。问题在于换一台仪器、换一个场景时，网络需要重新训练，而训练数据本身往往比融合算法更难获得。'),
          text('本文不把网络当作对手，而是把它当作上限：在分布之外的数据上，一个没有训练数据的先验应该离上限有多远，这是实验要回答的问题。')
        ),
        heading(1, 'h-3', '本文方法'),
        heading(2, 'h-3-1', '耦合非负矩阵分解'),
        paragraph(
          text('低分辨率立方体 '),
          mathInline('\\mathbf{Y}'),
          text(' 与高分辨率多光谱图像 '),
          mathInline('\\mathbf{Z}'),
          text(' 分别写成共享字典与各自丰度图的乘积。两个分解共享同一组端元，丰度图在各自的网格上更新，观测模型为')
        ),
        {
          type: 'math_display',
          attrs: {
            id: 'e1',
            latex:
              '\\mathbf{Y} = \\mathbf{X}\\mathbf{H}\\mathbf{S} + \\mathbf{N}, \\qquad \\mathbf{Z} = \\mathbf{X}\\mathbf{R} + \\mathbf{M}'
          }
        },
        paragraph(
          text('其中 '),
          mathInline('\\mathbf{H}'),
          text(' 是传感器响应，'),
          mathInline('\\mathbf{S}'),
          text(' 是空间下采样算子，'),
          mathInline('\\mathbf{R}'),
          text(' 是多光谱相机的响应。未知数多于方程，单靠上式无法确定 '),
          mathInline('\\mathbf{X}'),
          text('，需要先验。')
        ),
        {
          type: 'figure',
          attrs: { id: 'f1' },
          content: [
            {
              type: 'image',
              attrs: { src: 'assets/pipeline.png', alt: '整体流程', width: 480, height: 180 }
            },
            { type: 'figure_caption', content: [text('所提方法的整体流程：两个观测共享一组光谱字典')] }
          ]
        },
        paragraph(
          text('图 1 给出整体流程。字典只估计一次，空间先验只作用在高分辨率丰度图上，因此一次迭代的代价与场景大小线性相关，而不是与波段数的立方相关。')
        ),
        heading(2, 'h-3-2', '光谱先验'),
        paragraph(
          text('空间全变差抑制边缘被平滑掉，光谱保真项把解锚定在初始化附近，避免迭代滑向一个场景里并不存在的宽分量。目标函数为')
        ),
        {
          type: 'math_display',
          attrs: {
            id: 'e2',
            latex:
              '\\min_{\\mathbf{X}} \\; \\lVert \\mathbf{Y}-\\mathbf{X}\\mathbf{H}\\mathbf{S}\\rVert_F^2 + \\lambda\\lVert \\nabla \\mathbf{X}\\rVert_1 + \\mu\\lVert \\mathbf{X}-\\mathbf{X}_0\\rVert_F^2'
          }
        },
        paragraph(
          text('两项先验的权重 '),
          mathInline('\\lambda'),
          text(' 与 '),
          mathInline('\\mu'),
          text(' 在不同数据集上只差一个数量级，实验部分给出取值。迭代两步都是闭式解，不需要学习率，目标函数单调下降。'),
          citation('qi2024')
        ),
        heading(1, 'h-4', '实验'),
        paragraph(
          text('实验在 Pavia Centre、Indian Pines 与一幅合成场景上进行。低分辨率立方体由 '),
          mathInline('4\\times 4'),
          text(' 块平均得到，多光谱伴随图像保留可见光附近的四个波段。所有方法使用同一份输入，用 PSNR、SAM 与 RMSE 评分。')
        ),
        {
          type: 'table_block',
          attrs: { id: 't1' },
          content: [
            { type: 'table_caption', content: [text('三种方法在 Pavia Centre 上的指标对比')] },
            {
              type: 'table',
              attrs: { grid: null },
              content: [
                {
                  type: 'table_row',
                  content: ['方法', 'PSNR / dB', 'SAM / °', 'RMSE'].map((value) => ({
                    type: 'table_header',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null },
                    content: [paragraph(text(value))]
                  }))
                },
                ...[
                  ['双三次插值', '36.12', '6.41', '0.031'],
                  ['字典融合', '39.87', '4.02', '0.019'],
                  ['本文方法', '41.01', '3.18', '0.014'],
                  ['深度网络（同分布）', '41.63', '2.94', '0.013']
                ].map((cells) => ({
                  type: 'table_row',
                  content: cells.map((value) => ({
                    type: 'table_cell',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null },
                    content: [paragraph(text(value))]
                  }))
                }))
              ]
            }
          ]
        },
        paragraph(
          text('与双三次插值相比的提升不需要解释：插值无法造出低分辨率像元里本来没有的光谱。与字典基线相比的增益更小，但三个场景上一致，且主要来自空间先验而不是耦合本身。'),
          text('与两个深度网络相比要诚实一些：在同分布数据上它们更好，在合成场景上本文方法领先 0.9 dB。')
        ),
        paragraph(
          text('消融实验分离了目标函数中的两项。去掉全变差项损失 0.6 dB，边缘明显变软；去掉锚定项平均损失 0.2 dB，最坏情况下字典退化成一个宽分量。锚定项很便宜，是应当优先保留的一项。')
        ),
        heading(1, 'h-5', '结论'),
        paragraph(
          text('在手上没有训练数据、仪器又是新的时候，带空间先验的耦合非负分解是一个合理的选择。它不是已覆盖分布上学习先验的替代品，而是下周就能在一个新传感器上跑起来的东西。'),
          text('代码与三个场景可向作者索取。')
        ),
        heading(1, 'h-ref', '参考文献', false)
      ]
    }
  }
}

export function hsisrReferences() {
  return [
    {
      id: 'qi2024',
      type: 'article-journal',
      title: 'Coupled nonnegative factorization for hyperspectral image fusion',
      author: [
        { family: 'Qi', given: 'Yunliang' },
        { family: 'Lou', given: 'Meng' },
        { family: 'Liu', given: 'Yimin' }
      ],
      issued: { 'date-parts': [[2024]] },
      'container-title': 'IEEE Transactions on Geoscience and Remote Sensing',
      volume: '62',
      page: '1-14',
      DOI: '10.1109/TGRS.2024.3351201'
    },
    {
      id: 'keshava2002',
      type: 'article-journal',
      title: 'Spectral unmixing',
      author: [
        { family: 'Keshava', given: 'Nirmal' },
        { family: 'Mustard', given: 'John F.' }
      ],
      issued: { 'date-parts': [[2002]] },
      'container-title': 'IEEE Signal Processing Magazine',
      volume: '19',
      issue: '1',
      page: '44-57'
    },
    {
      id: 'lasserre2022',
      type: 'paper-conference',
      title: 'Deep hyperspectral prior for spectral reconstruction',
      author: [{ family: 'Lasserre', given: 'Theo' }],
      issued: { 'date-parts': [[2022]] },
      'container-title': 'Proceedings of the IEEE/CVF International Conference on Computer Vision',
      page: '1-10',
      DOI: '10.1109/ICCV.2022.00001'
    },
    {
      id: 'hong2024',
      type: 'article-journal',
      title: 'SpectralGPT: Spectral remote sensing foundation model',
      author: [{ family: 'Hong', given: 'Danfeng' }],
      issued: { 'date-parts': [[2024]] },
      'container-title': 'IEEE Transactions on Pattern Analysis and Machine Intelligence',
      volume: '46',
      issue: '8',
      page: '5227-5244',
      DOI: '10.1109/TPAMI.2023.3343142'
    }
  ]
}

