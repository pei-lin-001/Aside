/**
 * `pnpm dbg`: a standing debug session for the app, plus the checks that used to
 * cost a cold start each.
 *
 *   pnpm dbg start [--seed tour] [--w 1280] [--theme light]
 *   pnpm dbg ls | stop [--id <id>]
 *   pnpm dbg goto <place> [--state …] [--snapshot] [--widths …] [--themes …]
 *   pnpm dbg snapshot | audit [--checks …]
 *   pnpm dbg act hover:<landmark>[i] | click:<landmark>[i] | select:… | drag:…:dx,dy | key:<keys>
 *   pnpm dbg shot <path>
 *   pnpm dbg eval <js>
 *   pnpm dbg size <w>x<h>
 *   pnpm dbg theme light|dark
 *   pnpm dbg reload | restart
 *   pnpm dbg events [--since <ms>]
 *   pnpm dbg tour [--audit] [--baseline <dir>] [--out <dir>]
 *   pnpm dbg repeat <e2e 文件> -n N
 *   pnpm dbg note <一句话> [--kind clumsy|wrong|missing] [--cmd <子命令>]
 *   pnpm dbg usage [--since <ISO 或 2h/1d>] [--who <名字>] [--md]
 *
 * Every call leaves one line in `.test-runs/dbg-calls.jsonl` — who, what, how
 * long, whether it failed or ran over budget — and `note` adds the sentence the
 * numbers cannot carry. `usage` reads them back, because a tool that is asked to
 * judge itself has to keep books (docs/testing.md §1.7).
 *
 * Every command prints JSON; `--md` prints the same answer as a table. The
 * command's own `ms` is in the reply, and `overBudget` marks the ones whose
 * budget in `src/shared/debug.ts` was exceeded — those exit non-zero, because a
 * check that is too slow gets skipped and a skipped check is no check.
 *
 * The shapes `--md` prints live in `render.mjs`; the cells of a matrix and what
 * they answer live in `matrix.mjs`; both are pure, so a unit test can pin the
 * report a person reads without starting an app.
 */
import { resolve } from 'node:path'
import { BUDGET_MS } from '../../src/shared/debug.ts'
import {
  cellKey,
  matrixCells,
  parseAct,
  parseArgs,
  parsePlace,
  parseSize,
  parseThemes,
  parseUiState,
  parseWidths
} from './args.mjs'
import { call } from './client.mjs'
import { matrixReply, planCell, viewportOfReplies } from './matrix.mjs'
import { readSeedData, resolvePlace } from './places.mjs'
import { renderMarkdown } from './render.mjs'
import { ensureBuild, liveSessions, resolveSession, startSession, stopSession } from './session.mjs'
import { runRepeat } from './repeat.mjs'
import { runTour } from './tour.mjs'
import { NOTE_KINDS, callerName, logCall, logNote, parseSince, readCalls, summarize } from './usage.mjs'

const USAGE = `pnpm dbg <命令>

  start [--seed tour|empty|long|many|narrow] [--w 1280] [--theme light|dark]
  ls | stop [--id <id>]
  goto <地方> [--state …] [--snapshot] [--widths …] [--themes …]
  snapshot | audit [--checks hit,overflow]
  act hover:<landmark>[i] | click:<landmark>[i] | select:<landmark>[i] | drag:<landmark>[i]:dx,dy | key:<keys>
  shot <路径> | eval <js> | size <宽x高> | theme light|dark
  reload | restart
  events [--since <ms>]
  tour [--audit] [--baseline <目录>] [--out <目录>]
  repeat <e2e 文件> -n N
  note <一句话> [--kind clumsy|wrong|missing] [--cmd <子命令>]
  usage [--since <ISO 或 2h/1d>] [--who <名字>] [--md]

地方：conversation:<标题或 id>、library、paper:<标题>、manuscripts、
      manuscript:<标题或文件夹>、file:<路径>、notes:session|all、settings:<页签>
矩阵：--widths 900,1280,1600 --themes light,dark（每个格子一行结果）
输出：默认 JSON，加 --md 输出表格`

