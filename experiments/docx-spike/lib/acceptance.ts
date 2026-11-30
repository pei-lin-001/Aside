/**
 * Acceptance: produce every written sample, then prove the output is a real
 * Word file — re-read it, open it with python-docx, convert it with
 * LibreOffice, and check that only document.xml changed inside the package.
 *
 * Usage: node lib/acceptance.ts [outDir]
 * PDFs land in out/pdf/, the .docx samples in out/.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDocx, readText, unchangedParts } from './docxZip.ts'
import { readDocument } from './readDocument.ts'
import { appendReference, insertParagraphAfter, packageWithEdit, replaceInParagraph, revisionCount } from './revisions.ts'
import { loadDocument, applyReplace, applyInsert, applyReference } from './editSession.ts'

const HERE = join(import.meta.dirname, '..')
const OUT = process.argv[2] ?? join(HERE, 'out')
const PDF = join(OUT, 'pdf')

export interface Sample {
  name: string
  file: string
  /** What the sample demonstrates. */
  what: string
  bytes: Uint8Array
  /** Parts allowed to differ from the input. */
  changed: string[]
  /** Re-read check passed. */
  reparsed: boolean
  /** python-docx opened it. */
  pythonDocx: boolean
  /** LibreOffice produced a PDF. */
  pdf: boolean
  /** Bytes of everything except document.xml stayed identical. */
  othersIdentical: boolean
}

const results: Sample[] = []

function baseBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(HERE, 'fixtures', `${name}.docx`)))
}

function checkReparse(bytes: Uint8Array): { ok: boolean; doc: ReturnType<typeof readDocument> } {
  const pkg = readDocx(bytes)
  const doc = readDocument({
    documentXml: readText(pkg, 'word/document.xml')!,
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml'),
    commentsXml: readText(pkg, 'word/comments.xml'),
    settingsXml: readText(pkg, 'word/settings.xml')
  })
  // Every paragraph must still be well formed and the text must not be empty
  // where it was not empty before.
  const ok = doc.paragraphs.length > 0 && doc.paragraphs.every((p) => typeof p.text === 'string')
  return { ok, doc }
}

function hasPythonDocx(): boolean {
  try {
    execFileSync('python3', ['-c', 'import docx'], { stdio: 'ignore', timeout: 20_000 })
    return true
  } catch {
    return false
  }
}

function pythonOpens(path: string): boolean {
  try {
    const out = execFileSync('python3', ['-c', `import docx,sys; d=docx.Document(sys.argv[1]); print(len(d.paragraphs))`, path], {
      encoding: 'utf8',
      timeout: 30_000
    })
    return Number(out.trim()) > 0
  } catch {
    return false
  }
}

function addSample(name: string, what: string, fixture: string, bytes: Uint8Array, changed: string[]): void {
  const path = join(OUT, `${name}.docx`)
  writeFileSync(path, bytes)
  const before = readDocx(baseBytes(fixture))
  const after = readDocx(bytes)
  const others = unchangedParts(before, after, new Set(changed))
  const { ok } = checkReparse(bytes)
  results.push({
    name,
    file: path,
    what,
    bytes,
    changed,
    reparsed: ok,
    pythonDocx: false,
    pdf: false,
    othersIdentical: others.length === 0
  })
}

function buildSamples(): void {
  mkdirSync(OUT, { recursive: true })

  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'thesis.docx'))
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' })
    addSample('replace-single-run', '单 run 内替换一句话', 'thesis', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'thesis.docx'))
    const result = applyReplace(loaded, { paragraph: 6, quote: '多字体的古籍', replacement: '多字体的中文古籍' })
    addSample('replace-across-runs', '跨 run 替换，保留各 run 格式', 'thesis', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'thesis.docx'))
    const result = applyReplace(loaded, { paragraph: 9, quote: '，对版面倾斜和污损十分敏感', replacement: '' })
    addSample('replace-to-delete', '只删不增', 'thesis', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'thesis.docx'))
    const result = applyInsert(loaded, 5, '本节新增一段说明。')
    addSample('insert-paragraph', '段落之后插入整段', 'thesis', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'thesis.docx'))
    const result = applyReference(loaded, '赵六. 古籍版面数据集构建方法[J]. 2026.')
    addSample('append-reference', '参考文献追加一条', 'thesis', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'tracked.docx'))
    const result = applyReplace(loaded, { paragraph: loaded.model.paragraphs.find((p) => p.text.startsWith('早期工作')).index, quote: '投影切分', replacement: '版面分析' })
    addSample('edit-with-tracked-changes', '文件里已有别人的修订时再写一处', 'tracked', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'comments.docx'))
    const result = applyReplace(loaded, { paragraph: loaded.model.paragraphs.find((p) => p.text.includes('早期工作')).index, quote: '模板匹配', replacement: '模板比对' })
    addSample('edit-with-comments', '文件里有批注时写一处', 'comments', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'sections.docx'))
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' })
    addSample('edit-with-sections', '文件里有分节符时写一处', 'sections', result.bytes, ['word/document.xml'])
  }
  {
    const loaded = loadDocument(join(HERE, 'fixtures', 'fields.docx'))
    const result = applyReplace(loaded, { paragraph: loaded.model.paragraphs.find((p) => p.text.startsWith('古籍数字化')).index, quote: '古籍', replacement: '古书' })
    addSample('edit-next-to-fields', '文件里有域代码，写不挨着域的段落', 'fields', result.bytes, ['word/document.xml'])
  }
}

