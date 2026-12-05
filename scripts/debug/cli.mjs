/**
 * `pnpm dbg`: a standing debug session for the app, plus the checks that used to
 * cost a cold start each.
 *
 *   pnpm dbg start [--seed tour] [--w 1280] [--theme light]
 *   pnpm dbg ls | stop [--id <id>]
 *   pnpm dbg goto <place> [--state …] [--snapshot]
 *   pnpm dbg snapshot | audit [--checks …]
 *   pnpm dbg act hover:<landmark>[i] | click:<landmark>[i] | rclick:<landmark>[i] | select:… | drag:…:dx,dy | key:<keys> | type:<文字>
 *   pnpm dbg doc [--compact] | geom <landmark[idx]|css>
 *   pnpm dbg shot <path>
 *   pnpm dbg eval <js> | eval --file <path> [--await]
 *   pnpm dbg run <file.json|->
 *   pnpm dbg size <w>x<h>
 *   pnpm dbg theme light|dark
 *   pnpm dbg reload | restart
 *   pnpm dbg events [--since <ms>]
 *   pnpm dbg note <一句话> [--kind clumsy|wrong|missing] [--cmd <子命令>]
 *   pnpm dbg usage [--since <ISO 或 2h/1d>] [--who <名字>] [--md]
 *
 * Every call leaves one line in `.test-runs/dbg-calls.jsonl` — who, what, how
 * long, whether it failed or ran over budget — and `note` adds the sentence the
 * numbers cannot carry. `usage` reads them back, because a tool that is asked to
 * judge itself has to keep books (docs/testing.md §1.7).
 *
 * `run` is the envelope a worker's sandbox needs: the session lives for one
 * process, the steps are the commands below, and the stop happens whatever the
 * steps did (86 starts and 70 stops in one round). Its steps leave their own lines
 * in the same log.
 *
 * Every command prints JSON; `--md` prints the same answer as a table. The
 * command's own `ms` is in the reply, and `overBudget` marks the ones whose
 * budget in `src/shared/debug.ts` was exceeded — those exit non-zero, because a
 * check that is too slow gets skipped and a skipped check is no check.
 *
 * The shapes `--md` prints live in `render.mjs`; it is pure, so a unit test
 * can pin the report a person reads without starting an app.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BUDGET_MS } from '../../src/shared/debug.ts'
import {
  parseAct,
  parseArgs,
  parseGeomTarget,
  parseNeed,
  parsePlace,
  parseSize,
  parseUiState
} from './args.mjs'
import { call } from './client.mjs'
import { readSeedData, resolvePlace } from './places.mjs'
import { renderMarkdown } from './render.mjs'
import { parseRunSteps, runSteps } from './runScript.mjs'
import { ensureBuild, liveSessions, resolveSession, startSession, stopSession } from './session.mjs'
import { NOTE_KINDS, callerName, logCall, logNote, parseSince, readCalls, summarize } from './usage.mjs'

const USAGE = `pnpm dbg <命令>

  start [--seed tour|empty|long|many|narrow] [--w 1280] [--theme light|dark]
  ls | stop [--id <id>]
  goto <地方> [--state …] [--snapshot]
  snapshot | audit [--checks hit,overflow]
  act hover:<landmark>[i] | click:<landmark>[i] | rclick:<landmark>[i]
      | select:<landmark>[i] | drag:<landmark>[i]:dx,dy | key:<keys> | type:<文字>
  doc [--compact] | geom <landmark[idx]|css>
  shot <路径> | eval <js> | eval --file <路径> [--await] | size <宽x高> | theme light|dark
  eval --need <CSS 选择器> …：先断言每个选择器都有可见元素，没到状态就不执行 js
  run <脚本.json|->
  reload | restart
  events [--since <ms>]
  note <一句话> [--kind clumsy|wrong|missing] [--cmd <子命令>]
  usage [--since <ISO 或 2h/1d>] [--who <名字>] [--md]

地方：conversation:<标题或 id>、library、paper:<标题>、manuscripts、
      manuscript:<标题或文件夹>、file:<路径>、notes:session|all、settings:<页签>
脚本：步骤是子命令的参数数组，如 [["goto","manuscript:开题报告"],["act","type:中文"],
      {"eval":"js"}]；- 从 stdin 读
输出：默认 JSON，加 --md 输出表格
证据级别：eval 是合成输入，不是用户输入。
act 默认走 CDP 受信输入，但不经过窗口拖拽区；act --os 才是真鼠标。
输入法、拖拽区、光标绘制只认真输入或人眼。`

/** One command's outcome, as the CLI reports it: data, ms, and the budget verdict. */
async function runOne(meta, command, { budgetMs = null } = {}) {
  const reply = await call(meta, command)
  return {
    ok: reply.ok,
    data: reply.data,
    // Where the answer came from (input / window / build / offline), measured by
    // the session for every command it runs (scripts/debug/provenance.mjs).
    via: reply.via,
    error: reply.error,
    ms: reply.ms,
    overBudget: budgetMs !== null && reply.ms > budgetMs
  }
}

