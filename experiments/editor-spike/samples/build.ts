/**
 * Builds the three committed samples plus the long performance document.
 *
 * The samples are the contract: every exporter is judged by whether it can
 * export these three files without special-casing. They are generated rather
 * than hand-written so that the long document stays one command away
 * (`node --experimental-strip-types samples/build.ts`) and so that the intent
 * of each paragraph is visible next to it.
 *
 *   zh-proposal.json   Chinese proposal: numbered headings, table, figure,
 *                      equations, footnotes, GB/T 7714 citations
 *   en-paper.json      English paper: English labels, unnumbered headings
 *   stress.json        every node and mark in the schema at least once,
 *                      including adjacent suggestions, merged cells, deep lists
 *   long.json          ~30k characters, used for performance measurement only
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { manuscriptSchema as s } from '../schema/schema.ts'
import { SCHEMA_VERSION } from '../schema/json.ts'
import { makeSampleImage } from './images.ts'

const n = (type: string, attrs: Record<string, unknown> | null, content?: unknown[]) =>
  attrs === null ? { type, ...(content ? { content } : {}) } : { type, attrs, ...(content ? { content } : {}) }
const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })
const p = (...c: unknown[]) => n('paragraph', null, c)
const h = (level: number, id: string, ...c: unknown[]) => n('heading', { level, id }, c)
const m = (name: string, attrs: Record<string, unknown>) => ({ type: name, attrs })
const fn = (id: string, ...c: unknown[]) => ({ type: 'footnote', attrs: { id }, content: c })

const REFS_ZH = [
  {
    id: 'li2020',
    type: 'article-journal',
    title: '面向长文档的增量排版方法',
    author: [{ family: '李', given: '明' }, { family: '王', given: '芳' }],
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] },
    volume: '43',
    issue: '2',
    page: '1-10',
    DOI: '10.11897/SP.J.1016.2020.00001'
  },
  {
    id: 'zhang2021',
    type: 'thesis',
    title: '结构化文档的语义建模研究',
    author: [{ family: '张', given: '伟' }],
    publisher: '清华大学',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2021]] },
    genre: '博士学位论文'
  },
  {
    id: 'smith2019',
    type: 'book',
    title: 'Document Engineering: Analyzing and Designing Documents',
    author: [{ family: 'Smith', given: 'John A.' }, { family: 'Glushko', given: 'Robert J.' }],
    publisher: 'MIT Press',
    'publisher-place': 'Cambridge, MA',
    issued: { 'date-parts': [[2019]] },
    edition: '2'
  },
  {
    id: 'chen2022',
    type: 'paper-conference',
    title: 'Real-time collaborative editing for structured documents',
    author: [{ family: 'Chen', given: 'Lei' }],
    'container-title': 'Proceedings of the 2022 ACM Conference on Document Engineering',
    'publisher-place': 'New York',
    publisher: 'ACM',
    issued: { 'date-parts': [[2022]] },
    page: '112-121'
  },
  {
    id: 'wang2018',
    type: 'article-journal',
    title: '基于 ProseMirror 的学术写作系统设计与实现',
    author: [{ family: '王', given: '磊' }, { family: '赵', given: '敏' }],
    'container-title': '软件学报',
    issued: { 'date-parts': [[2018]] },
    volume: '29',
    issue: '11',
    page: '3401-3412'
  }
]

// ---------------------------------------------------------------------------
// zh-proposal.json
// ---------------------------------------------------------------------------

const zhProposal = {
  type: 'doc',
  attrs: { lang: 'zh', headingNumbering: true },
  content: [
    n('title', null, [text('面向长文档的增量排版方法研究')]),
    h(1, 'zh-h1-background', text('研究背景与意义')),
    p(
      text('长文档的排版一直是写作工具的核心难题。传统的所见即所得编辑器把结构与外观混在一起存储，'),
      text('导致同一份内容在不同输出格式之间迁移时出现格式错乱', [{ type: 'strong' }]),
      text('。基于结构化文档模型的方法把'),
      text('结构', [{ type: 'em' }]),
      text('与'),
      text('外观', [{ type: 'em' }]),
      text('分离，源文件只记录「这一段是二级标题」「这里引用图 3」，导出时再由各目标格式的渲染器决定外观')
    ),
    h(2, 'zh-h2-related', text('国内外研究现状')),
    p(
      text('已有的结构化编辑器多采用树形文档模型'),
      m('citation', { ids: ['wang2018'] }),
      text('。Smith 与 Glushko 系统总结了文档工程的基本方法'),
      m('citation', { ids: ['smith2019'] }),
      text('，而李、王提出的增量排版减少了重复布局的开销'),
      m('citation', { ids: ['li2020'] }),
      text('。')
    ),
    p(
      text('近年来的协同编辑研究进一步表明，结构化的操作日志可以同时支持并发合并与格式导出'),
      m('citation', { ids: ['chen2022'] }),
      text('。')
    ),
    h(2, 'zh-h2-problem', text('存在的问题')),
    n('bullet_list', null, [
      n('list_item', null, [p(text('结构信息在转换为纯文本时丢失'))]),
      n('list_item', null, [p(text('公式在 Word 中退化为图片，无法再编辑'))]),
      n('list_item', null, [p(text('图表编号在增删后不更新，交叉引用失效'))])
    ]),
    h(1, 'zh-h1-method', text('研究方法')),
    h(2, 'zh-h2-model', text('结构化文稿模型')),
    p(
      text('本文采用树形节点模型，节点只描述语义。设文稿为有根有序树 '),
      m('math_inline', { latex: 'T=(V,E)' }),
      text('，其中每个节点 '),
      m('math_inline', { latex: 'v\\in V' }),
      text(' 带有类型 '),
      m('math_inline', { latex: '\\tau(v)' }),
      text('。编号由先序遍历给出：')
    ),
    m('math_display', { id: 'zh-eq-order', latex: 'N(v)=\\left|\\{u\\in V \\mid \\tau(u)=\\tau(v),\\ \\mathrm{pre}(u)\\le \\mathrm{pre}(v)\\}\\right|' }),
    p(text('其中 '), m('math_inline', { latex: '\\mathrm{pre}(\\cdot)' }), text(' 表示先序序号。由式 '), m('cross_ref', { target: 'zh-eq-order', form: 'number' }), text(' 可知，编号只依赖遍历顺序。')),
    p(
      text('为衡量增量更新的代价，定义代价函数 '),
      m('math_inline', { latex: 'C(n)=O(n\\log n)' }),
      text('，其中 '),
      m('math_inline', { latex: 'n' }),
      text(' 为受影响节点数。该上界在实验中得到验证'),
      fn('zh-fn-1', p(text('实验使用 3 万字的文稿，测量 100 次编辑的平均值。'))),
      text('。')
    ),
    h(2, 'zh-h2-export', text('多格式导出管线')),
    p(text('导出管线如图 '), m('cross_ref', { target: 'zh-fig-pipeline', form: 'label' }), text(' 所示。')),
    n('figure', { id: 'zh-fig-pipeline' }, [
      n('image', { src: 'assets/pipeline.png', alt: '导出管线示意', width: 480, height: 180 }),
      n('figure_caption', null, [text('从结构化文稿到三种输出格式的导出管线')])
    ]),
    p(text('各格式的特性对比见表 '), m('cross_ref', { target: 'zh-tbl-formats', form: 'label' }), text('。')),
    n('table_block', { id: 'zh-tbl-formats' }, [
      n('table_caption', null, [text('三种输出格式的特性对比')]),
      n('table', { grid: [260, 130, 130, 130] }, [
        n('table_row', null, [
          n('table_header', null, [p(text('特性'))]),
          n('table_header', null, [p(text('Word'))]),
          n('table_header', null, [p(text('PDF'))]),
          n('table_header', null, [p(text('LaTeX'))])
        ]),
        n('table_row', null, [
          n('table_cell', null, [p(text('公式可编辑'))]),
          n('table_cell', null, [p(text('是'))]),
          n('table_cell', null, [p(text('否'))]),
          n('table_cell', null, [p(text('是'))])
        ]),
        n('table_row', null, [
          n('table_cell', null, [p(text('图表编号'))]),
          n('table_cell', null, [p(text('域'))]),
          n('table_cell', null, [p(text('计数器'))]),
          n('table_cell', null, [p(text('计数器'))])
        ]),
        n('table_row', null, [
          n('table_cell', null, [p(text('脚注'))]),
          n('table_cell', null, [p(text('真脚注'))]),
          n('table_cell', null, [p(text('页脚注'))]),
          n('table_cell', null, [p(text('真脚注'))])
        ])
      ])
    ]),
    h(1, 'zh-h1-plan', text('进度安排')),
    n('ordered_list', { order: 1 }, [
      n('list_item', null, [p(text('第 1 至 3 周：完成需求分析与模型设计'))]),
      n('list_item', null, [p(text('第 4 至 8 周：实现编辑器与导出管线'))]),
      n('list_item', null, [p(text('第 9 至 12 周：撰写论文并整理数据'))])
    ]),
    h(1, 'zh-h1-quote', text('相关工作摘录')),
    n('blockquote', null, [p(text('把结构存进源文件，导出时再决定外观，是文档工程与排版系统共同的基本主张。'))]),
    h(1, 'zh-h1-references', text('参考文献'))
  ]
}

// ---------------------------------------------------------------------------
// en-paper.json
// ---------------------------------------------------------------------------

const enPaper = {
  type: 'doc',
  attrs: { lang: 'en', headingNumbering: false },
  content: [
    n('title', null, [text('Incremental Typesetting for Structured Manuscripts')]),
    h(1, 'en-h1-intro', text('Introduction')),
    p(
      text('Structured editors separate what a document '),
      text('is', [{ type: 'em' }]),
      text(' from what it '),
      text('looks like', [{ type: 'em' }]),
      text('. This separation is the reason a single source can be exported to Microsoft Word, PDF and LaTeX without losing semantics'),
      m('citation', { ids: ['smith2019'] }),
      text('.')
    ),
    p(
      text('Prior work on real-time collaboration shows that structured operation logs support both merging and export'),
      m('citation', { ids: ['chen2022'] }),
      text('; incremental layout was studied by Li and Wang'),
      m('citation', { ids: ['li2020'] }),
      text('.')
    ),
    h(1, 'en-h1-model', text('Document model')),
    p(text('Let '), m('math_inline', { latex: 'T=(V,E)' }), text(' be a rooted ordered tree; each node has a type '), m('math_inline', { latex: '\\tau(v)' }), text('. Object numbers follow from preorder:')),
    m('math_display', { id: 'en-eq-pre', latex: 'N(v)=\\sum_{u\\preceq v}\\mathbf{1}\\left[\\tau(u)=\\tau(v)\\right]' }),
    p(text('Equation '), m('cross_ref', { target: 'en-eq-pre', form: 'number' }), text(' states the invariant that makes renumbering cheap.')),
    n('figure', { id: 'en-fig-arch' }, [
      n('image', { src: 'assets/architecture.png', alt: 'System architecture', width: 460, height: 200 }),
      n('figure_caption', null, [text('System architecture: editor, schema contract and exporters')])
    ]),
    p(text('Figure '), m('cross_ref', { target: 'en-fig-arch', form: 'number' }), text(' shows the three layers.')),
    n('table_block', { id: 'en-tbl-results' }, [
      n('table_caption', null, [text('Measured export time')]),
      n('table', { grid: [150, 150, 150] }, [
        n('table_row', null, [
          n('table_header', null, [p(text('Document'))]),
          n('table_header', null, [p(text('Nodes'))]),
          n('table_header', null, [p(text('Time (ms)'))])
        ]),
        n('table_row', null, [
          n('table_cell', null, [p(text('Short paper'))]),
          n('table_cell', null, [p(text('412'))]),
          n('table_cell', null, [p(text('3'))])
        ]),
        n('table_row', null, [
          n('table_cell', null, [p(text('Thesis chapter'))]),
          n('table_cell', null, [p(text('9 830'))]),
          n('table_cell', null, [p(text('41'))])
        ])
      ])
    ]),
    h(1, 'en-h1-eval', text('Evaluation')),
    n('bullet_list', null, [
      n('list_item', null, [p(text('Word export keeps equations editable as OMML'))]),
      n('list_item', null, [p(text('PDF export runs the Typst engine in-process'))]),
      n('list_item', null, [p(text('Markdown export stays Pandoc-compatible'))])
    ]),
    h(1, 'en-h1-references', text('References'))
  ]
}

// ---------------------------------------------------------------------------
// stress.json — every node and mark at least once
// ---------------------------------------------------------------------------

const stress = {
  type: 'doc',
  attrs: { lang: 'zh', headingNumbering: true },
  content: [
    n('title', null, [text('全元素压力样例')]),
    h(1, 'st-h1-all', text('全部元素')),
    p(
      text('加粗', [{ type: 'strong' }]),
      text('、'),
      text('斜体', [{ type: 'em' }]),
      text('、'),
      text('上标', [{ type: 'sup' }]),
      text('、'),
      text('下标', [{ type: 'sub' }]),
      text('、'),
      text('行内代码', [{ type: 'code' }]),
      text('、'),
      text('链接', [{ type: 'link', attrs: { href: 'https://example.org/manuscript', title: null } }]),
      text('，以及'),
      text('加粗斜体', [{ type: 'strong' }, { type: 'em' }])
    ),
    p(text('行内公式 '), m('math_inline', { latex: '\\alpha^2+\\beta_3=\\gamma' }), text(' 混排；希腊字母与运算符都要能转成 OMML。')),
    m('math_display', { id: 'st-eq-1', latex: '\\int_{0}^{\\infty} e^{-x^2}\\,dx=\\frac{\\sqrt{\\pi}}{2}' }),
    m('math_display', { id: 'st-eq-2', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}^{-1}=\\frac{1}{ad-bc}\\begin{pmatrix} d & -b \\\\ -c & a \\end{pmatrix}' }),
    h(2, 'st-h2-lists', text('列表')),
    n('bullet_list', null, [
      n('list_item', null, [p(text('一级项')), n('bullet_list', null, [n('list_item', null, [p(text('二级项'))])])]),
      n('list_item', null, [p(text('一级项二'))])
    ]),
    n('ordered_list', { order: 3 }, [
      n('list_item', null, [p(text('从 3 开始的有序列表'))]),
      n('list_item', null, [p(text('第二项'))])
    ]),
    h(2, 'st-h2-quote', text('引文')),
    n('blockquote', null, [p(text('引文块里也能有 '), m('math_inline', { latex: 'x' }), text(' 行内公式。'))]),
    h(2, 'st-h2-code', text('代码')),
    n('code_block', { lang: 'ts' }, [text('function exportDoc(doc: PMNode) {\n  return doc.toJSON()\n}')]),
    h(2, 'st-h2-figures', text('图片与表格')),
    n('figure', { id: 'st-fig-1' }, [
      n('image', { src: 'assets/photo.png', alt: '示例照片', width: 400, height: 300 }),
      n('figure_caption', null, [text('第一张图，'), text('含', [{ type: 'em' }]), text('斜体图题')])
    ]),
    n('figure', { id: 'st-fig-2' }, [n('image', { src: 'assets/wide.png', alt: '', width: 640, height: 120 })]),
    n('table_block', { id: 'st-tbl-merged' }, [
      n('table_caption', null, [text('合并单元格的表格')]),
      n('table', { grid: [110, 110, 110, 110] }, [
        n('table_row', null, [
          n('table_header', { colspan: 2, rowspan: 1, colwidth: null }, [p(text('横向合并'))]),
          n('table_header', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('列三'))]),
          n('table_header', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('列四'))])
        ]),
        n('table_row', null, [
          n('table_cell', { colspan: 1, rowspan: 2, colwidth: null }, [p(text('纵向合并'))]),
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('b1'))]),
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('c1'))]),
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('d1'))])
        ]),
        n('table_row', null, [
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('b2'))]),
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('c2'))]),
          n('table_cell', { colspan: 1, rowspan: 1, colwidth: null }, [p(text('d2'))])
        ]),
        n('table_row', null, [
          n('table_cell', { colspan: 4, rowspan: 1, colwidth: null }, [
            p(text('跨四列，且单元格里有两段：')),
            p(text('第二段带 '), m('math_inline', { latex: 'y=mx+b' }))
          ])
        ])
      ])
    ]),
    h(2, 'st-h2-refs', text('引用与脚注')),
    p(
      text('单条引用'),
      m('citation', { ids: ['li2020'] }),
      text('，多条引用'),
      m('citation', { ids: ['zhang2021', 'chen2022'] }),
      text('，带页码'),
      m('citation', { ids: ['smith2019'], locator: '42', label: 'page' }),
      text('，脚注'),
      fn(
        'st-fn-1',
        p(text('脚注正文，可以有多段。')),
        p(text('第二段脚注，含公式 '), m('math_inline', { latex: '\\pi r^2' }))
      ),
      text(' 结束。')
    ),
    p(
      text('交叉引用全部形态：图 '),
      m('cross_ref', { target: 'st-fig-1', form: 'number' }),
      text('、表 '),
      m('cross_ref', { target: 'st-tbl-merged', form: 'number' }),
      text('、式 '),
      m('cross_ref', { target: 'st-eq-2', form: 'number' }),
      text('、'),
      m('cross_ref', { target: 'st-h2-refs', form: 'label' })
    ),
    h(2, 'st-h2-suggest', text('建议模式')),
    p(
      text('模型把「'),
      text('旧的措辞', [{ type: 'suggestion_delete', attrs: { id: 'st-sg-1', author: '模型', time: '2026-11-30T10:00:00Z' } }]),
      text('」改成「'),
      text('新的措辞', [{ type: 'suggestion_insert', attrs: { id: 'st-sg-1', author: '模型', time: '2026-11-30T10:00:00Z' } }]),
      text('」，两条建议共用一个 id。')
    ),
    p(
      text('单独一条插入建议：'),
      text('插入的整句。', [{ type: 'suggestion_insert', attrs: { id: 'st-sg-2', author: '模型', time: '2026-11-30T10:01:00Z' } }])
    ),
    h(1, 'st-h1-references', text('参考文献'))
  ]
}

// ---------------------------------------------------------------------------
// long.json — ~30k characters for the performance measurement
// ---------------------------------------------------------------------------

function buildLong(paragraphs: number): unknown {
  // The outline starts at level 1: a document whose first heading is level 2
  // numbers as "0.1", which is correct but useless as a performance sample.
  const content: unknown[] = [
    n('title', null, [text('三万字长文稿（性能样例）')]),
    h(1, 'lg-h-0', text('正文'))
  ]
  const filler = '结构化文档模型的优势在于把语义与外观分开存储，使得同一份内容可以在不同输出格式之间无损迁移。'
  const english = 'A structured document model keeps semantics and appearance apart, so one source can be exported to several targets.'
  for (let i = 1; i <= paragraphs; i += 1) {
    if (i % 12 === 1) content.push(h(2, `lg-h-${i}`, text(`第 ${i} 节`)))
    if (i % 37 === 0) {
      content.push(
        n('table_block', { id: `lg-tbl-${i}` }, [
          n('table_caption', null, [text(`第 ${i} 段附近的表格`)]),
          n('table', null, [
            n('table_row', null, [n('table_cell', null, [p(text('甲'))]), n('table_cell', null, [p(text('乙'))])]),
            n('table_row', null, [n('table_cell', null, [p(text('丙'))]), n('table_cell', null, [p(text('丁'))])])
          ])
        ])
      )
    }
    if (i % 41 === 0) {
      content.push(m('math_display', { id: `lg-eq-${i}`, latex: `x_{${i}} = \\sum_{k=1}^{n} a_k` }))
    }
    content.push(
      p(
        text(`${i}. `),
        text(filler.repeat(2), i % 3 === 0 ? [{ type: 'strong' }] : undefined),
        text(` ${english} `),
        text('行内公式 '),
        m('math_inline', { latex: `f(x)=${i}x` }),
        text('。脚注'),
        fn(`lg-fn-${i}`, p(text(`第 ${i} 段的脚注。`))),
        text('。')
      )
    )
  }
  content.push(h(1, 'lg-refs', text('参考文献')))
  return { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content }
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

const HERE = import.meta.dirname
mkdirSync(HERE, { recursive: true })

function write(name: string, doc: unknown): void {
  writeFileSync(join(HERE, name), JSON.stringify({ schemaVersion: SCHEMA_VERSION, doc }, null, 1) + '\n')
  const parsed = s.nodeFromJSON(doc)
  const chars = parsed.textContent.length
  console.log(`${name.padEnd(18)} nodes=${String(countNodes(parsed)).padStart(6)} chars=${String(chars).padStart(6)}`)
}

function countNodes(node: { childCount: number; child: (i: number) => { childCount: number; child: (i: number) => unknown } }): number {
  let count = 1
  for (let i = 0; i < node.childCount; i += 1) count += countNodes(node.child(i) as never)
  return count
}

// The editor page loads images by URL, so the samples need the same pictures on
// disk that the exporters generate in memory.
const IMAGE_DIR = join(HERE, 'assets')
mkdirSync(IMAGE_DIR, { recursive: true })
for (const name of ['pipeline.png', 'architecture.png', 'photo.png', 'wide.png']) {
  const image = makeSampleImage(name)
  if (image) writeFileSync(join(IMAGE_DIR, name), Buffer.from(image.data))
}

write('zh-proposal.json', zhProposal)
write('en-paper.json', enPaper)
write('stress.json', stress)
write('long.json', buildLong(190))
writeFileSync(join(HERE, 'references-zh.json'), JSON.stringify(REFS_ZH, null, 1) + '\n')
// The English paper cites three of the Chinese sample's references; the sample
// set stays one file so the exporters never need a second reference loader.
writeFileSync(
  join(HERE, 'references-en.json'),
  JSON.stringify(REFS_ZH.filter((r) => /^(smith|chen|li)/.test(r.id)), null, 1) + '\n'
)
