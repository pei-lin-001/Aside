import { create } from 'zustand'
import type {
  AttachmentRef,
  CloudAccount,
  KeyStatus,
  ModelInfo,
  ModelMeta,
  Part,
  Preset,
  Provider,
  Project,
  Session,
  SessionMeta,
  Settings
} from '../../shared/types'
import { attachmentGate, attachmentRefusal } from '../../shared/attachments'
import { describeError, type ErrorAction, type ErrorContext } from '../../shared/errors'
import { noticeProviderId, type Notice, type NoticeKind } from '../../shared/notice'
import { belongsToActiveStream } from '../../shared/streamEvent'
import { branchNote } from '../../shared/prompts'
import * as tree from './session'
import { uid } from './session'
import { processDuration } from './answerParts'
import { resolvePreset, resolveThinking } from './presets'

interface ChatStream {
  requestId: string
  nodeId: string
  /** When the first token arrived; the live tok/s clock starts here. */
  firstTokenAt?: number
}

interface Store {
  ready: boolean
  settings: Settings | null
  keyStatus: Record<string, KeyStatus>
  sessions: SessionMeta[]
  projects: Project[]
  session: Session | null
  /** Thread shown in the margin, null when the margin is closed. */
  focusThreadId: string | null
  stream: ChatStream | null
  settingsOpen: boolean
  /** Provider the settings sheet was asked to open, from the composer's 设置档位. */
  settingsTarget: string | null
  notice: Notice | null
  /** `${providerId}:${model}` → what that model says it supports (null = nothing). */
  modelMeta: Record<string, ModelMeta | null>
  /** `${providerId}:${model}` → temporary probe failure; never cached as "no capability". */
  modelMetaError: Record<string, string | null>
  /** providerId → the provider's model list (null = could not fetch). */
  catalogs: Record<string, ModelInfo[] | null>
  /** providerId → why the list is missing, shown next to the field. */
  catalogError: Record<string, string | null>
  /** providerId → cloud balance/usage (null = not cloud or not fetched). */
  accounts: Record<string, CloudAccount | null>
  /** Bumped whenever an endpoint or credential invalidates remote answers. */
  cacheVersion: number
  /** Set when startup itself failed, so the splash cannot hang forever. */
  bootError: string | null

  boot(): Promise<void>
  newSession(projectId?: string): Promise<void>
  addProject(): Promise<void>
  removeProject(id: string): Promise<void>
  approveTool(callId: string, allow: boolean): void
  /** Resolves false when the file could not be opened; `quiet` skips the notice. */
  openSession(id: string, options?: { quiet?: boolean }): Promise<boolean>
  removeSession(id: string): Promise<void>
  /** Resolves false when nothing was sent, so the composer keeps the draft. */
  send(threadId: string, text: string, attachments?: AttachmentRef[]): Promise<boolean>
  nameSession(id: string): Promise<void>
  retry(threadId: string): Promise<void>
  stop(): void
  fork(parentThreadId: string, nodeId: string, quote?: string): void
  focus(threadId: string | null): void
  setPreset(threadId: string, presetId: string): void
  setThinking(threadId: string, thinking: string): void
  ensureModelMeta(
    providerId: string,
    model: string,
    refresh?: boolean
  ): Promise<ModelMeta | null>
  refreshModelMeta(providerId: string, model: string): Promise<void>
  ensureCatalog(providerId: string): Promise<void>
  refreshCatalog(providerId: string): void
  ensureAccount(providerId: string): Promise<void>
  invalidateProvider(providerId: string): void
  updateSettings(patch: Partial<Settings>): void
  setSettingsOpen(open: boolean): void
  /** Opens settings on one provider's thinking row. */
  openProviderSettings(providerId: string): void
  /** One quiet state (已保存, 已清除) or a short translated error. */
  notify(text: string, options?: { kind?: NoticeKind; detail?: string; action?: ErrorAction }): void
  /** Translates whatever failed and shows it as an error notice. */
  notifyError(error: unknown, context?: ErrorContext): void
  /** Follows a notice's action, then closes it. */
  runNoticeAction(action: ErrorAction): void
  dismissNotice(): void
}

const emptySettings: Settings = {
  providers: [],
  presets: [],
  mainPresetId: '',
  branchPresetId: '',
  activeSessionId: null
}

