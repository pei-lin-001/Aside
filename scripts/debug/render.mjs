/**
 * `--md`: the same answer as JSON, laid out for a person.
 *
 * Only the shapes a session actually produces are rendered (matrix cells,
 * audit violations, snapshots, everything else as key/value); a shape this does
 * not know falls back to a JSON code block, which is honest about not having
 * been designed for yet.
 *
 * Two of the shapes exist because the JSON was there and useless:
 *
 * - a goto/snapshot matrix prints one landmark geometry table, a row per
 *   `landmark[index]` and a column per cell, instead of a line per cell saying
 *   「741 项」. `—` in a cell means the place has no such landmark at that width,
 *   which is a finding rather than missing data.
 * - an audit, single or matrix, prints every violation with its check, target,
 *   measured and expected, and identical violations across cells share one line
 *   that lists the cells (`violationsTable`). A table of 「2 项」 per cell is how
 *   a report stops being read.
 */
import { failedCells, geometryTable, violationsTable } from './matrix.mjs'

const cell = (value) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(1)
  if (typeof value === 'string') return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  if (Array.isArray(value)) return value.map(cell).join(', ')
  return JSON.stringify(value)
}

function table(headers, rows) {
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`]
  for (const row of rows) lines.push(`| ${row.map(cell).join(' | ')} |`)
  return lines.join('\n')
}

const verdict = (entry) =>
  entry.ok === false ? `失败：${entry.error}` : entry.overBudget ? '超预算' : '好'

/** The header of a geometry row: the landmark, then what each cell's number is. */
function axisHeader(axes) {
  return axes.length === 1 ? axes[0] : axes.join(' / ')
}

/**
 * The geometry of a goto/snapshot matrix: one row per landmark (and index), one
 * column per cell, plus the failed cells and the restored session if there was
 * one. Falls back to the summary table when no cell carries a snapshot (a
 * matrix of `shot` or `eval` has no geometry to show).
 */
function matrixMarkdown(data) {
  const cells = data.cells ?? []
  const geometry = geometryTable(cells)
  const lines = []
  if (geometry) lines.push(geometryMarkdown(geometry))
  else {
    lines.push(
      table(
        ['格', '状态', '用时 ms', '摘要'],
        cells.map((entry) => [entry.cell, verdict(entry), entry.ms, entry.ok === false ? '' : summarize(entry.data)])
      )
    )
  }
  const failed = failedCells(cells)
  if (failed.length) {
    lines.push('', '### 失败的格子', '', table(['格', '错误'], failed.map((entry) => [entry.cell, entry.error])))
  }
  if (data.restored) {
    lines.push(
      '',
      `矩阵跑完已把会话放回 ${data.restored.width}x${data.restored.height} ${data.restored.theme}（原来的大小与主题）。`
    )
  }
  return lines.join('\n')
}

/** One table: 地标 × 格. The axis of each row is in its own header line. */
export function geometryMarkdown(geometry) {
  const headers = ['地标', ...geometry.columns]
  const rows = geometry.rows.map((row) => [`${row.landmark}（${axisHeader(row.axes)}）`, ...row.values])
  return table(headers, rows)
}

/**
 * An audit, single or matrix: every violation, with cells grouped when the same
 * violation was measured identically in several of them.
 *
 * A single audit has no cells to name, so its table has no 格 column at all — a
 * column of `—` reads as 「measured nowhere」, and the answer to a single audit is
 * about one page.
 */
export function auditMarkdown(entries) {
  const violations = violationsTable(entries)
  if (!violations.length) return '没有违例。'
  const matrix = entries.length > 1 || entries.some((entry) => entry.cell && entry.cell !== '—')
  const headers = ['检查', '地方', '目标', ...(matrix ? ['格'] : []), '实测', '期望']
  return table(
    headers,
    violations.map((violation) => [
      violation.check,
      violation.place,
      violation.target,
      ...(matrix ? [violation.cells.join('、')] : []),
      violation.measured,
      violation.expected
    ])
  )
}

/** A single snapshot as two tables: what the window is, and where its landmarks are. */
function snapshotMarkdown(snapshot) {
  const head = table(
    ['项', '值'],
    [
      ['地方', snapshot.place],
      ['对话', snapshot.session ? `${snapshot.session.rootLabel} [${snapshot.session.id}]` : '（无）'],
      ['右栏', snapshot.rightPane?.open ? `${snapshot.rightPane.layer} ${snapshot.rightPane.label ?? ''}` : '关闭'],
      ['左栏选中', snapshot.railSelected ?? []],
      ['浮层', snapshot.overlays ?? []],
      ['视口', `${snapshot.viewport?.w}x${snapshot.viewport?.h} ${snapshot.viewport?.theme}`],
      ['焦点', snapshot.focus ?? ''],
      ['错误', snapshot.errors?.length ?? 0]
    ]
  )
  const landmarks = table(
    ['地标', 'i', 'x', 'y', 'w', 'h', '名称'],
    (snapshot.landmarks ?? []).map((box) => [
      box.id,
      box.index,
      box.border.x,
      box.border.y,
      box.border.w,
      box.border.h,
      box.name ?? ''
    ])
  )
  return `${head}\n\n${landmarks}`
}

/**
 * `dbg usage`: what the tool was asked to do, how it went, and what people said
 * about it.
 *
 * Four tables rather than one, because the questions are different: a command's
 * p95 is about the tool, a worker's failure count is about the situation that
 * worker was in, and a note is the only place 「不顺手」 is written down at all.
 * Empty sections say 「还没有」 instead of printing zero rows, so a quiet week and
 * a broken reader do not look the same.
 */
export function usageMarkdown(data) {
  const totals = data?.totals ?? { calls: 0, failed: 0, overBudget: 0, notes: 0 }
  const lines = []
  if (data?.since || data?.who) {
    const scope = [
      data.since ? `${data.since} 之后` : '',
      data.who ? `只有 ${data.who}` : ''
    ].filter(Boolean)
    lines.push(`范围：${scope.join(' · ')}`, '')
  }
  lines.push(
    `${totals.calls} 次调用，失败 ${totals.failed} 次，超预算 ${totals.overBudget} 次；备注 ${totals.notes} 条。`,
    ''
  )
  if (!totals.calls) lines.push('还没有调用记录。')
  else
    lines.push(
      table(
        ['命令', '次数', '失败', '超预算', 'p50 ms', 'p95 ms'],
        (data.byCmd ?? []).map((row) => [row.cmd, row.count, row.failed, row.overBudget, row.p50, row.p95])
      )
    )
  if (data?.byWho?.length)
    lines.push(
      '',
      '### 按人',
      '',
      table(['谁', '次数', '失败'], data.byWho.map((row) => [row.who, row.count, row.failed]))
    )
  lines.push('', `### 失败（最近 ${data?.failures?.length ?? 0} 条）`, '')
  lines.push(
    data?.failures?.length
      ? table(
          ['ts', '谁', '命令', '参数', '错误'],
          data.failures.map((row) => [row.ts, row.who, row.cmd, row.args.join(' '), row.error ?? ''])
        )
      : '没有失败。'
  )
  for (const group of data?.notes ?? []) {
    lines.push('', `### 备注 · ${group.kind}（${group.count}）`, '')
    lines.push(
      group.items.length
        ? table(
            ['ts', '谁', '备注', '命令'],
            group.items.map((item) => [item.ts, item.who, item.note, item.cmd ?? ''])
          )
        : '没有。'
    )
  }
  return lines.join('\n')
}

