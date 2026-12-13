import type { DocumentExcerpt } from './docExcerpt'
import type { PaperApi, PaperTranslateModel } from './paper'
import type { PermissionMode } from './permissions'
import type { PromptBasis, PromptOverrides } from './prompts'
import type { ThemePreference } from './theme'
import type { TextEncoding } from './textEncoding'
import type { TextAnchor } from './writing/anchor/index'
import type {
  ReferenceFillReply,
  ReferenceLookupReply,
  ReferenceSearchReply
} from './writing/citations/lookup'

export type ProviderKind = 'openai' | 'openai-responses' | 'anthropic' | 'google' | 'ollama'

/** The reader's choice of reading font; each names a stack in styles.css. */
export type ReadingFont = 'wenkai' | 'serif' | 'sans' | 'system'

/** How a model's thinking level is written into the request. */
export type ThinkingFormat =
  | 'reasoning_effort'
  | 'think'
  | 'deepseek'
  | 'qwen'
  | 'openrouter'
  | 'google'
  | 'none'

/** What a model says about itself, from Ollama's /api/show. */
export interface ModelMeta {
  /** Thinking levels accepted verbatim (`true`/`false` or named levels). */
  values?: string[]
  default?: string
  /** `<arch>.context_length` — the window this model was built with. */
  contextLength?: number
  /**
   * Whether the model takes images. Absent means nobody said: a custom endpoint
   * or an unknown model is allowed to try, and the server has the last word.
   */
  vision?: boolean
}

export interface ModelInfo {
  id: string
  /** Display name, when the source publishes one that is not the id. */
  name?: string
  /** Context window known in advance, from the built-in provider catalog. */
  contextWindow?: number
}

/** Ollama Cloud's /api/balance + /api/usage, flattened for display. */
export interface CloudAccount {
  includedUsd?: number
  allowanceUsd?: number
  purchasedUsd?: number
  sessionPercent?: number
  weeklyPercent?: number
  usage?: { requests: number; usd: number; inputTokens: number; outputTokens: number }
}

export interface Provider {
  id: string
  name: string
  kind: ProviderKind
  /** OpenAI-compatible: include /v1. Anthropic: https://api.anthropic.com/v1 */
  baseURL: string
  /**
   * The built-in catalog entry this provider was created from. Absent for one
   * configured by hand, which keeps every field below authoritative.
   */
  catalogId?: string
  /**
   * Declared, never guessed: how thinking is expressed on the wire, and the
   * levels this endpoint accepts. Empty means "ask the server, or nothing".
   */
  thinking?: { format: ThinkingFormat; levels?: string[] }
  /**
   * Keep no prompt data at the upstream (`x-cmd-zdr: 1`). Only catalog entries
   * that declare `zdr` show the switch; off is the absence of this field.
   */
  zdr?: boolean
}

export interface KeyStatus {
  /** A credential record exists, even if it cannot safely be used right now. */
  saved: boolean
  /** True when the credential is encrypted and bound to the current endpoint. */
  usable: boolean
  /** Human-readable reason shown beside the credential field. */
  reason?: string
}

export interface Preset {
  id: string
  name: string
  providerId: string
  model: string
  temperature: number
  /** Context budget in tokens; 0 means "do not trim". */
  contextLimit: number
  /** A value from the model's own thinking options; '' means "leave it to the model". */
  thinking: string
}

/** Bumped when defaults change and old profiles need repairing. */
/**
 * Everything the reader can tune that is not a model choice. Every field is
 * optional and absent means "the built-in default", so an old profile needs no
 * migration: it simply reads as defaults until something is changed.
 */
export interface Preferences {
  /** Absent in profiles saved before 外观 existed; reads as 跟随系统. */
  theme?: ThemePreference
  /** The reader's replacements for the built-in prompts; blank means built-in. */
  prompt?: PromptOverrides
  /**
   * The built-in version each override was saved against. Absent on profiles
   * written before it existed, which the settings page reads as "written against
   * an older built-in" — the honest answer, since the built-ins were rewritten
   * in the same release. Nothing is migrated automatically; the reader chooses.
   */
  promptBasis?: PromptBasis
  reading?: {
    /** Multiplier on the prose size; 1 is the designed value. */
    fontScale?: number
    leading?: number
    /** Width of the reading column, in px. */
    col?: number
    /** Absent in profiles saved before the reading font existed; defaults to the system face. */
    font?: ReadingFont
  }
  /**
   * The mode a new conversation starts in. Absent means `workspace`: the whole
   * point of the setting is that ordinary work no longer needs a click per write.
   */
  permission?: PermissionMode
  /**
   * 换行 for code: long lines break at the block's width instead of scrolling.
   * One flag for every code surface — an answer's blocks and a file's sheet.
   * Absent reads as off, so a line stays one line until asked otherwise.
   */
  codeWrap?: boolean
}

export interface Settings {
  schema?: number
  providers: Provider[]
  presets: Preset[]
  mainPresetId: string
  branchPresetId: string
  activeSessionId: string | null
  preferences?: Preferences
  /**
   * The model papers are translated with. Absent means the main preset's own
   * model, so a profile written before papers existed needs nothing.
   */
  paperTranslateModel?: PaperTranslateModel
}

/**
 * The wall-clock ends of one answer's generation, stored so its tokens per
 * second can be shown again after a reload without re-timing anything.
 */