/**
 * Kept raw on purpose: node errors, probe failures and model-list failures are
 * stored as they arrived and translated at display time by `describeError`, so
 * the `detail` survives and errors saved by older builds read correctly too.
 */
const rawErrorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A notice built from a plain string, for errors that already speak Chinese. */
function textNotice(text: string, kind: NoticeKind = 'error'): Notice {
  return { kind, text }
}

let settingsTimer: number | undefined
let settingsRevision = 0
let settingsSaveQueue: Promise<void> = Promise.resolve()
const sessionSaveTimers = new Map<string, number>()
let sessionSaveQueue: Promise<void> = Promise.resolve()
const providerRevisions = new Map<string, number>()

const providerRevision = (providerId: string) => providerRevisions.get(providerId) ?? 0
const bumpProviderRevision = (providerId: string) =>
  providerRevisions.set(providerId, providerRevision(providerId) + 1)

function reportError(error: unknown, context: ErrorContext = {}) {
  useChat.setState({ notice: { kind: 'error', ...describeError(error, context) } })
}

function enqueueSessionSave(session: Session): Promise<boolean> {
  const operation = sessionSaveQueue
    .catch(() => undefined)
    .then(() => window.api.saveSession(session))
  sessionSaveQueue = operation
  return operation.then(
    () => true,
    (error) => {
      reportError(error, { what: '保存对话' })
      return false
    }
  )
}

function persist(session: Session, immediate = false): Promise<boolean> {
  if (deletedSessions.has(session.id)) return Promise.resolve(false)
  const pending = sessionSaveTimers.get(session.id)
  if (pending !== undefined) {
    window.clearTimeout(pending)
    sessionSaveTimers.delete(session.id)
  }
  if (immediate) return enqueueSessionSave(session)
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      sessionSaveTimers.delete(session.id)
      void enqueueSessionSave(session).then(resolve)
    }, 400)
    sessionSaveTimers.set(session.id, timer)
  })
}

/** Ids whose delete is in flight or done; a late save must not resurrect them. */
const deletedSessions = new Set<string>()

/**
 * Requests the reader stopped: the turn is closed in the UI, but the main
 * process still has to report the final state of a tool it was running and the
 * wire of a round that ran before the stop. Those events land on the node.
 */
const settling = new Map<string, { sessionId: string; nodeId: string }>()

function scheduleSettingsSave(settings: Settings) {
  window.clearTimeout(settingsTimer)
  const revision = ++settingsRevision
  settingsTimer = window.setTimeout(() => {
    const operation = settingsSaveQueue
      .catch(() => undefined)
      .then(() => window.api.saveSettings(settings))
    settingsSaveQueue = operation
    void operation.catch((error) => {
      if (revision === settingsRevision) reportError(error, { what: '保存设置' })
    })
  }, 350)
}

// Deltas arrive far faster than React should repaint; coalesce per frame.
let deltaBuffer = { answer: '', thinking: '' }
let deltaFrame = 0
/** A tool ran since the last prose, so the next prose starts a new paragraph. */
let proseAfterTool = false

function flushDelta() {
  if (deltaFrame) {
    cancelAnimationFrame(deltaFrame)
    deltaFrame = 0
  }
  const chunk = deltaBuffer
  deltaBuffer = { answer: '', thinking: '' }
  const { session, stream } = useChat.getState()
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
  useChat.setState({
    session: tree.patchNode(session, stream.nodeId, {
      content: node.content + joiner + chunk.answer,
      reasoning: (node.reasoning ?? '') + chunk.thinking,
      ...(parts ? { parts } : {}),
      ...(processMs !== undefined ? { processMs } : {})
    })
  })
}

