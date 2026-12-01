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
 * A one-page PDF with real text, so the import's page count and the reader's
 * own PDF view have something to work on. Built here rather than checked in as
 * bytes: a fixture a person can read in the source is one that can be reviewed.
 */
export function tinyPdf(text = 'A fixture sentence.') {
  const objects = []
  const add = (value) => {
    objects.push(value)
    return objects.length
  }
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  add(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'
  )
  const stream = `BT /F1 12 Tf 72 700 Td (${text.replace(/[()\\]/g, ' ')}) Tj ET`
  add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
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
export async function writePdf(dir, name, text) {
  await mkdir(dir, { recursive: true })
  const path = join(dir, name)
  await writeFile(path, tinyPdf(text))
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

/**
 * One paper row written straight to the library, the way the pipeline writes
 * it: `<id>/meta.json` plus the index the list reads. A scenario that needs
 * rows in different states must not run MinerU and a translator for each one;
 * the pipeline's own import is exercised by papers.e2e.mjs.
 *
 * `source` is the PDF's bytes when the row has one, so opening the row has a
 * real document behind it.
 */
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

/** The library index after all rows are written; `PaperStore` treats it as truth. */
export async function writePaperIndex(userData, papers) {
  await mkdir(join(userData, 'library'), { recursive: true })
  await writeFile(
    join(userData, 'library', 'index.json'),
    JSON.stringify({ version: 1, papers }, null, 2)
  )
}