export interface AnswerTiming {
  /** Arrival of the first streamed token. */
  firstTokenAt: number
  /** When the provider finished the answer. */
  doneAt: number
}

/**
 * One attempt at an answer, kept when a retry or an edited question replaces
 * it. It holds every field the attempt owns, so restoring it is enough to put
 * the old answer back.
 */
export interface AnswerVersion {
  content: string
  reasoning?: string
  parts?: Part[]
  wire?: ChatMessage[]
  tools?: ToolCall[]
  error?: string
  usage?: Usage
  processMs?: number
  timing?: AnswerTiming
  model?: string
  providerId?: string
  presetId?: string
  /** This attempt was stopped by the reader or found interrupted on load. */
  stopped?: true
  createdAt: number
  /** The question this attempt answered; see `pushVersion`. */
  question?: string
}

export interface MessageNode {
  id: string
  role: 'user' | 'assistant'
  content: string
  /**
   * Passages of files the reader quoted into this question, in the order they
   * were attached. The passage travels with the request; the locator is what
   * lets a click find it in the file again.
   */
  quotes?: MessageQuote[]
  /**
   * The manuscript material this question carried, stored so a retry replays the
   * same bytes instead of re-rendering a draft that has since changed.
   */
  manuscript?: MessageManuscript
  /**
   * Images, text files and PDFs the reader attached to this question. The bytes
   * live in `userData/attachments`; a session file only ever holds the refs.
   */
  attachments?: AttachmentRef[]
  presetId?: string
  /**
   * The model and provider that actually answered, copied from the preset at
   * send time. A preset can be renamed, retargeted or deleted later, and the
   * usage page must still say which model the tokens went to.
   */
  model?: string
  providerId?: string
  /** The model's visible reasoning, when the provider streams one. */
  reasoning?: string
  /** Text and tool calls in the order they happened. */
  parts?: Part[]
  /**
   * What this answer put on the wire during its tool loop: the assistant and
   * tool messages as they were sent, except that tool call ids carry the
   * request, round and position (a provider may reuse its own ids) so a later
   * replay to any provider still pairs every result with its call. `parts` is
   * only what the reader sees; replaying it would change the prefix and lose the
   * tool results.
   */
  wire?: ChatMessage[]
  /** Older sessions kept every tool call in one list; still read for display. */
  tools?: ToolCall[]
  error?: string
  /** Summed over the tool rounds that produced this answer. */
  usage?: Usage
  /**
   * How long the process took before the answer began, in milliseconds; written
   * once so the folded summary can keep its 用时 after a reload. Old sessions
   * (and answers with no process) simply lack it and show no field.
   */
  processMs?: number
  /** Present only on answers whose provider reported output tokens. */
  timing?: AnswerTiming
  /**
   * Written while the answer is still arriving, cleared by the final save. A
   * file loaded with it still set was interrupted by a crash or a hard quit:
   * `settleInterrupted()` closes it the way the stop button would.
   */
  streaming?: true
  /**
   * The reader stopped this answer (or it was found interrupted on load). It is
   * a fact about the answer that survives a reload, unlike the run map.
   */
  stopped?: true
  /**
   * Every attempt this answer has had, oldest first; the node's own fields are
   * the active one. A retry or an edited question appends here instead of
   * throwing the previous attempt away.
   */
  versions?: AnswerVersion[]
  /** Index into `versions` of the attempt shown above; absent means 0. */
  activeVersion?: number
  createdAt: number
}

export interface ToolCall {
  id: string
  /** A tool the server named; `TOOL_SPECS` is the authority on which exist. */
  name: string
  /** The model's raw arguments, pretty-printed for the row. */
  args: string
  status: 'pending' | 'running' | 'ok' | 'error' | 'denied'
  /** Reviewable content shown before a mutating tool is approved. */
  preview?: string
  /** One line (or a few) of what the tool returned. */
  output?: string
}

/** One step of an answer: prose, reasoning, or a tool the model ran in place. */
export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool'; call: ToolCall }

/** A local folder a chat can read and edit. */
export interface Project {
  id: string
  name: string
  /** Absolute, symlink-resolved path. Nothing outside it is reachable. */
  root: string
  /**
   * The reader's own rules for this project, sent after the project sandbox in
   * the system prompt. Absent or blank means none. Capped at
   * `PROJECT_INSTRUCTIONS_MAX` when saved.
   */
  instructions?: string
  createdAt: number
}

/**
 * Where a thread grew from. A node anchor cuts its parent thread at that
 * message. A file anchor cuts it at `after`: the parent's last message when the
 * aside was opened, so a file aside sees the conversation as it stood then and
 * not whatever the main column said afterwards.
 */
export type Anchor =
  | { kind: 'node'; nodeId: string }
  | {
      kind: 'doc'
      /** The file this aside was opened in; a conversation may touch several. */
      doc: DocRef
      locator: DocLocator
      /**
       * The parent thread's last message at creation. `null` means the parent
       * had none (nothing is inherited); absent only in files written before
       * this field, where the parent came whole.
       */
      after?: string | null
    }

/**
 * One passage of a file the reader quoted into a question. The locator is the
 * same one a file aside stores, so resolving the passage later needs no second
 * format, and `text` is the passage as markdown: it is displayed again in the
 * sent message and travels to the model with the question.
 */
export interface MessageQuote {
  doc: DocRef
  locator: DocLocator
  text: string
}

/** A quote still in a composer: the sent shape plus the id the tray removes it by. */
export interface DraftQuote extends MessageQuote {
  id: string
}

