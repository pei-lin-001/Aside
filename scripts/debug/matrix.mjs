/**
 * What a matrix is, as data: the cells to visit, the commands each cell runs,
 * and how several cells' answers become one table.
 *
 * Pure on purpose (no socket, no Electron, no filesystem): the order of a
 * matrix, the geometry table `--md` prints for it, and how identical violations
 * across cells collapse into one line are the things a person reads and a unit
 * test can pin. `cli.mjs` only sends the commands and prints the result.
 *
 * The shape a cell has, and `runMatrix` produces:
 *
 *   { cell, width, height, theme, viewport: { w, h, theme }, ok, error?, data, ms, overBudget }
 */

// ---------------------------------------------------------------------------
// Cells and plans
// ---------------------------------------------------------------------------

/**
 * One cell's commands: a resize, the theme, then the commands that do the work.
 *
 * `remembered` is the place the session last went to. A cell without a `goto` of
 * its own walks that place again *inside* the cell — the reload a theme change
 * costs lands in a plain conversation (§四 rule 7), so without this the second
 * and later cells of a `snapshot`/`audit` matrix would measure a conversation
 * instead of the place the matrix is about.
 */
export function planCell(entry, commands, remembered = null) {
  const plan = [
    { cmd: 'size', w: entry.width, h: entry.height },
    { cmd: 'theme', theme: entry.theme }
  ]
  const hasGoto = commands.some((command) => command.cmd === 'goto')
  if (!hasGoto && remembered) {
    plan.push({
      cmd: 'goto',
      place: remembered.place,
      ...(remembered.state ? { state: remembered.state } : {})
    })
  }
  plan.push(...commands)
  return plan
}

/**
 * The size and theme a cell was really measured at.
 *
 * The bridge's own answers carry it (`snapshot().viewport`, audit's `viewport`),
 * so a cell says what its numbers belong to. Falling back to what the cell was
 * asked for keeps a cell that failed before measuring anything honest: its own
 * plan set the size and the theme before the failing command ran.
 */
