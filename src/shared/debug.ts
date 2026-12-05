/**
 * The debug interface contract (docs/plan/debug-harness.md).
 *
 * One file that the app-side bridge (`window.__asideDebug`), the `pnpm dbg`
 * session, the e2e harness, the test records and the local diagnostics log all
 * speak. Owned by the lead: a worker that needs a change asks for it instead of
 * widening a type on its own side.
 *
 * Three rules this file encodes:
 * - Places come from `docs/model.md` §四 (`PLACE_TABLE` mirrors that table; a
 *   unit test parses the doc and compares, so the two cannot drift).
 * - Tests and snapshots address the interface by landmark (`data-landmark`),
 *   never by class name.
 * - Every budget is a hard limit: over budget is a failure, not a warning.
 */

// ---------------------------------------------------------------------------
// Places (docs/model.md §四)
// ---------------------------------------------------------------------------

export type PlaceKind =
  | 'conversation'
  | 'projectFile'
  | 'library'
  | 'paper'
  | 'manuscripts'
  | 'manuscript'
  | 'notes'
  | 'settings'

export type SettingsTab = '模型预设' | '供应商' | '指令' | '阅读' | '用量' | '数据'

/** Where `goto` takes the window. Ids are the seed's own (see the fixtures). */
export type Place =
  | { kind: 'conversation'; sessionId: string; branches?: boolean }
  | { kind: 'projectFile'; sessionId: string; path: string }
  | { kind: 'library' }
  | { kind: 'paper'; paperId: string }
  | { kind: 'manuscripts' }
  | { kind: 'manuscript'; projectId: string; folder: string }
  /** An overlay over whatever place is current; it never changes the place. */
  | { kind: 'notes'; scope: 'session' | 'all' }
  | { kind: 'settings'; tab: SettingsTab }

/** What each place shows, column by column: the model's table as data. */
export interface PlaceRow {
  /** The row's name in docs/model.md §四. */
  label: string
  middle: string
  /** `closed` | `unchanged` | a conversation owner. */
  right: 'branches-or-closed' | 'plain' | 'closed' | 'paper' | 'manuscript' | 'unchanged' | 'none'
  /** The one solid rail selection: a rail entry's name, `session`, or `unchanged`. */
  railSelected: 'session' | '论文库' | '文稿' | 'unchanged'
}

export const PLACE_TABLE: Record<PlaceKind, PlaceRow> = {
  conversation: { label: '对话', middle: '这段对话的主线', right: 'branches-or-closed', railSelected: 'session' },
  projectFile: { label: '项目文件', middle: '文件', right: 'plain', railSelected: 'session' },
  library: { label: '论文库', middle: '论文列表', right: 'closed', railSelected: '论文库' },
  paper: { label: '论文', middle: '论文', right: 'paper', railSelected: '论文库' },
  manuscripts: { label: '文稿列表', middle: '文稿列表', right: 'closed', railSelected: '文稿' },
  manuscript: { label: '文稿', middle: '编辑器', right: 'manuscript', railSelected: '文稿' },
  notes: { label: '笔记', middle: '盖在中栏上的浮层', right: 'unchanged', railSelected: 'unchanged' },
  settings: { label: '设置', middle: '整窗浮层', right: 'none', railSelected: 'unchanged' }
}

// ---------------------------------------------------------------------------
// States inside a place
// ---------------------------------------------------------------------------

export type OverlayId =
  | 'exportMenu'
  | 'historyPanel'
  | 'outline'
  | 'referencePicker'
  | 'toolbarMore'
  | 'styleMenu'
  | 'rowMenu'
  | 'quotePick'
  | 'noteSearch'
  | 'branchColumn'

export type UiState =
  | { kind: 'rest' }
  | { kind: 'hover'; landmark: LandmarkId; index?: number }
  | { kind: 'overlay'; overlay: OverlayId }
  | { kind: 'selectText'; landmark: LandmarkId }

// ---------------------------------------------------------------------------
// Landmarks: `data-landmark="<id>"` on the element
// ---------------------------------------------------------------------------

/**
 * `region` frames content; `row` repeats in a list (addressed by index);
 * `control` is one actionable thing. Every visible actionable control must sit
 * inside some landmark, or the audit reports it as `unregistered`.
 */
