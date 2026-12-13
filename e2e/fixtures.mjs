import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_SCHEMA } from '../src/shared/sessionSchema.ts'

/**
 * A throwaway userData folder, written the way the app reads it.
 *
 * Everything here mirrors a file the app itself writes (`settings.json`,
 * `projects.json`, `sessions/<id>.json`), so a scenario does not need a working
 * UI just to get past the splash. API keys are the one thing it cannot write:
 * they are encrypted with the OS keychain from inside the app. `ASIDE_E2E_KEY`
 * in the main process covers that, and the fake server checks nothing.
 */

export const E2E_DIR = '/tmp/aside-e2e'

/**
 * A PDF with real text, built here rather than checked in as bytes: a fixture a
 * person can read in the source is one that can be reviewed.
 *
 * `pages` gives the text of each page (one page by default); `outline` adds the
 * document's own table of contents, each row pointing at a 1-based page. The
 * page objects are laid out first so every destination is a direct page ref,
 * which is the shape pdf.js resolves without a named-destination table.
 */
export function tinyPdf(text = 'A fixture sentence.', { pages, outline = [] } = {}) {
  const pageTexts = Array.isArray(pages) && pages.length ? pages : [text]
  const count = pageTexts.length
  const catalogNo = 1
  const pagesNo = 2
  const firstPage = 3
  const firstContent = firstPage + count
  const fontNo = firstContent + count
  const outlinesNo = fontNo + 1
  const objects = []
  const pageNo = (index) => firstPage + index
  const content = pageTexts.map((pageText) => {
    const stream = `BT /F1 12 Tf 72 700 Td (${pageText.replace(/[()\\]/g, ' ')}) Tj ET`
    return `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  })
  objects.push(
    `<< /Type /Catalog /Pages ${pagesNo} 0 R${
      outline.length ? ` /Outlines ${outlinesNo} 0 R /PageMode /UseOutlines` : ''
    } >>`
  )
  objects.push(
    `<< /Type /Pages /Kids [${pageTexts
      .map((_, index) => `${pageNo(index)} 0 R`)
      .join(' ')}] /Count ${count} >>`
  )
  pageTexts.forEach((_, index) => {
    objects.push(
      `<< /Type /Page /Parent ${pagesNo} 0 R /MediaBox [0 0 612 792] /Contents ${
        firstContent + index
      } 0 R /Resources << /Font << /F1 ${fontNo} 0 R >> >> >>`
    )
  })
  objects.push(...content)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  if (outline.length) {
    const items = outline.map((row, index) => ({
      ...row,
      no: outlinesNo + 1 + index,
      page: pageNo(Math.max(0, Math.min(count - 1, Number(row.page ?? 1) - 1)))
    }))
    objects.push(
      `<< /Type /Outlines /First ${items[0].no} 0 R /Last ${items.at(-1).no} 0 R /Count ${
        items.length
      } >>`
    )
    items.forEach((row, index) => {
      const prev = index > 0 ? ` /Prev ${items[index - 1].no} 0 R` : ''
      const next = index < items.length - 1 ? ` /Next ${items[index + 1].no} 0 R` : ''
      const title = String(row.title ?? '').replace(/[()\\]/g, ' ')
      objects.push(
        `<< /Title (${title}) /Parent ${outlinesNo} 0 R /Dest [${row.page} 0 R /Fit]${prev}${next} >>`
      )
    })
  }
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

/** A PDF a reader drags in; different text means different bytes, so another paper. */
export async function writePdf(dir, name, text, options) {
  await mkdir(dir, { recursive: true })
  const path = join(dir, name)
  await writeFile(path, tinyPdf(text, options))
  return path
}

/** A fresh root for one app run, under /tmp/aside-e2e so a failed run leaves its files. */
export async function tempRoot(label = 'run') {
  await mkdir(E2E_DIR, { recursive: true })
  return mkdtemp(join(E2E_DIR, `${label}-`))
}

/**
 * The settings a scenario starts from: one provider pointing at the fake
 * server, already chosen by both presets.
 */
export function settingsFor({ baseURL, providerId = 'fake', model = 'e2e-model', kind = 'openai' }) {
  return {
    schema: 4,
    providers: [
      {
        id: providerId,
        name: 'E2E',
        kind,
        baseURL,
        // Declared, so nothing waits on a capability probe before the first
        // turn; the fake server also answers one, for the paths that ask.
        thinking: { format: 'reasoning_effort', levels: ['low', 'high'] }
      }
    ],
    presets: [
      {
        id: 'main',
        name: '主思考',
        providerId,
        model,
        temperature: 0,
        contextLimit: 0,
        thinking: ''
      },
      {
        id: 'quick',
        name: '速答',
        providerId,
        model,
        temperature: 0,
        contextLimit: 0,
        thinking: ''
      }
    ],
    mainPresetId: 'main',
    branchPresetId: 'quick',
    activeSessionId: null
  }
}

/** Write one settings file into a temp userData. */
export async function writeSettings(userData, settings) {
  await mkdir(userData, { recursive: true })
  await writeFile(join(userData, 'settings.json'), JSON.stringify(settings, null, 2))
}

/** A project row, with the folder it points at. */
export async function writeProject(userData, project) {
  await mkdir(userData, { recursive: true })
  // A scenario that needs more than one project writes them together: the file
  // is the whole list, so a second call would replace the first.
  const projects = Array.isArray(project) ? project : [project]
  await writeFile(join(userData, 'projects.json'), JSON.stringify(projects, null, 2))
}

export const mainThread = (id) => ({
  id,
  parentThreadId: null,
  nodeIds: [],
  createdAt: Date.now()
})

/**
 * One conversation. Threads and nodes are the stored shapes, so a scenario
 * seeds exactly what a reader would have produced by typing.
 */
export function makeSession({
  id,
  title = '',
  projectId,
  createdAt = Date.now(),
  updatedAt = createdAt,
  nodes = {},
  threadId = 'th-main',
  nodeIds = Object.keys(nodes),
  threads
}) {
  return {
    id,
    title,
    createdAt,
    updatedAt,
    nodes,
    threads: threads ?? { [threadId]: { ...mainThread(threadId), nodeIds } },
    mainThreadId: threadId,
    schema: SESSION_SCHEMA,
    ...(projectId ? { projectId } : {})
  }
}

export async function writeSession(userData, session) {
  const dir = join(userData, 'sessions')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${session.id}.json`), JSON.stringify(session, null, 2))
}

