#!/usr/bin/env node
/**
 * Where the prompt cache is actually lost.
 *
 * A provider caches by exact prefix, so a conversation that replays the same
 * bytes grows its hit rate and one that perturbs them does not. This script
 * reads the app's own session files and reports the hit rate per group, plus
 * the answers that look wrong for their size.
 *
 * It never prints a message, a title or a file name: only numbers, times, the
 * model, and whether a turn carried an attachment, was a branch, was the first
 * answer of its turn, and how long the previous answer took to arrive after.
 * Read-only by construction: nothing here opens a file for writing.
 *
 *   node scripts/cacheReport.mjs                 # the app's real data folder
 *   node scripts/cacheReport.mjs <sessions dir>  # any folder of session files
 */

import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Answers above this many input tokens with a hit rate under the threshold are listed. */
const LOW_RATE = 0.2
const SMALL_CONTEXT = 4000
/** Five idle minutes: the vendor's cache often expires inside this window. */
const GAP_MS = 5 * 60 * 1000

const DEFAULT_DIR = join(homedir(), 'Library', 'Application Support', 'study-chat', 'sessions')

/** `cached / input`, or undefined when the input is missing or zero. */
function hitRate(record) {
  const input = typeof record.input === 'number' ? record.input : 0
  if (!input) return undefined
  const cached = typeof record.cached === 'number' ? record.cached : 0
  return Math.min(1, cached / input)
}

const ms = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/**
 * One row per answer that reported usage, in the order they happened. An
 * answer's node is found through its thread, so "is it a branch" and "was it
 * the first answer after the question" come from the conversation's own shape.
 */
export function answerRows(session) {
  const rows = []
  const nodes = session?.nodes ?? {}
  const threads = session?.threads ?? {}
  const mainThreadId = session?.mainThreadId
  for (const [threadId, thread] of Object.entries(threads)) {
    const ids = Array.isArray(thread?.nodeIds) ? thread.nodeIds : []
    ids.forEach((nodeId, index) => {
      const node = nodes[nodeId]
      if (!node || node.role !== 'assistant' || !node.usage) return
      const { input, output, cached, cacheWrite } = node.usage
      if (input === undefined && output === undefined && cached === undefined) return
      // The question this answer replies to, and whether it is a tool round or
      // a fresh turn: a turn's first answer starts right after a user message.
      const previous = index > 0 ? nodes[ids[index - 1]] : undefined
      const firstOfTurn = previous?.role === 'user'
      // Whether any earlier turn in this conversation carried an attachment.
      let attached = previous?.role === 'user' && (previous.attachments?.length ?? 0) > 0
      if (!attached)
        attached = ids
          .slice(0, index)
          .some((id) => (nodes[id]?.attachments?.length ?? 0) > 0)
      rows.push({
        sessionId: session.id,
        nodeId,
        at: ms(node.createdAt),
        model: node.model ?? '',
        providerId: node.providerId ?? '',
        input: typeof input === 'number' ? input : undefined,
        cached: typeof cached === 'number' ? cached : undefined,
        cacheWrite: typeof cacheWrite === 'number' ? cacheWrite : undefined,
        output: typeof output === 'number' ? output : undefined,
        branch: threadId !== mainThreadId,
        firstOfTurn,
        attached
      })
    })
  }
  // Ties keep the file order so two reports of the same data match.
  return rows.sort((a, b) => a.at - b.at || a.sessionId.localeCompare(b.sessionId))
}

/** The gap before each answer, per conversation, in milliseconds. */
export function withGaps(rows) {
  const last = new Map()
  return rows.map((row) => {
    const previous = last.get(row.sessionId)
    last.set(row.sessionId, row.at)
    return {
      ...row,
      gapMs: previous === undefined ? undefined : Math.max(0, row.at - previous)
    }
  })
}

/** Answers worth explaining: a large prompt with almost none of it cached. */
export function suspicious(rows) {
  return rows.filter((row) => {
    const rate = hitRate(row)
    return rate !== undefined && rate < LOW_RATE && (row.input ?? 0) > SMALL_CONTEXT
  })
}