/**
 * The manuscript text one question carried, rendered by `manuscriptContext` when
 * the question was asked. Stored on the message rather than rebuilt: a retry has
 * to send the same prefix, and the draft may have changed since.
 */
export interface MessageManuscript {
  /** The manuscript's folder; a question about another manuscript is other material. */
  folder: string
  /** The title as it stood, so a message still says which draft it was about. */
  title: string
  /**
   * `full`: the draft or its chapter was attached. `selection`: only the quoted
   * passage, because the same version was already given earlier in this thread.
   */
  mode: 'full' | 'selection'
  /** `manuscriptContext`'s markdown, `⟦选中⟧` around the quoted passage when there was one. */
  text: string
  /** The document this was rendered from, so 「变过没有」 is one string comparison. */
  signature: string
}

/** What one composer holds while nobody is typing in it. */
export interface StoredDraft {
  text: string
  /** Quoted passages travel with the words they were quoted for. */
  quotes?: DraftQuote[]
}

/** Every composer's unsent text, keyed by `session:thread`. */
export type StoredDrafts = Record<string, StoredDraft>

/**
 * A rectangle on a displayed page or image, normalised to 0–1 with the origin
 * at the top-left. Normalised because the page width follows the window, the
 * right column and the reading width: CSS pixels would be wrong after a resize.
 */
export interface DocRect {
  x: number
  y: number
  width: number
  height: number
}

/** Where in a file a file-anchored aside points. */
export type DocLocator =
  /** Ask about the whole text: no position and no marks. */
  | { kind: 'whole' }
  /** A passage of a manuscript, found again after edits by its anchor. */
  | { kind: 'manuscriptText'; anchor: TextAnchor }
  | {
      kind: 'text'
      /** Offset in the decoded, newline-normalised text; UTF-16 code units. */
      start: number
      end: number
      /** 1-based line numbers, for the outline, the window and the UI. */
      lineStart: number
      lineEnd: number
      /** The selected text, searched for when the document has changed. */
      text: string
      /** Up to 48 characters each side, to pick the right occurrence. */
      before: string
      after: string
      /** SHA-256 of the text the offsets came from; unchanged means no search. */
      docHash: string
    }
  | {
      kind: 'pdfText'
      /** 1-based page number. */
      page: number
      /** Offset into the page text built by `buildPageText`; UTF-16 code units. */
      start: number
      end: number
      /** 1-based line numbers inside the page text; for the excerpt and the UI. */
      lineStart: number
      lineEnd: number
      /** The selected page text, cut to `SELECTION_MAX`, searched for later. */
      text: string
      before: string
      after: string
      /** SHA-256 of the PDF's raw bytes. */
      docHash: string
    }
  | {
      kind: 'pdfRegion'
      /** 1-based page number. */
      page: number
      rect: DocRect
      docHash: string
    }
  | {
      kind: 'imageRegion'
      rect: DocRect
      docHash: string
    }
  | {
      /**
       * A passage of a paper's structured text. A paper has no page geometry to
       * point at, so the block and the offsets inside it are the position;
       * `lang` says whether the reader selected the Chinese or the English.
       */
      kind: 'paperText'
      blockId: string
      lang: 'zh' | 'en'
      /** UTF-16 offsets into that block's text in that language. */
      start: number
      end: number
    }

/**
 * A conversation is a tree of threads. The main thread has no parent;
 * every branch names the thread it grew out of and the anchor it forked after,
 * which is exactly the prefix of that thread it inherits.
 */
export interface Thread {
  id: string
  parentThreadId: string | null
  /** From where this thread grew; the root thread has none. */
  anchor?: Anchor
  /** The passage the reader selected when forking, kept for the breadcrumb. */
  quote?: string
  /**
   * The file text this aside's first question carries, planned when it was
   * opened; see `src/shared/docExcerpt.ts`.
   */
  excerpt?: DocumentExcerpt
  /**
   * What the model may do to the disk in this thread. Absent follows the
   * session, and an absent session field follows the reader's default, so an
   * old file needs no migration. A branch without its own value follows the
   * conversation it lives in — see `permissionFor`.
   */
  permission?: PermissionMode
  /**
   * The screenshot a region aside was opened on. It lives in the attachment
   * store like any other image, and is read by the first question's attachment
   * and by the thumbnail at the top of the right column.
   */
  capture?: AttachmentRef
  nodeIds: string[]
  presetId?: string
  thinking?: string
  createdAt: number
}

/**
 * What the provider says the request cost. Fields are whatever that protocol
 * reports: a server that reports nothing leaves them out rather than guessing.
 * `input` is the whole prompt, cached part included, on every protocol.
 */
export interface Usage {
  input?: number
  output?: number
  /** Prefix tokens served from the vendor's own prompt cache, when reported. */
  cached?: number
  /** Tokens written to the vendor's prompt cache (Anthropic bills these apart). */
  cacheWrite?: number
}

/**
 * A note of the reader's own. Notes live in the app's data folder beside the
 * conversations rather than inside one, so they outlive the conversation they
 * were written in and never reach a model. `text` is markdown.
 */
export interface Note {
  id: string
  /** May be empty; the list then shows the first line of the body. */
  title: string
  text: string
  /** The conversation it was written in; that conversation may be gone. */
  sessionId?: string
  createdAt: number
  updatedAt: number
}