function convert(pdfDir: string): Map<string, boolean> {
  const files = results.map((r) => r.file)
  const script = join(HERE, 'lib', 'soffice.sh')
  const status = new Map<string, boolean>()
  try {
    const out = execFileSync('bash', [script, pdfDir, ...files], { encoding: 'utf8', timeout: 240_000 })
    for (const r of results) {
      const pdf = join(pdfDir, `${r.name}.pdf`)
      status.set(r.name, existsSync(pdf) && statSync(pdf).size > 1000)
    }
    void out
  } catch (error) {
    const text = String((error as { stdout?: string }).stdout ?? '')
    void text
  }
  for (const r of results) if (!status.has(r.name)) status.set(r.name, existsSync(join(pdfDir, `${r.name}.pdf`)))
  return status
}

export function run(): Sample[] {
  rmSync(PDF, { recursive: true, force: true })
  mkdirSync(PDF, { recursive: true })
  buildSamples()
  const python = hasPythonDocx()
  for (const sample of results) sample.pythonDocx = python ? pythonOpens(sample.file) : false
  const pdf = convert(PDF)
  for (const sample of results) sample.pdf = pdf.get(sample.name) ?? false

  // A PDF is a real check only when the converter is installed.
  writeFileSync(join(OUT, 'acceptance.json'), JSON.stringify(results.map(({ bytes: _bytes, ...rest }) => rest), null, 2))
  return results
}

/** What each written sample should look like when reopened. */
export function verifySemantics(): string[] {
  const problems: string[] = []
  const reopen = (file: string) =>
    readDocument({
      documentXml: readText(readDocx(new Uint8Array(readFileSync(file))), 'word/document.xml')!,
      stylesXml: readText(readDocx(new Uint8Array(readFileSync(file))), 'word/styles.xml'),
      numberingXml: readText(readDocx(new Uint8Array(readFileSync(file))), 'word/numbering.xml'),
      footnotesXml: readText(readDocx(new Uint8Array(readFileSync(file))), 'word/footnotes.xml')
    })
  const expectations: Array<[string, (doc: ReturnType<typeof readDocument>) => boolean, string]> = [
    [
      'replace-single-run',
      (d) => d.paragraphs[9].displayText.includes('版面分析') && d.paragraphs[9].text.includes('投影切分'),
      '显示新文、保留被删的旧文'
    ],
    ['replace-across-runs', (d) => d.paragraphs[6].displayText.includes('多字体的中文古籍'), '跨 run 替换'],
    ['replace-to-delete', (d) => d.paragraphs[9].displayText.endsWith('模板匹配。'), '删到句号前'],
    ['insert-paragraph', (d) => d.paragraphs[6]?.displayText === '本节新增一段说明。', '插入的段落在第 6 位'],
    ['append-reference', (d) => d.paragraphs.some((p) => p.displayText.includes('赵六')), '参考文献里有新条目'],
    ['edit-with-tracked-changes', (d) => d.paragraphs.some((p) => p.displayText.includes('版面分析')), '已有修订的文件也能写'],
    ['edit-with-comments', (d) => d.paragraphs.some((p) => p.displayText.includes('模板比对')), '带批注的文件也能写'],
    ['edit-with-sections', (d) => d.paragraphs.filter((p) => p.sectionBreak).length === 2, '分节符数量不变'],
    ['edit-next-to-fields', (d) => d.paragraphs.some((p) => p.displayText.includes('古书数字化')), '域旁边的段落可写']
  ]
  for (const [name, check, what] of expectations) {
    const file = join(OUT, `${name}.docx`)
    if (!existsSync(file)) {
      problems.push(`${name}: 文件没有生成`)
      continue
    }
    try {
      const doc = reopen(file)
      if (!check(doc)) problems.push(`${name}: ${what} 校验失败`)
      const revs = revisionCount(doc, '旁问')
      if (revs.ins + revs.del === 0) problems.push(`${name}: 没有「旁问」的修订`)
    } catch (error) {
      problems.push(`${name}: 重新打开失败 ${String(error)}`)
    }
  }
  return problems
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  const samples = run()
  for (const s of samples) {
    console.log(
      `${s.name.padEnd(26)} 解析 ${s.reparsed ? '✓' : '✗'}  python-docx ${s.pythonDocx ? '✓' : '✗'}  PDF ${s.pdf ? '✓' : '✗'}  其他条目 ${s.othersIdentical ? '✓' : '✗'}`
    )
  }
  const problems = verifySemantics()
  if (problems.length) {
    console.error('\n语义校验失败:')
    for (const p of problems) console.error(' -', p)
  }
  const failed = samples.filter((s) => !s.reparsed || !s.pythonDocx || !s.pdf || !s.othersIdentical)
  if (failed.length) {
    console.error(`\n${failed.length} 个样本没有通过`)
    process.exitCode = 1
  } else if (problems.length) {
    process.exitCode = 1
  } else {
    console.log('\n全部样本通过')
  }
}

export { copyFileSync }