/** The commands a cell is measured by; a resize, a theme and a re-goto are setup. */
const SETUP = new Set(['size', 'theme'])
const WORKING = new Set(['goto', 'snapshot', 'audit', 'shot', 'eval', 'events'])

/** One command's outcome, as the CLI reports it: data, ms, and the budget verdict. */
async function runOne(meta, command, { budgetMs = null } = {}) {
  const reply = await call(meta, command)
  return {
    ok: reply.ok,
    data: reply.data,
    error: reply.error,
    ms: reply.ms,
    overBudget: budgetMs !== null && reply.ms > budgetMs
  }
}

/** The cells a matrix flag set asks for; `null` when no matrix was asked for. */
function cellsFrom(flags, meta) {
  const widths = parseWidths(flags.widths)
  const themes = parseThemes(flags.themes)
  if (!widths && !themes) return null
  return matrixCells({
    widths,
    themes,
    defaults: { width: meta.width, height: meta.height, theme: meta.theme }
  })
}

/**
 * Run one command set in every cell of a matrix.
 *
 * Ordering is the point: themes outer, widths inner, because a theme change on
 * this app is a settings write and a page reload while a width change is one
 * resize. Each cell's `ms` is the sum of its own measuring commands, not the
 * setup's, so the budget compares like with like — a cell is `goto + settle +
 * snapshot`.
 *
 * A cell's plan (resize, theme, the remembered goto, then the work) comes from
 * `planCell`: without a `goto` of its own a cell returns to the place the
 * session remembers, because the theme reload before it landed in a plain
 * conversation and that is not where the matrix is supposed to measure.
 */
async function runMatrix(meta, entries, commands, { budgetMs = BUDGET_MS.cell } = {}) {
  const results = []
  // The place the matrix's own goto names is the one its cells return to; a
  // matrix of `snapshot`/`audit` cells uses the place the session already has.
  const own = commands.find((command) => command.cmd === 'goto')
  const remembered = own ? { place: own.place, ...(own.state ? { state: own.state } : {}) } : null
  for (const entry of entries) {
    const replies = []
    let ms = 0
    let ok = true
    let error
    for (const command of planCell(entry, commands, remembered)) {
      const reply = await call(meta, command)
      replies.push({ command, reply })
      if (SETUP.has(command.cmd)) continue
      ms += reply.ms
      if (!reply.ok) {
        ok = false
        error = reply.error
        break
      }
    }
    const data = replies
      .filter((item) => WORKING.has(item.command.cmd) && item.reply.ok)
      .map((item) => item.reply.data)
    results.push({
      cell: cellKey(entry),
      width: entry.width,
      height: entry.height,
      theme: entry.theme,
      viewport: viewportOfReplies(replies, entry),
      ok,
      error,
      data: data.length === 1 ? data[0] : data,
      ms,
      overBudget: ms > budgetMs
    })
  }
  return results
}

/**
 * A matrix puts the session back the way it found it: the size and the theme it
 * started in. The place comes back on its own — the session re-gotos whatever it
 * remembers after the reload a theme change costs (§四 rule 7).
 *
 * Without this the next command would answer from whichever cell ran last,
 * which is the kind of hidden state that makes a standing session untrustworthy.
 */
async function restoreSession(meta, cells) {
  if (!cells?.length) return null
  const back = { width: meta.width, height: meta.height, theme: meta.theme }
  const changed = cells.some(
    (entry) => entry.width !== back.width || entry.height !== back.height || entry.theme !== back.theme
  )
  if (!changed) return null
  const commands = []
  const sized = await call(meta, { cmd: 'size', w: back.width, h: back.height })
  commands.push({ cmd: 'size', ok: sized.ok, ms: sized.ms, ...(sized.ok ? {} : { error: sized.error }) })
  const themed = await call(meta, { cmd: 'theme', theme: back.theme })
  commands.push({ cmd: 'theme', ok: themed.ok, ms: themed.ms, ...(themed.ok ? {} : { error: themed.error }) })
  return { ...back, commands }
}

