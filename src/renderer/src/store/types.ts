import type { StateCreator, StoreApi } from 'zustand'
import type { ErrorAction, ErrorContext } from '../../../shared/errors'
import type { Notice, NoticeKind } from '../../../shared/notice'
import type { TrailMap } from '../fileTrail'
import type { PermissionMode } from '../../../shared/permissions'
import type { ForkExtras } from '../session'
import type { StreamRun } from '../streamRuns'
import type {
  AttachmentRef,
  CloudAccount,
  DocEntry,
  DocFile,
  DocLocator,
  DocRef,
  KeyStatus,
  MessageQuote,
  ModelInfo,
  ModelMeta,
  Project,
  Session,
  SessionMeta,
  Settings
} from '../../../shared/types'

/**
 * What the main column shows: the conversation, or the one file the reader
 * opened over it. A file is not a session of its own, so this never follows
 * the session and is never persisted.
 */
type View = { kind: 'conversation' } | { kind: 'file'; doc: DocRef }

/** The file the file view is showing; null outside that view. */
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

/** One project directory, as a browse step asked for it. */
interface OpenDir {
  projectId: string
  path: string
  status: 'loading' | 'ready' | 'error'
  entries?: DocEntry[]
  /** Entries after filtering, before the 300-row cap. */
  total?: number
  error?: string
}

/** The rail's file popover: which project, and the directory it is showing. */
interface Browser {
  projectId: string
  /** Project-relative; '' is the project root. */
  path: string
}

/** Where a click on a message's quote should take the file view. */
export interface DocJump {
  /** docKey(doc): the view only answers a jump meant for the file it shows. */
  key: string
  locator: DocLocator
}

/** A delete the notice can still take back. Only the newest one is kept. */
export type UndoEntry =
  | { kind: 'conversation'; id: string; reopen: boolean }
  | {
      kind: 'branch'
      sessionId: string
      rootId: string
      threads: Session['threads']
      nodes: Session['nodes']
    }