/**
 * A project folder with the kinds of file the file view has to handle: a
 * markdown document with a formula, a source file, and a PDF.
 */
export async function makeProjectFolder(label = 'project') {
  const root = await mkdtemp(join(E2E_DIR, `${label}-`))
  await writeFile(
    join(root, 'notes.md'),
    [
      '# 线性代数',
      '',
      '矩阵的迹是特征值之和：',
      '',
      '$$ \\operatorname{tr}(A) = \\sum_i \\lambda_i $$',
      '',
      '而一个方阵可对角化当且仅当 $A = P D P^{-1}$。',
      '',
      '## 二次型',
      '',
      '$$ Q(x) = x^{\\mathsf T} A x $$',
      '',
      '- 对称部分决定符号',
      '- 特征值决定定性',
      '',
      '结尾的一段普通文字，用来测试引用与滚动。'
    ].join('\n')
  )
  await writeFile(join(root, 'second.md'), ['# 第二篇', '', '这是一个副文件。'].join('\n'))
  await writeFile(join(root, 'code.ts'), 'export const answer = 42\n')
  return root
}

export function projectRow({ id = 'p1', name = 'e2e', root, createdAt = Date.now() }) {
  return { id, name, root, createdAt }
}

/** One paper's own folder, written the way the library reads it. */
export async function writePaper(userData, paper, source) {
  const dir = join(userData, 'library', paper.id)
  await mkdir(dir, { recursive: true })
  const meta = {
    title: '',
    authors: [],
    year: null,
    status: 'ready',
    projectIds: [],
    addedAt: Date.now(),
    ...paper
  }
  await writeFile(join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
  if (source) await writeFile(join(dir, 'source.pdf'), source)
  return meta
}

/** The library index after all rows are written; the store treats it as truth. */
export async function writePaperIndex(userData, papers) {
  await mkdir(join(userData, 'library'), { recursive: true })
  await writeFile(
    join(userData, 'library', 'index.json'),
    JSON.stringify({ version: 1, papers }, null, 2)
  )
}
