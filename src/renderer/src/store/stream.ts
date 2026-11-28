import { attachmentGate, attachmentRefusal } from '../../../shared/attachments'
import { docKey, normalizeDocPath, sessionProjectId } from '../../../shared/docRef'
import type { Notice } from '../../../shared/notice'
import type {
  AttachmentRef,
  ModelMeta,
  Part,
  Preset,
  Project,
  Provider,
  Session,
  Settings
} from '../../../shared/types'
import { processDuration } from '../answerParts'
import { requestPlan, type OpenDocument } from '../documentContext'
import { resolvePreset, resolveThinking, sendBlocker } from '../presets'
import * as tree from '../session'
import { uid } from '../session'
import { rawErrorText, reportError, textNotice } from './notice'
import { persist } from './persist'
import type { OpenDoc, SliceCreator, StoreGet, StoreSet, StreamSlice } from './types'

/**
 * Requests the reader stopped: the turn is closed in the UI, but the main
 * process still has to report the final state of a tool it was running and the
 * wire of a round that ran before the stop. Those events land on the node.
 */
export const settling = new Map<string, { sessionId: string; nodeId: string }>()

// Deltas arrive far faster than React should repaint; coalesce per frame.
let deltaBuffer = { answer: '', thinking: '' }
let deltaFrame = 0
/** A tool ran since the last prose, so the next prose starts a new paragraph. */
let proseAfterTool = false

/** A tool ran between two prose runs; the next prose starts a new paragraph. */
export function noteToolCall(): void {
  proseAfterTool = true
}

export function flushDelta(set: StoreSet, get: StoreGet) {
  if (deltaFrame) {
    cancelAnimationFrame(deltaFrame)
    deltaFrame = 0
  }
  const chunk = deltaBuffer
  deltaBuffer = { answer: '', thinking: '' }
  const { session, stream } = get()
  if (!session || !stream || (!chunk.answer && !chunk.thinking)) return
  const node = session.nodes[stream.nodeId]
  if (!node) return
  // Within one frame: the thinking that produced this prose comes first.
  let parts = node.parts
  if (chunk.thinking) parts = appendPart(parts, 'reasoning', chunk.thinking)
  if (chunk.answer) parts = appendPart(parts, 'text', chunk.answer)
  const joiner = chunk.answer ? tree.roundJoiner(node.content, chunk.answer, proseAfterTool) : ''
  if (chunk.answer) proseAfterTool = false
  // The first prose after the process ends the clock the header was showing;
  // write it once so a settled message keeps its 用时.
  const processMs = chunk.answer
    ? processDuration({ createdAt: node.createdAt, parts, processMs: node.processMs }, Date.now())
    : undefined
  set({
    session: tree.patchNode(session, stream.nodeId, {
      content: node.content + joiner + chunk.answer,
      reasoning: (node.reasoning ?? '') + chunk.thinking,
      ...(parts ? { parts } : {}),
      ...(processMs !== undefined ? { processMs } : {})
    })
  })
}

/** A stream keeps flowing into whichever part of its own kind is currently last. */
function appendPart(
  parts: Part[] | undefined,
  kind: 'text' | 'reasoning',
  text: string
): Part[] {
  const list = parts ?? []
  if (!text) return list
  const last = list[list.length - 1]
  if (last?.kind === kind) return [...list.slice(0, -1), { kind, text: last.text + text }]
  return [...list, { kind, text }]
}

export function queueDelta(
  set: StoreSet,
  get: StoreGet,
  channel: 'answer' | 'thinking',
  text: string
) {
  // Stamp the first token as it arrives, not when the frame flushes: the live
  // estimate divides by the time since this moment.
  const { stream } = get()
  if (text && stream && stream.firstTokenAt === undefined)
    set({ stream: { ...stream, firstTokenAt: Date.now() } })
  deltaBuffer[channel] += text
  if (!deltaFrame) deltaFrame = requestAnimationFrame(() => flushDelta(set, get))
}