/** One line about a cell's data, for a table a person can scan. */
function summarize(data) {
  if (!data) return ''
  if (Array.isArray(data)) {
    const violations = data.filter((entry) => entry && entry.check)
    if (violations.length)
      return `${violations.length} 处违例：${[...new Set(violations.map((violation) => violation.check))].join('、')}`
    return `${data.length} 项`
  }
  if (data.place && data.place.kind) return data.place.kind
  if (data.viewport && data.place) return `${data.place} ${data.viewport.w}x${data.viewport.h} ${data.viewport.theme}`
  if (typeof data.path === 'string') return data.path
  if (typeof data === 'object') return Object.keys(data).slice(0, 4).join('、')
  return String(data)
}

/**
 * The markdown for one command.
 *
 * `auditEntries` is what the CLI knows and the data does not: a matrix's cells
 * are in the data, but a single audit's violations are the data itself, and the
 * grouping needs the cell they came from either way.
 */
export function renderMarkdown({ command, data, auditEntries = null }) {
  if (command === 'audit' || (Array.isArray(data) && data.some((item) => item && typeof item.check === 'string'))) {
    const entries = auditEntries ?? [{ cell: '—', ok: true, data }]
    return auditMarkdown(entries)
  }
  if (command === 'usage' && data?.totals) return usageMarkdown(data)
  if (data && Array.isArray(data.cells)) return matrixMarkdown(data)
  if (command === 'snapshot' && data?.landmarks) return snapshotMarkdown(data)
  if (command === 'events' && Array.isArray(data))
    return data.length ? table(['t', 'kind', '内容'], data.map(eventRow)) : '没有事件。'
  if (command === 'repeat' && Array.isArray(data?.results))
    return table(
      ['第几次', '结果', '用时 ms', '第一个错误', '现场'],
      data.results.map((run) => [
        run.run,
        run.ok ? '过' : '失败',
        run.ms,
        run.firstError ?? '',
        (run.bundles ?? []).join(' ')
      ])
    )
  if (data !== null && typeof data === 'object' && !Array.isArray(data))
    return table(['项', '值'], Object.entries(data).map(([key, value]) => [key, value]))
  // A list of flat records (`ls`): the union of their keys is the columns.
  if (Array.isArray(data) && data.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
    if (!data.length) return '（空）'
    const columns = [...new Set(data.flatMap((row) => Object.keys(row)))]
    return table(columns, data.map((row) => columns.map((column) => row[column])))
  }
  return ['```json', JSON.stringify(data, null, 2), '```'].join('\n')
}

function eventRow(event) {
  const { t, kind, ...rest } = event
  const detail =
    kind === 'ipc'
      ? `${rest.channel} ${rest.ms}ms ${rest.ok ? 'ok' : '失败'}`
      : kind === 'action'
        ? rest.name
        : kind === 'error'
          ? `${rest.source}: ${rest.message}`
          : kind === 'longtask'
            ? `${rest.ms}ms`
            : kind === 'settle'
              ? `${rest.result?.waitedMs}ms ${rest.result?.ok ? '停稳' : '未停稳'}`
              : JSON.stringify(rest)
  return [new Date(t).toISOString().slice(11, 23), kind, detail]
}
