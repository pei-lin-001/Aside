/**
 * The ratchet that keeps fixed waits out of the e2e files
 * (docs/plan/debug-harness.md §C: 「e2e 里没有固定毫秒等待（单测守着）」).
 *
 * Three hundred and thirteen `waitForTimeout` calls are how this plan started:
 * a wait that is too short fails at random, one that is too long is a minute
 * nobody gets back, and both hide the state the test actually means. The
 * replacement is the bridge's `settle()` — the page's own condition, not a
 * guess about how long it takes.
 *
 * Getting to zero in one commit is not realistic, so this is a ratchet, not a
 * wall: every file's current count is in `e2eWaits.baseline.json`, and
 *
 * - a file may go down (and the baseline should then be lowered to match: the
 *   test says so with the number to paste),
 * - a file that goes up fails the test,
 * - a new file may have none at all,
 * - a line marked `// settle-self-proof` is exempt: it is a real wait for time
 *   itself (see e2e/debug-bridge.e2e.mjs), not a substitute for the page telling
 *   us it is ready.
 * - a line marked `// time-is-the-subject: <reason>` is exempt too, when the
 *   elapsed time is what the test is about (a mid-animation frame, "nothing
 *   happens within the debounce window"). The reason is required: a bare marker
 *   still counts.
 *
 * What counts is deliberately narrow: `waitForTimeout(` (Playwright's fixed
 * wait) and a promise that only sleeps (`new Promise(... setTimeout(...))`,
 * whatever the parameter is called). A `setTimeout` that does something else — a
 * fake server's answer delay, a busy loop's scheduler — is not a fixed wait, and
 * counting it would make the guard something people work around instead of use.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'

export const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
export const E2E_DIR = join(ROOT, 'e2e')
export const BASELINE = join(ROOT, 'tests', 'e2eWaits.baseline.json')

/** Every `e2e/**\/*.mjs`: the scenarios, the harness, the shots and the fixtures. */
export function e2eFiles(dir = E2E_DIR) {
  const files = []
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(mjs|js)$/.test(entry.name)) files.push(path)
    }
  }
  walk(dir)
  return files.sort()
}

