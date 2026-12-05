/**
 * `pnpm dbg run <file|->`: a whole debug session in one process.
 *
 * Why it exists: in a worker's sandbox a session is collected when the command
 * that started it ends, so every round of debugging became one bash line holding
 * `start … stop` — 86 starts and 70 stops in the first round. The steps were
 * already there; what was missing was the envelope. A script is those steps, run
 * in order against one session, and the session is stopped whatever happens.
 *
 * A step is exactly what a person would type after `pnpm dbg`, as an array:
 *
 *   ["goto", "manuscript:HSISR-方法"]      one command, its own flags allowed
 *   ["act", "click:we-image"]
 *   ["doc", "--compact"]
 *   {"eval": "navigator.clipboard.readText()"}   eval, and the Promise is awaited
 *   {"evalFile": "/tmp/probe.js"}         the same, read from a file
 *
 * The lifecycle commands (`start`, `stop`, `ls`, `run`, `note`, `usage`) are
 * refused inside a script: a script *is* the session, and a nested one would have
 * two owners for one stop.
 *
 * Parsing and the "first failure ends the run" rule are pure and live here, so
 * `tests/dbgRun.test.mjs` can pin them without starting an app. The executor is
 * the CLI's, and a step's own result is whatever the command answered.
 */

import { parseNeed } from './args.mjs'

/** The commands a step may name: everything that acts on one standing session. */
export const STEP_COMMANDS = [
  'goto',
  'snapshot',
  'audit',
  'act',
  'shot',
  'eval',
  'size',
  'theme',
  'reload',
  'events',
  'doc',
  'geom'
]

/**
 * A step's own label for the log and for the results array: the command, and the
 * arguments as typed — except an inline eval, whose source is the argument.
 */
export function describeStep(step) {
  if (step.kind === 'eval') return { cmd: 'eval', args: [step.js] }
  if (step.kind === 'evalFile') return { cmd: 'eval', args: [`--file ${step.path}`] }
  return { cmd: step.cmd, args: step.args }
}

/**
 * One entry of the script → one step, or an error naming the entry's position.
 *
 * `index` is 0-based and only used in the message; a script is read by a person
 * scanning the array, and "第 3 步" is how they will find it.
 */
function parseStep(entry, index) {
  const at = `第 ${index + 1} 步`
  if (Array.isArray(entry)) {
    const [cmd, ...rest] = entry
    if (typeof cmd !== 'string' || !cmd) throw new Error(`${at}：步骤的第一项要是命令名`)
    const args = rest.map((item) => (typeof item === 'string' ? item : String(item)))
    if (!STEP_COMMANDS.includes(cmd)) {
      const why = ['start', 'stop', 'ls', 'run'].includes(cmd)
        ? '会话的开始和结束由 run 自己负责'
        : ['note', 'usage'].includes(cmd)
          ? '这一步不是对一个会话做功，脚本里放不了'
          : '不是认识的命令'
      throw new Error(`${at}：${why}，可用的是：${STEP_COMMANDS.join('、')}`)
    }
    return { kind: 'command', cmd, args }
  }
  if (entry && typeof entry === 'object') {
    // `need` is the eval's own state assertion (`--need` on the command line):
    // a step that reads a panel has to say the panel is there first.
    const need = 'need' in entry ? parseNeed(entry.need) : []
    const withNeed = need.length ? { need } : {}
    if (typeof entry.eval === 'string' && entry.eval.trim())
      return { kind: 'eval', js: entry.eval, ...withNeed }
    if (typeof entry.evalFile === 'string' && entry.evalFile.trim())
      return { kind: 'evalFile', path: entry.evalFile.trim(), ...withNeed }
    const keys = Object.keys(entry)
    if (keys.length) {
      throw new Error(
        `${at}：对象步骤只能是 {"eval": "<js>"} 或 {"evalFile": "<路径>"}，可以带 "need": ["<选择器>"]，收到 ${keys.join('、')}`
      )
    }
  }
  throw new Error(`${at}：步骤要是参数数组或 {"eval"/"evalFile"}，收到 ${JSON.stringify(entry)}`)
}

/** The script's text → its steps, in order. Empty is an empty run, not an error. */
export function parseRunSteps(text) {
  let parsed
  try {
    parsed = JSON.parse(String(text ?? ''))
  } catch (error) {
    throw new Error(`脚本不是 JSON：${error.message}`)
  }
  if (!Array.isArray(parsed)) throw new Error('脚本要是步骤的数组，例如 [["goto","manuscript:开题报告"]]')
  return parsed.map(parseStep)
}

/**
 * Run the steps until one fails, answering what each one answered.
 *
 * `execute` is the CLI's own runner: it resolves one step to a command, sends it
 * and returns `{ ok, data, error, ms }` (it may also throw, which is a failure of
 * that step and not of the run). The reply keeps every step's outcome, because
 * after a failure the steps before it are the evidence of how far the session got
 * — and `stoppedAt` names the one that ended it.
 */
export async function runSteps(steps, execute, { onStep } = {}) {
  const results = []
  for (const step of steps) {
    const started = Date.now()
    let result
    try {
      result = await execute(step)
    } catch (error) {
      result = { ok: false, error: error?.message ?? String(error) }
    }
    const measured = { ...result, ms: Number.isFinite(result?.ms) ? result.ms : Date.now() - started }
    const entry = { step: describeStep(step), ok: measured.ok !== false, ...measured }
    results.push(entry)
    if (onStep) onStep(entry)
    if (entry.ok === false) return { ok: false, stoppedAt: results.length - 1, results }
  }
  return { ok: true, stoppedAt: null, results }
}
