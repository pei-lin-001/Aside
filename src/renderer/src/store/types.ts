import type { StateCreator, StoreApi } from 'zustand'
import type { ErrorAction, ErrorContext } from '../../../shared/errors'
import type { Notice, NoticeKind } from '../../../shared/notice'
import type {
  AttachmentRef,
  CloudAccount,
  DocEntry,
  DocFile,
  DocLocator,
  DocRef,
  KeyStatus,
  ModelInfo,
  ModelMeta,
  Project,
  Session,
  SessionMeta,
  Settings
} from '../../../shared/types'

/** What the main column shows. Follows the open session, never persisted. */
type View =
  | { kind: 'conversation' }
  | { kind: 'document'; doc: DocRef }
  | { kind: 'project'; projectId: string; path: string } // path '' is the project root

/** One step back: where the reader was, and the conversation that was open. */
interface ViewEntry {
  view: View
  /** Only a conversation view has one; a document is found again by its key. */
  sessionId?: string
}

/** The document a document view is showing; null outside that view. */
interface OpenDoc {
  doc: DocRef
  /** docKey(doc); a snapshot with another key belongs to another file. */
  key: string
  status: 'loading' | 'ready' | 'missing' | 'error'
  /** Present only when status is 'ready'. */
  file?: DocFile
  /** The translated reason for status 'error'. */
  error?: string
}

/** One project directory, as the project page (or a click) asked for it. */
interface OpenDir {
  projectId: string
  path: string
  status: 'loading' | 'ready' | 'error'
  entries?: DocEntry[]
  /** Entries after filtering, before the 300-row cap. */
  total?: number
  error?: string
}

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
  view: View
  /** The open document's snapshot; null outside a document view. */
  openDoc: OpenDoc | null
  /** The project directory the project page is showing. */
  openDir: OpenDir | null
  /** Places the reader came from, newest last; never persisted. */
  viewStack: ViewEntry[]
  /** Whether the document view's aside list is showing. */
  asidesOpen: boolean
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
  /**
   * Asks the open document's whole-text aside, creating it on the first ask.
   * Resolves false when nothing was sent, so the composer keeps the draft.
   */
  askAside(text: string, attachments?: AttachmentRef[]): Promise<boolean>
  nameSession(id: string): Promise<void>
  retry(threadId: string): Promise<void>
  stop(): void
  fork(parentThreadId: string, nodeId: string, quote?: string): void
  focus(threadId: string | null): void
  setView(view: View): void
  /** Opens a document, finding its one session or creating one that is not saved until asked. */
  openDocument(doc: DocRef, file?: DocFile): Promise<void>
  /** Opens a project page at one directory; the conversation stays as it was. */
  openProject(projectId: string, path?: string): void
  /** Probes a path, then opens it as a directory or (after reading it) as a file. */
  openProjectPath(projectId: string, path: string): Promise<void>
  /** Returns to the previous view, or does nothing when the stack is empty. */
  back(): Promise<void>
  /** Reads the open document if the snapshot is not already for this file. */
  ensureDoc(doc: DocRef): Promise<void>
  /** Reads the open document again; the snapshot stays until the new one arrives. */
  reloadDoc(): Promise<void>
  /** Lists a project directory if the page is not already showing it. */
  ensureDir(projectId: string, path: string): Promise<void>
  /** Saves the open session even if it is a document session with nothing asked. */
  pinSession(): Promise<void>
  /** Opens an aside on a passage of the open document, and shows it in the margin. */
  forkDoc(locator: DocLocator, quote?: string): void
  /** Shows or hides the document's aside list in the margin. */
  setAsidesOpen(open: boolean): void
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

export type { ChatStream, OpenDir, OpenDoc, Store, View, ViewEntry }

/** The store's setter and getter, for helpers that cannot import `useChat`. */
export type StoreSet = StoreApi<Store>['setState']
export type StoreGet = StoreApi<Store>['getState']

/** A slice builds only its own actions; `index.ts` owns the initial state. */
export type SliceCreator<T> = StateCreator<Store, [], [], T>

export type NoticeSlice = Pick<
  Store,
  'notify' | 'notifyError' | 'runNoticeAction' | 'dismissNotice'
>

export type BootSlice = Pick<Store, 'boot'>

export type SessionsSlice = Pick<
  Store,
  'newSession' | 'openSession' | 'removeSession' | 'nameSession' | 'focus'
>

export type ViewSlice = Pick<Store, 'setView'>

export type StreamSlice = Pick<Store, 'send' | 'askAside' | 'retry' | 'stop' | 'approveTool'>

export type ThreadsSlice = Pick<Store, 'fork' | 'setPreset' | 'setThinking'>

export type DocSlice = Pick<
  Store,
  | 'openDocument'
  | 'openProject'
  | 'openProjectPath'
  | 'back'
  | 'ensureDoc'
  | 'reloadDoc'
  | 'ensureDir'
  | 'pinSession'
  | 'forkDoc'
  | 'setAsidesOpen'
>

export type SettingsSlice = Pick<
  Store,
  'updateSettings' | 'setSettingsOpen' | 'openProviderSettings'
>

export type ModelsSlice = Pick<
  Store,
  | 'ensureModelMeta'
  | 'refreshModelMeta'
  | 'ensureCatalog'
  | 'refreshCatalog'
  | 'ensureAccount'
  | 'invalidateProvider'
>

export type ProjectsSlice = Pick<Store, 'addProject' | 'removeProject'>
