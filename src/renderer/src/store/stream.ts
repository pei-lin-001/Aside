import { attachmentGate, attachmentRefusal } from '../../../shared/attachments'
import { continuationMessages } from '../../../shared/continuation'
import {
  pushVersion,
  snapshotAnswer,
  switchVersion as switchAnswerVersion
} from '../../../shared/answerVersions'
import { projectScope, sessionProjectId } from '../../../shared/docRef'
import type { Notice } from '../../../shared/notice'
import type {
  AttachmentRef,
  MessageNode,
  MessageQuote,
  ModelMeta,
  Preset,
  Project,
  Provider,
  Session,
  Settings
} from '../../../shared/types'
import { requestPlan } from '../documentContext'
import { manuscriptForSend } from '../writing/manuscriptAsk'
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

/**
 * What replacing an answer must pass: the thread is idle, the answer has no
 * forks (a fork's anchor points into the text a retry would replace), a preset
 * can send, and the model can take every file the request will replay. A
 * capability probe may take seconds, so the caller reads the session again
 * afterwards before it changes anything.
 */
async function replacementGate(
  get: StoreGet,
  threadId: string,
  node: MessageNode,
  forkedNotice: string
): Promise<{ ok: true } | { ok: false; notice?: Notice }> {
  const start = get()
  const session = start.session
  const settings = start.settings
  if (!session || !settings) return { ok: false }
  if (activeRunForThread(start.runs, session.id, threadId)) return { ok: false }
  if (tree.threadsForkedAt(session, node.id).length)
    return { ok: false, notice: textNotice(forkedNotice) }
  // Checked before anything is cleared: a deleted preset would otherwise erase
  // a good answer, send nothing, and show no reason.
  const blocked = sendBlocker(session, settings, threadId)
  if (blocked) return { ok: false, notice: blocked }
  const preset = resolvePreset(session, settings, threadId)!
  const provider = settings.providers.find((item) => item.id === preset.providerId)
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
      return { ok: false }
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
      const refusal = attachmentRefusal(allRefs, attachmentGate(provider, preset.model, meta?.vision))
      if (refusal) return { ok: false, notice: textNotice(refusal) }
    }
  }
  return { ok: true }
}