/**
 * One row of the notebook list: the two lines it shows and its stamp, never the
 * body. The body is read with `getNote` when the reader opens the note.
 */
export interface NoteSummary {
  id: string
  /** The row's title: the reader's own, or the first line they wrote. */
  heading: string
  /** The quiet line under it; empty when there is nothing to show. */
  preview: string
  sessionId?: string
  createdAt: number
  updatedAt: number
}

/**
 * A text a conversation or an aside points at. `file` is the only kind with a
 * code path today; `paper` and `draft` are reserved so the type does not shift
 * under them later.
 */
export type DocRef =
  | { kind: 'file'; projectId: string; path: string } // relative to the project root, '/'-separated
  | { kind: 'paper'; paperId: string }
  | { kind: 'draft'; draftId: string }
  | { kind: 'manuscript'; projectId: string; folder: string }

/** One read of a project file, as the file view receives it. Never persisted. */
export type DocFile = DocTextFile | DocBinaryFile

/** One read of a project text file; offsets and the hash both describe `text`. */
export interface DocTextFile {
  kind: 'text'
  /** Decoded text with CRLF folded to `\n`, never longer than the reader's cap. */
  text: string
  encoding: TextEncoding
  /** SHA-256 of `text`, so a locator can tell whether the file changed. */
  hash: string
  /** Bytes on disk, not characters. */
  bytes: number
  /** The file was longer than the 240 000-character cap; `text` is its prefix. */
  truncated: boolean
}

/** One read of a PDF or an image. The bytes are fetched over `aside://doc`, not IPC. */
export interface DocBinaryFile {
  kind: 'pdf' | 'image'
  mime: string
  /** SHA-256 of the file's raw bytes; the URL's `v` is this value. */
  hash: string
  /** Bytes on disk. */
  bytes: number
  /** `aside://doc/<token>?v=<hash>`; in memory only, never written to a session. */
  url: string
}

/** One row of a project directory listing. */
export interface DocEntry {
  name: string
  kind: 'dir' | 'file'
}

export interface DocListing {
  /** Project-relative, '/'-separated; '' is the project root. */
  path: string
  /** At most 300 rows; `total` says how many there were after filtering. */
  entries: DocEntry[]
  total: number
}

/** Every project file ⌘P can reach, in the walk's sorted depth-first order. */
export interface DocIndex {
  /** Project-relative, '/'-separated; at most 4000 entries. */
  files: string[]
  /** The walk stopped at its cap; the folder holds more files. */
  capped: boolean
}

/** What a click-time existence check answers. */
export interface DocProbe {
  path: string
  kind: 'file' | 'dir' | 'missing'
}

export interface Session {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  nodes: Record<string, MessageNode>
  threads: Record<string, Thread>
  mainThreadId: string
  /** Set when the conversation lives inside a project folder. */
  projectId?: string
  /**
   * The file an old document session was about. New conversations never set it;
   * it survives so a legacy session still finds its tool root, its clickable
   * paths and its file asides' anchor text.
   */
  doc?: DocRef
  /**
   * Structure version of the session file, mapped on read by `sessionSchema.ts`.
   * Separate from settings' own schema: the two files evolve independently.
   */
  schema?: number
  /** Set once the title model has had its one shot at naming this session. */
  named?: boolean
  /**
   * Set when the reader renamed this conversation by hand. A model title must
   * never replace it; the apply step checks this at the moment a reply lands.
   */
  renamed?: boolean
  /** When the reader pinned it; absent means unpinned. */
  pinnedAt?: number
  /**
   * The permission mode chosen for this conversation; absent means the reader's
   * default (`Settings.preferences.permission`). A thread may override it.
   */
  permission?: PermissionMode
  /**
   * The paper this conversation is about, when it is one of a paper's
   * conversations: project id (or none) plus this id is which conversation it
   * is. Absent in every file written before papers existed.
   */
  paper?: { paperId: string }
  /**
   * Set on a manuscript's own conversation. Each manuscript has one, keyed by its
   * project and folder; it keeps `projectId` so questions still see the project,
   * but it is listed only with its manuscript, never in the rail.
   */
  manuscript?: { projectId: string; folder: string }
  /** Running total over every node, recomputed when a node's usage changes. */
  usage?: Usage
}

/** One answer that reported usage, flattened for the usage page. */
export interface UsageRecord {
  /** The answer's createdAt (ms since epoch). */
  at: number
  sessionId: string
  model?: string
  providerId?: string
  presetId?: string
  input?: number
  output?: number
  cached?: number
  cacheWrite?: number
}

export interface SessionMeta {
  id: string
  title: string
  updatedAt: number
  /** Present when pinned; the rail puts pinned rows first. */
  pinnedAt?: number
  projectId?: string
  /** The file a legacy document session was about; opening it reopens that file. */
  doc?: DocRef
  /** Set on a paper's own conversation; listed only with its paper. */
  paper?: { paperId: string }
  /** Set on a manuscript's own conversation; listed only with its manuscript. */
  manuscript?: { projectId: string; folder: string }
  usage?: Usage
}

/** One message's searchable text, in the order the conversation holds it. */
export interface SessionSearchSource {
  id: string
  title: string
  updatedAt: number
  projectName?: string
  messages: Array<{ nodeId: string; text: string; at: number }>
}

/** The one line a content hit shows: at most 40 characters each side. */
export interface SessionSearchSnippet {
  before: string
  hit: string
  after: string
}

