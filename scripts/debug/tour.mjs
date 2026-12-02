/**
 * `pnpm dbg tour`: every place at every width and theme, at rest, in one command.
 *
 * This is the acceptance run (S3): instead of 112 screenshots looked at one by
 * one, a report of what changed — the audit's violations, the geometry that
 * moved since the baseline, and the screenshots whose pixels differ.
 *
 * It shards across several sessions on purpose. One Electron walking 126 cells
 * spends its time waiting on a page; three of them finish inside the budget in
 * `BUDGET_MS.tour`. Each shard gets a contiguous slice of the cell list, so it
 * changes width and theme as rarely as the ordering allows (themes outer, then
 * widths, then places).
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { BUDGET_MS, THEMES, WIDTHS, VIEWPORT_HEIGHT } from '../../src/shared/debug.ts'
import { call } from './client.mjs'
import { violationsTable } from './matrix.mjs'
import { readSeedData, resolvePlace } from './places.mjs'
import { parsePlace } from './args.mjs'
import { ensureBuild, startSession, stopSession } from './session.mjs'
import { diffMethod, diffScreenshots } from './screenshotDiff.mjs'

const DEFAULT_OUT = '/tmp/aside-dbg/tour'
const SHARD_LIMIT = 3
/** Papers and files per project are sampled: the tour is about layouts, not rows. */
const PAPERS = 2
const FILES_PER_PROJECT = 2

/**
 * A file-name-safe label that keeps Chinese: `\w` would turn every CJK name
 * into `_`, which made six settings tabs and two manuscripts one file.
 */
const label = (value) => String(value).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 60)

/** Two places with one label would write one screenshot; make each name unique. */
function uniqueLabels(places) {
  const used = new Map()
  for (const place of places) {
    const base = label(place.label)
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    place.label = count === 1 ? base : `${base}-${count}`
  }
  return places
}