/** `dbg start`'s own flags, checked once: the same set `dbg run` needs. */
function startOptions(flags) {
  const seed = typeof flags.seed === 'string' ? flags.seed : 'tour'
  const width = flags.w === undefined ? undefined : Number(flags.w)
  if (width !== undefined && !Number.isFinite(width)) throw new Error(`--w 不是数字：${flags.w}`)
  const theme = flags.theme
  if (theme !== undefined && theme !== 'light' && theme !== 'dark')
    throw new Error(`--theme 只能是 light 或 dark，收到 ${theme}`)
  return { seed, width, theme }
}

/** `dbg start`: build if needed, then wait for a session that answers. */
async function start(flags) {
  const { seed, width, theme } = startOptions(flags)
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

async function goto(meta, flags, positionals) {
  const data = await readSeedData(meta.userData)
  const place = resolvePlace(parsePlace(positionals[0]), data)
  const state = flags.state === undefined ? undefined : parseUiState(flags.state)
  const commands = [{ cmd: 'goto', place, ...(state ? { state } : {}) }]
  // Going somewhere and not saying what the page looks like there is the
  // half of S1 that still costs a second script. `--snapshot` is still accepted
  // and now means nothing extra.
  commands.push({ cmd: 'snapshot' })
  return gotoOnce(meta, commands)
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
  // The `goto` is the command the person typed, so its provenance is the one
  // that answers for the move (the snapshot's own `via` is a read-only `none`).
  return { ok: true, data, via: went.via, ms, overBudget: ms > BUDGET_MS.cell }
}

/**
 * The commands that act on one live session, callable both from `dbg <name>` and
 * from a step of `dbg run` (see `runScript.mjs`). Each takes the session the
 * caller already resolved, its own flags and its own positionals — which is why
 * `run` can reuse them instead of a second copy of the same command.
 */
const HANDLERS = {
  reload: (meta) => runOne(meta, { cmd: 'reload' }, { budgetMs: BUDGET_MS.reload }),
  goto: (meta, flags, positionals) => goto(meta, flags, positionals),
  snapshot: (meta) => runOne(meta, { cmd: 'snapshot' }, { budgetMs: BUDGET_MS.cell }),
  audit: (meta, flags) => {
    const checks =
      typeof flags.checks === 'string' ? flags.checks.split(',').map((item) => item.trim()) : undefined
    return runOne(meta, { cmd: 'audit', ...(checks ? { checks } : {}) }, { budgetMs: BUDGET_MS.audit })
  },
  act: (meta, flags, positionals) => {
    const act = parseAct(positionals[0])
    // `--os` sends the same plan through the operating system (cliclick)
    // instead of CDP: the only evidence a click survives the window server's
    // drag regions. It needs a visible window, the reader's pointer and the
    // 辅助功能 permission, so it is for acceptance runs only.
    // `--alt` holds ⌥ for the whole gesture: a drag of selected text copies
    // instead of moving, which is the platform's own rule and the only way to
    // tell a copy from a move with the system's own events.
    return runOne(
      meta,
      flags.os ? { cmd: 'act', act, os: true, ...(flags.alt ? { alt: true } : {}) } : { cmd: 'act', act }
    )
  },
  shot: (meta, flags, positionals) => {
    const target = positionals[0]
    if (!target) throw new Error('shot 需要一个路径')
    return runOne(meta, { cmd: 'shot', path: resolve(process.cwd(), target) })
  },
  eval: (meta, flags, positionals) => {
    const file = typeof flags.file === 'string' ? flags.file : undefined
    const source = file ? readFileSync(resolve(process.cwd(), file), 'utf8') : positionals.join(' ')
    if (!source.trim()) throw new Error('eval 需要一段 JS，或 --file <路径>')
    const need = parseNeed(flags.need)
    return runOne(meta, {
      cmd: 'eval',
      js: source,
      ...(need.length ? { need } : {}),
      ...(flags.await === true ? { await: true } : {})
    })
  },
  size: (meta, flags, positionals) => {
    const { w, h } = parseSize(positionals[0])
    return runOne(meta, { cmd: 'size', w, h })
  },
  theme: (meta, flags, positionals) => {
    const theme = positionals[0]
    if (theme !== 'light' && theme !== 'dark') throw new Error(`theme 只能是 light 或 dark，收到 ${theme}`)
    return runOne(meta, { cmd: 'theme', theme })
  },
  events: (meta, flags) => {
    const since = flags.since === undefined ? undefined : Number(flags.since)
    return runOne(meta, { cmd: 'events', ...(Number.isFinite(since) ? { since } : {}) })
  },
  doc: (meta, flags) => runOne(meta, { cmd: 'doc', ...(flags.compact === true ? { compact: true } : {}) }),
  geom: (meta, flags, positionals) =>
    runOne(meta, { cmd: 'geom', target: parseGeomTarget(positionals[0]) })
}

/**
 * One step of a `dbg run` script, sent the way the same command is sent from the
 * keyboard: the step's own arguments go through `parseArgs`, so flags behave the
 * same in both places (`["doc","--compact"]`, `["shot","/tmp/a.png"]`).
 *
 * An `eval` step awaits its Promise by default: an async action (a clipboard
 * write, a save) is the reason the step exists, and the answer that arrives before
 * it lands is the one that made workers read the document again.
 */
async function executeStep(meta, step) {
  if (step.kind === 'eval' || step.kind === 'evalFile') {
    const source =
      step.kind === 'eval' ? step.js : readFileSync(resolve(process.cwd(), step.path), 'utf8')
    return runOne(meta, {
      cmd: 'eval',
      js: source,
      await: true,
      ...(step.need?.length ? { need: step.need } : {})
    })
  }
  const { positionals, flags } = parseArgs(step.args)
  // A script's eval waits for its Promise, in both spellings: a step whose answer
  // arrives before the action it started is the answer that made workers read the
  // document again. The standalone `dbg eval` keeps its own default (no wait).
  if (step.cmd === 'eval') flags.await = true
  const handler = HANDLERS[step.cmd]
  if (!handler) throw new Error(`脚本里的命令 ${step.cmd} 不能这样跑`)
  return handler(meta, flags, positionals)
}

/**
 * `dbg run <file|->`: one session, the steps in order, and a stop whatever the
 * steps did.
 *
 * A worker's sandbox collects the session when the command that started it ends,
 * so the unit of work became "one bash line": start, the steps, stop. This is that
 * line as one process — the session is started the same way `dbg start` starts
 * one, every step is the same command (and leaves the same line in
 * `dbg-calls.jsonl`), and `stop` runs in a `finally`, so a failed step still leaves
 * no app behind. The first failure ends the run; the steps before it stay in the
 * answer, because they are how far the session got.
 */
async function runScript(flags, positionals) {
  const target = positionals[0]
  if (!target) throw new Error('run 需要一个脚本路径，或 - 从 stdin 读')
  const steps = parseRunSteps(
    target === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(process.cwd(), target), 'utf8')
  )
  const { seed, width, theme } = startOptions(flags)
  const started = Date.now()
  const built = ensureBuild({ quiet: true })
  const meta = await startSession({ seed, width, theme, build: false })
  const session = {
    id: meta.id,
    seed: meta.seed,
    width: meta.width,
    height: meta.height,
    theme: meta.theme,
    userData: meta.userData,
    startMs: meta.ms,
    builtMs: built.ms,
    log: meta.logPath
  }
  let outcome
  let stopped
  try {
    outcome = await runSteps(steps, (step) => executeStep(meta, step), {
      onStep: (entry) =>
        logCall({
          who: callerName(),
          cmd: entry.step.cmd,
          args: entry.step.args,
          ok: entry.ok,
          exit: entry.ok ? 0 : 1,
          ms: entry.ms,
          overBudget: entry.overBudget === true,
          error: entry.error
        })
    })
  } finally {
    stopped = await stopSession(meta)
  }
  const failed = outcome.ok ? null : outcome.results[outcome.stoppedAt]
  return {
    ok: outcome.ok,
    ...(failed ? { error: failed.error ?? `${failed.step.cmd} 这一步失败了` } : {}),
    data: outcome.results,
    ms: Date.now() - started,
    extra: { session, stopped, stoppedAt: outcome.stoppedAt },
    // A run has no budget of its own: each step is judged by its command's budget
    // (its own line in `dbg-calls.jsonl`), and the start time is `session.startMs`.
    // A flag here would name a number this reply does not print.
    overBudget: false
  }
}

