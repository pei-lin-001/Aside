/**
 * `--md`: the same answer as JSON, laid out for a person.
 *
 * Only the shapes a session actually produces are rendered (audit violations,
 * snapshots, everything else as key/value); a shape this does not know falls
 * back to a JSON code block, which is honest about not having been designed for
 * yet.
 *
 * An audit prints every violation with its check, target, measured and
 * expected, and identical violations collapse into one line (`violationsTable`).
 * A table of 「2 项」 per page is how a report stops being read.
 */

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

/**
 * Every violation of an audit, with identical ones collapsed into one line.
 *
 * Identity is check + target + measured + expected: the same problem measured the
 * same way twice is one problem, and a table that repeats it is how a report
 * stops being read.
 */
export function violationsTable(entries) {
  const groups = new Map()
  const order = []
  for (const entry of entries) {
    if (!entry || entry.ok === false) continue
    const data = entry.data
    const violations = Array.isArray(data) ? data.filter((item) => item && typeof item.check === 'string') : []
    for (const violation of violations) {
      const key = JSON.stringify([violation.check, violation.target, violation.measured, violation.expected])
      let group = groups.get(key)
      if (!group) {
        group = {
          check: violation.check,
          place: violation.place,
          target: violation.target,
          measured: violation.measured,
          expected: violation.expected,
          cells: []
        }
        groups.set(key, group)
        order.push(key)
      }
      const cell = entry.cell ?? '—'
      if (!group.cells.includes(cell)) group.cells.push(cell)
    }
  }
  return order.map((key) => groups.get(key))
}

/**
 * An audit: every violation with its check, target, measured and expected. The
 * answer is about one page, so there is no 格 column — a column of `—` reads as
 * 「measured nowhere」.
 */
export function auditMarkdown(entries) {
  const violations = violationsTable(entries)
  if (!violations.length) return '没有违例。'
  return table(
    ['检查', '地方', '目标', '实测', '期望'],
    violations.map((violation) => [
      violation.check,
      violation.place,
      violation.target,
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

/**
 * The line every `--md` answer starts with: what the numbers below are made of.
 *
 * A reading that does not say it came from a hidden window or from a synthesized
 * `eval` is how a substitute passed for the app (docs/plan/debug-reform.md,
 * principle 1). It sits above the table, not inside it: a markdown table with a
 * sentence between its header and its rows renders as a broken table.
 */
export function provenanceLine(via) {
  if (!via) return null
  const offline = via.offline === null || via.offline === undefined ? '未知' : via.offline ? '是' : '否'
  return `出处：输入 ${via.input} · 窗口 ${via.window} · 构建 ${via.build} · 离线 ${offline}`
}

/** The markdown for one command, under its provenance line. */
export function renderMarkdown({ command, via, data }) {
  const line = provenanceLine(via)
  const body = renderBody(command, data)
  return line ? `${line}\n\n${body}` : body
}

function renderBody(command, data) {
  if (command === 'audit' || (Array.isArray(data) && data.some((item) => item && typeof item.check === 'string')))
    return auditMarkdown([{ cell: '—', ok: true, data }])
  if (command === 'usage' && data?.totals) return usageMarkdown(data)
  if (command === 'snapshot' && data?.landmarks) return snapshotMarkdown(data)
  if (command === 'events' && Array.isArray(data))
    return data.length ? table(['t', 'kind', '内容'], data.map(eventRow)) : '没有事件。'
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