export const streamSlice: SliceCreator<StreamSlice> = (set, get) => {
  /** Fires one request into an existing assistant node — shared by send, retry and continue. */
  async function streamInto(
    sessionId: string,
    threadId: string,
    nodeId: string,
    options?: { continueFrom?: string }
  ) {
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
    // longer what decides it. Its instructions are read with it after the probe.
    const run: StreamRun = {
      requestId,
      sessionId,
      threadId,
      nodeId,
      ...(options?.continueFrom ? { continueFrom: options.continueFrom } : {})
    }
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
    // The live project list: an instruction saved while the probe ran is the
    // one this turn sends.
    const liveScope = projectScope(live.projects, target)
    const built = requestPlan({
      ...(prompts ? { prompts } : {}),
      ...liveScope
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
        ...liveScope,
        ...(contextLimit ? { contextLimit } : {}),
        ...(prompts ? { prompts } : {}),
        // A branch says what it is, and a file aside carries its text, inside
        // the first question; the inherited prefix stays a cache hit.
        messages: (() => {
          const kept = tree.contextMessages(
            target,
            threadId,
            limit,
            nodeId,
            built.reserve,
            built.options
          )
          // 继续 sends the words already in the answer as the assistant's own
          // turn, followed by a user turn that asks for the rest — the only shape
          // every supported protocol accepts (see shared/continuation.ts). Neither
          // is a message on screen: the run appends to the same node.
          return options?.continueFrom
            ? continuationMessages(kept, options.continueFrom)
            : kept
        })()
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
    // The manuscript on screen is part of the question, not of the prompt: the
    // draft travels with the message that needs it, and `manuscriptForSend`
    // decides whether this question is the one that has to carry it.
    const manuscript = manuscriptForSend({
      openDoc: live.openDoc,
      session: base,
      threadId,
      ...(quotes?.length ? { quotes } : {})
    })
    let next = tree.appendNode(base, threadId, {
      id: userId,
      role: 'user',
      content: text.trim(),
      ...(quotes?.length ? { quotes } : {}),
      ...(manuscript ? { manuscript } : {}),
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
      const thread = session.threads[threadId]
      const last = thread?.nodeIds.at(-1)
      const node = last ? session.nodes[last] : undefined
      // Only an answer can be regenerated; a dangling question is a deleted answer.
      if (!node || node.role !== 'assistant') return
      const gate = await replacementGate(get, threadId, node, '这条回答已有分支，在分支里重试')
      if (!gate.ok) {
        if (gate.notice) set({ notice: gate.notice })
        return
      }
      // The probe above can take seconds: the turn picked meanwhile is the one
      // this retry replaces, and the preset picked meanwhile is the one that
      // answers it. A fork made in the wait also refuses the retry.
      const live = get()
      if (!live.session || !live.settings || live.session.id !== session.id) return
      if (activeRunForThread(live.runs, live.session.id, threadId)) return
      if (live.session.threads[threadId]?.nodeIds.at(-1) !== node.id) return
      if (tree.threadsForkedAt(live.session, node.id).length) return
      const base = live.session
      const active = resolvePreset(base, live.settings, threadId)
      if (!active) return
      const question = tree.questionBefore(base, node.id)
      // The answer is regenerated by whatever preset is current now, so the
      // record of who answered is overwritten rather than kept from the first
      // try. The attempt being replaced is kept as a version, with the question
      // it answered, so ‹ can bring it back.
      const cleared = tree.resetAnswer(base, node.id)
      // The failure that started this retry stays on the node while it runs: the
      // row says why in one line, and 详情 is one click away from the first
      // failure instead of only after the last one. The first token clears it.
      const failed = base.nodes[node.id]?.error
      const next = tree.patchNode(cleared, node.id, {
        ...pushVersion(
          base.nodes[node.id],
          snapshotAnswer(cleared.nodes[node.id]),
          question
        ),
        presetId: active.id,
        model: active.model,
        providerId: active.providerId,
        streaming: true,
        stopped: undefined,
        ...(failed ? { error: failed } : {})
      })
      set({ session: next, notice: null })
      await streamInto(next.id, threadId, node.id)
    },

    /**
     * Replaces the last question and answers it again. The turn being replaced
     * (answer plus the question it answered) stays as a version, so switching
     * back shows the old words in the bubble; quotes and attachments belong to
     * the question node and are left untouched.
     */
    async editQuestion(threadId, text) {
      const trimmed = text.trim()
      if (!trimmed) return false
      const { session } = get()
      if (!session) return false
      const thread = session.threads[threadId]
      const ids = thread?.nodeIds ?? []
      const answerId = ids.at(-1)
      const questionId = ids.at(-2)
      if (!answerId || !questionId) return false
      const answer = session.nodes[answerId]
      const question = session.nodes[questionId]
      // Only a complete last turn: a dangling question has no answer to keep.
      if (!answer || answer.role !== 'assistant' || !question || question.role !== 'user')
        return false
      const before = question.content
      if (trimmed === before.trim()) return true
      const gate = await replacementGate(get, threadId, answer, '这条回答已有分支，不能修改问题')
      if (!gate.ok) {
        if (gate.notice) set({ notice: gate.notice })
        return false
      }
      const live = get()
      if (!live.session || !live.settings || live.session.id !== session.id) return false
      if (activeRunForThread(live.runs, live.session.id, threadId)) return false
      if (live.session.threads[threadId]?.nodeIds.at(-1) !== answerId) return false
      if (tree.threadsForkedAt(live.session, answerId).length) return false
      const base = live.session
      const active = resolvePreset(base, live.settings, threadId)
      if (!active) return false
      const oldQuestion = base.nodes[questionId]?.content ?? before
      const cleared = tree.resetAnswer(base, answerId)
      const next = tree.patchNode(
        tree.patchNode(cleared, answerId, {
          ...pushVersion(
            base.nodes[answerId],
            snapshotAnswer(cleared.nodes[answerId]),
            oldQuestion
          ),
          presetId: active.id,
          model: active.model,
          providerId: active.providerId,
          streaming: true,
          stopped: undefined
        }),
        questionId,
        { content: trimmed }
      )
      set({ session: next, notice: null })
      await streamInto(next.id, threadId, answerId)
      return true
    },

    /**
     * One stored attempt becomes the answer on screen. The bubble is rewritten
     * to the question that attempt answered; later turns are not touched. A
     * fork is refused because its anchor points into the active text.
     */
    async switchVersion(threadId, nodeId, index) {
      const { session } = get()
      if (!session) return
      if (activeRunForThread(get().runs, session.id, threadId)) return
      const node = session.nodes[nodeId]
      if (!node || node.role !== 'assistant') return
      if (tree.threadsForkedAt(session, nodeId).length) return
      if ((node.versions?.length ?? 0) < 2) return
      const thread = session.threads[threadId]
      const at = thread?.nodeIds.indexOf(nodeId) ?? -1
      const questionId = thread && at > 0 ? thread.nodeIds[at - 1] : undefined
      const questionNode = questionId ? session.nodes[questionId] : undefined
      const current = questionNode?.role === 'user' ? questionNode.content : ''
      const switched = switchAnswerVersion(node, index, current)
      if (switched.node === node) return
      let next = tree.patchNode(session, nodeId, switched.node)
      if (questionId && switched.question !== current)
        next = tree.patchNode(next, questionId, { content: switched.question })
      // The session total counts the answer on screen; another version may have
      // cost something else.
      next = { ...next, usage: tree.totalUsage(next) }
      set({ session: next, notice: null })
      // A switch is the reader's arrangement of the turn; a crash right after it
      // must not reopen the other version.
      await persist(next, true)
    },

    /**
     * Carries a stopped answer on. The answer stays one node and one round: its
     * words are prefilled as the assistant's last turn, and whatever arrives is
     * appended to them. No version is pushed, because nothing is replaced.
     */
    async continueAnswer(threadId) {
      const { session, settings } = get()
      if (!session || !settings) return false
      const thread = session.threads[threadId]
      const last = thread?.nodeIds.at(-1)
      const node = last ? session.nodes[last] : undefined
      if (!node || node.role !== 'assistant') return false
      if (!node.stopped || !node.content.trim()) return false
      if (activeRunForThread(get().runs, session.id, threadId)) return false
      const blocked = sendBlocker(session, settings, threadId)
      if (blocked) {
        set({ notice: blocked })
        return false
      }
      // The gate above may have taken a probe's worth of time; the live turn is
      // the one this continues, and the preset picked meanwhile answers it.
      const live = get()
      if (!live.session || live.session.id !== session.id) return false
      if (live.session.threads[threadId]?.nodeIds.at(-1) !== node.id) return false
      if (activeRunForThread(live.runs, live.session.id, threadId)) return false
      const active = resolvePreset(live.session, live.settings ?? settings, threadId)
      if (!active) return false
      const base = live.session
      const next = tree.patchNode(base, node.id, {
        streaming: true,
        stopped: undefined,
        presetId: active.id,
        model: active.model,
        providerId: active.providerId
      })
      set({ session: next, notice: null })
      await streamInto(next.id, threadId, node.id, { continueFrom: node.content })
      return true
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
  const scope = projectId ? projectScope(input.projects, input.session) : {}
  const prompts = input.settings.preferences?.prompt
  const limit = tree.effectiveContextLimit(
    input.preset.contextLimit,
    input.meta?.contextLength,
    tree.capEndpoint(input.provider, input.preset.model)
  )
  const built = requestPlan({
    ...(prompts ? { prompts } : {}),
    ...scope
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