/** A promise whose only job is to wait: `new Promise(r => setTimeout(r, ms))`. */
const SLEEP =
  /new\s+Promise\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*(?:\{\s*)?(?:window\.)?setTimeout\s*\(\s*\1\s*,/

/** The fixed waits on one line, ignoring comments and the exempt marker. */
export function waitsInLine(line) {
  const code = String(line)
  if (code.includes('// settle-self-proof')) return 0
  if (/\/\/ time-is-the-subject: \S/.test(code)) return 0
  // A commented-out wait is not a wait.
  if (/^\s*(\/\/|\*|\/\*)/.test(code)) return 0
  let count = 0
  if (code.includes('waitForTimeout(')) count += 1
  if (SLEEP.test(code)) count += 1
  return count
}

/** `{ 'e2e/x.mjs': n }` for the files that have any. */
export function countWaits(files, read = (file, root) => readFileSync(file, 'utf8'), root = ROOT) {
  const counts = {}
  for (const file of files) {
    let total = 0
    for (const line of String(read(file, root)).split('\n')) total += waitsInLine(line)
    if (total) counts[relative(root, file).split('\\').join('/')] = total
  }
  return counts
}

/**
 * The comparison, as data: what is new, what grew, what shrank, what the total
 * is. Kept out of the test body so the message and the exit are one decision.
 */
export function compare(current, baseline) {
  const grown = []
  const added = []
  for (const [file, count] of Object.entries(current)) {
    const was = baseline[file] ?? 0
    if (was === 0) added.push({ file, count })
    else if (count > was) grown.push({ file, count, was })
  }
  const shrank = []
  for (const [file, was] of Object.entries(baseline)) {
    const count = current[file] ?? 0
    if (count < was) shrank.push({ file, count, was })
  }
  const total = Object.values(current).reduce((sum, value) => sum + value, 0)
  const baselineTotal = Object.values(baseline).reduce((sum, value) => sum + value, 0)
  return {
    grown,
    added,
    shrank,
    total,
    baselineTotal,
    ok: grown.length === 0 && added.length === 0
  }
}

const lines = (rows, shape) => rows.map((row) => `  ${shape(row)}`).join('\n')

/** The baseline as the file writes it: sorted, one file per line, no trailing noise. */
export function baselineText(counts) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
  return `${JSON.stringify(sorted, null, 2)}\n`
}

test('e2e 里没有新增的固定等待（棘轮）', () => {
  const current = countWaits(e2eFiles())
  // Generating the baseline is a deliberate, explicit act: a baseline that wrote
  // itself on every run would ratchet nothing at all.
  if (process.env.ASIDE_WAITS_BASELINE_WRITE === '1') {
    writeFileSync(BASELINE, baselineText(current))
    console.log(`已写入基线：${BASELINE}\n${baselineText(current)}`)
    return
  }
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'))
  const result = compare(current, baseline)
  const report = [
    `固定等待：${result.total} 处（基线 ${result.baselineTotal}），${Object.keys(current).length} 个文件`,
    ...(result.added.length ? [`新增文件里的等待：\n${lines(result.added, (row) => `${row.file}: ${row.count}`)}`] : []),
    ...(result.grown.length
      ? [`超过基线的文件：\n${lines(result.grown, (row) => `${row.file}: ${row.count}（基线 ${row.was}）`)}`]
      : []),
    ...(result.shrank.length
      ? [
          `比基线少的文件（请把 e2eWaits.baseline.json 里的数字改成现在的）：\n${lines(
            result.shrank,
            (row) => `${row.file}: ${row.was} → ${row.count}`
          )}`
        ]
      : [])
  ].join('\n')
  assert.ok(result.ok, `\n${report}\n用桥的 settle() 等页面的状态，或者把这一行标上 // settle-self-proof 说明为什么真的在等时间。`)
  // A report on success too: the totals are the point of a ratchet, and a number
  // nobody sees is not a number anybody lowers.
  console.log(report)
})

/**
 * The guard's own definition, on files that exist only for this test: which
 * lines count, which do not, and what happens when a file grows or appears.
 *
 * A ratchet nobody has seen bite is a ratchet that might not be attached.
 */
test('棘轮能咬：新增、变大、豁免行、注释行', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aside-waits-'))
  const write = (name, text) => {
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }
  try {
    const steady = write('steady.mjs', 'await page.waitForTimeout(200)\n')
    const grown = write('grown.mjs', 'await page.waitForTimeout(200)\nawait page.waitForTimeout(900)\n')
    const exempt = write('exempt.mjs', 'await new Promise((resolve) => setTimeout(resolve, 1000)) // settle-self-proof\n')
    const commented = write('commented.mjs', '// await page.waitForTimeout(200)\n')
    const sleeps = write(
      'sleeps.mjs',
      [
        'await new Promise((resolve) => setTimeout(resolve, 100))',
        'await new Promise(r => setTimeout(r, 100))',
        'await new Promise((done) => setTimeout(done, 420))',
        // Not a sleep: a fake server's answer delay is not a fixed wait for the
        // page, and counting it would make people work around the guard.
        'if (query.includes("slow")) return setTimeout(answer, slowMs)'
      ].join('\n')
    )
    // The names the guard uses are relative to the repo; these files live in a
    // temp folder, so the test reads the tail of each key instead.
    const counts = countWaits([steady, grown, exempt, commented, sleeps], undefined, dir)
    assert.deepEqual(counts, { 'steady.mjs': 1, 'grown.mjs': 2, 'sleeps.mjs': 3 })

    const verdict = compare(counts, { 'grown.mjs': 1, 'steady.mjs': 1 })
    assert.equal(verdict.ok, false, '变大和新增都要失败')
    assert.deepEqual(verdict.added, [{ file: 'sleeps.mjs', count: 3 }], '基线里没有的文件算新增')
    assert.deepEqual(verdict.grown, [{ file: 'grown.mjs', count: 2, was: 1 }])

    // Lowering the baseline is allowed, and is the direction a ratchet turns.
    const lowered = compare({ 'grown.mjs': 2 }, { 'grown.mjs': 3 })
    assert.equal(lowered.ok, true)
    assert.deepEqual(lowered.shrank, [{ file: 'grown.mjs', count: 2, was: 3 }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