export const LANDMARKS = {
  rail: { kind: 'region', note: '左栏' },
  'rail-entry': { kind: 'row', note: '左栏入口行（论文库、文稿）' },
  'rail-row': { kind: 'row', note: '左栏对话行' },
  'rail-project': { kind: 'row', note: '左栏项目行' },
  middle: { kind: 'region', note: '中栏' },
  'page-head': { kind: 'region', note: '中栏页头（对话、文件、论文库、文稿列表、文稿）' },
  'page-title': { kind: 'region', note: '页头里的标题文字' },
  'text-col': { kind: 'region', note: '对话正文列' },
  sheet: { kind: 'region', note: '纸面（文件、文稿、论文库与文稿列表的纸）' },
  'sheet-text': { kind: 'region', note: '纸上的文字列' },
  'pdf-page': { kind: 'row', note: 'PDF 的一页' },
  toolbar: { kind: 'region', note: '文稿工具条' },
  composer: { kind: 'region', note: '输入框' },
  'jump-rail': { kind: 'region', note: '滚动位置标记' },
  'note-button': { kind: 'control', note: '右下角笔记按钮' },
  'note-panel': { kind: 'region', note: '笔记浮层' },
  'note-panel-head': { kind: 'control', note: '笔记卡片的标题栏（拖动挪卡片）' },
  'quote-pick': { kind: 'control', note: '选中文字后的「引用」浮钮' },
  'right-pane': { kind: 'region', note: '右栏' },
  'right-pane-grip': { kind: 'control', note: '右栏分隔条（拖动改宽度）' },
  'right-head': { kind: 'region', note: '右栏头' },
  'library-row': { kind: 'row', note: '论文库的行' },
  'manuscript-row': { kind: 'row', note: '文稿列表的行' },
  'branch-row': { kind: 'row', note: '分支栏的行' },
  'msg-row': { kind: 'row', note: '对话里的一条消息' },
  'thread-tree-row': { kind: 'row', note: '线程树的行' },
  // 写作编辑器（12-04 五组）：各组在自己的 DOM 上挂 data-landmark
  'we-image': { kind: 'row', note: '文稿里的一张图片' },
  'we-image-handle': { kind: 'row', note: '选中图片的缩放手柄（四角）' },
  'we-table': { kind: 'row', note: '文稿里的一个表格' },
  'we-table-col-grip': { kind: 'row', note: '表格列宽拖柄' },
  'we-table-add': { kind: 'control', note: '表格边上悬停出现的加行/加列' },
  'we-find': { kind: 'region', note: '查找替换条' },
  'we-word-count': { kind: 'control', note: '字数' },
  'we-outline': { kind: 'region', note: '文稿大纲' },
  'we-outline-row': { kind: 'row', note: '大纲里的一个标题' },
  'we-context-menu': { kind: 'region', note: '文稿右键菜单' },
  'we-zoom': { kind: 'control', note: '文稿缩放' },
  'we-page': { kind: 'row', note: '分页显示的一页纸' },
  popover: { kind: 'region', note: '任何打开的菜单或浮层' },
  'settings-sheet': { kind: 'region', note: '设置浮层' }
} as const satisfies Record<string, { kind: 'region' | 'row' | 'control'; note: string }>

export type LandmarkId = keyof typeof LANDMARKS

/** Which edge of which box: border box, or the box less its padding. */
export interface Edge {
  landmark: LandmarkId
  box: 'border' | 'content'
}

/** Landmarks that must share an edge (±1px) wherever they are all visible. */
export interface AlignGroup {
  id: string
  places: PlaceKind[]
  side: 'left' | 'right'
  members: Edge[]
}

export const ALIGN_GROUPS: AlignGroup[] = [
  {
    id: '对话：标题、正文、输入框同一左沿',
    places: ['conversation'],
    side: 'left',
    members: [
      { landmark: 'page-title', box: 'content' },
      { landmark: 'text-col', box: 'border' },
      { landmark: 'composer', box: 'border' }
    ]
  },
  {
    id: '文稿：页头文字、工具条控件、纸上文字同一左沿',
    places: ['manuscript'],
    side: 'left',
    members: [
      { landmark: 'page-title', box: 'border' },
      { landmark: 'toolbar', box: 'content' },
      { landmark: 'sheet-text', box: 'border' }
    ]
  },
  {
    id: '文件：页头文字与纸上文字同一左沿',
    places: ['projectFile'],
    side: 'left',
    members: [
      { landmark: 'page-title', box: 'border' },
      { landmark: 'sheet-text', box: 'border' }
    ]
  }
]