/** One row of the ⌘K overlay: a conversation, and where inside it the match is. */
export interface SessionSearchHit {
  id: string
  title: string
  updatedAt: number
  projectName?: string
  /** The message a content hit matched; absent on a title hit and the recent list. */
  nodeId?: string
  snippet?: SessionSearchSnippet
}

/** A tool call as the provider delivered it, arguments still raw JSON. */
export interface WireToolCall {
  id: string
  name: string
  args: string
  /**
   * Gemini: the opaque thought signature that came with this call. Gemini 3
   * rejects the next request unless the call carries it back unchanged.
   */
  signature?: string
  /** The model that issued `signature`; another model cannot use it. */
  signatureModel?: string
}

/** What an attachment is, for storage, display and the request expansion. */
export type AttachmentKind = 'image' | 'text' | 'pdf'

/**
 * One attached file, as stored. `id` is the content address of the bytes on
 * disk, so the same image attached twice is written once.
 */
export interface AttachmentRef {
  /** SHA-256 of the stored bytes, lowercase hex. */
  id: string
  kind: AttachmentKind
  /** The reader's file name, shown on the chip. */
  name: string
  mime: string
  /** Bytes on disk, after the renderer's downscale. */
  size: number
  width?: number
  height?: number
  /** Text only: the token estimate of the decoded text, taken when it was added. */
  tokens?: number
}

/** A file the native picker handed back, before it was classified. */
export interface PickedFile {
  name: string
  mime: string
  bytes: Uint8Array
}

/** What the renderer sends the main process to store. */
export interface AttachmentUpload {
  name: string
  mime: string
  bytes: Uint8Array
  width?: number
  height?: number
}

/**
 * Bytes the main process loaded for one attachment while building a request.
 * Never stored and never sent to the renderer.
 */
export interface AttachmentData {
  /** Text files: the decoded text, exactly as it will be inlined. */
  text?: string
  /** Images and PDFs: base64 of the stored bytes, without the data-URL prefix. */
  base64?: string
}

/** One entry of the conversation as it is replayed to the provider. */
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; attachments?: AttachmentRef[] }
  | {
      role: 'assistant'
      content: string
      toolCalls?: WireToolCall[]
      /** Thinking from the same round; only DeepSeek wants it echoed back. */
      reasoning?: string
      /**
       * OpenAI Responses only: the reasoning item of this round, verbatim, so
       * a stateless tool loop can hand its own reasoning back. It is encrypted
       * for one provider and model, so it stays in this turn's history and is
       * never written to the stored wire.
       */
      reasoningItem?: string
    }
  | { role: 'tool'; toolCallId: string; name: string; content: string }

