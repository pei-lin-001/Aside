/**
 * Question 2: our paragraph-based reading view vs. mammoth's HTML.
 *
 * Writes out/compare.html (side by side) and out/compare.json (the numbers the
 * conclusion quotes).  mammoth is used only here, as a reference.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { readDocx, readText } from './docxZip.ts'
import { readDocument } from './readDocument.ts'
import { collectMedia } from './media.ts'
import { comparePage, renderDocument } from './render.ts'

const mammoth = (await import('./deps.ts')).mammoth as {
  convertToHtml(input: { buffer: Buffer }): Promise<{ value: string; messages: { type: string; message: string }[] }>
}

export interface CompareSummary {
  file: string
  paragraphs: number
  headings: number
  cells: number
  math: number
  images: number
  footnotes: number
  /** Things our view shows that mammoth drops or flattens. */
  ours: string[]
  /** Things mammoth shows better than ours. */
  mammoth: string[]
}

const HERE = join(import.meta.dirname, '..')

export async function compare(filePath: string, outDir: string): Promise<CompareSummary> {
  const bytes = new Uint8Array(readFileSync(filePath))
  const pkg = readDocx(bytes)
  const model = readDocument({
    documentXml: readText(pkg, 'word/document.xml')!,
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml'),
    commentsXml: readText(pkg, 'word/comments.xml'),
    settingsXml: readText(pkg, 'word/settings.xml')
  })
  const media = collectMedia(pkg)
  const ours = renderDocument(model, { media, footnotes: model.footnotes })
  const converted = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })
  const theirs = converted.value

  const hasTracked = /<w:ins\b|<w:del\b/.test(model.xml)
  const mammothNotes: string[] = []
  if (hasTracked && !/<ins|<del/.test(theirs)) {
    mammothNotes.push('mammoth 把已有修订按"全部接受"渲染，看不出哪句是改过的')
  }
  if (model.paragraphs.some((p) => p.hasMath) && !/math|mjx|latex/i.test(theirs)) {
    mammothNotes.push('mammoth 丢掉 OMML 公式（提示 unrecognised element）')
  }
  if (model.paragraphs.some((p) => p.objects.some((o) => o.type === 'field')) && !/field/i.test(theirs)) {
    mammothNotes.push('mammoth 丢掉域代码（fldSimple 被忽略，复杂域只留结果文字）')
  }
  if (model.paragraphs.some((p) => p.kind === 'textbox')) {
    mammothNotes.push('mammoth 把文本框里的段落拍平进正文，位置丢失')
  }
  if (model.paragraphs.some((p) => p.objects.some((o) => o.type === 'footnoteRef'))) {
    mammothNotes.push('mammoth 把脚注搬到文末列表，正文里只留 [1]')
  }
  if (model.paragraphs.some((p) => p.kind === 'tableCell') && /<table/.test(theirs)) {
    mammothNotes.push('mammoth 表格每格再包一层 <p>，单元格编号无处可放')
  }
  mammothNotes.push('mammoth 的 HTML 没有段落序号，分支锚点无法落在它的节点上')

  const ourNotes: string[] = [
    '段落序号贯穿正文、表格单元格、脚注与文本框，选择即锚点',
    '每个 run 保留自己的格式（加粗/斜体/字号/颜色），可整段或按 run 复制',
    '已有修订按 Word 当前显示状态出文，删除的文字不出现',
    '公式按 OMML 的 m:t 拍平显示，只用于阅读，不参与编辑',
    '图片用关系 id 内联为 data URI，图注与图保持同段'
  ]

  mkdirSync(outDir, { recursive: true })
  const html = comparePage({
    fileName: basename(filePath),
    ours: ours.html,
    mammoth: theirs,
    notes: ourNotes,
    paragraphs: model.paragraphs,
    mammothNotes
  })
  writeFileSync(join(outDir, 'compare.html'), html)
  const summary: CompareSummary = {
    file: basename(filePath),
    paragraphs: model.paragraphs.length,
    headings: model.paragraphs.filter((p) => p.kind === 'heading').length,
    cells: model.paragraphs.filter((p) => p.kind === 'tableCell').length,
    math: model.paragraphs.filter((p) => p.hasMath).length,
    images: media.size,
    footnotes: model.footnotes.size,
    ours: ourNotes,
    mammoth: mammothNotes
  }
  writeFileSync(join(outDir, 'compare.json'), JSON.stringify(summary, null, 2))
  return summary
}

/** Which hazards each fixture carries, for the risk table. */
export function hazardSurvey(): Array<{ file: string; hazards: string[] }> {
  const files = ['tracked', 'fields', 'controls', 'comments', 'textbox', 'sections', 'nested', 'thesis']
  const out: Array<{ file: string; hazards: string[] }> = []
  for (const name of files) {
    const pkg = readDocx(new Uint8Array(readFileSync(join(HERE, 'fixtures', `${name}.docx`))))
    const model = readDocument({
      documentXml: readText(pkg, 'word/document.xml')!,
      stylesXml: readText(pkg, 'word/styles.xml'),
      numberingXml: readText(pkg, 'word/numbering.xml'),
      footnotesXml: readText(pkg, 'word/footnotes.xml'),
      commentsXml: readText(pkg, 'word/comments.xml'),
      settingsXml: readText(pkg, 'word/settings.xml')
    })
    out.push({ file: `${name}.docx`, hazards: [...new Set(model.hazards.map((h) => `${h.kind}: ${h.detail}`))] })
  }
  return out
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const target = process.argv[2] ?? join(HERE, 'fixtures', 'thesis.docx')
  const out = process.argv[3] ?? join(HERE, 'out')
  compare(target, out).then((summary) => console.log(JSON.stringify(summary, null, 2)))
}