/**
 * A matrix reply, with the session put back where the matrix found it.
 *
 * `auditEntries` is the cells as the report needs them: one entry per cell, so
 * a violation repeated in three of them collapses into one line naming all
 * three (`violationsTable`).
 */
async function finishMatrix(meta, matrix) {
  const restored = await restoreSession(meta, matrix)
  return { ...matrixReply(matrix), auditEntries: matrix, ...(restored ? { restored } : {}) }
}

/** `dbg start`: build if needed, then wait for a session that answers. */
async function start(flags) {
  const seed = typeof flags.seed === 'string' ? flags.seed : 'tour'
  const width = flags.w === undefined ? undefined : Number(flags.w)
  if (width !== undefined && !Number.isFinite(width)) throw new Error(`--w 不是数字：${flags.w}`)
  const theme = flags.theme
  if (theme !== undefined && theme !== 'light' && theme !== 'dark')
    throw new Error(`--theme 只能是 light 或 dark，收到 ${theme}`)
  const built = ensureBuild({ quiet: true })
  const meta = await startSession({ seed, width, theme, build: false })
  return {
    data: {
      id: meta.id,
      seed: meta.seed,
      width: meta.width,
      height: meta.height,
      theme: meta.theme,
      socket: meta.socket,
      userData: meta.userData,
      builtMs: built.ms,
      log: meta.logPath
    },
    ms: meta.ms,
    overBudget: meta.ms > BUDGET_MS.start
  }
}

/** `dbg restart`: the same situation, in a new process. */
async function restart(flags) {
  const current = await resolveSession(flags.id)
  await stopSession(current)
  const built = ensureBuild({ quiet: true })
  const meta = await startSession({
    seed: current.seed,
    width: current.width,
    theme: current.theme,
    build: false
  })
  return {
    data: {
      id: meta.id,
      previous: current.id,
      seed: meta.seed,
      width: meta.width,
      height: meta.height,
      theme: meta.theme,
      userData: meta.userData,
      builtMs: built.ms
    },
    ms: meta.ms,
    overBudget: meta.ms > BUDGET_MS.start
  }
}

async function goto(flags, positionals) {
  const meta = await resolveSession(flags.id)
  const data = await readSeedData(meta.userData)
  const place = resolvePlace(parsePlace(positionals[0]), data)
  const state = flags.state === undefined ? undefined : parseUiState(flags.state)
  const commands = [{ cmd: 'goto', place, ...(state ? { state } : {}) }]
  // A cell is `goto + settle + snapshot` (the plan's budget is for exactly
  // that): going somewhere and not saying what the page looks like there is the
  // half of S1 that still costs a second script. `--snapshot` is still accepted
  // and now means nothing extra.
  commands.push({ cmd: 'snapshot' })
  const cells = cellsFrom(flags, meta)
  if (!cells) return gotoOnce(meta, commands)
  return finishMatrix(meta, await runMatrix(meta, cells, commands))
}

/**
 * One `goto`, as the command's own answer: where it went (`place`, then the
 * `viewport` it got there at) and what the page looked like (`snapshot`).
 *
 * A bare `dbg goto` is how a person moves a standing session around, so `place`
 * stays the first key (`| jq .place` keeps working) and the snapshot is nested
 * rather than merged: a snapshot carries its own `place`, and two `place` keys
 * in one object is how a report starts lying about itself.
 */
async function gotoOnce(meta, commands) {
  const replies = []
  let ms = 0
  for (const command of commands) {
    const reply = await call(meta, command)
    if (!reply.ok) return { ...reply, overBudget: false }
    replies.push(reply)
    ms += reply.ms
  }
  const [went, snapshot] = replies
  const data = { ...went.data, snapshot: snapshot.data }
  return { ok: true, data, ms, overBudget: ms > BUDGET_MS.cell }
}