export interface ToolSchema {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ChatRequest {
  requestId: string
  provider: Provider
  model: string
  temperature: number
  /** Passed through verbatim; only sent when the model reported support. */
  think?: string
  /** Absolute project root; when set, the model gets the filesystem tools. */
  root?: string
  /** The project's own instructions, sent right after the project block. */
  instructions?: string
  /** The reader's replacements for the built-in prompts; blank means built-in. */
  prompts?: PromptOverrides
  /**
   * The context window to ask the server for. Only Ollama needs it (its default
   * is a few thousand tokens). It must stay constant across requests: a changed
   * value makes Ollama reload the model.
   */
  contextLimit?: number
  /**
   * The conversation this turn belongs to. The branch-reading tool answers from
   * the session file; absent means that tool has nothing to read.
   */
  sessionId?: string
  /**
   * What the model may do to the disk this turn. Decided by the renderer from
   * the thread and the settings; the main process only obeys it and never
   * changes the tool list with it.
   */
  permission?: PermissionMode
  /**
   * Filled by the main process: its own data folder, which a write may never
   * touch in any mode. Never sent by the renderer.
   */
  userData?: string
  messages: ChatMessage[]
  /**
   * Filled by the main process just before the turn runs: the bytes behind every
   * `attachments` ref. The renderer passes refs, never bytes.
   */
  attachmentData?: Record<string, AttachmentData>
}

export type ChatEvent =
  | { requestId: string; type: 'delta'; channel: 'answer' | 'thinking'; text: string }
  /** A tool row appears or changes state; `call.id` identifies it. */
  | { requestId: string; type: 'tool'; call: ToolCall }
  /** What one round cost, as the provider reported it. */
  | { requestId: string; type: 'usage'; usage: Usage }
  /** Everything this turn has added to the history so far (cumulative, whole rounds only). */
  | { requestId: string; type: 'wire'; messages: ChatMessage[] }
  /** A wait before an automatic retry: the answer's live label says 重试 1/2. */
  | { requestId: string; type: 'retry'; attempt: number; max: number }
  | { requestId: string; type: 'done' }
  | { requestId: string; type: 'aborted' }
  | { requestId: string; type: 'error'; message: string }

/** What a menu item outside the default roles asks the renderer to do. */
export type ShortcutAction =
  | 'new-conversation'
  | 'close-conversation'
  | 'previous-conversation'
  | 'next-conversation'
  | 'toggle-rail'
  | 'find'
  | 'find-next'
  | 'find-previous'
  | 'focus-composer'
  | 'settings'

export interface Api {
  platform: string
  /**
   * The path a dropped or picked `File` points at, for the writing import. Empty
   * for a file the renderer made up; the preload is the only side that can ask.
   */
  pathForFile(file: File): string
  getSettings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<void>
  keyStatus(providers: Provider[]): Promise<Record<string, KeyStatus>>
  setKey(provider: Provider, key: string): Promise<void>
  secretAvailable(): Promise<boolean>
  listSessions(): Promise<SessionMeta[]>
  /** Every answer on disk that reported usage; unreadable files are skipped. */
  usageHistory(): Promise<UsageRecord[]>
  loadSession(id: string): Promise<Session | null>
  saveSession(session: Session): Promise<void>
  deleteSession(id: string): Promise<void>
  /** Takes the newest trashed copy of a deleted conversation back. */
  restoreSession(id: string): Promise<void>
  /** The reader's title, trimmed and capped; empty input changes nothing. */
  renameSession(id: string, title: string): Promise<void>
  /** Marks the row pinned (or clears it) without touching `updatedAt`. */
  setPinned(id: string, pinned: boolean): Promise<void>
  /** Moves the conversation to a project (null moves it out); only `projectId` changes. */
  moveSession(id: string, projectId: string | null): Promise<void>
  /** Unsent composer text on disk, already pruned of deleted conversations. */
  listDrafts(): Promise<StoredDrafts>
  /** Replaces the whole file; fire-and-forget so a closing window can flush. */
  saveDrafts(drafts: StoredDrafts): void
  /**
   * Conversations whose title or message text answers `query`, ranked: title
   * hits first, then content hits with one snippet each. An empty query is the
   * recent list, for the overlay's other half.
   */
  searchSessions(query: string): Promise<SessionSearchHit[]>
  /** The menu's ⌘K, so the menu and the key take the same road. */
  onSearchToggle(listener: () => void): () => void
  /** Every menu item whose accelerator is not a default role, after the same road. */
  onShortcut(listener: (action: ShortcutAction) => void): () => void
  /**
   * The notebook's rows, newest writing first: two lines and a stamp each, not
   * the body. Reading it also moves notes left in session files by the first
   * version into it.
   */
  listNotes(): Promise<NoteSummary[]>
  /** One note with its body, for the editor; null when its file is gone. */
  getNote(id: string): Promise<Note | null>
  /** Rows whose title or body contains `query`, case-insensitively. */
  searchNotes(query: string): Promise<NoteSummary[]>
  saveNote(note: Note): Promise<void>
  deleteNote(id: string): Promise<void>
  chat(request: ChatRequest): Promise<void>
  approveTool(requestId: string, callId: string, allow: boolean): void
  listProjects(): Promise<Project[]>
  /** Opens the native folder picker; null when the reader cancels. */
  openProject(): Promise<Project | null>
  removeProject(id: string): Promise<void>
  /** Saves one project's instructions; blank removes the field. */
  saveProjectInstructions(id: string, instructions: string): Promise<Project[]>
  /** One project file as text, PDF or image; refuses oversized and out-of-project paths. */
  readDoc(request: { projectId: string; path: string }): Promise<DocFile>
  /** Releases the open token for a file; the next read issues a new one. */
  releaseDoc(request: { projectId: string; path: string }): Promise<void>
  /** One directory of a project, filtered and capped at 300 rows. */
  listDocDir(request: { projectId: string; path: string }): Promise<DocListing>
  /** The project's files for ⌘P; same ignore rules as find, capped at 4000. */
  indexDocFiles(request: { projectId: string }): Promise<DocIndex>
  /** Existence for up to 64 paths, in the order asked; out-of-project paths read missing. */
  probeDocPaths(request: { projectId: string; paths: string[] }): Promise<DocProbe[]>
  /** Watches one file's folder; null stops watching. Best effort, no error when it fails. */
  watchDoc(target: { projectId: string; path: string } | null): Promise<void>
  /** The file the file view has open changed; one subscriber, like onChatEvent. */
  onDocChanged(
    listener: (change: { projectId: string; path: string }) => void
  ): () => void
  suggestTitle(request: { provider: Provider; model: string; text: string }): Promise<string>
  /** Set refresh to bypass a persisted result after the reader requests it. */
  modelMeta(provider: Provider, model: string, refresh?: boolean): Promise<ModelMeta | null>
  modelCatalog(provider: Provider): Promise<ModelInfo[]>
  cloudAccount(provider: Provider): Promise<CloudAccount | null>
  abort(requestId: string): void
  onChatEvent(listener: (event: ChatEvent) => void): () => void
  appInfo(): Promise<AppInfo>
  /**
   * A link in an answer opens in the system's browser (or mail app); the app's
   * own window never navigates. Anything but http(s), mailto and tel is ignored.
   */
  openLink(url: string): void
  /** Opens the data folder in Finder; returns the path it opened. */
  revealData(): Promise<string>
  exportSessions(): Promise<ExportResult>
  /** Reads a backup and merges new ids into the library; never overwrites. */
  importSessions(): Promise<ImportResult>
  /** One conversation as Markdown in a file the reader names. */
  exportSessionMarkdown(id: string): Promise<ExportResult>
  /** Opens the folder the crash log lives in; returns its path. */
  openLogs(): Promise<string>
  /** Errors only; forwarded into the local crash log. */
  logError(entry: CrashLogEntry): void
  /** Present only in the e2e build; a truthy value installs the renderer's crash hook. */
  e2e?: E2EApi
  clearCapabilityCache(): Promise<void>
  /** Deletes every conversation on disk. The reader confirms first. */
  clearSessions(): Promise<void>
  /** Opens the native file picker; an empty list when the reader cancels. */
  pickAttachments(): Promise<PickedFile[]>
  /** Classifies, dedupes and writes the file; throws a reader-facing error. */
  saveAttachment(file: AttachmentUpload): Promise<AttachmentRef>
  /** A data URL for a stored image, for thumbnails and the viewer. */
  readAttachmentImage(ref: AttachmentRef): Promise<string>
  /** Opens the stored copy in the system's default app. */
  openAttachment(ref: AttachmentRef): Promise<void>
  /** The paper library: import, read, retry, delete. */
  papers: PaperApi
  /** Manuscripts: the list, the view's document, their assets, export. */
  writing: WritingApi
  /**
   * The window is closing: answer by flushing what is still unsaved. The
   * renderer's promise gates the close (2.5 s at most in the main process, so a
   * hung page cannot make the app unquittable).
   */
  onLeaving(listener: () => Promise<void> | void): () => void
}

/** The end-to-end harness's own channels; present only under `ASIDE_E2E`. */
export interface E2EApi {
  readFile(path: string): Promise<string>
  dir(path: string): Promise<string[]>
  remove(path: string): Promise<boolean>
  /** What the stubbed trash holds; the macOS trash is not writable in a test. */
  trash(): Promise<string[]>
  /** A call whose duration the scenario chooses; resolves with that duration. */
  slow(ms: number): Promise<number>
  /** Answers the next native open/save dialog without opening one. */
  dialog(answer: { filePath?: string; paths?: string[] }): Promise<boolean>
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * One manuscript as the window receives it: the list's row and the view's own
 * document, read from its folder inside a project.
 */
export interface ManuscriptRow {
  projectId: string
  folder: string
  title: string
  words: number
  updatedAt: number
}

/** `document.json`: the shared manuscript contract's own file shape. */
export interface ManuscriptDocumentFile {
  schemaVersion: number
  doc: unknown
}

export interface ManuscriptRecord {
  projectId: string
  folder: string
  title: string
  /** Absolute path of the manuscript folder, inside its project. */
  path: string
  document: ManuscriptDocumentFile
  references: import('./writing/schema/json').Reference[]
  /** File names inside `assets/`; an image's `src` is `assets/<name>`. */
  assets: string[]
  updatedAt: number
}

export interface ManuscriptProblem {
  path: string
  message: string
}

/** What one read of a manuscript ended in; the view draws each one differently. */
export type ManuscriptRead =
  | { status: 'missing' }
  | { status: 'version'; found: unknown }
  | { status: 'invalid'; problems: ManuscriptProblem[]; record: ManuscriptRecord }
  | { status: 'ready'; record: ManuscriptRecord }

/** What an export answered: the file it wrote and what it could not convert. */
export interface ManuscriptExportResult {
  canceled?: boolean
  /** Absolute path of the main file (the .docx, .pdf, .tex, .md). */
  path?: string
  files?: string[]
  /** Already in Chinese; each one a line the notice lists. */
  warnings?: string[]
  /** The folder the export went to, for 在访达中显示. */
  folder?: string
  /** The write that failed, with the folder it was writing into. */
  failed?: { message: string; folder: string }
}

export interface ManuscriptExportRequest {
  format: 'docx' | 'pdf' | 'tex' | 'md'
  projectId: string
  folder: string
  /** The document as the editor holds it; decoding happens in the main process. */
  doc: unknown
  references: import('./writing/schema/json').Reference[]
  baseName: string
  /** A path already chosen, when the reader retries the same export. */
  target?: string
}

/** What one import answered: the folder it created and what it could not keep. */
export interface ManuscriptImportResult {
  projectId: string
  folder: string
  title: string
  /** Introduced pictures written into `assets/`. */
  assets: number
  /** Already in Chinese, each one a line the notice lists. */
  warnings: string[]
}

/**
 * Why a version was taken. `auto` is the save throttle's; the rest are moments
 * a reader asked for — before a restore replaces the text, when a Word draft
 * arrives — and are never thrown away by the retention policy.
 *
 * The history module also keeps `before-suggestions` and `export` versions
 * written by the flows that own them; the window only ever asks for these four.
 */
export type ManuscriptSnapshotReason =
  | 'auto'
  | 'before-restore'
  | 'before-import'
  | 'manual'

/**
 * An import in flight, as the list shows it before the folder exists: one
 * placeholder row with the file's name, or the reason it stopped.
 */
export interface ImportPlaceholder {
  /** The row's key while the folder does not exist yet. */
  id: string
  projectId: string
  /** The file being read, as the row names it before a title exists. */
  fileName: string
  /** Set when the import failed; the row keeps saying so until dismissed. */
  error?: string
}

/** One version of a manuscript, as the history panel lists it. */
export interface ManuscriptSnapshot {
  id: string
  /** ISO timestamp. */
  at: string
  reason: ManuscriptSnapshotReason
  /** Body words: Chinese by character, Western text by word. */
  words: number
}

/** A version read back: exactly what the editor loads and saves. */
export interface ManuscriptSnapshotContent {
  document: ManuscriptDocumentFile
  references: import('./writing/schema/json').Reference[]
}

/** The manuscript half of `window.api`. */
export interface WritingApi {
  /** Every manuscript, or one project's; rows for the list. */
  list(filter: { kind: 'all' } | { kind: 'project'; projectId: string }): Promise<ManuscriptRow[]>
  create(projectId: string): Promise<ManuscriptRecord>
  read(request: { projectId: string; folder: string }): Promise<ManuscriptRead>
  save(request: {
    projectId: string
    folder: string
    document: ManuscriptDocumentFile
    references?: import('./writing/schema/json').Reference[]
    /** Also keep this version of the document being replaced. */
    snapshot?: ManuscriptSnapshotReason
  }): Promise<{ title: string; updatedAt: number }>
  /** Stores one pasted or dropped image; resolves to `assets/<hash>.<ext>`. */
  saveAsset(request: {
    projectId: string
    folder: string
    name: string
    mime: string
    bytes: Uint8Array
  }): Promise<string>
  /** `aside://manuscript/<project>/<folder>/assets/<name>`. */
  assetUrl(projectId: string, folder: string, src: string): string
  /** Whether a project path is a manuscript (its folder or its document.json). */
  probe(request: {
    projectId: string
    path: string
  }): Promise<{ kind: 'manuscript'; folder: string } | { kind: 'none' }>
  /** Shows the manuscript's folder in Finder. */
  reveal(request: { projectId: string; folder: string }): Promise<void>
  /** Moves the manuscript's folder to the trash. */
  trash(request: { projectId: string; folder: string }): Promise<void>
  /** Shows one exported file in Finder. */
  revealFile(path: string): Promise<void>
  /** The native picker, then `.bib` / `.ris` parsed into CSL-JSON; null on cancel. */
  pickReferenceFile(): Promise<import('./writing/schema/json').Reference[] | null>
  export(request: ManuscriptExportRequest): Promise<ManuscriptExportResult>