// ---------------------------------------------------------------------------
// Settle
// ---------------------------------------------------------------------------

/**
 * `timers`: app-scheduled one-shot timeouts of ≤ 1500ms still pending (a
 * reading aid that hides itself, a toast). The bridge wraps setTimeout in
 * debug builds only; intervals and longer timeouts are not waited for.
 */
export type SettleSignal = 'animations' | 'requests' | 'layout' | 'fonts' | 'images' | 'timers'

export interface SettleResult {
  ok: boolean
  /** Wall time from the call to the return. */
  waitedMs: number
  frames: number
  /** What was still moving when the call began (what it actually waited for). */
  waitedFor: SettleSignal[]
  /** Still not quiet at the timeout; empty when `ok`. */
  pending: SettleSignal[]
  /** For each signal in `waitedFor`: ms from the call until it last went quiet.
   *  The largest one is what the wait cost; this is how a slow cell is read. */
  quietAt: Partial<Record<SettleSignal, number>>
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface LandmarkBox {
  id: LandmarkId
  index: number
  border: Rect
  content: Rect
  /** Accessible name or visible text, trimmed to 80 characters. */
  name?: string
  scroll?: { top: number; left: number; scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number }
}

export type ConversationOwner = 'plain' | 'paper' | 'manuscript'

export interface Snapshot {
  at: number
  viewport: { w: number; h: number; theme: 'light' | 'dark' }
  place: PlaceKind
  session: { id: string; owner: ConversationOwner; rootLabel: string } | null
  rightPane: { open: boolean; layer: 'conversation' | 'aside' | 'branches' | null; label: string | null }
  /** Names of the rail items with the solid selection (should be exactly one). */
  railSelected: string[]
  /** The rail conversation the right column is using (weight only). */
  railActive: string | null
  overlays: OverlayId[]
  focus: string | null
  landmarks: LandmarkBox[]
  perf: { renders: Record<string, number>; longTasks: number; animationsRunning: number }
  errors: string[]
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type CheckId =
  | 'hit'
  | 'occlusion'
  | 'overflow'
  | 'truncation'
  | 'dragRegion'
  | 'alignment'
  | 'railSelection'
  | 'name'
  | 'unregistered'

export interface Violation {
  check: CheckId
  place: PlaceKind
  /** Landmark id and index, or a control described as `tag[aria-label]`. */
  target: string
  at?: { x: number; y: number }
  measured: string
  expected: string
}

// ---------------------------------------------------------------------------
// Act: real coordinates, hit-checked before the input
// ---------------------------------------------------------------------------

export type Act =
  | { kind: 'hover' | 'click' | 'rclick'; landmark: LandmarkId; index?: number; control?: string }
  | { kind: 'selectText'; landmark: LandmarkId; index?: number }
  | { kind: 'drag'; landmark: LandmarkId; index?: number; dx: number; dy: number }
  | { kind: 'key'; keys: string }
  /** Text inserted at the focus as an input method would commit it (any script, no key names). */
  | { kind: 'type'; text: string }

export interface ActResult {
  ok: boolean
  /** Set when the target was covered: the input was not sent. */
  violation?: Violation
  settle: SettleResult
}

// ---------------------------------------------------------------------------
// The bridge: window.__asideDebug, present only under ASIDE_E2E / ASIDE_DEBUG
// ---------------------------------------------------------------------------

export type DebugEvent = { t: number } & (
  | { kind: 'ipc'; channel: string; ms: number; ok: boolean }
  | { kind: 'action'; name: string }
  | { kind: 'error'; source: 'renderer' | 'console' | 'boundary' | 'rejection'; message: string; stack?: string }
  | { kind: 'longtask'; ms: number }
  | { kind: 'layoutShift'; value: number }
  | { kind: 'settle'; result: SettleResult }
  | { kind: 'act'; act: Act; ok: boolean }
)

export interface AsideDebug {
  version: 1
  settle(options?: { timeoutMs?: number }): Promise<SettleResult>
  goto(place: Place, state?: UiState): Promise<SettleResult>
  snapshot(): Snapshot
  audit(options?: { checks?: CheckId[] }): Violation[]
  /** Pointer input is sent by the driver (Playwright / cliclick) at `at`; the
   *  bridge only plans and checks it. */
  planAct(act: Act): { at: { x: number; y: number }; violation?: Violation }
  /**
   * Motion's main-thread animations at their final value instead of animating
   * (`MotionGlobalConfig.instantAnimations`). CDP's playback rate cannot reach
   * them: the right column's open writes `marginRight` frame by frame with no
   * `Animation` object. Returns whether they are instant now; the value survives
   * a reload, which a CDP rate does and a module-level flag does not.
   */
  instantMotion(on: boolean): boolean
  events(since?: number): DebugEvent[]
}

// ---------------------------------------------------------------------------
// The `pnpm dbg` session protocol (one JSON line each way over the socket)
// ---------------------------------------------------------------------------

export type DbgCommand =
  | { cmd: 'goto'; place: Place; state?: UiState }
  | { cmd: 'snapshot' }
  | { cmd: 'audit'; checks?: CheckId[] }
  | { cmd: 'act'; act: Act; os?: boolean }
  | { cmd: 'shot'; path: string }
  | { cmd: 'eval'; js: string; need?: string[]; await?: boolean }
  | { cmd: 'size'; w: number; h: number }
  | { cmd: 'theme'; theme: 'light' | 'dark' }
  | { cmd: 'reload' }
  | { cmd: 'events'; since?: number }

/** What a reply measured (docs/plan/debug-reform.md, 原则 1): the kind of input, whether the window was visible, whether the build is older than src/, whether the network guard was on. */
export type DbgProvenance = {
  input: 'cdp' | 'os' | 'eval' | 'store' | 'none'
  window: 'visible' | 'hidden' | 'unknown'
  build: 'fresh' | 'stale'
  offline: boolean | null
}

export type DbgReply =
  | { ok: true; data: unknown; ms: number; via?: DbgProvenance }
  | { ok: false; error: string; ms: number; via?: DbgProvenance }

// ---------------------------------------------------------------------------
// Local diagnostics log (userData/diagnostics/*.jsonl): no content, ever
// ---------------------------------------------------------------------------

/**
 * Never a message, a file's text, a manuscript, a note or a path: an error
 * message keeps its first line with quoted strings and paths replaced by `…`,
 * and a file is known only by its extension. A sentinel test proves it.
 */
export type DiagEntry = { t: number; v: 1 } & (
  | { kind: 'error'; process: 'main' | 'renderer'; name: string; message: string; stack?: string; place?: PlaceKind }
  | { kind: 'ipc'; channel: string; ms: number; ok: boolean }
  | { kind: 'stream'; model: string; phase: 'start' | 'first' | 'end' | 'error'; ms?: number; error?: string }
  | { kind: 'save' | 'export'; ms: number; ok: boolean; format?: string }
  | { kind: 'longtask'; ms: number; place?: PlaceKind }
  | { kind: 'memory'; rssMb: number; heapMb: number; process: 'main' | 'renderer' }
  | { kind: 'startup'; ms: number }
)

/** Only these are written: a slow IPC is one above this. */
export const DIAG_THRESHOLDS = { ipcSlowMs: 200, longTaskMs: 50, memoryEveryMin: 10, maxTotalMb: 20 } as const

// ---------------------------------------------------------------------------
// The matrix and the budgets (over budget = failure)
// ---------------------------------------------------------------------------

export const WIDTHS = [900, 1280, 1600] as const
export const THEMES = ['light', 'dark'] as const
export const VIEWPORT_HEIGHT = 800

export const BUDGET_MS = {
  /** `dbg start`: cold launch and seed, ready for commands. */
  start: 15_000,
  /** One matrix cell in a live session: goto + settle + snapshot. */
  cell: 1_000,
  /** One page's audit(). */
  audit: 2_000,
  /** Renderer rebuilt → page reloaded and queryable. */
  reload: 5_000,
  /** The whole tour with audits, sharded. */
  tour: 180_000,
  /** Median of one e2e file. */
  e2eFileMedian: 30_000,
  /** All e2e, sharded. */
  e2eAll: 480_000,
  /** Writing a failure bundle. */
  failBundle: 2_000,
  /** `pnpm diag` over 20MB of log. */
  diagSummary: 3_000
} as const

/** settle() may return at most this many frames after the page is quiet. */
export const SETTLE_LAG_FRAMES = 2