/** The markdown files a project opens in the file view. */
async function projectFiles(project) {
  try {
    const entries = await readdir(project.root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .slice(0, FILES_PER_PROJECT)
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

/**
 * Every place the model names (`docs/model.md` §四), as a shorthand `goto`
 * understands plus a stable label for the report and the file names.
 */
export async function tourPlaces(data) {
  const places = []
  const ordinary = data.sessions.filter((session) => !session.manuscript)
  for (const session of ordinary.slice(0, 4))
    places.push({ shorthand: `conversation:${session.id}`, label: `conversation-${session.id}`, kind: 'conversation' })
  places.push({ shorthand: 'library', label: 'library', kind: 'library' })
  for (const paper of data.papers.slice(0, PAPERS))
    places.push({ shorthand: `paper:${paper.id}`, label: `paper-${paper.id}`, kind: 'paper' })
  places.push({ shorthand: 'manuscripts', label: 'manuscripts', kind: 'manuscripts' })
  for (const manuscript of data.manuscripts)
    places.push({
      shorthand: `manuscript:${manuscript.folder}`,
      label: `manuscript-${manuscript.folder}`,
      kind: 'manuscript'
    })
  for (const project of data.projects) {
    for (const file of await projectFiles(project))
      places.push({ shorthand: `file:${file}`, label: `file-${project.name}-${file}`, kind: 'projectFile' })
  }
  places.push({ shorthand: 'notes:session', label: 'notes-session', kind: 'notes' })
  places.push({ shorthand: 'notes:all', label: 'notes-all', kind: 'notes' })
  for (const tab of ['模型预设', '供应商', '指令', '阅读', '用量', '数据'])
    places.push({ shorthand: `settings:${tab}`, label: `settings-${tab}`, kind: 'settings' })
  return uniqueLabels(places)
}

/** Contiguous slices of the cell list, so a shard seldom resizes or re-themes. */
export function shardCells(cells, shards) {
  const count = Math.max(1, Math.min(shards, cells.length))
  const size = Math.ceil(cells.length / count)
  const slices = []
  for (let index = 0; index < cells.length; index += size) slices.push(cells.slice(index, index + size))
  return slices
}

/** The cell list: themes outer, widths, then places — the cheapest order. */
export function tourCells(places, { widths = WIDTHS, themes = THEMES, height = VIEWPORT_HEIGHT } = {}) {
  const cells = []
  for (const theme of themes) for (const width of widths) for (const place of places) cells.push({ ...place, width, height, theme })
  return cells
}

async function runShard(meta, cells, { audit, shotsDir }) {
  const results = []
  for (const entry of cells) {
    const started = Date.now()
    const record = {
      place: entry.shorthand,
      placeKind: entry.kind,
      label: label(entry.label),
      width: entry.width,
      height: entry.height,
      theme: entry.theme,
      ok: true
    }
    try {
      await call(meta, { cmd: 'size', w: entry.width, h: entry.height })
      await call(meta, { cmd: 'theme', theme: entry.theme })
      const goto = await call(meta, { cmd: 'goto', place: await resolvePlaceFor(meta, entry.shorthand) })
      if (!goto.ok) throw new Error(goto.error)
      const snapshot = await call(meta, { cmd: 'snapshot' })
      if (!snapshot.ok) throw new Error(snapshot.error)
      record.snapshot = snapshot.data
      record.ms = goto.ms + snapshot.ms
      if (audit) {
        const audited = await call(meta, { cmd: 'audit' })
        if (!audited.ok) throw new Error(audited.error)
        // The audit answers `{ place, viewport, violations }`; the report needs
        // the list, and the place it says is where the cell really was (a
        // reload that lost the place would otherwise be reported under the
        // place it was asked for).
        record.violations = audited.data?.violations ?? audited.data
        record.auditPlace = audited.data?.place ?? null
        record.auditMs = audited.ms
        record.auditOverBudget = audited.ms > BUDGET_MS.audit
      }
      const shot = await call(meta, { cmd: 'shot', path: join(shotsDir, `${record.label}-${entry.width}x${entry.height}-${entry.theme}.png`) })
      if (!shot.ok) throw new Error(shot.error)
      record.shot = `${record.label}-${entry.width}x${entry.height}-${entry.theme}.png`
    } catch (error) {
      record.ok = false
      record.error = error?.message ?? String(error)
      record.ms = Date.now() - started
    }
    record.overBudget = record.ok && record.ms > BUDGET_MS.cell
    record.wallMs = Date.now() - started
    results.push(record)
  }
  return results
}

/**
 * The place a shorthand names, resolved against the seed the session runs.
 * Cached per session: the data does not change while a tour runs, and reading a
 * profile with three hundred papers for each of 126 cells would cost more than
 * the queries.
 */
const placeCache = new Map()
async function resolvePlaceFor(meta, shorthand) {
  if (!placeCache.has(meta.userData)) {
    placeCache.set(meta.userData, await readSeedData(meta.userData))
  }
  return resolvePlace(parsePlace(shorthand), placeCache.get(meta.userData))
}

/** The geometry a baseline knows, as `landmark#index → rect`. */
function geometry(snapshot) {
  const boxes = new Map()
  for (const box of snapshot?.landmarks ?? []) boxes.set(`${box.id}#${box.index}`, box.border)
  return boxes
}

/** Landmarks whose box moved more than half a pixel since the baseline. */
function geometryDeltas(record, baselineRecord) {
  if (!record.snapshot || !baselineRecord?.snapshot) return []
  const before = geometry(baselineRecord.snapshot)
  const after = geometry(record.snapshot)
  const deltas = []
  for (const [key, now] of after) {
    const then = before.get(key)
    if (!then) deltas.push({ landmark: key, change: 'new' })
    else {
      const delta = {
        x: Math.round((now.x - then.x) * 10) / 10,
        y: Math.round((now.y - then.y) * 10) / 10,
        w: Math.round((now.w - then.w) * 10) / 10,
        h: Math.round((now.h - then.h) * 10) / 10
      }
      if (Object.values(delta).some((value) => Math.abs(value) > 0.5)) deltas.push({ landmark: key, ...delta })
    }
  }
  for (const key of before.keys()) if (!after.has(key)) deltas.push({ landmark: key, change: 'gone' })
  return deltas
}

const cellId = (record) => `${record.place}@${record.width}x${record.height}/${record.theme}`

/** The report a baseline run leaves, and the one `--baseline` reads. */
function baselineIndex(report) {
  const cells = new Map()
  for (const record of report?.cells ?? []) cells.set(cellId(record), record)
  return cells
}

async function compareWithBaseline(cells, baselineDir, currentDir) {
  const report = JSON.parse(await readFile(join(baselineDir, 'report.json'), 'utf8'))
  const before = baselineIndex(report)
  const method = await diffMethod()
  const geometryChanges = []
  const screenshotChanges = []
  for (const record of cells) {
    const previous = before.get(cellId(record))
    if (!previous) {
      geometryChanges.push({ cell: cellId(record), landmark: '（基线里没有这一格）', change: 'new' })
      continue
    }
    for (const delta of geometryDeltas(record, previous)) geometryChanges.push({ cell: cellId(record), ...delta })
    if (record.shot && previous.shot) {
      try {
        const diff = await diffScreenshots(
          join(baselineDir, 'shots', previous.shot),
          join(currentDir, 'shots', record.shot)
        )
        if (diff.ratio > 0.005)
          screenshotChanges.push({ cell: cellId(record), shot: record.shot, ratio: diff.ratio, method: diff.method, sizeChanged: diff.sizeChanged })
      } catch (error) {
        screenshotChanges.push({ cell: cellId(record), shot: record.shot, error: error?.message ?? String(error) })
      }
    }
  }
  for (const key of before.keys()) if (!cells.some((record) => cellId(record) === key)) geometryChanges.push({ cell: key, landmark: '（这次没有这一格）', change: 'gone' })
  return { geometryChanges, screenshotChanges, method, baseline: baselineDir }
}

const table = (headers, rows) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')

/** The report's prose half: only what changed, which is the point of a baseline. */
export function tourMarkdown(report) {
  const lines = [
    `# 导览报告`,
    '',
    `- 种子：${report.seed}`,
    `- 网格：${report.widths.join(' × ')} 宽，${report.themes.join(' / ')} 主题`,
    `- 格子：${report.cells.length}（失败 ${report.cells.filter((cell) => !cell.ok).length}）`,
    `- 用时：${report.totalMs}ms，预算 ${report.budgetMs}ms${report.overBudget ? '，**超预算**' : ''}`,
    `- 会话：${report.sessions.join('、')}`,
    `- 截图：${report.out}/shots`,
    `- 截图比较方式：${report.diffMethod === 'pixels' ? 'pngjs + pixelmatch，按像素' : '没有 pngjs/pixelmatch，按文件字节，只区分相同与不同'}`,
    ''
  ]

  const failed = report.cells.filter((cell) => !cell.ok)
  if (failed.length) {
    lines.push('## 失败的格子', '', table(['格', '错误'], failed.map((cell) => [cellId(cell), cell.error])), '')
  }

  if (report.audit) {
    const withViolations = report.cells.filter((cell) => cell.violations?.length)
    lines.push('## 审计违例', '')
    if (!withViolations.length) lines.push('没有违例。', '')
    else {
      // Per place, then one line per problem: the same violation measured the
      // same way in six cells is one problem that happens six times, and a table
      // that repeats it six times is how the report stops being read.
      // Per place as the audit itself named it (`manuscript`, `library`): the
      // cell's label says which manuscript, the place says what kind of page it
      // was, and the reader of the report wants the second one first.
      const places = new Map()
      for (const cell of withViolations) {
        for (const violation of cell.violations) {
          const key = violation.place ?? cell.placeKind ?? cell.place
          const list = places.get(key) ?? []
          list.push({ cell: cellId(cell), ok: true, data: [violation] })
          places.set(key, list)
        }
      }
      for (const [place, entries] of places) {
        const violations = violationsTable(entries)
        lines.push(
          `### ${place}（${violations.length} 处）`,
          '',
          table(
            ['检查', '目标', '格', '实测', '期望'],
            violations.map((violation) => [
              violation.check,
              violation.target,
              violation.cells.join('、'),
              violation.measured,
              violation.expected
            ])
          ),
          ''
        )
      }
    }
  }

  if (report.comparison) {
    const { geometryChanges, screenshotChanges } = report.comparison
    lines.push('## 和基线的差', '')
    lines.push(geometryChanges.length ? table(['格', '地标', 'x', 'y', 'w', 'h'], geometryChanges.map((row) => [row.cell, row.landmark, row.x ?? '', row.y ?? '', row.w ?? '', row.h ?? row.change ?? ''])) : '几何没有变化。', '')
    lines.push('')
    lines.push(
      screenshotChanges.length
        ? table(
            ['格', '截图', '差异', '方式'],
            screenshotChanges.map((row) => [row.cell, row.shot, row.error ?? `${((row.ratio ?? 0) * 100).toFixed(2)}%`, row.method ?? ''])
          )
        : '没有截图超过 0.5%。',
      ''
    )
  }

  const slow = report.cells.filter((cell) => cell.overBudget)
  if (slow.length)
    lines.push('## 超过单格预算的格子', '', table(['格', '用时 ms'], slow.map((cell) => [cellId(cell), cell.ms])), '')
  return lines.join('\n')
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

export async function runTour(flags) {
  const seed = typeof flags.seed === 'string' ? flags.seed : 'tour'
  const audit = flags.audit === true
  const out = resolve(typeof flags.out === 'string' ? flags.out : join(DEFAULT_OUT, stamp()))
  const shotsDir = join(out, 'shots')
  const shards = Math.max(2, Math.min(SHARD_LIMIT, Number(flags.shards) || SHARD_LIMIT))
  const started = Date.now()
  await mkdir(shotsDir, { recursive: true })
  ensureBuild({ quiet: true })

  const metas = []
  try {
    // Two to three sessions, started together: a cold launch each, overlapped.
    const boots = await Promise.all(
      Array.from({ length: shards }, () => startSession({ seed, width: WIDTHS[1], theme: THEMES[0], build: false, budgetMs: BUDGET_MS.start }))
    )
    metas.push(...boots)
    const data = await readSeedData(metas[0].userData)
    const places = await tourPlaces(data)
    const cells = tourCells(places)
    const slices = shardCells(cells, metas.length)
    const results = await Promise.all(
      slices.map((slice, index) => runShard(metas[index], slice, { audit, shotsDir }))
    )
    const flat = results.flat()
    const totalMs = Date.now() - started
    const report = {
      at: new Date().toISOString(),
      seed,
      out,
      sessions: metas.map((meta) => meta.id),
      widths: [...WIDTHS],
      themes: [...THEMES],
      budgetMs: BUDGET_MS.tour,
      totalMs,
      overBudget: totalMs > BUDGET_MS.tour,
      audit,
      diffMethod: await diffMethod(),
      cells: flat
    }
    if (typeof flags.baseline === 'string') {
      report.comparison = await compareWithBaseline(flat, resolve(flags.baseline), out)
      report.diffMethod = report.comparison.method
    }
    await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2))
    await writeFile(join(out, 'report.md'), `${tourMarkdown(report)}\n`)
    return {
      data: {
        out,
        report: join(out, 'report.json'),
        markdown: join(out, 'report.md'),
        cells: flat.length,
        failed: flat.filter((cell) => !cell.ok).length,
        violations: flat.reduce((sum, cell) => sum + (cell.violations?.length ?? 0), 0),
        totalMs,
        budgetMs: BUDGET_MS.tour,
        sessions: report.sessions
      },
      ms: totalMs,
      overBudget: report.overBudget
    }
  } finally {
    if (flags.keep !== true) for (const meta of metas) await stopSession(meta).catch(() => undefined)
  }
}