  // rewrite ------------------------------------------------------------------
  /**
   * 改写 one manuscript selection on the main conversation's provider. Resolves
   * the whole rewritten passage as text — the editor parses and plans it — or
   * `canceled` when 取消 (or a closed window) stopped the stream.
   */
  rewrite(request: {
    requestId: string
    provider: Provider
    model: string
    /** `manuscriptContext`'s prose: the selection marked with ⟦选中⟧ plus its chapter. */
    context: string
    /** The reader's own requirement: 润色 / 精简 / a free sentence. */
    instruction: string
  }): Promise<{ status: 'ok'; text: string } | { status: 'canceled' }>
  /** Stops one rewrite; the pending `rewrite` call resolves `canceled`. */
  cancelRewrite(requestId: string): void

  // references ---------------------------------------------------------------
  /**
   * One DOI's metadata from doi.org (CSL-JSON), normalized for the sheet. A
   * 404 throws 「没找到这个 DOI」; other failures throw and the sheet shows
   * `describeError`'s line.
   */
  lookupReference(request: { requestId: string; doi: string }): Promise<ReferenceLookupReply>
  /**
   * Up to five Crossref candidates for a title (+ first author + year). An
   * empty array means Crossref answered with nothing, which is not an error.
   */
  searchReferences(request: {
    requestId: string
    title: string
    author?: string
    year?: number | string | null
  }): Promise<ReferenceSearchReply>
  /**
   * The background autofill after a library paper is cited: the main process
   * reads the paper's parsed text for its DOI. `none` is silent — no DOI, no
   * parsed text, a dead network or a 404 all mean "leave the entry as it is".
   */
  fillReference(request: { requestId: string; paperId: string }): Promise<ReferenceFillReply>
  /** Stops one reference lookup; its pending call resolves `canceled`. */
  cancelReference(requestId: string): void