export const streamSlice: SliceCreator<StreamSlice> = (set, get) => {
  /** Fires one request into an existing assistant node — shared by send and retry. */
  async function streamInto(
    threadId: string,
    nodeId: string,
    snapshot: OpenDocument | undefined
  ) {
    const { session, settings } = get()
    if (!session || !settings) return
    const preset = resolvePreset(session, settings, threadId)
    const provider = preset && settings.providers.find((item) => item.id === preset.providerId)
    if (!preset || !provider) {
      // send and retry refuse before this, so this is a preset or provider deleted
      // in between. Returning silently would leave an empty answer with no reason.
      const next = tree.patchNode(session, nodeId, {
        error: '预设或供应商不在了，重新选一个'
      })
      set({ session: next })
      await persist(next, true)
      return
    }
    const requestId = uid()
    // A document session has no `projectId` of its own; the file's project is
    // where its tools run, so the sandbox and tool schemas come from there.
    const projectId = sessionProjectId(session)
    const root = projectId
      ? get().projects.find((project) => project.id === projectId)?.root
      : undefined
    proseAfterTool = false
    set({ stream: { requestId, nodeId }, notice: null })
    const meta = await get().ensureModelMeta(preset.providerId, preset.model)
    const limit = tree.effectiveContextLimit(
      preset.contextLimit,
      meta?.contextLength,
      tree.capEndpoint(provider, preset.model)
    )
    // The probe can take seconds. Everything the request is built from is read
    // after it, so a level picked during the wait is the one that gets sent.
    const live = get()
    if (!live.session || live.stream?.requestId !== requestId) return
    const selectedThinking = resolveThinking(live.session, live.settings ?? settings, threadId)
    const think = meta?.values?.includes(selectedThinking) ? selectedThinking : ''
    const prompts = live.settings?.preferences?.prompt
    const built = requestPlan({
      ...(prompts ? { prompts } : {}),
      ...(root ? { root } : {}),
      limit,
      ...(snapshot ? { snapshot } : {})
    })
    const contextLimit = tree.requestContextLimit(
      preset.contextLimit,
      meta?.contextLength,
      tree.capEndpoint(provider, preset.model)
    )
    try {
      if (get().stream?.requestId !== requestId) return
      await window.api.chat({
        requestId,
        provider,
        model: preset.model,
        temperature: preset.temperature,
        ...(think ? { think } : {}),
        ...(root ? { root } : {}),
        ...(contextLimit ? { contextLimit } : {}),
        ...(prompts ? { prompts } : {}),
        // The document is the shared system prefix of every aside on it; the
        // renderer owns its text, so the main process receives the section.
        ...(built.document ? { document: built.document } : {}),
        // A branch says what it is inside its first question, not in the system
        // prompt, so the inherited prefix stays a cache hit.
        messages: tree.contextMessages(
          live.session,
          threadId,
          limit,
          nodeId,
          built.reserve,
          built.options
        )
      })
    } catch (error) {
      const live = get()
      if (!live.session || live.stream?.requestId !== requestId) return
      const next = tree.patchNode(live.session, nodeId, { error: rawErrorText(error) })
      set({ session: next, stream: null })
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
    snapshot: OpenDocument | undefined
  ): Promise<{ ok: true } | { ok: false; notice?: Notice }> {
    const { session, settings, stream, openDoc } = get()
    if (!session || !settings || stream) return { ok: false }
    if (!text.trim() && !attachments?.length) return { ok: false }

    // A document's question is about a text the request has to carry. Refusing
    // here keeps a send from leaving an aside behind that says nothing about
    // anything, and each sentence says what to do about it.
    const docBlocked = documentBlocker(session, openDoc)
    if (docBlocked) return { ok: false, notice: docBlocked }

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
      if (!live.session || live.session.id !== session.id || live.stream) return { ok: false }
      const allRefs = [
        ...requestAttachments({
          session,
          settings,
          projects: live.projects,
          threadId,
          preset,
          provider,
          meta,
          ...(snapshot ? { snapshot } : {})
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
   * Split from `admit` so a refused send leaves no node behind — asking about a
   * passage that cannot be sent must not leave an empty aside first.
   */
  async function writeTurn(
    threadId: string,
    text: string,
    attachments: AttachmentRef[] | undefined,
    snapshot: OpenDocument | undefined
  ): Promise<boolean> {
    // The capability probe can take seconds; a preset picked meanwhile belongs
    // to the question that is about to be written, not to the snapshot the
    // gate began with.
    const live = get()
    if (!live.session || !live.settings || live.stream) return false
    const base = live.session
    const active = resolvePreset(base, live.settings, threadId)
    if (!active) return false

    const userId = uid()
    const nodeId = uid()
    let next = tree.appendNode(base, threadId, {
      id: userId,
      role: 'user',
      content: text.trim(),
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
      createdAt: Date.now()
    })

    set({ session: next, notice: null })
    // A document session is already `named`, so no title request refreshes the
    // rail for it: the first save that puts it on disk is what lists it there
    // and on the project page.
    const listIfNew = async (): Promise<void> => {
      if (get().sessions.some((meta) => meta.id === next.id)) return
      try {
        set({ sessions: await window.api.listSessions() })
      } catch (error) {
        reportError(error, { what: '读取对话列表' })
      }
    }
    void persist(next).then((saved) => (saved ? listIfNew() : undefined))
    await streamInto(threadId, nodeId, snapshot)
    // A later save can clear the debounce this first one was waiting on, and
    // its promise would never settle; the turn's own saves have landed by now.
    void listIfNew()
    return true
  }

  return {
    async send(threadId, text, attachments) {
      // Fixed before the probe inside `admit`: the attachment gate and the
      // request itself then plan against the same text the reader sent.
      const session = get().session
      const snapshot = session ? documentSource(session, get().openDoc, threadId) : undefined
      const gate = await admit(threadId, text, attachments, snapshot)
      if (!gate.ok) {
        if (gate.notice) set({ notice: gate.notice })
        return false
      }
      return writeTurn(threadId, text, attachments, snapshot)
    },

    async askAside(text, attachments) {
      const session = get().session
      if (!session?.doc) return false
      const composer = tree.docComposerThreadId(session)
      const snapshot = documentSource(session, get().openDoc, composer)
      const gate = await admit(composer, text, attachments, snapshot)
      if (!gate.ok) {
        if (gate.notice) set({ notice: gate.notice })
        return false
      }
      // The probe above can take seconds; the whole aside is looked for after
      // it, so a first question asked during the wait still lands in the one
      // thread this document keeps.
      const live = get()
      if (!live.session || live.session.id !== session.id || live.stream) return false
      let base = live.session
      let threadId = tree.docComposerThreadId(base)
      if (!tree.wholeAside(base)) {
        // The composer was talking to the root, where the preset and thinking
        // level picked before this first question are waiting: they move onto
        // the aside so the reader's choice is not lost.
        const root = base.threads[base.mainThreadId]
        const created = tree.forkDocThread(
          base,
          base.mainThreadId,
          { kind: 'whole' },
          root?.presetId
        )
        base =
          root?.thinking === undefined
            ? created.session
            : tree.setThreadThinking(created.session, created.threadId, root.thinking)
        threadId = created.threadId
        set({ session: base, focusThreadId: threadId, asidesOpen: true })
        void persist(base)
      }
      return writeTurn(threadId, text, attachments, snapshot)
    },

    async retry(threadId) {
      const { session, stream } = get()
      if (!session || stream) return
      // A retry is the same question asked again: it keeps the document the
      // reader sent with it, not whatever the file reads as now.
      const snapshot = documentSource(session, get().openDoc, threadId)
      // A retry must not leave without the document either: same states, same
      // sentences as `admit`, and checked before the answer is cleared.
      const docBlocked = documentBlocker(session, get().openDoc)
      if (docBlocked) {
        set({ notice: docBlocked })
        return
      }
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
        if (!live.session || live.session.id !== session.id || live.stream) return
        const allRefs = requestAttachments({
          session,
          settings,
          projects: live.projects,
          threadId,
          preset,
          provider,
          meta,
          excludeNodeId: node.id,
          ...(snapshot ? { snapshot } : {})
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
      if (!live.session || !live.settings || live.session.id !== session.id || live.stream) return
      const base = live.session
      const active = resolvePreset(base, live.settings, threadId)!
      const next = tree.patchNode(tree.resetAnswer(base, node.id), node.id, {
        presetId: active.id,
        model: active.model,
        providerId: active.providerId
      })
      set({ session: next, notice: null })
      await streamInto(threadId, node.id, snapshot)
    },

    stop() {
      const { stream } = get()
      if (!stream) return
      flushDelta(set, get)
      const session = get().session
      // Listen for the final rows and wire the main process still owes this turn.
      if (session) settling.set(stream.requestId, { sessionId: session.id, nodeId: stream.nodeId })
      window.api.abort(stream.requestId)
      // A write parked on approval is never executed once the turn is aborted;
      // leaving the row pending would keep two buttons that answer nothing.
      const settled = session ? tree.settleStoppedTools(session) : session
      const node = settled?.nodes[stream.nodeId]
      // A stop before the answer began still ends the process clock.
      const processMs = node ? processDuration(node, Date.now()) : undefined
      const timed =
        settled && processMs !== undefined
          ? tree.patchNode(settled, stream.nodeId, { processMs })
          : settled
      const next =
        timed && node && !node.content.trim()
          ? tree.patchNode(timed, stream.nodeId, { error: '已停止生成' })
          : timed
      set({ session: next, stream: null })
      if (next) persist(next, true)
    },

    approveTool(callId, allow) {
      const stream = get().stream
      if (stream) window.api.approveTool(stream.requestId, callId, allow)
    }
  }
}

/**
 * Why a document thread cannot send right now, or undefined when it can.
 *
 * A question about a file is carried by that file's text: without a snapshot
 * the request would be about nothing. Every send path — the composer, the
 * whole-file aside and retry — refuses here, with one sentence per state, so a
 * retry cannot slip out without the document either.
 */
function documentBlocker(session: Session, openDoc: OpenDoc | null): Notice | undefined {
  if (!session.doc) return undefined
  if (!openDoc || openDoc.key !== docKey(session.doc) || openDoc.status === 'loading')
    return textNotice('文件还在读')
  if (openDoc.status === 'missing') return textNotice('文件不在了，换个文件再问')
  if (openDoc.status === 'error')
    return textNotice(openDoc.error ?? '文件读不出来，换个文件再问')
  return undefined
}

/**
 * The open document as the next request needs it, or undefined when it is not
 * the session's own file.
 *
 * The snapshot is the file as the reader sees it, plus the document anchor of
 * this thread's chain. A snapshot of another file, or a read still in flight,
 * answers undefined: a request must never carry a text the reader is not
 * looking at, and `admit` refuses the send rather than sending without it.
 */
export function documentSource(
  session: Session,
  openDoc: OpenDoc | null,
  threadId: string
): OpenDocument | undefined {
  const doc = session.doc
  if (doc?.kind !== 'file') return undefined
  if (!openDoc || openDoc.status !== 'ready' || !openDoc.file) return undefined
  if (openDoc.key !== docKey(doc)) return undefined
  const anchor = tree.docAnchorOf(session, threadId)
  return {
    // The relative path: `docLabel` drops the extension and would leave the
    // model guessing which file in the project it is reading.
    title: normalizeDocPath(doc.path),
    text: openDoc.file.text,
    ...(anchor ? { anchor } : {})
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
  /** The document captured when the reader sent; never a fresh read. */
  snapshot?: OpenDocument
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
    ...(root ? { root } : {}),
    limit,
    ...(input.snapshot ? { snapshot: input.snapshot } : {})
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