/**
 * `snapshot` / `audit` / `events`, with or without a matrix.
 *
 * Without `--widths/--themes` the answer is the command's own (`audit` → the
 * violation list); with them it is `{ cells }` and the report is a table across
 * cells. A cell that measures a place re-gotos the session's remembered one
 * after the theme reload, which is what keeps every cell in the same place.
 */
async function matrixOrOne(flags, command, budgetMs) {
  const meta = await resolveSession(flags.id)
  const cells = cellsFrom(flags, meta)
  if (!cells) return runOne(meta, command, { budgetMs })
  return finishMatrix(meta, await runMatrix(meta, cells, [command], { budgetMs }))
}

async function dispatch(argv) {
  const { positionals, flags } = parseArgs(argv)
  const name = positionals.shift()
  if (!name || flags.help) return { data: USAGE, ms: 0, text: true }

  switch (name) {
    case 'start':
      return start(flags)
    case 'stop': {
      const meta = await resolveSession(flags.id)
      const stopped = await stopSession(meta)
      return { data: stopped, ms: stopped.ms, overBudget: false }
    }
    case 'ls': {
      const sessions = await liveSessions()
      return {
        data: sessions.map((meta) => ({
          id: meta.id,
          seed: meta.seed,
          pid: meta.pid,
          width: meta.width,
          height: meta.height,
          theme: meta.theme,
          startedAt: new Date(meta.startedAt).toISOString(),
          idleMs: Date.now() - (meta.lastUsedAt ?? meta.startedAt)
        })),
        ms: 0
      }
    }
    case 'restart':
      return restart(flags)
    case 'reload': {
      const meta = await resolveSession(flags.id)
      return runOne(meta, { cmd: 'reload' }, { budgetMs: BUDGET_MS.reload })
    }
    case 'goto':
      return goto(flags, positionals)
    case 'snapshot':
      return matrixOrOne(flags, { cmd: 'snapshot' }, BUDGET_MS.cell)
    case 'audit': {
      const checks =
        typeof flags.checks === 'string' ? flags.checks.split(',').map((item) => item.trim()) : undefined
      return matrixOrOne(flags, { cmd: 'audit', ...(checks ? { checks } : {}) }, BUDGET_MS.audit)
    }
    case 'act': {
      const meta = await resolveSession(flags.id)
      const act = parseAct(positionals[0])
      // `--os` sends the same plan through the operating system (cliclick)
      // instead of CDP: the only evidence a click survives the window server's
      // drag regions. It needs a visible window, the reader's pointer and the
      // 辅助功能 permission, so it is for acceptance runs only.
      return runOne(meta, flags.os ? { cmd: 'act', act, os: true } : { cmd: 'act', act })
    }
    case 'shot': {
      const meta = await resolveSession(flags.id)
      const target = positionals[0]
      if (!target) throw new Error('shot 需要一个路径')
      const path = resolve(process.cwd(), target)
      const cells = cellsFrom(flags, meta)
      if (cells) {
        // One file per cell: the path the caller gave, suffixed with the cell.
        const commands = (entry) => [{ cmd: 'shot', path: withCell(path, entry) }]
        return finishMatrix(meta, await runMatrix(meta, cells, commands))
      }
      return runOne(meta, { cmd: 'shot', path })
    }
    case 'eval': {
      const meta = await resolveSession(flags.id)
      const source = positionals.join(' ')
      if (!source) throw new Error('eval 需要一段 JS')
      return runOne(meta, { cmd: 'eval', js: source })
    }
    case 'size': {
      const meta = await resolveSession(flags.id)
      const { w, h } = parseSize(positionals[0])
      return runOne(meta, { cmd: 'size', w, h })
    }
    case 'theme': {
      const meta = await resolveSession(flags.id)
      const theme = positionals[0]
      if (theme !== 'light' && theme !== 'dark') throw new Error(`theme 只能是 light 或 dark，收到 ${theme}`)
      return runOne(meta, { cmd: 'theme', theme })
    }
    case 'events': {
      const meta = await resolveSession(flags.id)
      const since = flags.since === undefined ? undefined : Number(flags.since)
      return runOne(meta, { cmd: 'events', ...(Number.isFinite(since) ? { since } : {}) })
    }
    case 'note': {
      // A sentence about the tool, not about the app: nothing is connected and no
      // session is read, so it works in the middle of a failure too.
      const note = positionals.join(' ').trim()
      if (!note) throw new Error('note 需要一句话')
      const kind = flags.kind === undefined ? 'clumsy' : String(flags.kind)
      if (!NOTE_KINDS.includes(kind)) throw new Error(`--kind 只能是 ${NOTE_KINDS.join(' / ')}，收到 ${kind}`)
      const about = flags.cmd === undefined ? undefined : String(flags.cmd)
      logNote({ who: callerName(), note, kind, ...(about ? { cmd: about } : {}) })
      return { data: '{"ok":true}', ms: 0, text: true }
    }
    case 'usage': {
      const since = parseSince(flags.since)
      const who = flags.who === undefined ? null : String(flags.who)
      return { data: summarize(readCalls(), { since, who }), ms: 0 }
    }
    case 'tour':
      return runTour(flags)
    case 'repeat':
      return runRepeat(positionals[0], flags)
    default:
      throw new Error(`不认识的命令 ${name}\n\n${USAGE}`)
  }
}

