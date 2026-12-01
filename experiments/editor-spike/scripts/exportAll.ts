/**
 * Exports every sample to every format, renders page images, and writes the
 * acceptance record.
 *
 * This is the spike's end-to-end check — the thing that proves a format works
 * rather than that its generator returns a string:
 *
 * - Word: `docx` → python-docx opens it → `soffice` converts it to PDF →
 *   every page is rendered to a PNG and looked at.
 * - PDF: Typst source → `typst-ts-node-compiler` → PDF → PNG.
 * - LaTeX: `.tex` + `.bib` → `xelatex` twice → PDF → PNG.
 * - Markdown: `.md` → `pandoc --pdf-engine=xelatex` → PDF → PNG.
 *
 * Everything is under `out/`, which is git-ignored. Nothing here writes into the
 * app's data folder or calls a network service.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import * as typst from '@myriaddreamin/typst-ts-node-compiler'
import { parseManuscript } from '../schema/json.ts'
import { numberDocument } from '../schema/numbering.ts'
import { exportWord } from '../export/word.ts'
import { exportLatex } from '../export/latex.ts'
import { exportMarkdown } from '../export/markdown.ts'
import { generateTypst, MACOS_FONTS, setImageLoader } from '../export/typst.ts'
import { makeSampleImage } from '../samples/images.ts'

const HERE = import.meta.dirname
const OUT = join(HERE, '..', 'out')
const SAMPLES = join(HERE, '..', 'samples')

type Sample = 'zh-proposal' | 'en-paper' | 'stress' | 'long'
const SAMPLES_TO_EXPORT: Sample[] = ['zh-proposal', 'en-paper', 'stress']

interface SampleData {
  name: Sample
  doc: import('prosemirror-model').Node
  references: import('../schema/json.ts').Reference[]
}

function load(name: Sample): SampleData {
  const file = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
  // CSL-JSON is open-ended by design, so the parsed JSON is handed to
  // `parseManuscript`, which narrows it to `Reference`.
  const refs: unknown[] = JSON.parse(
    readFileSync(join(SAMPLES, `${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`), 'utf8')
  )
  return { name, ...parseManuscript(file, refs) }
}

function run(command: string, args: string[], options: { cwd?: string; allowFail?: boolean } = {}): string {
  try {
    return execFileSync(command, args, {
      // Absolute paths are used everywhere, so the working directory is only a
      // convenience for the tools that write beside their input.
      cwd: options.cwd ?? HERE,
      stdio: 'pipe',
      timeout: 180_000,
      env: { ...process.env, PATH: `/opt/homebrew/bin:/Library/TeX/texbin:${process.env.PATH ?? ''}` }
    }).toString()
  } catch (error) {
    if (options.allowFail) return String((error as { stdout?: Buffer }).stdout ?? '')
    throw error
  }
}

function has(command: string): boolean {
  try {
    execFileSync('which', [command], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Renders every page of a PDF to a PNG at `dpi`. Paths must be absolute. */
function renderPdf(pdf: string, prefix: string, dpi = 110): string[] {
  if (!existsSync(pdf)) return []
  // `pdftoppm` will not create the directory it writes into.
  mkdirSync(dirname(prefix), { recursive: true })
  const pages = run('pdfinfo', [pdf], { allowFail: true }).match(/^Pages:\s+(\d+)/m)?.[1]
  const count = pages ? Number(pages) : 0
  const out: string[] = []
  for (let page = 1; page <= Math.max(count, 1); page += 1) {
    const target = `${prefix}-${page}`
    // `-singlefile` makes `pdftoppm` write exactly `<target>.png`; without it a
    // page range still appends the page number, giving `<target>-1.png`.
    run(
      'pdftoppm',
      ['-r', String(dpi), '-png', '-singlefile', '-f', String(page), '-l', String(page), pdf, target],
      { allowFail: true }
    )
    // Existence is checked on disk, so a failed render is not reported as
    // success.
    const file = `${target}.png`
    if (existsSync(file)) out.push(file)
  }
  return out
}

