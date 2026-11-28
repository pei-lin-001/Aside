import { useEffect, useMemo, useState } from 'react'
import { branchNote } from '../../shared/prompts'
import { collectUsageRecords } from '../../shared/usageRecords'
import {
  answerSpeed,
  answeredRounds,
  fmtContext,
  fmtTps,
  lastAnswer,
  liveTokensPerSecond,
  streamedTokens,
  usageSummary
} from './composerStats'
import { Icon } from './icons/Icon'
import { capEndpoint, contextSize, effectiveContextLimit, promptReserve } from './session'
import { fmtPct, fmtTokens } from './settings/charts/scale'
import { resolvePreset, useChat } from './store'

/** How often the live estimate is re-rendered while output arrives. */
const LIVE_TICK_MS = 250

/** A ring that fills clockwise from the top; overflow reads as a full ring. */
function ProgressRing({ fraction }: { fraction: number }) {
  const radius = 5
  const circumference = 2 * Math.PI * radius
  const filled = Math.min(1, Math.max(0, fraction))
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true" focusable="false">
      <circle cx="6.5" cy="6.5" r={radius} stroke="currentColor" strokeWidth="1.4" opacity="0.28" />
      <circle
        cx="6.5"
        cy="6.5"
        r={radius}
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeDasharray={`${circumference * filled} ${circumference}`}
        transform="rotate(-90 6.5 6.5)"
      />
    </svg>
  )
}

/**
 * One quiet line under a composer: this thread's rounds and speed, the whole
 * conversation's tokens, and this thread's share of the context window.
 *
 * The figures are deliberately per-pane: the speed and rounds belong to the
 * thread being read, while tokens and cache hit are the conversation's, so the
 * main column and a branch do not disagree about what was spent.
 */
export function StatsLine({ threadId }: { threadId: string }) {
  const session = useChat((s) => s.session)
  const settings = useChat((s) => s.settings)
  const projects = useChat((s) => s.projects)
  const stream = useChat((s) => s.stream)
  const modelMeta = useChat((s) => s.modelMeta)
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensureModelMeta = useChat((s) => s.ensureModelMeta)
  // Only a ticking number changes while a stream is open; the rest of the line
  // re-renders because the session does.
  const [now, setNow] = useState(() => Date.now())

  const preset = session && settings ? resolvePreset(session, settings, threadId) : undefined
  const meta = preset ? modelMeta[`${preset.providerId}:${preset.model}`] : undefined

  // The branch pane's preset may be a different model than the main column's.
  useEffect(() => {
    if (preset?.model) void ensureModelMeta(preset.providerId, preset.model)
  }, [preset?.providerId, preset?.model, cacheVersion, ensureModelMeta])

  const thread = session?.threads[threadId]
  const streamNode =
    session && stream && thread?.nodeIds.includes(stream.nodeId)
      ? session.nodes[stream.nodeId]
      : undefined
  const streamingHere = streamNode !== undefined

  useEffect(() => {
    if (!streamingHere) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), LIVE_TICK_MS)
    return () => window.clearInterval(timer)
  }, [streamingHere, stream?.requestId])

  // Records move only when a provider reports usage or another session opens.
  const usage = useMemo(
    () => usageSummary(session ? collectUsageRecords(session) : []),
    // Nodes change every delta; only a billed usage report moves these figures.
    [session?.id, session?.usage]
  )

  const root = session?.projectId
    ? projects.find((project) => project.id === session.projectId)?.root
    : undefined
  const prompts = settings?.preferences?.prompt
  const reserve = useMemo(
    () =>
      promptReserve({
        ...(root ? { root } : {}),
        ...(prompts ? { prompts } : {})
      }),
    [root, prompts]
  )

  // Same computation the page meta used: the next request's size against the
  // window, with the system prompt and a branch's note already charged.
  const provider = preset
    ? settings?.providers.find((item) => item.id === preset.providerId)
    : undefined
  const limit = preset
    ? effectiveContextLimit(
        preset.contextLimit,
        meta?.contextLength,
        provider ? capEndpoint(provider, preset.model) : undefined
      )
    : 0
  const used = useMemo(
    () =>
      session
        ? contextSize(session, threadId, limit, undefined, reserve, {
            note: branchNote(prompts)
          })
        : 0,
    [session, threadId, limit, reserve, prompts]
  )

  const rounds = session && thread ? answeredRounds(thread.nodeIds, session.nodes) : 0
  const last = session && thread ? lastAnswer(thread.nodeIds, session.nodes) : undefined
  const tps =
    streamingHere && streamNode && stream
      ? liveTokensPerSecond(streamedTokens(streamNode), stream.firstTokenAt, now)
      : answerSpeed(last?.usage?.output, last?.timing)
  // Nothing beyond the system prompt has been sent: a ring would measure the
  // prompt itself and read as usage the reader has not made.
  const percent = limit > 0 && used > reserve ? (used / limit) * 100 : undefined

  return (
    <div className="stats-line">
      {rounds > 0 || tps !== undefined ? (
        <span className="stats-group">
          <Icon name="gauge" size="sm" />
          {rounds > 0 && <span className="stats-item stats-rounds">{rounds} 轮</span>}
          {rounds > 0 && tps !== undefined && (
            <span className="stats-sep stats-sep-rounds">·</span>
          )}
          {tps !== undefined && <span className="stats-item">{fmtTps(tps)} tok/s</span>}
        </span>
      ) : null}
      {usage.total > 0 ? (
        <span className="stats-group">
          <Icon name="database" size="sm" />
          <span className="stats-item">{fmtTokens(usage.total)} tok</span>
          {usage.cacheRate !== undefined && (
            <>
              <span className="stats-sep stats-sep-cache">·</span>
              <span className="stats-item stats-cache">缓存命中 {fmtPct(usage.cacheRate)}</span>
            </>
          )}
        </span>
      ) : null}
      {percent !== undefined ? (
        <span className="stats-group" title={`${fmtContext(used)} / ${fmtContext(limit)}`}>
          <ProgressRing fraction={percent / 100} />
          <span className="stats-item">{Math.max(0, Math.round(percent))}%</span>
        </span>
      ) : null}
    </div>
  )
}