export function viewportOfReplies(replies, entry) {
  for (const { command, reply } of [...replies].reverse()) {
    if (!reply?.ok) continue
    if (command.cmd === 'snapshot' && reply.data?.viewport) return reply.data.viewport
    if (command.cmd === 'audit' && reply.data?.viewport) return reply.data.viewport
  }
  return { w: entry.width, h: entry.height, theme: entry.theme }
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

/**
 * The landmarks a matrix's geometry table shows, and which of `x`, `y`, `w` it
 * asks for.
 *
 * `x / w` answers 「does the column start here and is it this wide」, which is the
 * question a width change asks. The two floating controls also get `y`: a note
 * button or a toolbar that moved down by 8px is exactly the regression a
 * screenshot at one width shows and nothing else does.
 */
export const GEOMETRY_ROWS = [
  { id: 'sheet', axes: ['x', 'w'] },
  { id: 'page-head', axes: ['x', 'w'] },
  { id: 'page-title', axes: ['x', 'w'] },
  { id: 'text-col', axes: ['x', 'w'] },
  { id: 'sheet-text', axes: ['x', 'w'] },
  { id: 'toolbar', axes: ['x', 'y', 'w'] },
  { id: 'composer', axes: ['x', 'w'] },
  { id: 'rail', axes: ['x', 'w'] },
  { id: 'right-pane', axes: ['x', 'w'] },
  { id: 'jump-rail', axes: ['x', 'w'] },
  { id: 'note-button', axes: ['x', 'y'] }
]

/** `landmark[index]`, the row's key in a geometry table. */
export const landmarkKey = (id, index = 0) => (index > 0 ? `${id}[${index}]` : id)

/** One snapshot's border boxes, as `landmarkKey → rect`. */
export function geometryOf(snapshot) {
  const boxes = new Map()
  for (const box of snapshot?.landmarks ?? []) boxes.set(landmarkKey(box.id, box.index ?? 0), box.border ?? box)
  return boxes
}

/** `12 / 840` for one row's axes; a missing box is `—`. */
function cellGeometry(rect, axes) {
  if (!rect) return '—'
  return axes.map((axis) => Math.round(rect[axis] ?? 0)).join(' / ')
}

/**
 * Row order: the order `GEOMETRY_ROWS` declares — the paper and its columns
 * first, the rail and the floating controls after — then `rail`, `rail[1]`,
 * `rail[10]` with the index read as a number, then anything the list did not
 * name, alphabetically.
 *
 * The declaration order is part of the report: a table sorted by name puts
 * `note-button` above `sheet`, which reads as noise. A landmark nobody listed is
 * still shown, last, because dropping it would hide half a snapshot.
 */
function rowOrder(a, b) {
  const parse = (text) => {
    const match = /^(.*?)(?:\[(\d+)\])?$/.exec(text)
    return { id: match?.[1] ?? text, index: Number(match?.[2] ?? 0) }
  }
  const rank = new Map(GEOMETRY_ROWS.map((spec, index) => [spec.id, index]))
  const left = parse(a)
  const right = parse(b)
  const leftRank = rank.get(left.id) ?? Number.MAX_SAFE_INTEGER
  const rightRank = rank.get(right.id) ?? Number.MAX_SAFE_INTEGER
  if (leftRank !== rightRank) return leftRank - rightRank
  if (left.id !== right.id) return left.id.localeCompare(right.id)
  return left.index - right.index
}

/**
 * One landmark geometry table for a goto/snapshot matrix: a row per
 * `landmark[index]`, a column per cell, `x / w` in each (and `y` for the toolbar
 * and the note button). A cell where the row is missing says `—`, which is
 * itself a finding: the place has no such landmark at that width.
 *
 * Returns null when no cell carries a snapshot, so the caller can fall back to
 * the summary table instead of printing an empty grid.
 */
export function geometryTable(cells) {
  const snapshots = cells.map((entry) => snapshotOf(entry))
  if (!snapshots.some(Boolean)) return null
  const present = new Set()
  for (const snapshot of snapshots) for (const key of geometryOf(snapshot).keys()) present.add(key)
  const rows = []
  const axesOf = new Map(GEOMETRY_ROWS.map((spec) => [spec.id, spec.axes]))
  for (const key of [...present].filter((name) => axesOf.has(name)).sort(rowOrder)) {
    const axes = axesOf.get(key)
    rows.push({
      landmark: key,
      axes,
      values: snapshots.map((snapshot) => cellGeometry(snapshot ? geometryOf(snapshot).get(key) : null, axes))
    })
  }
  // A landmark the list above has no row for (a place's own, a second sheet) is
  // still shown: a matrix that silently dropped half a snapshot would look
  // complete.
  for (const key of [...present].filter((name) => !axesOf.has(name)).sort(rowOrder)) {
    rows.push({
      landmark: key,
      axes: ['x', 'w'],
      values: snapshots.map((snapshot) => cellGeometry(snapshot ? geometryOf(snapshot).get(key) : null, ['x', 'w']))
    })
  }
  return { columns: cells.map((entry) => entry.cell), rows }
}

/** The snapshot a cell's answer carries, whichever shape the command had. */
export function snapshotOf(entry) {
  if (!entry || entry.ok === false) return null
  const data = entry.data
  const candidates = Array.isArray(data) ? data : [data]
  for (const candidate of candidates) {
    if (candidate && Array.isArray(candidate.landmarks) && candidate.place) return candidate
  }
  return null
}

/** The violations a cell's answer carries, wherever the command put them. */
export function violationsOf(entry) {
  if (!entry || entry.ok === false) return []
  const data = entry.data
  if (Array.isArray(data)) return data.filter((item) => item && typeof item.check === 'string')
  if (data && Array.isArray(data.violations)) return data.violations
  return []
}

/**
 * Every violation of an audit, single or matrix, with identical ones across
 * cells collapsed into one line that lists the cells.
 *
 * Identity is check + target + measured + expected: the same problem measured
 * the same way at three widths is one problem that happens three times, and a
 * table that repeats it three times is how a report stops being read.
 */
export function violationsTable(entries) {
  const groups = new Map()
  const order = []
  for (const entry of entries) {
    const cells = entry.cells ?? [entry.cell ?? '—']
    for (const violation of violationsOf(entry)) {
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
      for (const cell of cells) if (!group.cells.includes(cell)) group.cells.push(cell)
    }
  }
  return order.map((key) => groups.get(key))
}

/** The failures a matrix's cells reported. */
export function failedCells(cells) {
  return (cells ?? []).filter((entry) => entry.ok === false)
}

/** The matrix reply the CLI prints: `{ cells }`, with the cells' time as its own. */
export function matrixReply(cells) {
  return {
    ok: true,
    data: { cells },
    ms: cells.reduce((sum, entry) => sum + (entry.ms ?? 0), 0),
    overBudget: cells.some((entry) => entry.overBudget)
  }
}