/** `shot.png` → `shot-900x800-light.png`: one file per cell of a matrix. */
function withCell(path, entry) {
  const dot = path.lastIndexOf('.')
  const suffix = `-${entry.width}x${entry.height}-${entry.theme}`
  return dot < 0 ? `${path}${suffix}` : `${path.slice(0, dot)}${suffix}${path.slice(dot)}`
}

const argv = process.argv.slice(2)
const started = Date.now()
// What the log will say about this call; whichever branch ends it fills this in.
const outcome = { ok: true, overBudget: false, error: undefined }
try {
  const result = await dispatch(argv)
  outcome.ok = result.ok !== false
  outcome.overBudget = result.overBudget === true
  outcome.error = result.error
  if (result.text) {
    console.log(result.data)
  } else if (process.argv.includes('--md')) {
    console.log(
      renderMarkdown({
        command: process.argv[2],
        data: result.data,
        auditEntries: result.auditEntries ?? null,
        restored: result.restored ?? null
      })
    )
    console.log(`\n用时 ${result.ms}ms${result.overBudget ? '（超预算）' : ''}`)
  } else {
    console.log(
      JSON.stringify(
        {
          ok: result.ok !== false,
          data: result.data,
          ms: result.ms,
          ...(result.restored ? { restored: result.restored } : {}),
          ...(result.overBudget ? { overBudget: true } : {}),
          ...(result.error ? { error: result.error } : {})
        },
        null,
        2
      )
    )
  }
  if (result.ok === false || result.overBudget) process.exitCode = 1
} catch (error) {
  outcome.ok = false
  outcome.error = error?.message ?? String(error)
  console.log(
    JSON.stringify({ ok: false, error: outcome.error, ms: Date.now() - started }, null, 2)
  )
  process.exitCode = 1
}

// The books are kept last and never in the answer's way: a failed write returns
// false instead of throwing, so a full disk costs one line of history and not
// this command's output or exit code.
logCall({
  who: callerName(),
  // A bare `pnpm dbg` or a flag-first line printed the usage, so that is what it
  // is called in the log; a flag is not a command.
  cmd: argv[0] && !argv[0].startsWith('-') ? argv[0] : 'help',
  args: argv.slice(1),
  ok: outcome.ok,
  exit: process.exitCode ?? 0,
  ms: Date.now() - started,
  overBudget: outcome.overBudget,
  error: outcome.error
})