async function dispatch(argv) {
  const { positionals, flags } = parseArgs(argv)
  const name = positionals.shift()
  if (!name || flags.help) return { data: USAGE, ms: 0, text: true }

  switch (name) {
    case 'start':
      return start(flags)
    case 'stop': {
      // A wedged session (its socket answers nothing) is exactly the one a person
      // wants to stop, so this door does not insist on a reachable one.
      const meta = await resolveSession(flags.id, { reachableOnly: false })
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
          idleMs: Date.now() - (meta.lastUsedAt ?? meta.startedAt),
          // `false` means the server is running but its socket does not answer
          // (a boot that has not listened yet, a server mid-command, a sandbox
          // that shares files but not sockets). The id is still the answer.
          reachable: meta.reachable !== false
        })),
        ms: 0
      }
    }
    case 'restart':
      return restart(flags)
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
    case 'run':
      return runScript(flags, positionals)
    default: {
      // Everything left acts on a live session; one resolution, then the same
      // handler `dbg run` calls for a step.
      const handler = HANDLERS[name]
      if (!handler) throw new Error(`不认识的命令 ${name}\n\n${USAGE}`)
      return handler(await resolveSession(flags.id), flags, positionals)
    }
  }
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
      renderMarkdown({ command: process.argv[2], via: result.via, data: result.data })
    )
    console.log(`\n用时 ${result.ms}ms${result.overBudget ? '（超预算）' : ''}`)
  } else {
    console.log(
      JSON.stringify(
        {
          ok: result.ok !== false,
          data: result.data,
          // Where the answer came from. Absent for the commands that run before
          // there is a session to measure (`start`, `ls`, `usage`, …).
          ...(result.via ? { via: result.via } : {}),
          ms: result.ms,
          // What a command knows that is not the answer itself: `run`'s session and
          // the stop that ended it. Nothing else sets it, so no other command's
          // printed shape changes.
          ...(result.extra ?? {}),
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