interface Store {
  ready: boolean
  settings: Settings | null
  keyStatus: Record<string, KeyStatus>
  sessions: SessionMeta[]
  projects: Project[]
  session: Session | null
  /** The aside the right column is showing; null when it shows the conversation. */
  focusThreadId: string | null
  view: View
  /** The open file's snapshot; null outside the file view. */
  openDoc: OpenDoc | null
  /** A quote's click waiting for the file view to take the reader there. */
  docJump: DocJump | null
  /** The files behind and ahead of the open one, per project / conversation. */
  trails: TrailMap
  /** The project directory a browse step listed. */
  openDir: OpenDir | null
  /** The rail's file popover; null is closed. */
  browser: Browser | null
  /** ⌘P is open. */
  quickOpen: boolean
  /** ⌘K is open: conversation search, over every conversation on disk. */
  searchOpen: boolean
  /** The rail is unfolded; the reader's choice, kept in localStorage. */
  railOpen: boolean
  /** The rail's width in px; 200–400, and never so wide the page goes under MIN_PAGE. */
  railWidth: number
  /** With a file open and nothing focused: the right column shows the conversation. */
  convoOpen: boolean
  /**
   * Every request in flight, by requestId. A run belongs to its own
   * conversation and aside, whether or not that conversation is on screen.
   */
  runs: Record<string, StreamRun>
  /**
   * Conversations with a run that the reader has switched away from. Their
   * events keep writing here instead of into the open slot; opening one adopts
   * this copy, which is fresher than the file on disk.
   */
  liveSessions: Record<string, Session>
  settingsOpen: boolean
  /** Provider the settings sheet was asked to open, from the composer's 设置档位. */
  settingsTarget: string | null
  /** Project whose 项目指令 editor the rail asked the sheet to open. */
  settingsProject: string | null
  notice: Notice | null
  /** The deletion the current notice can undo; discarded with the notice. */
  undo: UndoEntry | null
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
  /** Saves one project's instructions; blank removes them from the project. */
  saveProjectInstructions(id: string, instructions: string): Promise<void>
  approveTool(callId: string, allow: boolean): void
  /** Resolves false when the file could not be opened; `quiet` skips the notice. */
  openSession(id: string, options?: { quiet?: boolean }): Promise<boolean>
  removeSession(id: string): Promise<void>
  /** Takes back the deletion the current notice names, if there still is one. */
  undoLast(): Promise<void>
  /** Re-reads the rail's conversations and projects from disk (a restore added some). */
  refreshLibrary(): Promise<void>
  /** Resolves false when nothing was sent, so the composer keeps the draft. */
  send(
    threadId: string,
    text: string,
    attachments?: AttachmentRef[],
    quotes?: MessageQuote[]
  ): Promise<boolean>
  nameSession(id: string): Promise<void>
  /** The reader's title, trimmed and capped; empty input changes nothing. */
  renameSession(id: string, title: string): Promise<void>
  /** Pins or unpins a row; `updatedAt` and list order by time stay put. */
  setPinned(id: string, pinned: boolean): Promise<void>
  /** Moves a conversation to a project (null moves it out); only `projectId` changes. */
  moveSession(id: string, projectId: string | null): Promise<void>
  retry(threadId: string): Promise<void>
  /**
   * Replaces the thread's last question with `text` and answers it again. The
   * turn it replaces stays as a version; quotes and attachments stay with the
   * question. Resolves false when nothing was sent (refused, running, no turn).
   */
  editQuestion(threadId: string, text: string): Promise<boolean>
  /**
   * Makes one stored attempt of an answer the active one. The user bubble
   * follows the question it answered; the change is saved at once.
   */
  switchVersion(threadId: string, nodeId: string, index: number): Promise<void>
  /** Stops one thread's run (or every run of the open conversation). */
  stop(threadId?: string): void
  /** Aborts every run; deleting all conversations is the only caller. */
  abortAll(): void
  fork(parentThreadId: string, nodeId: string, quote?: string): void
  focus(threadId: string | null): void
  /** Deletes one branch and its descendants; the column steps back a layer. */
  removeBranch(threadId: string): void
  /**
   * The branch of one answer the reader was in last, or null before any of
   * them was opened. An answer's fork action goes back there, not to a new
   * empty branch.
   */
  recentFork(parentThreadId: string, nodeId: string): string | null
  /**
   * Appends a passage of the conversation to the note the reader has open (a
   * new note when none is), with a link back to the answer it came from.
   */
  keepInNote(input: {
    nodeId: string
    /** The question this answer belongs to, for the link's label. */
    question?: string
    /** The reader's selection as markdown; absent means the whole answer. */
    markdown?: string
  }): Promise<void>
  /** Opens the conversation and the answer a note's link names. */
  openAnswer(sessionId: string, nodeId: string): Promise<void>
  /**
   * Shows one file in the middle column. The session, the stream and the
   * margin's focus stay where they are: opening a file is not a move.
   */
  openFile(doc: DocRef, file?: DocFile): Promise<void>
  /** Puts the conversation back in the middle column; the file's place is kept. */
  closeFile(): void
  /** One step back / forward through this project's files, like a browser. */
  goBackFile(): void
  goForwardFile(): void
  /** Shows a file a trail step names, without visiting it again. */
  openTrailFile(doc: DocRef): Promise<void>
  /**
   * Applies the file rule after a conversation switch: keep the open file in
   * the same project, close it when leaving, restore the project's last file
   * when arriving. The session is already the destination when this runs.
   */
  syncProjectFile(projectId?: string): Promise<void>
  /** Probes a path, then opens it as a file (after reading it) or as a folder. */
  openProjectPath(projectId: string, path: string): Promise<void>
  /** Reads the open file if the snapshot is not already for it. */
  ensureDoc(doc: DocRef): Promise<void>
  /** Reads the open file again; the snapshot stays until the new one arrives. */
  reloadDoc(): Promise<void>
  /** Lists a project directory if it is not already listed. */
  ensureDir(projectId: string, path: string): Promise<void>
  /** Opens the rail's file popover at a directory, revealing the rail. */
  openBrowser(projectId: string, path?: string): void
  /** Closes the rail's file popover. */
  closeBrowser(): void
  /** Steps the rail's file popover into a directory. */
  enterBrowserDir(path: string): void
  /** Opens ⌘P; does nothing for a conversation without a project. */
  openQuickOpen(): void
  closeQuickOpen(): void
  /** Opens ⌘K, from any view; the overlay is the page's own, not a project's. */
  openSearch(): void
  closeSearch(): void
  /** The menu item and the key share this: one press, one state. */
  toggleSearch(source?: 'key' | 'menu'): void
  /** Folds or unfolds the rail, and closes the popover when folding. */
  setRailOpen(open: boolean): void
  /** Sets the rail's width; the caller has already clamped it to the window. */
  setRailWidth(width: number): void
  /** Opens an aside on a passage of `doc` under the thread the right column shows. */
  forkDoc(doc: DocRef, locator: DocLocator, quote?: string, extras?: ForkExtras): void
  /**
   * Attaches a file passage to the main conversation's composer and shows it:
   * a selection in a file is a question for the conversation, not an aside.
   */
  quoteDoc(doc: DocRef, locator: DocLocator, text: string): void
  /** Opens `doc` (if needed) and asks its view to scroll to the locator. */
  jumpToDoc(doc: DocRef, locator: DocLocator): void
  /** Takes a jump once the view has used it; a newer jump is left alone. */
  clearDocJump(jump?: DocJump | null): void
  /** Shows or hides the conversation layer beside an open file. */
  setConvoOpen(open: boolean): void
  setPreset(threadId: string, presetId: string): void
  setThinking(threadId: string, thinking: string): void
  /** The conversation's permission mode; a branch follows it. */
  setPermission(permission: PermissionMode): void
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
  /** Opens 设置 → 指令 scrolled to one project's editor. */
  openProjectInstructions(projectId: string): void
  /** One quiet state (已保存, 已清除) or a short translated error. */
  notify(text: string, options?: { kind?: NoticeKind; detail?: string; action?: ErrorAction }): void
  /** Translates whatever failed and shows it as an error notice. */
  notifyError(error: unknown, context?: ErrorContext): void
  /** Follows a notice's action, then closes it. */
  runNoticeAction(action: ErrorAction): void
  dismissNotice(): void
}

