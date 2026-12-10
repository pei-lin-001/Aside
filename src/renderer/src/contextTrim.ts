import { useMemo, useRef } from 'react'
import { projectScope } from '../../shared/docRef'
import type { Session } from '../../shared/types'
import { requestPlan, type RequestPlan } from './documentContext'
import { resolvePreset } from './presets'
import {
  capEndpoint,
  effectiveContextLimit,
  onlyLiveChanged,
  trimCut,
  type TrimCut
} from './session'
import { liveNodeForSession } from './streamRuns'
import { useChat } from './store'

/**
 * The cut the next send would make, for the view.
 *
 * The window and the reserve are the ones `streamInto` would use: the thread's
 * preset and model, the prompt every thread of the conversation shares, and the
 * project's instructions. Only the walk is kept across streamed deltas — a
 * moving window or a new project instruction recomputes it.
 */
export function useContextTrim(threadId: string): TrimCut | null {
  const session = useChat((s) => s.session)
  const settings = useChat((s) => s.settings)
  const projects = useChat((s) => s.projects)
  const modelMeta = useChat((s) => s.modelMeta)
  const liveNodeId = useChat((s) => liveNodeForSession(s.runs, s.session?.id))
  const preset = session && settings ? resolvePreset(session, settings, threadId) : undefined
  const meta = preset ? modelMeta[`${preset.providerId}:${preset.model}`] : undefined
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
  const scope = session ? projectScope(projects, session) : {}
  const prompts = settings?.preferences?.prompt
  // Same shape as the request's plan, and the same identity rule: it changes
  // only when the fixed cost does, not on every render.
  const plan = useMemo(
    () =>
      requestPlan({
        ...(prompts ? { prompts } : {}),
        ...scope
      }),
    [scope.root, scope.instructions, prompts]
  )
  return useTrimmedCut(session, threadId, limit, plan, liveNodeId)
}

interface CachedCut {
  session: Session
  threadId: string
  plan: RequestPlan
  limit: number
  cut: TrimCut | null
}

function useTrimmedCut(
  session: Session | null,
  threadId: string,
  limit: number,
  plan: RequestPlan,
  liveNodeId?: string
): TrimCut | null {
  const cache = useRef<CachedCut | null>(null)
  if (!session || limit <= 0 || !session.threads[threadId]) return null
  const cached = cache.current
  const cut =
    cached &&
    cached.threadId === threadId &&
    cached.plan === plan &&
    cached.limit === limit &&
    onlyLiveChanged(cached.session, session, liveNodeId)
      ? cached.cut
      : trimCut(session, threadId, limit, undefined, plan.reserve, plan.options)
  cache.current = { session, threadId, plan, limit, cut }
  return cut
}
