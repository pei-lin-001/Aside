/**
 * A library that has been used for a year: 300 papers, 60 manuscripts.
 *
 * This is the seed for the questions a five-row fixture cannot answer — how a
 * column scrolls, whether a filter still counts right, what the list's stamp
 * does with three hundred rows, whether the manuscript list's groups stay in
 * order. The rows are written the way the app writes them (`meta.json` beside
 * the index, `文稿/<name>/document.json`), never by driving the pipeline: three
 * hundred parses would take hours and would test MinerU's fake, not the list.
 *
 * Titles are deliberately of every length: a one-word row, a row whose title is
 * longer than the sheet, and rows with superscripted author marks.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'
import { manuscript, writeManuscript } from '../../scripts/e2eWriting.mjs'

export const MANY = {
  papers: 300,
  manuscripts: 60,
  projects: ['p-many-1', 'p-many-2', 'p-many-3'],
  session: 'tour-many'
}

const SUBJECTS = [
  'Hyperspectral Image Super-Resolution',
  'Spectral Unmixing of Airborne Scenes',
  '低秩张量分解与高光谱融合',
  'Deep Priors for Spectral Reconstruction',
  'Coupling Abundance Maps Across Sensors',
  '高光谱与多光谱配准误差的传播',
  'Total Variation in Spectral Fusion',
  'Sparse Coding for Endmember Estimation',
  'Graph Regularization in Hyperspectral Unmixing',
  '光谱基础模型在跨传感器任务上的迁移'
]

const TAILS = [
  '',
  '',
  '',
  ': A Review',
  ' with Spectral-Spatial Priors',
  ' — A Replication Study',
  ' under Registration Error',
  ': An Ablation',
  ' 的实验记录与讨论',
  ': When the Sensor Changes'
]

const SURNAMES = ['Qi', 'Lou', 'Liu', 'Keshava', 'Mustard', 'Lasserre', 'Hong', '王', '陈', '李', 'Zhang', 'Nakamura']
const GIVEN = ['Yunliang', 'Meng', 'Yimin', 'Nirmal', 'John F.', 'Theo', 'Danfeng', '立', '思远', '明', 'Wei', 'Aiko']

const pad = (value, length) => String(value).padStart(length, '0')

/** The id a row would have: sixteen hex characters, stable per index. */
const paperId = (index) => (index + 1).toString(16).padStart(16, '0')

function paperMeta(index, now) {
  const subject = SUBJECTS[index % SUBJECTS.length]
  const tail = TAILS[(index * 7) % TAILS.length]
  const authors =
    index % 11 === 0
      ? []
      : [
          `${GIVEN[index % GIVEN.length]} ${SURNAMES[index % SURNAMES.length]}<sup>a,1</sup>, ` +
            `${GIVEN[(index + 3) % GIVEN.length]} ${SURNAMES[(index + 5) % SURNAMES.length]}<sup>b,∗</sup>`
        ]
  const status = index % 37 === 0 ? 'parsing' : index % 41 === 0 ? 'failed' : 'ready'
  return {
    id: paperId(index),
    title: index % 23 === 0 ? 'Notes' : `${subject}${tail}`,
    authors,
    year: 1998 + (index % 27),
    status,
    ...(status === 'failed' ? { error: '没有 MinerU key' } : {}),
    ...(status === 'parsing' ? { progress: { stage: 'parse', done: (index % 40) + 1, total: 48 } } : {}),
    // Translation debt on a third of the rows: the status slot has to hold it.
    ...(status === 'ready' && index % 3 === 0 ? { failedUnits: (index % 4) + 1 } : {}),
    ...(status === 'ready' && index % 4 === 0 ? { pendingUnits: (index % 5) + 1 } : {}),
    projectIds: index % 3 === 0 ? [] : [MANY.projects[index % MANY.projects.length]],
    addedAt: now - index * 37 * 60 * 1000
  }
}

/** One manuscript per index: a title and a paragraph, in the list's own order. */
function manuscriptDoc(index) {
  return manuscript(
    `${SUBJECTS[index % SUBJECTS.length].length > 24 ? '长标题：' : ''}${SUBJECTS[index % SUBJECTS.length]}`,
    index % 5 === 0
      ? '这一段写得比一行长得多，用来让列表里的摘要截断，同时让文稿页的第一屏有内容可读。'
      : `第 ${index + 1} 篇文稿：方法、实验与讨论。`
  )
}

/**
 * Writes the whole library. A project folder per project, so a paper's project
 * filter and the file browser have three real roots to look at.
 */
export async function seedMany({ userData, folder, fake }) {
  const now = Date.now()
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.activeSessionId = MANY.session
  settings.preferences = { theme: 'light' }
  await writeSettings(userData, settings)

  const roots = [folder]
  await mkdir(join(folder, 'notes'), { recursive: true })
  await writeFile(join(folder, '阅读路线.md'), '# 阅读路线\n\n三百篇论文的阅读顺序。\n')
  for (let index = 1; index < MANY.projects.length; index += 1) {
    roots.push(await makeProjectFolder(`many-${index}`))
  }
  await writeProject(
    userData,
    MANY.projects.map((id, index) =>
      projectRow({ id, name: `项目 ${index + 1}`, root: roots[index], createdAt: now - index * 60_000 })
    )
  )

  await writeSession(
    userData,
    makeSession({
      id: MANY.session,
      title: '文献综述的下一步',
      projectId: MANY.projects[0],
      createdAt: now - 3 * 60 * 60 * 1000
    })
  )

  // One PDF's bytes for every paper: the list never opens three hundred
  // documents at once, and the bytes are the same document anyway.
  const pdf = tinyPdf('A fixture sentence.')
  const papers = []
  for (let index = 0; index < MANY.papers; index += 1) {
    const meta = paperMeta(index, now)
    // A parsing or failed row has nothing to read yet; the rest get a real file.
    await writePaper(userData, meta, meta.status === 'ready' ? pdf : undefined)
    papers.push(meta)
  }
  await writePaperIndex(userData, papers)

  for (let index = 0; index < MANY.manuscripts; index += 1) {
    const root = roots[index % roots.length]
    await writeManuscript(root, `文稿 ${pad(index + 1, 2)}`, manuscriptDoc(index))
  }
  return { papers: papers.length, manuscripts: MANY.manuscripts }
}

export const many = {
  name: 'many',
  launch: { theme: 'light' },
  write: seedMany
}