/** Fires one request into an existing assistant node — shared by send and retry. */
async function streamInto(threadId: string, nodeId: string) {
  const { session, settings } = useChat.getState()
  if (!session || !settings) return
  const preset = resolvePreset(session, settings, threadId)
  const provider = preset && settings.providers.find((item) => item.id === preset.providerId)
  if (!preset || !provider) {
    // send and retry refuse before this, so this is a preset or provider deleted
    // in between. Returning silently would leave an empty answer with no reason.
    const next = tree.patchNode(session, nodeId, {
      error: '预设或供应商不在了，重新选一个'
    })
    useChat.setState({ session: next })
    await persist(next, true)
    return
  }
  const requestId = uid()
  const root = session.projectId
    ? useChat.getState().projects.find((project) => project.id === session.projectId)?.root
    : undefined
  proseAfterTool = false
  useChat.setState({ stream: { requestId, nodeId }, notice: null })
  const meta = await useChat.getState().ensureModelMeta(preset.providerId, preset.model)
  const limit = tree.effectiveContextLimit(
    preset.contextLimit,
    meta?.contextLength,
    tree.capEndpoint(provider, preset.model)
  )
  // The probe can take seconds. Everything the request is built from is read
  // after it, so a level picked during the wait is the one that gets sent.
  const live = useChat.getState()
  if (!live.session || live.stream?.requestId !== requestId) return
  const selectedThinking = resolveThinking(live.session, live.settings ?? settings, threadId)
  const think = meta?.values?.includes(selectedThinking) ? selectedThinking : ''
  const prompts = live.settings?.preferences?.prompt
  const reserve = tree.promptReserve({
    ...(root ? { root } : {}),
    ...(prompts ? { prompts } : {})
  })
  const contextLimit = tree.requestContextLimit(
    preset.contextLimit,
    meta?.contextLength,
    tree.capEndpoint(provider, preset.model)
  )
  try {
    if (useChat.getState().stream?.requestId !== requestId) return
    await window.api.chat({
      requestId,
      provider,
      model: preset.model,
      temperature: preset.temperature,
      ...(think ? { think } : {}),
      ...(root ? { root } : {}),
      ...(contextLimit ? { contextLimit } : {}),
      ...(prompts ? { prompts } : {}),
      // A branch says what it is inside its first question, not in the system
      // prompt, so the inherited prefix stays a cache hit.
      messages: tree.contextMessages(live.session, threadId, limit, nodeId, reserve, {
        note: branchNote(prompts)
      })
    })
  } catch (error) {
    const live = useChat.getState()
    if (!live.session || live.stream?.requestId !== requestId) return
    const next = tree.patchNode(live.session, nodeId, { error: rawErrorText(error) })
    useChat.setState({ session: next, stream: null })
    // The error is only on screen otherwise; reopening the conversation would
    // bring back the empty node without it.
    await persist(next, true)
  }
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

function queueDelta(channel: 'answer' | 'thinking', text: string) {
  // Stamp the first token as it arrives, not when the frame flushes: the live
  // estimate divides by the time since this moment.
  const { stream } = useChat.getState()
  if (text && stream && stream.firstTokenAt === undefined)
    useChat.setState({ stream: { ...stream, firstTokenAt: Date.now() } })
  deltaBuffer[channel] += text
  if (!deltaFrame) deltaFrame = requestAnimationFrame(flushDelta)
}

/** Opens the first conversation in the list that actually loads. */
async function openFirst(ids: string[]): Promise<boolean> {
  for (const id of ids) if (await useChat.getState().openSession(id, { quiet: true })) return true
  return false
}

export const useChat = create<Store>((set, get) => ({
  ready: false,
  settings: null,
  keyStatus: {},
  sessions: [],
  projects: [],
  session: null,
  focusThreadId: null,
  stream: null,
  settingsOpen: false,
  settingsTarget: null,
  notice: null,
  modelMeta: {},
  modelMetaError: {},
  catalogs: {},
  catalogError: {},
  accounts: {},
  cacheVersion: 0,
  bootError: null,

  async boot() {
    let settings: Settings
    let keyStatus: Record<string, KeyStatus>
    let sessions: SessionMeta[]
    let projects: Project[]
    try {
      settings = await window.api.getSettings()
      ;[keyStatus, sessions, projects] = await Promise.all([
        window.api.keyStatus(settings.providers),
        window.api.listSessions(),
        window.api.listProjects()
      ])
    } catch (error) {
      set({ ready: true, bootError: rawErrorText(error) })
      return
    }
    set({ settings, keyStatus, sessions, projects, ready: true, bootError: null })

    window.api.onChatEvent((event) => {
      const state = get()
      if (!state.session) return
      const active = state.stream
      const onActive = active?.requestId === event.requestId
      // A stopped request may still finish the tool it was running and report
      // the round that ran; those events belong on its node, not in the bin.
      const stopped = onActive ? undefined : settling.get(event.requestId)
      if (!onActive && !stopped) return
      const final = event.type === 'error' || event.type === 'aborted' || event.type === 'done'
      // The request is over, even if the reader has moved to another session:
      // stop remembering it so a long-lived window does not accumulate stops.
      if (stopped && final) settling.delete(event.requestId)
      if (stopped && stopped.sessionId !== state.session.id) return
      const nodeId = onActive ? active!.nodeId : stopped!.nodeId
      if (!state.session.nodes[nodeId]) return

      if (event.type === 'delta') {
        if (onActive) queueDelta(event.channel, event.text)
        return
      }
      if (event.type === 'usage') {
        const node = state.session.nodes[nodeId]
        const next = tree.patchNode(state.session, nodeId, {
          usage: tree.addUsage(node.usage, event.usage)
        })
        // Not saved here: a tool loop reports usage between rounds, and each save
        // clones the whole session over IPC for a figure the turn's own save
        // (done, error or stop) carries anyway.
        set({ session: { ...next, usage: tree.totalUsage(next) } })
        return
      }
      if (event.type === 'wire') {
        // Cumulative, so each report replaces the last. A stopped round may
        // still have run a write before the stop; this keeps that record.
        const next = tree.patchNode(state.session, nodeId, { wire: event.messages })
        set({ session: next })
        persist(next)
        return
      }
      if (event.type === 'tool') {
        // Queued prose belongs to the round that just called the tool; land it
        // first, or the row jumps above its own narration.
        flushDelta()
        const live = get()
        if (!live.session) return
        const node = live.session.nodes[nodeId]
        if (!node) return
        if (onActive) proseAfterTool = true
        // An approval row that arrives after the stop has no live request to
        // answer it; settle it here rather than show two dead buttons.
        const call =
          !onActive && event.call.status === 'pending'
            ? { ...event.call, status: 'denied' as const, output: '已停止，没有执行' }
            : event.call
        // The call sits where it happened: between the prose before it and after.
        const parts = node.parts ?? []
        const index = parts.findIndex((part) => part.kind === 'tool' && part.call.id === call.id)
        const next =
          index >= 0
            ? parts.map((part, at) => (at === index ? { kind: 'tool' as const, call } : part))
            : [...parts, { kind: 'tool' as const, call }]
        set({ session: tree.patchNode(live.session, nodeId, { parts: next }) })
        return
      }
      // A final event for a request the reader already stopped: the node and
      // its last tool rows are final now, so save them and stop listening.
      if (stopped) {
        settling.delete(event.requestId)
        const live = get()
        if (live.session) persist(live.session, true)
        return
      }
      // Land anything still queued before closing the stream, or the tail is lost.
      flushDelta()
      const { session, stream } = get()
      if (!session || !stream || !belongsToActiveStream(stream, event)) return
      if (event.type === 'error') {
        const node = session.nodes[stream.nodeId]
        const processMs = node ? processDuration(node, Date.now()) : undefined
        set({
          session: tree.patchNode(session, stream.nodeId, {
            error: event.message,
            ...(processMs !== undefined ? { processMs } : {})
          }),
          stream: null
        })
        persist(get().session!, true)
        return
      }
      if (event.type === 'aborted' || event.type === 'done') {
        const node = session.nodes[stream.nodeId]
        const processMs = node ? processDuration(node, Date.now()) : undefined
        let next =
          processMs !== undefined
            ? tree.patchNode(session, stream.nodeId, { processMs })
            : session
        if (!node?.content.trim())
          next = tree.patchNode(next, stream.nodeId, {
            error: event.type === 'aborted' ? '已停止生成' : '模型没有返回内容'
          })
        // The provider's output count is final by now, so this pair of stamps
        // is what the idle tok/s figure is recomputed from after a reload.
        if (
          event.type === 'done' &&
          node?.content.trim() &&
          node.usage?.output !== undefined &&
          stream.firstTokenAt !== undefined
        )
          next = tree.patchNode(next, stream.nodeId, {
            timing: { firstTokenAt: stream.firstTokenAt, doneAt: Date.now() }
          })
        set({ session: next, stream: null })
        persist(next, true)
        const onMain = session.threads[session.mainThreadId]?.nodeIds.includes(stream.nodeId)
        if (event.type === 'done' && onMain && node?.content.trim())
          void get().nameSession(session.id)
      }
    })

    // The remembered conversation may be gone; falling back here is what keeps
    // the splash from waiting on a session that will never arrive.
    const ids = tree.startupCandidates(
      settings.activeSessionId,
      sessions.map((meta) => meta.id)
    )
    if (!(await openFirst(ids))) await get().newSession()
  },

  /** One shot per session: name it with the fast preset, then leave it alone. */
  async nameSession(id) {
    const { session, settings } = get()
    if (!session || session.id !== id || session.named) return
    const preset =
      settings?.presets.find((item) => item.id === settings.branchPresetId) ?? settings?.presets[0]
    const provider = settings?.providers.find((item) => item.id === preset?.providerId)
    if (!preset || !provider) return
    const thread = session.threads[session.mainThreadId]
    const opening = (thread?.nodeIds ?? [])
      .slice(0, 2)
      .map((nodeId) => session.nodes[nodeId])
      .filter(Boolean)
    const text = opening
      .map((node) => `${node.role === 'user' ? '问' : '答'}：${node.content.slice(0, 800)}`)
      .join('\n\n')
    if (!text) return
    // Mark before the request: a slow or failing namer must not re-run every turn.
    const marked = { ...session, named: true }
    set({ session: marked })
    void persist(marked)
    let title = ''
    try {
      title = await window.api.suggestTitle({ provider, model: preset.model, text })
    } catch {
      // The question's first line already stands in as the title.
    }
    const current = get().session
    if (!title || !current || current.id !== id) return
    const next = { ...current, title }
    set({ session: next })
    if (!(await persist(next, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
  },

  async newSession(projectId) {
    // Same rule as openSession: never leave a stream pointing into another session.
    if (get().stream) get().stop()
    const session = tree.createSession(projectId)
    set({ session, focusThreadId: null, settingsOpen: false })
    if (!(await persist(session, true))) return
    try {
      set({ sessions: await window.api.listSessions() })
    } catch (error) {
      reportError(error, { what: '读取对话列表' })
    }
    get().updateSettings({ activeSessionId: session.id })
  },

  async addProject() {
    let project: Project | null
    try {
      project = await window.api.openProject()
    } catch (error) {
      return reportError(error, { what: '打开项目' })
    }
    if (!project) return
    try {
      const projects = await window.api.listProjects()
      set({ projects })
      if (!projects.some((item) => item.id === project.id)) return
    } catch (error) {
      return reportError(error, { what: '读取项目列表' })
    }
    await get().newSession(project.id)
  },

  async removeProject(id) {
    // The project and its conversations go together; the folder on disk stays.
    const doomed = get().sessions.filter((session) => session.projectId === id)
    try {
      await window.api.removeProject(id)
      const [projects, sessions] = await Promise.all([
        window.api.listProjects(),
        window.api.listSessions()
      ])
      set({ projects, sessions })
      // The open conversation may have just been deleted with it.
      if (doomed.some((session) => session.id === get().session?.id)) {
        if (!(await openFirst(sessions.map((meta) => meta.id)))) await get().newSession()
      }
    } catch (error) {
      reportError(error, { what: '移除项目' })
    }
  },

  approveTool(callId, allow) {
    const stream = get().stream
    if (stream) window.api.approveTool(stream.requestId, callId, allow)
  },

  async openSession(id, options) {
    if (get().stream) get().stop()
    try {
      const stored = await window.api.loadSession(id)
      if (!stored) {
        if (!options?.quiet) set({ notice: textNotice('这个对话文件不存在') })
        return false
      }
      // A quit while waiting for approval leaves a row whose buttons can only
      // reach a request that no longer exists; settle it on the way in.
      set({ session: tree.settleStoppedTools(stored), focusThreadId: null })
      get().updateSettings({ activeSessionId: id })
      return true
    } catch (error) {
      if (!options?.quiet) reportError(error, { what: '打开对话' })
      return false
    }
  },

  async removeSession(id) {
    try {
      // A pending 400 ms save would write the file back after the delete.
      const pending = sessionSaveTimers.get(id)
      if (pending !== undefined) window.clearTimeout(pending)
      sessionSaveTimers.delete(id)
      deletedSessions.add(id)
      await window.api.deleteSession(id)
      const sessions = await window.api.listSessions()
      set({ sessions })
      if (get().session?.id !== id) return
      if (!(await openFirst(sessions.map((meta) => meta.id)))) await get().newSession()
    } catch (error) {
      reportError(error, { what: '删除对话' })
    }
  },


  async send(threadId, text, attachments) {
    const { session, settings, stream } = get()
    if (!session || !settings || stream || (!text.trim() && !attachments?.length)) return false

    const blocked = sendBlocker(session, settings, threadId)
    if (blocked) {
      set({ notice: blocked })
      return false
    }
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
      if (!live.session || live.session.id !== session.id || live.stream) return false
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
        if (refusal) {
          set({ notice: textNotice(refusal) })
          return false
        }
      }
    }

    // The capability probe can take seconds; a preset picked meanwhile belongs to
    // the question that is about to be written, not to the snapshot send() began with.
    const live = get()
    if (!live.session || !live.settings || live.session.id !== session.id || live.stream)
      return false
    const base = live.session
    const active = resolvePreset(base, live.settings, threadId)!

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
    persist(next)
    await streamInto(threadId, nodeId)
    return true
  },

  async retry(threadId) {
    const { session, stream } = get()
    if (!session || stream) return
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
    if (!live.session || !live.settings || live.session.id !== session.id || live.stream) return
    const base = live.session
    const active = resolvePreset(base, live.settings, threadId)!
    const next = tree.patchNode(tree.resetAnswer(base, node.id), node.id, {
      presetId: active.id,
      model: active.model,
      providerId: active.providerId
    })
    set({ session: next, notice: null })
    await streamInto(threadId, node.id)
  },

  stop() {
    const { stream } = get()
    if (!stream) return
    flushDelta()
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

  fork(parentThreadId, nodeId, quote) {
    const { session, settings } = get()
    if (!session || !settings) return
    const { session: next, threadId } = tree.forkThread(
      session,
      parentThreadId,
      nodeId,
      settings.branchPresetId,
      quote
    )
    set({ session: next, focusThreadId: threadId })
    persist(next)
  },

  focus(threadId) {
    set({ focusThreadId: threadId })
  },

  setPreset(threadId, presetId) {
    const session = get().session
    if (!session) return
    const switched = tree.setThreadPreset(session, threadId, presetId)
    const thread = switched.threads[threadId]
    // Remove the old model's explicit thinking override entirely. Keeping an
    // empty string would suppress the newly selected preset's own default.
    const next = thread
      ? {
          ...switched,
          threads: {
            ...switched.threads,
            [threadId]: { ...thread, thinking: undefined }
          }
        }
      : switched
    set({ session: next })
    persist(next)
  },

  async ensureModelMeta(providerId, model, refresh = false) {
    const key = `${providerId}:${model}`
    if (!model.trim()) return null
    if (!refresh && key in get().modelMeta) return get().modelMeta[key]
    const pendingKey = refresh ? `${key}:refresh` : key
    const existing = pendingModelMeta.get(pendingKey)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return null
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<ModelMeta | null>
    request = (async (): Promise<ModelMeta | null> => {
      try {
        const meta = await window.api.modelMeta(provider, model, refresh)
        if (revision === providerRevision(providerId) && providerSignature(
          get().settings?.providers.find((item) => item.id === providerId) ?? provider
        ) === signature)
          set((state) => ({
            modelMeta: { ...state.modelMeta, [key]: meta },
            modelMetaError: { ...state.modelMetaError, [key]: null }
          }))
        return meta
      } catch (error) {
        if (revision === providerRevision(providerId))
          set((state) => ({
            modelMetaError: { ...state.modelMetaError, [key]: rawErrorText(error) }
          }))
        return null
      } finally {
        if (pendingModelMeta.get(pendingKey) === request) pendingModelMeta.delete(pendingKey)
      }
    })()
    pendingModelMeta.set(pendingKey, request)
    return request
  },

  async ensureCatalog(providerId) {
    if (providerId in get().catalogs) return
    const existing = pendingCatalogs.get(providerId)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<void>
    request = (async () => {
      let list: ModelInfo[] | null = null
      let error: string | null = null
      try {
        list = await window.api.modelCatalog(provider)
      } catch (reason) {
        error = rawErrorText(reason)
      }
      if (revision === providerRevision(providerId) && providerSignature(
        get().settings?.providers.find((item) => item.id === providerId) ?? provider
      ) === signature)
        set((state) => ({
          catalogs: { ...state.catalogs, [providerId]: list },
          catalogError: { ...state.catalogError, [providerId]: error }
        }))
      if (pendingCatalogs.get(providerId) === request) pendingCatalogs.delete(providerId)
    })()
    pendingCatalogs.set(providerId, request)
    return request
  },

  refreshCatalog(providerId) {
    bumpProviderRevision(providerId)
    pendingCatalogs.delete(providerId)
    set((state) => {
      const catalogs = { ...state.catalogs }
      const errors = { ...state.catalogError }
      delete catalogs[providerId]
      delete errors[providerId]
      return { catalogs, catalogError: errors }
    })
    void get().ensureCatalog(providerId)
  },

  async ensureAccount(providerId) {
    if (providerId in get().accounts) return
    const existing = pendingAccounts.get(providerId)
    if (existing) return existing
    const provider = get().settings?.providers.find((item) => item.id === providerId)
    if (!provider) return
    const signature = providerSignature(provider)
    const revision = providerRevision(providerId)
    let request!: Promise<void>
    request = (async () => {
      let account: CloudAccount | null = null
      try {
        account = await window.api.cloudAccount(provider)
      } catch {
        // Balance is optional; a failed optional fetch must not block chat.
      }
      if (revision === providerRevision(providerId) && providerSignature(
        get().settings?.providers.find((item) => item.id === providerId) ?? provider
      ) === signature)
        set((state) => ({ accounts: { ...state.accounts, [providerId]: account } }))
      if (pendingAccounts.get(providerId) === request) pendingAccounts.delete(providerId)
    })()
    pendingAccounts.set(providerId, request)
    return request
  },

  async refreshModelMeta(providerId, model) {
    const key = `${providerId}:${model}`
    bumpProviderRevision(providerId)
    pendingModelMeta.delete(`${key}:refresh`)
    set((state) => {
      const errors = { ...state.modelMetaError }
      errors[key] = null
      return { modelMetaError: errors }
    })
    await get().ensureModelMeta(providerId, model, true)
    const error = get().modelMetaError[key]
    if (error) {
      const provider = get().settings?.providers.find((item) => item.id === providerId)
      reportError(
        new Error(error),
        { what: '刷新思考档位', ...(provider ? { provider } : {}) }
      )
    }
  },

  invalidateProvider(providerId) {
    bumpProviderRevision(providerId)
    for (const key of pendingModelMeta.keys())
      if (key.startsWith(`${providerId}:`)) pendingModelMeta.delete(key)
    pendingCatalogs.delete(providerId)
    pendingAccounts.delete(providerId)
    set((state) => ({
      cacheVersion: state.cacheVersion + 1,
      modelMeta: Object.fromEntries(
        Object.entries(state.modelMeta).filter(([key]) => !key.startsWith(`${providerId}:`))
      ),
      modelMetaError: Object.fromEntries(
        Object.entries(state.modelMetaError).filter(([key]) => !key.startsWith(`${providerId}:`))
      ),
      catalogs: Object.fromEntries(
        Object.entries(state.catalogs).filter(([key]) => key !== providerId)
      ),
      catalogError: Object.fromEntries(
        Object.entries(state.catalogError).filter(([key]) => key !== providerId)
      ),
      accounts: Object.fromEntries(
        Object.entries(state.accounts).filter(([key]) => key !== providerId)
      )
    }))
  },

  setThinking(threadId, thinking) {
    const session = get().session
    if (!session) return
    const next = tree.setThreadThinking(session, threadId, thinking)
    set({ session: next })
    persist(next)
  },

  updateSettings(patch) {
    const previous = get().settings ?? emptySettings
    const settings = { ...previous, ...patch }
    const previousProviders = new Map(previous.providers.map((provider) => [provider.id, provider]))
    const staleProviders = settings.providers
      .filter((provider) => {
        const before = previousProviders.get(provider.id)
        return !before || providerSignature(before) !== providerSignature(provider)
      })
      .map((provider) => provider.id)
      .filter((id) => previousProviders.has(id))
    set({ settings })
    if (staleProviders.length) {
      set((state) => {
        const keyStatus = { ...state.keyStatus }
        for (const id of staleProviders) {
          const status = keyStatus[id]
          if (status?.saved)
            keyStatus[id] = {
              ...status,
              usable: false,
              reason: '接口协议或地址已变更，重新保存 Key'
            }
        }
        return { keyStatus }
      })
      for (const id of staleProviders) get().invalidateProvider(id)
    }
    scheduleSettingsSave(settings)
  },

  setSettingsOpen(open) {
    // Re-read the cloud on every open, rather than trusting a stale cache.
    if (!open) return set({ settingsOpen: false, settingsTarget: null })
    const providerIds = (get().settings?.providers ?? []).map((provider) => provider.id)
    for (const id of providerIds) bumpProviderRevision(id)
    pendingCatalogs.clear()
    pendingAccounts.clear()
    // Bumping a revision discards every in-flight capability result, so the
    // dedupe map holding those promises must not hand the doomed one back.
    pendingModelMeta.clear()
    set((state) => ({
      settingsOpen: true,
      cacheVersion: state.cacheVersion + 1,
      catalogs: {},
      catalogError: {},
      accounts: {}
    }))
  },

  openProviderSettings(providerId) {
    // Same refresh as any other open, then land on the provider that needs a
    // declaration the probe could not learn.
    get().setSettingsOpen(true)
    set({ settingsTarget: providerId })
  },

  notify(text, options) {
    if (!text.trim()) return
    set({
      notice: {
        kind: options?.kind ?? 'state',
        text,
        ...(options?.detail ? { detail: options.detail } : {}),
        ...(options?.action ? { action: options.action } : {})
      }
    })
  },

  notifyError(error, context) {
    set({ notice: { kind: 'error', ...describeError(error, context) } })
  },

  runNoticeAction(action) {
    // The provider may have been deleted while the notice was on screen: fall
    // back to plain settings instead of opening a row that no longer exists.
    const providerId = noticeProviderId(
      action,
      (get().settings?.providers ?? []).map((item) => item.id)
    )
    if (providerId) get().openProviderSettings(providerId)
    else get().setSettingsOpen(true)
    set({ notice: null })
  },

  dismissNotice() {
    set({ notice: null })
  }
}))

// Components can ask for the same remote answer in the same tick; share it.
const pendingModelMeta = new Map<string, Promise<ModelMeta | null>>()
const pendingCatalogs = new Map<string, Promise<void>>()
const pendingAccounts = new Map<string, Promise<void>>()

const providerSignature = (provider: {
  id: string
  kind: string
  baseURL: string
  thinking?: { format: string; levels?: string[] }
}) =>
  `${provider.id}:${provider.kind}:${provider.baseURL}:${provider.thinking?.format ?? ''}:${(provider.thinking?.levels ?? []).join('/')}`

/**
 * Why this thread cannot send right now, or null when it can. A deleted preset
 * must not silently fall back to presets[0]: that would send this branch's
 * transcript to a different, possibly paid, provider. Retry uses this too, so
 * it can refuse before it clears the answer it was about to replace.
 */
export function sendBlocker(
  session: Session,
  settings: Settings,
  threadId: string
): Notice | null {
  const goToSettings: ErrorAction = { label: '去设置', target: { kind: 'settings' } }
  const chosen = session.threads[threadId]?.presetId
  if (chosen && !settings.presets.some((preset) => preset.id === chosen))
    return {
      kind: 'error',
      text: '这条对话使用的预设已被删除，重新选一个再发',
      action: goToSettings
    }
  const preset = resolvePreset(session, settings, threadId)
  if (!preset) return { kind: 'error', text: '没有可用的模型预设', action: goToSettings }
  const provider = settings.providers.find((item) => item.id === preset.providerId)
  if (!provider)
    return {
      kind: 'error',
      text: `预设「${preset.name}」的供应商已被删除，重新选一个`,
      action: goToSettings
    }
  return null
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
  const root = input.session.projectId
    ? input.projects.find((project) => project.id === input.session.projectId)?.root
    : undefined
  const prompts = input.settings.preferences?.prompt
  const limit = tree.effectiveContextLimit(
    input.preset.contextLimit,
    input.meta?.contextLength,
    tree.capEndpoint(input.provider, input.preset.model)
  )
  const reserve = tree.promptReserve({
    ...(root ? { root } : {}),
    ...(prompts ? { prompts } : {})
  })
  const refs: AttachmentRef[] = []
  for (const message of tree.contextMessages(
    input.session,
    input.threadId,
    limit,
    input.excludeNodeId,
    reserve,
    { note: branchNote(prompts) }
  ))
    if (message.role === 'user') refs.push(...(message.attachments ?? []))
  return refs
}