interface Acceptance {
  sample: Sample
  formats: Record<
    string,
    {
      file: string
      bytes: number
      pages?: number
      screenshots: string[]
      checks: Record<string, string>
    }
  >
}

async function exportSample(sample: SampleData, record: Acceptance): Promise<void> {
  const { name, doc, references } = sample
  const numbering = numberDocument(doc, { headingNumbering: doc.attrs.headingNumbering !== false })
  const objects = [...numbering.objects.values()]

  // --- Word ---------------------------------------------------------------
  const wordDir = join(OUT, 'word')
  mkdirSync(wordDir, { recursive: true })
  const word = await exportWord(doc, references, { loadImage: (src) => makeSampleImage(src) })
  const docxPath = join(wordDir, `${name}.docx`)
  writeFileSync(docxPath, word.buffer)

  // python-docx: the file is a package Word will accept.
  const pythonCheck = run(
    'python3',
    [
      '-c',
      `import docx,sys\nd=docx.Document(sys.argv[1])\nprint(len(d.paragraphs), len(d.tables))`,
      docxPath
    ],
    { allowFail: true }
  ).trim()

  // LibreOffice: the layout is what Word would make of it.
  const pdfDir = join(OUT, 'pdf')
  mkdirSync(pdfDir, { recursive: true })
  const profile = `file://${join(OUT, '.soffice-profile')}`
  run('soffice', ['--headless', `-env:UserInstallation=${profile}`, '--convert-to', 'pdf', '--outdir', pdfDir, docxPath], {
    allowFail: true
  })
  const wordPdf = join(pdfDir, `${name}.pdf`)
  const wordShots = existsSync(wordPdf) ? renderPdf(wordPdf, join(OUT, 'shots', 'word', name)) : []

  record.formats.word = {
    file: `word/${name}.docx`,
    bytes: word.buffer.length,
    pages: wordShots.length || undefined,
    screenshots: wordShots.map((path) => path.slice(OUT.length + 1)),
    checks: {
      'python-docx': pythonCheck ? `ok (${pythonCheck})` : 'failed',
      soffice: existsSync(wordPdf) ? 'ok' : 'failed',
      fields: String(word.fieldCount),
      failedMath: String(word.failedMath.length),
      bibliography: String(word.plan.citation.entries.length)
    }
  }

  // --- PDF through Typst --------------------------------------------------
  setImageLoader((src) => makeSampleImage(src)?.data ?? null)
  const typstDir = join(OUT, 'typst')
  mkdirSync(typstDir, { recursive: true })
  const generated = generateTypst(doc, references)
  setImageLoader(null)
  writeFileSync(join(typstDir, `${name}.typ`), generated.source)

  const workDir = join(OUT, 'typst-work')
  mkdirSync(workDir, { recursive: true })
  const compiler = typst.NodeCompiler.create({
    workspace: workDir,
    fontArgs: [{ fontPaths: MACOS_FONTS.dirs ?? [] }]
  })
  for (const [file, data] of generated.shadows) compiler.mapShadow(join(workDir, file), Buffer.from(data))
  const started = performance.now()
  const result = compiler.compile({ mainFileContent: generated.source })
  const compileMs = performance.now() - started
  let typstShots: string[] = []
  let typstBytes = 0
  if (!result.hasError()) {
    const startedPdf = performance.now()
    const pdf = compiler.pdf({ mainFileContent: generated.source })
    typstBytes = Buffer.from(pdf).length
    const typstPdf = join(pdfDir, `${name}-typst.pdf`)
    writeFileSync(typstPdf, Buffer.from(pdf))
    typstShots = renderPdf(typstPdf, join(OUT, 'shots', 'typst', name))
    record.formats.typst = {
      file: `pdf/${name}-typst.pdf`,
      bytes: typstBytes,
      pages: typstShots.length || undefined,
      screenshots: typstShots.map((path) => path.slice(OUT.length + 1)),
      checks: {
        compile: `ok in ${compileMs.toFixed(0)} ms`,
        pdf: `ok in ${(performance.now() - startedPdf).toFixed(0)} ms`,
        failedMath: String(generated.plan.mathFailures.length)
      }
    }
  } else {
    result.printDiagnostics()
    record.formats.typst = {
      file: `typst/${name}.typ`,
      bytes: generated.source.length,
      screenshots: [],
      checks: { compile: 'failed', diagnostics: String(result.takeError?.()?.shortDiagnostics?.length ?? 0) }
    }
  }

  // --- LaTeX --------------------------------------------------------------
  const latexDir = join(OUT, 'latex')
  mkdirSync(latexDir, { recursive: true })
  const latex = exportLatex(doc, references, { bibName: name })
  writeFileSync(join(latexDir, `${name}.tex`), latex.tex)
  writeFileSync(join(latexDir, `${name}.bib`), latex.bib)
  let latexShots: string[] = []
  let latexOk = false
  if (has('xelatex')) {
    const buildDir = join(latexDir, 'build')
    mkdirSync(join(buildDir, 'assets'), { recursive: true })
    for (const image of ['pipeline.png', 'architecture.png', 'photo.png', 'wide.png']) {
      const data = makeSampleImage(image)
      if (data) writeFileSync(join(buildDir, 'assets', image), Buffer.from(data.data))
    }
    copyFileSync(join(latexDir, `${name}.tex`), join(buildDir, `${name}.tex`))
    copyFileSync(join(latexDir, `${name}.bib`), join(buildDir, `${name}.bib`))
    run('xelatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], { cwd: buildDir, allowFail: true })
    run('xelatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], { cwd: buildDir, allowFail: true })
    const built = join(buildDir, `${name}.pdf`)
    latexOk = existsSync(built)
    if (latexOk) latexShots = renderPdf(built, join(OUT, 'shots', 'latex', name))
  }
  record.formats.latex = {
    file: `latex/${name}.tex`,
    bytes: latex.tex.length,
    pages: latexShots.length || undefined,
    screenshots: latexShots.map((path) => path.slice(OUT.length + 1)),
    checks: {
      xelatex: has('xelatex') ? (latexOk ? 'ok' : 'failed') : 'skipped: no TeX',
      bib: `latex/${name}.bib (${latex.bib.length} bytes)`,
      sections: String((latex.tex.match(/\\section\{/g) ?? []).length),
      equations: String((latex.tex.match(/\\begin\{equation\}/g) ?? []).length)
    }
  }

  // --- Markdown -----------------------------------------------------------
  const markdownDir = join(OUT, 'markdown')
  mkdirSync(markdownDir, { recursive: true })
  const markdown = exportMarkdown(doc, references)
  writeFileSync(join(markdownDir, `${name}.md`), markdown.markdown)
  let markdownShots: string[] = []
  if (has('pandoc')) {
    // Pandoc needs the images next to the .md; they are generated samples.
    mkdirSync(join(markdownDir, 'assets'), { recursive: true })
    for (const image of ['pipeline.png', 'architecture.png', 'photo.png', 'wide.png']) {
      const data = makeSampleImage(image)
      if (data) writeFileSync(join(markdownDir, 'assets', image), Buffer.from(data.data))
    }
    const pdf = join(markdownDir, `${name}.pdf`)
    // `--resource-path` makes the relative image paths resolve from the .md
    // file's own directory, which is where `assets/` lives. `--citeproc` with
    // the project's CSL style is what turns `[@key]` into a GB/T 7714 marker;
    // without it Pandoc prints the key verbatim (the default style is
    // author-date, so the style has to be named explicitly).
    run(
      'pandoc',
      [
        join(markdownDir, `${name}.md`),
        '-o',
        pdf,
        '--pdf-engine=xelatex',
        '-V',
        'CJKmainfont=Songti SC',
        '--resource-path',
        markdownDir,
        '--citeproc',
        '--bibliography',
        join(SAMPLES, name === 'en-paper' ? 'references-en.json' : 'references-zh.json'),
        '--csl',
        join(HERE, '..', 'vendor', 'gb-t-7714-2015-numeric.csl'),
        // The .md already carries the formatted bibliography (with ids), so
        // Pandoc must not append its own. Without this the PDF has two lists.
        '-M',
        'suppress-bibliography=true'
      ],
      { allowFail: true }
    )
    if (existsSync(pdf)) markdownShots = renderPdf(pdf, join(OUT, 'shots', 'markdown', name))
  }
  record.formats.markdown = {
    file: `markdown/${name}.md`,
    bytes: markdown.markdown.length,
    pages: markdownShots.length || undefined,
    screenshots: markdownShots.map((path) => path.slice(OUT.length + 1)),
    checks: {
      pandoc: has('pandoc') ? (markdownShots.length ? 'ok' : 'failed') : 'skipped: no pandoc',
      citations: String((markdown.markdown.match(/\[@[^\]]+\]/g) ?? []).length),
      footnotes: String((markdown.markdown.match(/^\[\^\d+\]:/gm) ?? []).length)
    }
  }

  void objects
}

async function main(): Promise<void> {
  rmSync(join(OUT, 'shots'), { recursive: true, force: true })
  const records: Acceptance[] = []
  for (const name of SAMPLES_TO_EXPORT) {
    const sample = load(name)
    const record: Acceptance = { sample: name, formats: {} }
    const started = performance.now()
    await exportSample(sample, record)
    ;(record as Acceptance & { ms: number }).ms = Math.round(performance.now() - started)
    records.push(record)
    console.log(
      `${name}: ` +
        Object.entries(record.formats)
          .map(([format, info]) => `${format} ${info.bytes}B${info.pages ? `/${info.pages}p` : ''}`)
          .join('  ')
    )
  }
  writeFileSync(join(OUT, 'acceptance.json'), JSON.stringify(records, null, 1) + '\n')
  console.log(`\nwrote ${join(OUT, 'acceptance.json')}`)

  // Font facts for the report: which fonts were used, and what an open-source
  // Chinese font would cost.
  const fontReport = await measureFonts()
  writeFileSync(join(OUT, 'fonts.md'), fontReport)
  console.log(`wrote ${join(OUT, 'fonts.md')}`)
  void basename
}

/**
 * What a shipped app would have to bundle, measured rather than guessed.
 *
 * Typst cannot use woff2, so the numbers here are for OTF/TTF builds of the two
 * open-source families that match the plan's 宋体/黑体 pairing.
 */
async function measureFonts(): Promise<string> {
  const lines = ['# Fonts for the PDF exporter', '']
  lines.push('| font | where it came from | file | size |')
  lines.push('|---|---|---|---|')
  const system: Array<[string, string]> = [
    ['Songti SC (body)', '/System/Library/Fonts/Supplemental/Songti.ttc'],
    ['Heiti SC (headings)', '/System/Library/Fonts/STHeiti Medium.ttc'],
    ['Times New Roman (Latin)', '/System/Library/Fonts/Supplemental/Times New Roman.ttf']
  ]
  const { statSync } = await import('node:fs')
  for (const [label, path] of system) {
    if (!existsSync(path)) continue
    lines.push(`| ${label} | macOS system | ${path} | ${(statSync(path).size / 1024 / 1024).toFixed(1)} MB |`)
  }
  // The open-source families already in the project's node_modules, as a proxy
  // for the downloadable TTF size: fontsource ships woff2 only, so these numbers
  // are the *woff2* size and a TTF is roughly 2–3×.
  for (const [label, dir] of [
    ['Noto Serif SC (source: @fontsource/noto-serif-sc)', '../node_modules/@fontsource/noto-serif-sc/files'],
    ['Noto Sans SC (source: @fontsource/noto-sans-sc)', '../node_modules/@fontsource/noto-sans-sc/files']
  ] as const) {
    const full = join(HERE, dir)
    if (!existsSync(full)) continue
    const { readdirSync } = await import('node:fs')
    const weights = readdirSync(full).filter((file) => file.endsWith('.woff2') && !file.includes('100-'))
    let total = 0
    for (const file of weights) total += statSync(join(full, file)).size
    lines.push(`| ${label} | woff2 in node_modules | ${weights.length} files | ${(total / 1024 / 1024).toFixed(1)} MB (woff2) |`)
  }
  lines.push('')
  lines.push('Typst reads TTF/OTF/TC, not woff2.')
  return lines.join('\n') + '\n'
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
