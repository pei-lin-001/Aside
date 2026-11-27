import type { PromptOverrides } from './prompts'

export type ProviderKind = 'openai' | 'anthropic' | 'ollama'

/** How a model's thinking level is written into the request. */
export type ThinkingFormat =
  | 'reasoning_effort'
  | 'think'
  | 'deepseek'
  | 'qwen'
  | 'openrouter'
  | 'none'

/** What a model says about itself, from Ollama's /api/show. */
export interface ModelMeta {
  /** Thinking levels accepted verbatim (`true`/`false` or named levels). */
  values?: string[]
  default?: string
  /** `<arch>.context_length` — the window this model was built with. */
  contextLength?: number
}

export interface ModelInfo {
  id: string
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
   * Declared, never guessed: how thinking is expressed on the wire, and the
   * levels this endpoint accepts. Empty means "ask the server, or nothing".
   */
  thinking?: { format: ThinkingFormat; levels?: string[] }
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
  prompt?: PromptOverrides
  reading?: {
    /** Multiplier on the prose size; 1 is the designed value. */
    fontScale?: number
    leading?: number
    /** Width of the reading column, in px. */
    col?: number
  }
}

export interface Settings {
  schema?: number
  providers: Provider[]
  presets: Preset[]
  mainPresetId: string
  branchPresetId: string
  activeSessionId: string | null
  preferences?: Preferences
}

export interface MessageNode {
  id: string
  role: 'user' | 'assistant'
  content: string
  presetId?: string
  /** The model's visible reasoning, when the provider streams one. */
  reasoning?: string
  /** Text and tool calls in the order they happened. */
  parts?: Part[]
  /** Older sessions kept every tool call in one list; still read for display. */
  tools?: ToolCall[]
  error?: string
  /** Summed over the tool rounds that produced this answer. */
  usage?: Usage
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
  createdAt: number
}

/**
 * A conversation is a tree of threads. The main thread has no parent;
 * every branch names the thread it grew out of and the node it forked after,
 * which is exactly the prefix of that thread it inherits.
 */
export interface Thread {
  id: string
  parentThreadId: string | null
  forkFromNodeId: string | null
  /** The passage the reader selected when forking, kept for the breadcrumb. */
  quote?: string
  nodeIds: string[]
  presetId?: string
  thinking?: string
  createdAt: number
}

/**
 * What the provider says the request cost. Fields are whatever that protocol
 * reports: a server that reports nothing leaves them out rather than guessing.
 */
export interface Usage {
  input?: number
  output?: number
  /** Prefix tokens served from the vendor's own prompt cache, when reported. */
  cached?: number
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
  /** Set once the title model has had its one shot at naming this session. */
  named?: boolean
  /** Running total over every node, recomputed when a node's usage changes. */
  usage?: Usage
}

export interface SessionMeta {
  id: string
  title: string
  updatedAt: number
  projectId?: string
  usage?: Usage
}

/** A tool call as the provider delivered it, arguments still raw JSON. */
export interface WireToolCall {
  id: string
  name: string
  args: string
}

/** One entry of the conversation as it is replayed to the provider. */
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: WireToolCall[] }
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
  /** Which voice answers: the main column explains, a branch continues. */
  voice?: 'main' | 'branch'
  /** The reader's replacements for the built-in prompts; blank means built-in. */
  prompts?: PromptOverrides
  messages: ChatMessage[]
}

export type ChatEvent =
  | { requestId: string; type: 'delta'; channel: 'answer' | 'thinking'; text: string }
  /** A tool row appears or changes state; `call.id` identifies it. */
  | { requestId: string; type: 'tool'; call: ToolCall }
  /** What one round cost, as the provider reported it. */
  | { requestId: string; type: 'usage'; usage: Usage }
  | { requestId: string; type: 'done' }
  | { requestId: string; type: 'aborted' }
  | { requestId: string; type: 'error'; message: string }

export interface Api {
  platform: string
  getSettings(): Promise<Settings>
  saveSettings(settings: Settings): Promise<void>
  keyStatus(providers: Provider[]): Promise<Record<string, KeyStatus>>
  setKey(provider: Provider, key: string): Promise<void>
  secretAvailable(): Promise<boolean>
  listSessions(): Promise<SessionMeta[]>
  loadSession(id: string): Promise<Session | null>
  saveSession(session: Session): Promise<void>
  deleteSession(id: string): Promise<void>
  chat(request: ChatRequest): Promise<void>
  approveTool(requestId: string, callId: string, allow: boolean): void
  listProjects(): Promise<Project[]>
  /** Opens the native folder picker; null when the reader cancels. */
  openProject(): Promise<Project | null>
  removeProject(id: string): Promise<void>
  suggestTitle(request: { provider: Provider; model: string; text: string }): Promise<string>
  /** Set refresh to bypass a persisted result after the reader requests it. */
  modelMeta(provider: Provider, model: string, refresh?: boolean): Promise<ModelMeta | null>
  modelCatalog(provider: Provider): Promise<ModelInfo[]>
  cloudAccount(provider: Provider): Promise<CloudAccount | null>
  abort(requestId: string): void
  onChatEvent(listener: (event: ChatEvent) => void): () => void
  appInfo(): Promise<AppInfo>
  /** Opens the data folder in Finder; returns the path it opened. */
  revealData(): Promise<string>
  exportSessions(): Promise<ExportResult>
  clearCapabilityCache(): Promise<void>
  /** Deletes every conversation on disk. The reader confirms first. */
  clearSessions(): Promise<void>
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
}

export interface ExportResult {
  canceled?: boolean
  path?: string
  count?: number
}
