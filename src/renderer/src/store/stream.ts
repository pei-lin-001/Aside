import { attachmentGate, attachmentRefusal } from '../../../shared/attachments'
import { sessionProjectId } from '../../../shared/docRef'
import type { Notice } from '../../../shared/notice'
import type {
  AttachmentRef,
  MessageQuote,
  ModelMeta,
  Preset,
  Project,
  Provider,
  Session,
  Settings
} from '../../../shared/types'
import { requestPlan } from '../documentContext'
import { permissionFor, permissionSource } from '../permission'
import { resolvePreset, resolveThinking, sendBlocker } from '../presets'
import * as tree from '../session'
import { uid } from '../session'
import {
  activeRunForThread,
  addRun,
  applyDelta,
  patchRun,
  removeRun,
  runsOfSession,
  runSession,
  settleStoppedNode,
  stopRun,
  writeRunSession,
  type DeltaChunk,
  type StreamRun
} from '../streamRuns'
import { rawErrorText, reportError, textNotice } from './notice'
import { createPartialSaves } from '../partialSave'
import { persist } from './persist'
import type { SliceCreator, StoreGet, StoreSet, StreamSlice } from './types'

/** Prose arrives far faster than React should repaint; coalesce per frame. */
const chunks = new Map<string, DeltaChunk>()
let frame = 0

/**
 * The answer is on screen seconds before it is finished. One save per window,
 * never overlapping, through the same atomic path as every other save; the
 * final save at the end of the turn still carries the whole thing, and cancels
 * anything this one was still waiting to write.
 */
const partialSaves = createPartialSaves<Session>({
  windowMs: 2000,
  write: (session) => persist(session, true)
})

/** A turn just ended (or was stopped): its final save replaces any partial. */
export function cancelPartialSave(sessionId: string): void {
  partialSaves.cancel(sessionId)
}

/** A tool row is worth a crash-safe save too, even in a round with no prose. */
export function requestPartialSave(session: Session): void {
  partialSaves.request(session.id, session)
}

function nextFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  // Node has no frame clock; the store's own tests never reach this path.
  return setTimeout(callback, 16) as unknown as number
}

/**
 * Lands every buffered frame of output. `only` is used before a tool row or a
 * final event, so that run's queued prose is in place before what came after it.
 */
export function flushDeltas(set: StoreSet, get: StoreGet, only?: string): void {
  if (only !== undefined && !chunks.has(only)) return
  if (only === undefined) {
    if (frame) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      else clearTimeout(frame)
      frame = 0
    }
    if (!chunks.size) return
  }
  const ids = only !== undefined ? [only] : [...chunks.keys()]
  for (const requestId of ids) {
    const chunk = chunks.get(requestId)
    if (!chunk) continue
    chunks.delete(requestId)
    if (!chunk.answer && !chunk.thinking) continue
    const state = get()
    const run = state.runs[requestId]
    // A stopped run's queued prose was landed when it was stopped.
    if (!run || run.stopped) continue
    const session = runSession(state, run)
    if (!session) continue
    const applied = applyDelta(session, run, chunk)
    if (applied.session === session && applied.run === run) continue
    set({
      ...writeRunSession(state, applied.session),
      ...(applied.run !== run ? patchRun(state, applied.run) : {})
    })
    // A crash from here on leaves at most one window of words unsaved.
    partialSaves.request(applied.session.id, applied.session)
  }
}

export function queueDelta(
  set: StoreSet,
  get: StoreGet,
  requestId: string,
  channel: 'answer' | 'thinking',
  text: string
): void {
  const state = get()
  const run = state.runs[requestId]
  if (!run || run.stopped || !text) return
  // Stamp the first token as it arrives, not when the frame flushes: the live
  // estimate divides by the time since this moment.
  if (run.firstTokenAt === undefined)
    set(patchRun(state, { ...run, firstTokenAt: Date.now() }))
  const chunk = chunks.get(requestId) ?? { answer: '', thinking: '' }
  chunk[channel] += text
  chunks.set(requestId, chunk)
  if (!frame)
    frame = nextFrame(() => {
      frame = 0
      flushDeltas(set, get)
    })
}