  // import & history ---------------------------------------------------------
  /**
   * The native picker for one `.docx`; null when the reader cancelled. The
   * import itself is `importDraft`, so a dialog that never opened can never be
   * half an import.
   */
  pickDraft(): Promise<string | null>
  /**
   * Reads one `.docx` into the project's manuscripts and answers the new row.
   * Throws a reader-facing message when the draft cannot be imported; nothing
   * is left on disk in that case.
   */
  importDraft(request: { projectId: string; path: string }): Promise<ManuscriptImportResult>
  /** One manuscript's snapshots, newest first. Corrupt files are skipped. */
  listHistory(request: { projectId: string; folder: string }): Promise<ManuscriptSnapshot[]>
  /** One snapshot, parsed back into the editor's own document shape. */
  readHistory(request: {
    projectId: string
    folder: string
    id: string
  }): Promise<ManuscriptSnapshotContent>
  /**
   * Takes a version of what the editor holds right now, before it is replaced.
   * The caller saves first, so the snapshot and the file agree.
   */
  snapshotHistory(request: {
    projectId: string
    folder: string
    document: ManuscriptDocumentFile
    references?: import('./writing/schema/json').Reference[]
    reason: ManuscriptSnapshotReason
  }): Promise<{ written: boolean }>
}

export interface AppInfo {
  version: string
  electron: string
  dataDir: string
  sessionCount: number
  /** Bytes on disk for every session file. */
  sessionsBytes: number
  /** Entries in the capability cache, and the file's own size. */
  capabilityEntries: number
  capabilityBytes: number
  /** Stored attachment files, and how much they take up. */
  attachmentCount: number
  attachmentsBytes: number
}

export interface ExportResult {
  canceled?: boolean
  path?: string
  count?: number
}

export interface ImportResult {
  canceled?: boolean
  /** Conversations added; existing ids are counted in `skipped`, never replaced. */
  imported?: number
  skipped?: number
}

export interface CrashLogEntry {
  source: string
  message: string
  stack?: string
}