const pct = (rate) => (rate === undefined ? '—' : `${(rate * 100).toFixed(0)}%`)

/**
 * Groups of answers with their hit rate. A group's rate is summed cached over
 * summed input, not the mean of rates: one huge answer counts more than ten
 * small ones, exactly as it does on the bill.
 */
export function group(rows, keyOf, labelOf = String) {
  const groups = new Map()
  for (const row of rows) {
    const key = keyOf(row)
    const entry = groups.get(key) ?? { key, input: 0, cached: 0, count: 0 }
    if (row.input) entry.input += row.input
    if (row.cached) entry.cached += Math.min(row.cached, row.input ?? 0)
    entry.count += 1
    groups.set(key, entry)
  }
  return [...groups.values()]
    .map((entry) => ({
      label: labelOf(entry.key),
      count: entry.count,
      input: entry.input,
      cached: entry.cached,
      rate: entry.input ? entry.cached / entry.input : undefined
    }))
    .sort((a, b) => b.input - a.input)
}

const yesNo = (value) => (value ? '是' : '否')

/** The whole report, as text. Pure apart from the caller's file reads. */
export function renderReport(rows) {
  const lines = []
  const total = rows.reduce((sum, row) => sum + (row.input ?? 0), 0)
  const cached = rows.reduce(
    (sum, row) => sum + Math.min(row.cached ?? 0, row.input ?? 0),
    0
  )
  lines.push(`回答 ${rows.length} 条，输入 ${total} tokens，缓存命中 ${cached}（${pct(total ? cached / total : undefined)}）`)
  lines.push('')

  const table = (title, groups) => {
    lines.push(title)
    for (const item of groups)
      lines.push(`  ${item.label} · ${item.count} 条 · 输入 ${item.input} · 命中 ${pct(item.rate)}`)
  }

  table('按是否带附件', group(rows, (row) => row.attached, yesNo))
  lines.push('')
  table('按主对话 / 分支', group(rows, (row) => row.branch, (key) => (key ? '分支' : '主对话')))
  lines.push('')
  table(
    '按与上一条之间是否超过 5 分钟',
    group(rows, (row) => row.gapMs !== undefined && row.gapMs > GAP_MS, (key) =>
      !key ? '5 分钟内或首条' : '超过 5 分钟'
    )
  )
  lines.push('')
  table('按供应商', group(rows, (row) => `${row.providerId || '未知'}`))
  lines.push('')
  table(
    '按是否本轮第一条',
    group(rows, (row) => row.firstOfTurn, (key) => (key ? '本轮第一条' : '工具轮次'))
  )
  lines.push('')

  const low = suspicious(rows)
  if (!low.length) {
    lines.push(`缓存率异常低的回答：没有（阈值 < ${LOW_RATE * 100}% 且输入 > ${SMALL_CONTEXT}）`)
    return lines.join('\n')
  }
  lines.push(`缓存率异常低的回答（< ${LOW_RATE * 100}% 且输入 > ${SMALL_CONTEXT}）：`)
  for (const row of low)
    lines.push(
      `  ${row.sessionId} · ${row.nodeId} · ${new Date(row.at).toISOString()} · ${
        row.model || '未知模型'
      } · 输入 ${row.input ?? '—'} · 命中 ${pct(hitRate(row))}`
    )
  return lines.join('\n')
}

/** Reads every session file in a folder. A file that cannot be read is skipped. */
export async function loadSessions(dir) {
  const names = await readdir(dir).catch(() => [])
  const sessions = []
  for (const name of names) {
    if (!name.endsWith('.json') || name === 'index.json') continue
    try {
      sessions.push(JSON.parse(await readFile(join(dir, name), 'utf8')))
    } catch {
      // A half-written or damaged session is not the report's business.
    }
  }
  return sessions
}

/** The whole report for a folder of session files. */
export async function reportFor(dir) {
  const sessions = await loadSessions(dir)
  const rows = withGaps(sessions.flatMap((session) => answerRows(session)))
  return renderReport(rows)
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())
if (isMain) {
  const dir = process.argv[2] ?? DEFAULT_DIR
  process.stdout.write(`${await reportFor(dir)}\n`)
}