export const streamSlice: SliceCreator<StreamSlice> = (set, get) => {
  /** Fires one request into an existing assistant node — shared by send and retry. */
  async function streamInto(sessionId: string, threadId: string, nodeId: string) {
    const start = get()
    const session = start.session?.id === sessionId ? start.session : start.liveSessions[sessionId]
    const settings = start.settings
    if (!session || !settings) return
    // One request per thread: another conversation (or this conversation's
    // other column) may already be running, and it is not in the way.
    if (activeRunForThread(start.runs, sessionId, threadId)) return
    const preset = resolvePreset(session, settings, threadId)
    const provider = preset && settings.providers.find((item) => item.id === preset.providerId)
    if (!preset || !provider) {
      // send and retry refuse before this, so this is a preset or provider deleted
      // in between. Returning silently would leave an empty answer with no reason.
      const next = tree.patchNode(session, nodeId, {
        error: '预设或供应商不在了，重新选一个'
      })
      set(writeRunSession(start, next))
      await persist(next, true)
      return
    }
    const requestId = uid()
    // The project the tools run in lives in the session itself; a file is no
    // longer what decides it.
    const projectId = sessionProjectId(session)
    const root = projectId
      ? start.projects.find((project) => project.id === projectId)?.root
      : undefined
    const run: StreamRun = { requestId, sessionId, threadId, nodeId }
    set({ ...addRun(get(), run), notice: null })
    const meta = await get().ensureModelMeta(preset.providerId, preset.model)
    // The probe can take seconds. Everything the request is built from is read
    // after it, so a level picked during the wait is the one that gets sent.
    const live = get()
    const liveRun = live.runs[requestId]
    if (!liveRun || liveRun.stopped) return
    // The conversation may have left the screen while the probe ran. The run
    // still belongs to it, and reads its live copy rather than the open slot.
    const target = runSession(live, liveRun)
    if (!target) return
    const liveSettings = live.settings ?? settings
    const selectedThinking = resolveThinking(target, liveSettings, threadId)
    const think = meta?.values?.includes(selectedThinking) ? selectedThinking : ''
    const prompts = liveSettings.preferences?.prompt
    const built = requestPlan({
      ...(prompts ? { prompts } : {}),
      ...(root ? { root } : {})
    })
    // The mode the turn runs under. It travels with the request and never with
    // the tool list or the prompt, so switching it cannot cost a cache hit.
    const permission = permissionFor({
      source: permissionSource(target, threadId),
      settings: liveSettings
    })
    const limit = tree.effectiveContextLimit(
      preset.contextLimit,
      meta?.contextLength,
      tree.capEndpoint(provider, preset.model)
    )
    const contextLimit = tree.requestContextLimit(
      preset.contextLimit,
      meta?.contextLength,
      tree.capEndpoint(provider, preset.model)
    )
    try {
      const before = get()
      const current = before.runs[requestId]
      // A stop that arrived during the probe sends nothing at all: main has no
      // request to abort, so no final event would ever close it.
      if (!current || current.stopped) return
      set(patchRun(before, { ...current, started: true }))
      await window.api.chat({
        requestId,
        sessionId,
        provider,
        model: preset.model,
        temperature: preset.temperature,
        permission,
        ...(think ? { think } : {}),
        ...(root ? { root } : {}),
        ...(contextLimit ? { contextLimit } : {}),
        ...(prompts ? { prompts } : {}),
        // A branch says what it is, and a file aside carries its text, inside
        // the first question; the inherited prefix stays a cache hit.
        messages: tree.contextMessages(
          target,
          threadId,
          limit,
          nodeId,
          built.reserve,
          built.options
        )
      })
    } catch (error) {
      const now = get()
      const current = now.runs[requestId]
      if (!current || current.stopped) return
      const currentSession = runSession(now, current)
      if (!currentSession) return
      const next = tree.patchNode(currentSession, current.nodeId, { error: rawErrorText(error) })
      set({ ...writeRunSession(now, next), ...removeRun(now, requestId) })
      // The error is only on screen otherwise; reopening the conversation would
      // bring back the empty node without it.
      await persist(next, true)
    }
  }

  /** What a send must pass before any node exists; a refusal names why. */
  async function admit(
    threadId: string,
    text: string,
    attachments: AttachmentRef[] | undefined,
    quotes: MessageQuote[] | undefined
  ): Promise<{ ok: true } | { ok: false; notice?: Notice }> {
    const { session, settings } = get()
    if (!session || !settings) return { ok: false }
    if (activeRunForThread(get().runs, session.id, threadId)) return { ok: false }
    if (!text.trim() && !attachments?.length && !quotes?.length) return { ok: false }

    const blocked = sendBlocker(session, settings, threadId)
    if (blocked) return { ok: false, notice: blocked }
    // The blocker just proved this thread has a preset behind a live provider.
    const preset = resolvePreset(session, settings, threadId)!
    const provider = settings.providers.find((item) => item.id === preset.providerId)!

    // Capability is read before anything is written: a known text-only model
    // must refuse an image here, not after a node and a request exist. Unknown
    // models (and custom endpoints) pass and let the server answer. The check
    // covers inherited and earlier questions too: they are replayed in this
    // request just like the files in the tray.
    const hasContextRefs = tree
      .contextMessages(session, threadId)
      .some((message) => message.role === 'user' && message.attachments?.length)
    if (attachments?.length || hasContextRefs) {
      const meta = await get().ensureModelMeta(preset.providerId, preset.model)
      const live = get()
      if (
        !live.session ||
        live.session.id !== session.id ||
        activeRunForThread(live.runs, session.id, threadId)
      )
        return { ok: false }
      const allRefs = [
        ...requestAttachments({
          session,
          settings,
          projects: live.projects,
          threadId,
          preset,
          provider,
          meta
        }),
        ...(attachments ?? [])
      ]
      if (allRefs.length) {
        const refusal = attachmentRefusal(
          allRefs,
          attachmentGate(provider, preset.model, meta?.vision)
        )
        if (refusal) return { ok: false, notice: textNotice(refusal) }
      }
    }
    return { ok: true }
  }

  /**
   * The turn itself: the question, the empty answer, the save, the request.
   *
   * Split from `admit` so a refused send leaves no node behind.
   */
  async function writeTurn(
    threadId: string,
    text: string,
    attachments: AttachmentRef[] | undefined,
    quotes: MessageQuote[] | undefined
  ): Promise<boolean> {
    // The capability probe can take seconds; a preset picked meanwhile belongs
    // to the question that is about to be written, not to the one the gate
    // began with.
    const live = get()
    if (!live.session || !live.settings) return false
    if (activeRunForThread(live.runs, live.session.id, threadId)) return false
    const base = live.session
    const active = resolvePreset(base, live.settings, threadId)
    if (!active) return false

    const userId = uid()
    const nodeId = uid()
    let next = tree.appendNode(base, threadId, {
      id: userId,
      role: 'user',
      content: text.trim(),
      ...(quotes?.length ? { quotes } : {}),
      ...(attachments?.length ? { attachments } : {}),
      createdAt: Date.now()
    })
    next = tree.appendNode(next, threadId, {
      id: nodeId,
      role: 'assistant',
      content: '',
      reasoning: '',
      presetId: active.id,
      model: active.model,
      providerId: active.providerId,
      streaming: true,
      createdAt: Date.now()
    })

    set({ session: next, notice: null })
    // A legacy document session is already `named`, so no title request
    // refreshes the rail for it: the first save that puts it on disk is what
    // lists it there.
    const listIfNew = async (): Promise<void> => {
      if (get().sessions.some((meta) => meta.id === next.id)) return
      try {
        set({ sessions: await window.api.listSessions() })
      } catch (error) {
        reportError(error, { what: '读取对话列表' })
      }
    }
    void persist(next).then((saved) => (saved ? listIfNew() : undefined))
    await streamInto(next.id, threadId, nodeId)
    // A later save can clear the debounce this first one was waiting on, and
    // its promise would never settle; the turn's own saves have landed by now.
    void listIfNew()
    return true
  }

  return {
    async send(threadId, text, attachments, quotes) {
      const gate = await admit(threadId, text, attachments, quotes)
      if (!gate.ok) {
        if (gate.notice) set({ notice: gate.notice })
        return false
      }
      return writeTurn(threadId, text, attachments, quotes)
    },

    async retry(threadId) {
      const { session } = get()
      if (!session) return
      if (activeRunForThread(get().runs, session.id, threadId)) return
      const thread = session.threads[threadId]
      const last = thread?.nodeIds.at(-1)
      const node = last ? session.nodes[last] : undefined
      // Only an answer can be regenerated; a dangling question is a deleted answer.
      if (!node || node.role !== 'assistant') return
      if (tree.threadsForkedAt(session, node.id).length) {
        set({ notice: textNotice('这条回答已有分支，在分支里重试') })
        return
      }
      const { settings } = get()
      if (!settings) return
      // Checked before resetAnswer: a deleted preset would otherwise clear a good
      // answer, send nothing, and show no reason.
      const blocked = sendBlocker(session, settings, threadId)
      if (blocked) {
        set({ notice: blocked })
        return
      }
      // The answer is regenerated by whatever preset is current now, so the
      // record of who answered is overwritten rather than kept from the first try.
      const preset = resolvePreset(session, settings, threadId)!
      const provider = settings.providers.find((item) => item.id === preset.providerId)
      // Retry keeps the question's files, and the inherited history's files are
      // replayed too. If the preset changed to a model that cannot take them,
      // refuse before clearing the answer it was about to replace.
      const hasContextRefs = tree
        .contextMessages(session, threadId, 0, node.id)
        .some((message) => message.role === 'user' && message.attachments?.length)
      if (provider && hasContextRefs) {
        const meta = await get().ensureModelMeta(preset.providerId, preset.model)
        const live = get()
        if (
          !live.session ||
          live.session.id !== session.id ||
          activeRunForThread(live.runs, session.id, threadId)
        )
          return
        const allRefs = requestAttachments({
          session,
          settings,
          projects: live.projects,
          threadId,
          preset,
          provider,
          meta,
          excludeNodeId: node.id
        })
        if (allRefs.length) {
          const refusal = attachmentRefusal(
            allRefs,
            attachmentGate(provider, preset.model, meta?.vision)
          )
          if (refusal) {
            set({ notice: textNotice(refusal) })
            return
          }
        }
      }
      // The probe above can take seconds; the preset picked meanwhile is the one
      // that will answer this retry.
      const live = get()
      if (!live.session || !live.settings || live.session.id !== session.id) return
      if (activeRunForThread(live.runs, session.id, threadId)) return
      const base = live.session
      const active = resolvePreset(base, live.settings, threadId)!
      const next = tree.patchNode(tree.resetAnswer(base, node.id), node.id, {
        presetId: active.id,
        model: active.model,
        providerId: active.providerId,
        streaming: true,
        stopped: undefined
      })
      set({ session: next, notice: null })
      await streamInto(next.id, threadId, node.id)
    },

    /**
     * A stop belongs to one thread. Other conversations, and another column of
     * this conversation, keep running.
     */
    stop(threadId) {
      const state = get()
      const session = state.session
      if (!session) return
      const targets = runsOfSession(state.runs, session.id).filter(
        (run) => !run.stopped && (threadId === undefined || run.threadId === threadId)
      )
      if (!targets.length) return

      for (const target of targets) {
        // Land the prose that was already on screen before the turn is closed.
        flushDeltas(set, get, target.requestId)
        const live = get()
        const run = live.runs[target.requestId]
        if (!run) continue
        if (run.started) window.api.abort(run.requestId)
        const current = runSession(live, run)
        if (current) {
          const stopped = settleStoppedNode(current, run, Date.now())
          set(writeRunSession(live, stopped))
        }
        if (run.started) {
          // The main process still owes this turn's final rows; keep the run so
          // they land on its node, closed, rather than in the bin.
          set(stopRun(get(), run.requestId))
        } else {
          // Nothing was sent, so no final event will ever close it.
          set(removeRun(get(), run.requestId))
        }
      }
      const after = get()
      const final = after.session?.id === session.id ? after.session : after.liveSessions[session.id]
      // The stop's own save is the last word; a partial still waiting must not
      // land after it and put the node back into its streaming state.
      cancelPartialSave(session.id)
      if (final) void persist(final, true)
    },

    approveTool(callId, allow) {
      const state = get()
      // The call names its request through the run whose answer holds it: two
      // conversations may be parked on an approval at the same time.
      for (const run of Object.values(state.runs)) {
        if (run.stopped) continue
        const session = runSession(state, run)
        const node = session?.nodes[run.nodeId]
        if (node?.parts?.some((part) => part.kind === 'tool' && part.call.id === callId)) {
          window.api.approveTool(run.requestId, callId, allow)
          return
        }
      }
    },

    abortAll() {
      const state = get()
      for (const run of Object.values(state.runs)) window.api.abort(run.requestId)
      set({ runs: {}, liveSessions: {} })
    }
  }
}

/**
 * Every attachment the next request will actually replay. It uses the same
 * trim as `streamInto`: a file in a message the context window drops is not
 * sent and must not block the send. The tray's new refs are added by the caller.
 */
function requestAttachments(input: {
  session: Session
  settings: Settings
  projects: Project[]
  threadId: string
  preset: Preset
  provider: Provider
  meta: ModelMeta | null
  excludeNodeId?: string
}): AttachmentRef[] {
  const projectId = sessionProjectId(input.session)
  const root = projectId
    ? input.projects.find((project) => project.id === projectId)?.root
    : undefined
  const prompts = input.settings.preferences?.prompt
  const limit = tree.effectiveContextLimit(
    input.preset.contextLimit,
    input.meta?.contextLength,
    tree.capEndpoint(input.provider, input.preset.model)
  )
  const built = requestPlan({
    ...(prompts ? { prompts } : {}),
    ...(root ? { root } : {})
  })
  const refs: AttachmentRef[] = []
  for (const message of tree.contextMessages(
    input.session,
    input.threadId,
    limit,
    input.excludeNodeId,
    built.reserve,
    built.options
  ))
    if (message.role === 'user') refs.push(...(message.attachments ?? []))
  return refs
}