export type { Browser, OpenDir, OpenDoc, Store, View }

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
  'newSession' | 'openSession' | 'removeSession' | 'undoLast' | 'refreshLibrary' | 'nameSession' | 'renameSession' | 'setPinned' | 'moveSession'
>

export type StreamSlice = Pick<
  Store,
  'send' | 'retry' | 'editQuestion' | 'switchVersion' | 'stop' | 'approveTool' | 'abortAll'
>

export type ThreadsSlice = Pick<
  Store,
  | 'fork'
  | 'focus'
  | 'removeBranch'
  | 'recentFork'
  | 'keepInNote'
  | 'openAnswer'
  | 'setPreset'
  | 'setThinking'
  | 'setPermission'
>

export type FileSlice = Pick<
  Store,
  | 'openFile'
  | 'closeFile'
  | 'syncProjectFile'
  | 'openProjectPath'
  | 'ensureDoc'
  | 'reloadDoc'
  | 'ensureDir'
  | 'forkDoc'
  | 'setConvoOpen'
  | 'quoteDoc'
  | 'jumpToDoc'
  | 'clearDocJump'
  | 'goBackFile'
  | 'goForwardFile'
  | 'openTrailFile'
>

export type BrowseSlice = Pick<
  Store,
  | 'openBrowser'
  | 'closeBrowser'
  | 'enterBrowserDir'
  | 'openQuickOpen'
  | 'closeQuickOpen'
  | 'openSearch'
  | 'closeSearch'
  | 'toggleSearch'
  | 'setRailOpen'
  | 'setRailWidth'
>

export type SettingsSlice = Pick<
  Store,
  'updateSettings' | 'setSettingsOpen' | 'openProviderSettings' | 'openProjectInstructions'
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

export type ProjectsSlice = Pick<
  Store,
  'addProject' | 'removeProject' | 'saveProjectInstructions'
>
