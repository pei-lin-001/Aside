// First, and as a side effect: the diagnostics log patches `ipcMain` so that
// every channel registered after this line is measured (docs/plan/debug-
// harness.md §D). ES modules evaluate their imports in source order, so moving
// this line below another import would silently leave that module unlogged.
import './diagnostics/install'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  protocol,
  safeStorage,
  session,
  shell,
  type MenuItemConstructorOptions,
  type WebContents
} from 'electron'
import { createReadStream, realpathSync, watch, type FSWatcher } from 'node:fs'
import { open, realpath, rm, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import type { PaperEvent } from '../shared/paper'
import type {
  AttachmentRef,
  AttachmentUpload,
  ChatEvent,
  ChatRequest,
  Note,
  Project,
  Provider,
  Session,
  Settings,
  ToolCall
} from '../shared/types'
import { runTurn } from './agent'
import { Approvals } from './approvals'
import {
  attachmentsInfo,
  gcAttachments,
  loadAttachmentData,
  openAttachment,
  pickAttachments,
  readAttachmentImage,
  saveAttachment,
  settleAttachments
} from './attachmentStore'
import { readJSONFile } from './atomicJson'
import { createLeaveAsker } from './leaveGrace'
import { registerWritingIpc } from './writing/ipc'
import { resolveAssetUrl } from './writing/store'
import { indexProjectFiles, listProjectDir, probeProjectPaths, projectRootOf, readDocFile } from './docRead'
import { contentType, docTokens, inside, parseRange, pdfjsAssetPath } from './docProtocol'
import { clearCapabilityCache, cloudAccount, modelCatalog, modelMeta } from './models'
import { streamChat } from './providers'
import { existingInside } from './tools'
import { guardFetch, guardSessions } from './e2eNetwork'
import { LAUNCH_BACKGROUND, normalizeTheme } from '../shared/theme'
import { TITLE_PROMPT } from '../shared/prompts'
import { storedSession } from '../shared/sessionSchema'
import {
  deleteNote,
  deleteSession,
  deleteSessions,
  getNote,
  getSettings,
  keyForProvider,
  keyStatus,
  listNoteSummaries,
  listProjects,
  listSessions,
  loadSession,
  migrateNotes,
  mineruKey,
  mineruKeyStatus,
  saveNote,
  saveSession,
  saveSettings,
  searchNotes,
  sessionStorage,
  setKey,
  setMineruKey,
  updateProjects,
  usageHistory
} from './store'
import { createPapers, paperAssetPath, paperSource, resolveTranslationModel } from './papers/ipc'
import { ImportRejected } from './papers/library'

// Without this, dev runs write to Application Support/Electron while a packaged
// build would write to .../study-chat, so sessions would seem to vanish.
// The folder name is permanent: renaming the product must not orphan sessions.
app.setName('study-chat')

/**
 * The end-to-end harness runs the real app against a throwaway folder. The path
 * has to be set before anything reads one — store.ts, notesStore, attachments
 * and the capability cache all resolve `userData` lazily but from then on — so
 * this sits immediately after the name and nowhere else.
 *
 * Refused when it is not a real absolute path, or when it would land in the
 * reader's own data folder: a test run that wrote there would be worse than one
 * that did not start at all.
 */
function applyUserDataOverride(): void {
  const raw = process.env.ASIDE_USER_DATA
  if (!raw) {
    // An unpackaged run (`pnpm dev`, `pnpm start`, a probe) is development. The reader
    // keeps using the installed app at the same time, so development data gets its own
    // folder and can never mix with theirs.
    if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'study-chat-dev'))
    return
  }
  if (!isAbsolute(raw)) throw new Error(`ASIDE_USER_DATA 必须是绝对路径：${raw}`)
  const real = realpathSync.native(raw)
  const realAppData = realpathSync.native(app.getPath('appData'))
  // `~/Library/Application Support/study-chat`, resolved the same way, must not
  // be reachable through this variable.
  const ownData = join(realAppData, 'study-chat')
  if (real === ownData || real.startsWith(`${ownData}/`))
    throw new Error(`ASIDE_USER_DATA 不能指向应用自己的数据目录：${real}`)
  app.setPath('userData', real)
}

applyUserDataOverride()

/**
 * The e2e build sets this so the window never appears or takes focus: the test
 * drives it through the DevTools protocol and a visible window would steal the
 * reader's keyboard. Rendering still runs in full because the window is not
 * occluded, only not shown.
 */
const E2E = process.env.ASIDE_E2E === '1'

// A test run must never reach the login keychain: from a sandboxed worker
// macOS cannot find it and stops every launch with a 「找不到钥匙串」 dialog
// on the reader's screen. The mock keychain keeps safeStorage working in memory.
if (E2E) app.commandLine.appendSwitch('use-mock-keychain')

// A test run must never reach the internet either: the seed names real provider
// addresses, and a machine with wifi would pay a second per catalog call and ask
// a service the test does not own. The `fetch` half goes in before any feature
// can make a request; the session half below waits for `ready`. Both are
// E2E-only, so a reader's build never runs either of them.
if (E2E) guardFetch(globalThis)

/**
 * The repository the running code came from. A build written to another folder
 * (`--outDir out-e2e`) still reads `build/` and `node_modules/` from the
 * project, but `app.getAppPath()` only knows the bundle's own folder.
 */
const PROJECT_ROOT = process.env.ASIDE_PROJECT_ROOT ?? app.getAppPath()

// The renderer fetches PDF and image bytes over `aside://` instead of receiving
// them through IPC. Privileges are only read before `whenReady`, so this cannot
// move next to the handler below. `standard` gives the two hosts real meaning;
// `secure` keeps it out of Chromium's insecure-origin bucket; `stream` lets a
// 100 MB PDF arrive as a body instead of one buffer.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'aside',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

// A packaged build takes its icon from the bundle; a dev window would otherwise
// show Electron's own icon in the Dock.
if (!app.isPackaged && process.platform === 'darwin')
  app.dock?.setIcon(join(PROJECT_ROOT, 'build/icon.png'))

/**
 * `fetch` failures hide the real reason one level down, in `cause`; folding it
 * into the message keeps it when IPC serialises the error to the renderer,
 * which then translates the whole line with shared/errors.ts.
 */
function messageWithCause(error: unknown) {
  if (!(error instanceof Error)) return String(error)
  const cause = (error as { cause?: { code?: string; message?: string } }).cause
  const detail = cause?.code ?? cause?.message
  return detail && !error.message.includes(detail) ? `${error.message}（${detail}）` : error.message
}

/** Models answer with a sentence or a quoted phrase; keep the first clean line. */
function cleanTitle(raw: string) {
  return (
    raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)[0]
      ?.replace(/^[#>*\-\s]+/, '')
      .replace(/^[「『“‘"'`*]+|[」』””"'`*]+$/g, '')
      .replace(/[。！？.!?；;：:，,、\s]+$/, '')
      .slice(0, 24)
      .trim() ?? ''
  )
}

const inflight = new Map<string, AbortController>()
/** Writes wait here for the reader's click; a stop drains its own request. */
const approvals = new Approvals()

/**
 * The papers pipeline and its window. The service is created once the app has a
 * data folder; `papersWindow` is whichever webContents asked last, so an event
 * after a reload reaches the window that is there now rather than the one that
 * was.
 */
/**
 * Leaving: the window close and the app quit both wait for the manuscript that
 * is being written. The editor debounces its saves by 800 ms, so a ⌘W or a quit
 * inside that window would drop the reader's last sentence — the one thing a
 * writing app may never do.
 *
 * The grace is what keeps a renderer that cannot answer (a page mid-reload, a
 * crashed dev renderer) from making the app unquittable: after `LEAVE_GRACE` the
 * close or quit goes on regardless. See `leaveGrace.ts`.
 */
const LEAVE_GRACE = 3000

let leaveAllowed = false
/** The app is quitting, not just closing a window; `before-quit` sets it. */
let quitting = false

/** The page the current ask is for; set by `askRenderer` before it asks. */
let leaveTarget: WebContents | null = null

const leave = createLeaveAsker({
  grace: LEAVE_GRACE,
  send: () => {
    const contents = leaveTarget
    if (!contents || contents.isDestroyed()) throw new Error('没有页面')
    contents.send('writing:leaving')
  }
})

/** Ask the renderer to flush, then continue; answers, or the grace, release it. */
function askRenderer(contents: WebContents, then: () => void): void {
  leaveTarget = contents
  leave.ask(then)
}

let papers: ReturnType<typeof createPapers> | null = null
let papersWindow: WebContents | null = null

/**
 * Events are coalesced for a moment before they cross to the window: a parse
 * reports page counts every five seconds, and translation reports whole batches
 * on its own timer. Papers that changed in the same moment arrive together.
 */
let papersPending: PaperEvent[] = []
let papersTimer: NodeJS.Timeout | null = null

function sendPaperEvent(event: PaperEvent): void {
  papersPending.push(event)
  papersTimer ??= setTimeout(() => {
    papersTimer = null
    const batch = papersPending
    papersPending = []
    if (papersWindow && !papersWindow.isDestroyed())
      for (const item of batch) papersWindow.send('papers:changed', item)
  }, 120)
}

/** The pipeline, created on first use so every read sees the real data folder. */
function papersService(): ReturnType<typeof createPapers> {
  papers ??= createPapers({
    userData: app.getPath('userData'),
    settings: () => getSettings(),
    mineruKey: () => mineruKey(),
    resolveModel: (settings) => resolveTranslationModel(settings, keyForProvider),
    send: sendPaperEvent,
    log: (line) => console.log(line)
  })
  return papers
}

async function trustedProjectRoot(raw?: string): Promise<string | undefined> {
  if (!raw) return undefined
  let canonical: string
  try {
    canonical = await realpath(raw)
  } catch {
    throw new Error('项目文件夹不在了，重新加入项目')
  }
  const projects = await listProjects()
  if (!projects.some((project) => project.root === canonical))
    throw new Error('当前文件夹不在项目列表里，重新加入项目')
  return canonical
}

/**
 * The document channels name a project by id, and its folder comes from the
 * project list — a renderer-supplied absolute path never becomes a root, the
 * same rule `chat:start` follows.
 */
async function documentRoot(projectId: string): Promise<string> {
  return projectRootOf(await listProjects(), projectId)
}

/**
 * The schemes a link in an answer may reach. A link is a place to read, not a
 * document this renderer loads: everything else (`javascript:`, `data:`, `file:`,
 * a bare `//host`) dies here, before the OS ever sees it.
 */
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/** Hands a link to the system browser, mail app or phone app; never to this window. */
function openExternally(url: string) {
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    // A malformed address from model-written Markdown names nothing.
    return
  }
  if (!EXTERNAL_PROTOCOLS.has(protocol)) return
  void shell.openExternal(url)
}

// --- aside:// ---------------------------------------------------------------

/**
 * Headers every `aside://` response carries. `no-store` keeps a changed file
 * from arriving from Chromium's cache under an old `?v`; the CORS pair lets a
 * `file://` page (and pdf.js's fetches from it) read a custom scheme.
 */
const ASIDE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Access-Control-Allow-Origin': '*'
}

const ASIDE_PREFLIGHT: Record<string, string> = {
  ...ASIDE_HEADERS,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Max-Age': '600'
}

/** No body and no path: an unopenable token says nothing about why. */
const asideNotFound = () => new Response(null, { status: 404, headers: ASIDE_HEADERS })
const asideForbidden = () => new Response(null, { status: 403, headers: ASIDE_HEADERS })

/**
 * Where the pdf.js resource files live. A dev run reads the installed package;
 * a packaged app reads the copy the renderer build puts beside its bundle
 * (`out/renderer/pdfjs`, carried inside the asar).
 */
function pdfjsRoot(): string {
  return app.isPackaged
    ? join(__dirname, '../renderer/pdfjs')
    : join(PROJECT_ROOT, 'node_modules/pdfjs-dist')
}

/**
 * One open PDF or image. The token names a file the reader opened; the project
 * root and containment are resolved again on every request, so the token is an
 * entry point, never a capability to read an arbitrary path. Missing and
 * forbidden paths answer the same shape, with no path in the response.
 */
async function serveDoc(method: string, url: URL, rangeHeader: string | null): Promise<Response> {
  const token = url.pathname.replace(/^\/+/, '')
  if (!/^[a-f0-9]{32}$/.test(token)) return asideNotFound()
  const target = docTokens.get(token)
  if (!target) return asideNotFound()

  let root: string
  try {
    root = await projectRootOf(await listProjects(), target.projectId)
  } catch {
    return asideNotFound()
  }

  let full: string
  let size: number
  try {
    const resolved = await existingInside(root, target.path)
    const info = await stat(resolved.full)
    if (!info.isFile()) return asideNotFound()
    full = resolved.full
    size = info.size
  } catch {
    return asideForbidden()
  }

  const range = parseRange(rangeHeader, size)
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...ASIDE_HEADERS, 'Content-Range': `bytes */${size}` }
    })
  }
  const start = range ? range.start : 0
  const end = range ? range.end : size - 1
  const length = size === 0 ? 0 : end - start + 1
  const headers: Record<string, string> = {
    ...ASIDE_HEADERS,
    'Content-Type': target.mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(length),
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
  }
  const status = range ? 206 : 200
  if (method === 'HEAD' || length === 0) return new Response(null, { status, headers })
  const body = Readable.toWeb(createReadStream(full, { start, end })) as unknown as BodyInit
  return new Response(body, { status, headers })
}

/**
 * pdf.js's cmaps / standard fonts / wasm / iccs. Lexical containment is checked
 * first, then the real path is checked again so a symlink cannot lead out of
 * the resource root. These files are small and fetched once per document, so
 * they are served whole with no Range handling.
 */
async function servePdfjs(method: string, url: URL): Promise<Response> {
  const lexical = pdfjsAssetPath(pdfjsRoot(), url.pathname)
  if (!lexical) return asideNotFound()
  let full: string
  let size: number
  try {
    let root = await realpath(pdfjsRoot())
    full = await realpath(lexical)
    // A packaged app reads from inside app.asar, which has no real filesystem
    // entries for realpath; the archive is immutable and holds no symlinks, so
    // the lexical containment above is the bound there.
    if (!app.isPackaged) {
      if (!inside(root, full)) return asideForbidden()
    } else {
      full = lexical
      root = pdfjsRoot()
      if (!inside(root, full)) return asideForbidden()
    }
    const info = await stat(full)
    if (!info.isFile()) return asideNotFound()
    size = info.size
  } catch {
    if (!app.isPackaged) return asideNotFound()
    // Fall back to the lexical path for an asar read that realpath could not
    // describe; `stat` and `createReadStream` still go through Electron's asar
    // layer.
    try {
      const info = await stat(lexical)
      if (!info.isFile()) return asideNotFound()
      full = lexical
      size = info.size
    } catch {
      return asideNotFound()
    }
  }
  const headers: Record<string, string> = {
    ...ASIDE_HEADERS,
    'Content-Type': contentType(full),
    'Content-Length': String(size)
  }
  if (method === 'HEAD' || size === 0) return new Response(null, { status: 200, headers })
  return new Response(Readable.toWeb(createReadStream(full)) as unknown as BodyInit, {
    status: 200,
    headers
  })
}

async function handleAside(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return asideNotFound()
  }
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: ASIDE_PREFLIGHT })
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response(null, {
      status: 405,
      headers: { ...ASIDE_HEADERS, Allow: 'GET, HEAD, OPTIONS' }
    })
  if (url.hostname === 'doc')
    return serveDoc(request.method, url, request.headers.get('range'))
  if (url.hostname === 'pdfjs') return servePdfjs(request.method, url)
  if (url.hostname === 'paper') return servePaper(request.method, url, request.headers.get('range'))
  if (url.hostname === 'manuscript') return serveManuscript(request.method, url)
  return asideNotFound()
}

/**
 * A picture inside one manuscript's `assets/`. The URL names the project by id
 * and the manuscript by folder; both are resolved again against the project
 * list and `assetPathOf` refuses anything outside that manuscript's own
 * `assets/`, so the URL is an address, never a capability to read a path.
 *
 * Images are small and fetched once per view, so they are served whole with no
 * Range handling, the same way `pdfjs` assets are.
 */
async function serveManuscript(method: string, url: URL): Promise<Response> {
  const target = await resolveAssetUrl(async (projectId) => {
    return projectRootOf(await listProjects(), projectId)
  }, url)
  if (!target) return asideNotFound()
  let size: number
  try {
    const info = await stat(target.path)
    if (!info.isFile()) return asideNotFound()
    size = info.size
  } catch {
    return asideNotFound()
  }
  const headers: Record<string, string> = {
    ...ASIDE_HEADERS,
    'Content-Type': target.mime,
    'Content-Length': String(size)
  }
  if (method === 'HEAD' || size === 0) return new Response(null, { status: 200, headers })
  return new Response(Readable.toWeb(createReadStream(target.path)) as unknown as BodyInit, {
    status: 200,
    headers
  })
}

/**
 * A file inside one paper's folder: a figure the structure step stored, or the
 * paper's own `source.pdf` for the file view. `paperAssetPath` refuses anything
 * that resolves outside the paper, so the renderer only names what the paper
 * carries. Ranges are honoured because a source PDF is up to 200 MB and pdf.js
 * fetches it in pieces.
 */
async function servePaper(method: string, url: URL, rangeHeader: string | null): Promise<Response> {
  const target = paperAssetPath(join(app.getPath('userData'), 'library'), url)
  if (!target) return asideNotFound()
  let size: number
  try {
    const info = await stat(target.path)
    if (!info.isFile()) return asideNotFound()
    size = info.size
  } catch {
    return asideNotFound()
  }
  const range = parseRange(rangeHeader, size)
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...ASIDE_HEADERS, 'Content-Range': `bytes */${size}` }
    })
  }
  const start = range ? range.start : 0
  const end = range ? range.end : size - 1
  const length = size === 0 ? 0 : end - start + 1
  const headers: Record<string, string> = {
    ...ASIDE_HEADERS,
    'Content-Type': target.mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(length),
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
  }
  const status = range ? 206 : 200
  if (method === 'HEAD' || length === 0) return new Response(null, { status, headers })
  return new Response(
    Readable.toWeb(createReadStream(target.path, { start, end })) as unknown as BodyInit,
    { status, headers }
  )
}

// --- document watchers ------------------------------------------------------

/** One batch is what a click needs; a longer list is a caller bug, not a load. */
const MAX_PROBE_PATHS = 64

/**
 * The one file the window is watching. Editors save by writing a temp file and
 * renaming it, which breaks a watch on the file itself, so the folder is
 * watched and the name filtered. Events are coalesced for 250 ms: one save
 * often lands as several.
 */
interface DocWatch {
  watcher: FSWatcher
  timer: NodeJS.Timeout | null
  owner: WebContents
  /** Ignores an event from a watcher a newer one has already replaced. */
  stop: () => void
}

let docWatch: DocWatch | null = null
/** Bumped whenever the watch changes, so a slow setup cannot claim the file back. */
let docWatchGeneration = 0

function stopDocWatch(): void {
  docWatchGeneration += 1
  const current = docWatch
  if (!current) return
  docWatch = null
  if (current.timer) clearTimeout(current.timer)
  current.owner.removeListener('destroyed', current.stop)
  current.watcher.close()
}

async function watchDocument(owner: WebContents, projectId: string, path: string): Promise<void> {
  const generation = docWatchGeneration
  const root = await documentRoot(projectId)
  const file = (await existingInside(root, path)).full
  if (generation !== docWatchGeneration) return
  const name = basename(file)
  const watcher = watch(dirname(file))
  const entry: DocWatch = {
    watcher,
    timer: null,
    owner,
    stop: () => {
      if (docWatch === entry) stopDocWatch()
    }
  }
  const onChange = (_event: string, changed: string | Buffer | null) => {
    // Some platforms report no name at all; then any change in this folder may
    // be the file's and the reload decides.
    if (changed && changed.toString() !== name) return
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = null
      if (owner.isDestroyed()) entry.stop()
      else owner.send('doc:changed', { projectId, path })
    }, 250)
  }
  watcher.on('change', onChange)
  // A deletion or an atomic save arrives as `rename`, not `change`.
  watcher.on('rename', onChange)
  watcher.on('error', entry.stop)
  // A closed window must not leave a watcher behind.
  owner.once('destroyed', entry.stop)
  docWatch = entry
}

function createWindow() {
  // The window paints its own background before the renderer has read the
  // settings file. Ask the native theme — already set from the preference — so
  // a dark launch never flashes a light sheet (and the light value is the
  // current --paper, which the old hard-coded colour no longer was).
  const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    // The e2e harness drives the window without a human: it must never appear,
    // and must never take the keyboard. `backgroundThrottling` keeps timers,
    // rAF and paint running at full speed in an unshown window, so a scenario
    // measures the same app a reader would get.
    ...(E2E ? { show: false, skipTaskbar: true } : {}),
    backgroundColor: LAUNCH_BACKGROUND[theme],
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      ...(E2E ? { backgroundThrottling: false } : {})
    }
  })

  // An unshown window must not become the focused one either: a click in the
  // harness would otherwise be a click on the reader's desktop.
  if (E2E) win.setFocusable(false)

  /**
   * Closing the window waits for the manuscript that is being written.
   *
   * The editor debounces its saves by 800 ms. A quit or a ⌘W inside that window
   * would drop the last sentence — the one thing a writing app may never do.
   * The renderer therefore holds the close: it flushes, then asks again with
   * `leaveAllowed` already set, and this time the window closes. A renderer that
   * cannot answer within `LEAVE_GRACE` closes anyway: a hung page must not make
   * the app unquittable.
   */
  win.on('close', (event) => {
    if (leaveAllowed || win.webContents.isDestroyed()) {
      leaveAllowed = false
      return
    }
    event.preventDefault()
    askRenderer(win.webContents, () => {
      leaveAllowed = true
      win.close()
    })
  })

  // External links open in the user's browser, never inside the app shell.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url)
    return { action: 'deny' }
  })

  // An answer's markup can still aim at this frame (`target=_top`, a file
  // dropped on the window): that would replace the app with a web page. Only
  // the document this window already owns may load here — a reload of it;
  // every other address leaves for the browser.
  let appURL = ''
  win.webContents.on('did-navigate', (_event, url) => {
    appURL = url
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url === appURL) return
    event.preventDefault()
    openExternally(url)
  })

  // Only a local dev server may own the renderer: the preload exposes approve
  // and abort rights, so a remote origin must never be able to claim the window.
  const devURL = process.env.ELECTRON_RENDERER_URL ?? ''
  const local = devURL.startsWith('http://localhost:') || devURL.startsWith('http://127.0.0.1:')
  // The first paint happens before the app has read the settings, so the theme
  // rides along in the URL and index.html stamps `<html data-theme>` at once.
  if (devURL && local) win.loadURL(`${devURL}${devURL.includes('?') ? '&' : '?'}theme=${theme}`)
  else win.loadFile(join(__dirname, '../renderer/index.html'), { query: { theme } })
}

// The guard is already in place before `ready`; do it again here as the first
// statement of the first async continuation, so the listener is registered
// before `getSettings()` or any window can make the page load.
const READY = app.whenReady()

if (E2E) void READY.then(() => guardSessions(session, app))

READY.then(async () => {
  // The preference decides the window's first colour and the native menus, so
  // it is read before anything is shown. A broken settings file falls back to
  // the system theme; the renderer reports the real error on boot.
  const saved = await getSettings().catch(() => null)
  nativeTheme.themeSource = normalizeTheme(saved?.preferences?.theme)

  // The file view owns ⌘= / ⌘− / ⌘0: they zoom the PDF or image relative to
  // fit. Electron's default menu gives the same keys to webContents zoom, which
  // would also scale the head and the panes; this template keeps the default
  // menu's other items without the three zoom roles. Building the menu here
  // also stops a later `role: 'viewMenu'` from bringing them back.
  const view: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'togglefullscreen' }
    ]
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      [
        ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
        { role: 'fileMenu' },
        { role: 'editMenu' },
        view,
        { role: 'windowMenu' },
        {
          role: 'help',
          submenu: [
            { label: 'Learn More', click: () => void shell.openExternal('https://electronjs.org') }
          ]
        }
      ] satisfies MenuItemConstructorOptions[]
    )
  )

  // The bytes path for PDFs and images: `aside://doc/<token>` and
  // `aside://pdfjs/...`. Registered before the window exists, so its first
  // fetch already finds a handler.
  protocol.handle('aside', (request) => handleAside(request))

  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', async (_e, settings: Settings) => {
    await saveSettings(settings)
    // Native menus, dialogs and context menus follow the reader's choice too.
    nativeTheme.themeSource = normalizeTheme(settings.preferences?.theme)
  })
  ipcMain.handle('key:status', (_e, providers: Provider[]) => keyStatus(providers))
  ipcMain.handle('key:set', (_e, provider: Provider, key: string) => setKey(provider, key))
  ipcMain.handle('secret:available', () => safeStorage.isEncryptionAvailable())

  ipcMain.handle('model:meta', (_e, provider: Provider, model: string, refresh = false) =>
    modelMeta(provider, model, refresh === true)
  )

  // --- papers ---------------------------------------------------------------

  const library = papersService()
  // The window that receives events is the one that last asked: a reload creates
  // a new webContents and the old one is gone.
  const bindPapersWindow = (sender: WebContents) => {
    papersWindow = sender
  }
  ipcMain.handle('paper:list', (event) => {
    bindPapersWindow(event.sender)
    return library.service.list()
  })
  ipcMain.handle('paper:get', (_e, id: string) => library.service.get(id))
  // Import takes absolute paths the renderer already chose (a drop); a refused
  // file rejects with a reason the caller shows as it is.
  ipcMain.handle('paper:import', async (_e, paths: string[]) => {
    try {
      return await library.service.import(Array.isArray(paths) ? paths : [])
    } catch (error) {
      if (error instanceof ImportRejected) throw new Error(error.message)
      throw error
    }
  })
  ipcMain.handle('paper:pick', async () => {
    const picked = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (picked.canceled || !picked.filePaths.length) return []
    return library.service.import(picked.filePaths)
  })
  ipcMain.handle('paper:retry', (_e, id: string) => library.service.retry(id))
  ipcMain.handle('paper:retry-block', (_e, id: string, blockId: string) =>
    library.service.retryBlock(id, blockId)
  )
  ipcMain.handle('paper:delete', (_e, id: string) => library.service.delete(id))
  ipcMain.handle('paper:projects', (_e, id: string, projectIds: string[]) =>
    library.service.setProjects(id, projectIds)
  )
  // The paper's own PDF, for the file view. The bytes go over `aside://paper`,
  // so only the metadata and the URL cross IPC.
  ipcMain.handle('paper:source', (_e, id: string) => paperSource(app.getPath('userData'), id))
  ipcMain.handle('paper:mineru-status', () => mineruKeyStatus())
  ipcMain.handle('paper:mineru-key', (_e, key: string) => setMineruKey(String(key ?? '')))
  ipcMain.handle('model:catalog', (_e, provider: Provider) => modelCatalog(provider))
  ipcMain.handle('cloud:account', (_e, provider: Provider) => cloudAccount(provider))

  ipcMain.handle('session:list', () => listSessions())
  ipcMain.handle('session:load', (_e, id: string) => loadSession(id))
  ipcMain.handle('session:save', async (_e, session: Session) => {
    await saveSession(session)
    settleAttachments(session)
  })
  ipcMain.handle('session:delete', async (_e, id: string) => {
    await deleteSession(id)
    // One pass over what is left: a file no remaining session names is gone.
    // Housekeeping must not turn a successful delete into an error toast.
    await gcAttachments().catch(() => undefined)
  })

  // --- attachments ----------------------------------------------------------
  ipcMain.handle('attachment:pick', () => pickAttachments())
  ipcMain.handle('attachment:save', (_e, file: AttachmentUpload) => saveAttachment(file))
  ipcMain.handle('attachment:image', (_e, ref: AttachmentRef) => readAttachmentImage(ref))
  ipcMain.handle('attachment:open', (_e, ref: AttachmentRef) => openAttachment(ref))

  // A link clicked in an answer: the renderer never navigates, and this window
  // never opens a page of its own.
  ipcMain.on('link:open', (_e, url: unknown) => {
    if (typeof url === 'string') openExternally(url)
  })

  // Notes are their own files, so reading the notebook is also when the notes
  // the first version left in session files join it. A conversation folder that
  // cannot be swept must not keep the notebook itself shut.
  // The list carries rows, not bodies: the body is read with notes:get when the
  // reader opens a note, and a search reads bodies here rather than shipping
  // them to the window.
  ipcMain.handle('notes:list', async () => {
    await migrateNotes().catch(() => undefined)
    return listNoteSummaries()
  })
  ipcMain.handle('notes:get', (_e, id: string) => getNote(id))
  ipcMain.handle('notes:search', async (_e, query: string) => {
    await migrateNotes().catch(() => undefined)
    return searchNotes(query)
  })
  ipcMain.handle('notes:save', (_e, note: Note) => saveNote(note))
  ipcMain.handle('notes:delete', (_e, id: string) => deleteNote(id))

  ipcMain.handle('chat:start', async (event, req: ChatRequest) => {
    const controller = new AbortController()
    inflight.set(req.requestId, controller)
    // Closing the window is a stop: `chat:abort` is the only other abort route.
    const stopOnDestroy = () => controller.abort()
    event.sender.once('destroyed', stopOnDestroy)
    const send = (payload: ChatEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send('chat:event', payload)
    }
    try {
      const root = await trustedProjectRoot(req.root)
      // The renderer passes refs; the bytes are read here, once, and reused by
      // every tool round of this turn.
      const attachmentData = await loadAttachmentData(req.messages)
      await runTurn(
        {
          ...req,
          ...(root ? { root } : {}),
          // The app's own data folder is off-limits to writes in every mode.
          userData: app.getPath('userData'),
          ...(Object.keys(attachmentData).length ? { attachmentData } : {})
        },
        {
          onEvent: send,
          approve: (call: ToolCall) =>
            // A stop after this row is shown would otherwise leave it parked:
            // `chat:abort` only drains approvals that already exist.
            approvals.wait(`${req.requestId}:${call.id}`, controller.signal),
          // Only read when the model really asks about a branch, and only what
          // is already on disk: a branch still streaming is read as it stands.
          session: () => loadSession(req.sessionId ?? '')
        },
        controller.signal
      )
      // The agent returns quietly when stopped; that is an abort, not a finish.
      send({ requestId: req.requestId, type: controller.signal.aborted ? 'aborted' : 'done' })
    } catch (error) {
      send(
        controller.signal.aborted
          ? { requestId: req.requestId, type: 'aborted' }
          : {
              requestId: req.requestId,
              type: 'error',
              // undici reports a cut socket as bare "terminated"; the cause says why.
              message: messageWithCause(error)
            }
      )
    } finally {
      if (!event.sender.isDestroyed()) event.sender.removeListener('destroyed', stopOnDestroy)
      inflight.delete(req.requestId)
      approvals.abortRequest(req.requestId)
    }
  })

  ipcMain.on('chat:abort', (_e, requestId: string) => {
    inflight.get(requestId)?.abort()
    // Anything waiting on a click is never going to get one.
    approvals.abortRequest(requestId)
  })

  ipcMain.on('chat:approve', (_e, requestId: string, callId: string, allow: boolean) => {
    approvals.answer(`${requestId}:${callId}`, allow)
  })

  // --- projects -------------------------------------------------------------

  ipcMain.handle('usage:history', () => usageHistory())

  ipcMain.handle('project:list', () => listProjects())

  ipcMain.handle('project:add', async (): Promise<Project | null> => {
    const picked = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    const chosen = picked.canceled ? '' : (picked.filePaths[0] ?? '')
    if (!chosen) return null
    // Symlinks resolved once here, so every later containment check compares
    // against the same real path the tools will see.
    const root = await realpath(chosen).catch(() => chosen)
    // One queued read-modify-write, so two overlapping picks cannot lose one.
    const projects = await updateProjects((current) =>
      current.some((project) => project.root === root)
        ? current
        : [
            ...current,
            {
              id: `p${Date.now().toString(36)}`,
              name: basename(root),
              root,
              createdAt: Date.now()
            }
          ]
    )
    return projects.find((project) => project.root === root) ?? null
  })

  ipcMain.handle('project:remove', async (_e, id: string) => {
    // Removing a project removes its conversations: they only exist inside it,
    // and leaving them behind would keep chats whose folder is gone. The folder
    // on disk is never touched.
    const doomed = (await listSessions())
      .filter((meta) => meta.projectId === id)
      .map((meta) => meta.id)
    await deleteSessions(doomed)
    await updateProjects((projects) => projects.filter((project) => project.id !== id))
    await gcAttachments().catch(() => undefined)
  })

  // --- writing --------------------------------------------------------------

  // Manuscripts, their assets, the reference file picker and the export command.
  // The window only ever names a project and a manuscript folder; both are
  // resolved against the project list inside.
  registerWritingIpc()

  // The renderer has flushed whatever was being written; closing may go on. A
  // window that never answered is closed by `askRenderer`'s grace.
  ipcMain.on('writing:left', () => leave.answer())

  // e2e only: the native dialogs answer a queued path instead of opening on the
  // reader's screen, and the harness can read a file's exact bytes. Imported
  // dynamically so a shipped build contains no reference to it at all.
  // The debug bridge (src/shared/debug.ts) exists only under ASIDE_E2E or
  // ASIDE_DEBUG; the renderer asks once at boot and installs nothing otherwise.
  ipcMain.handle('debug:enabled', () => E2E || process.env.ASIDE_DEBUG === '1')

  if (E2E) {
    const hooks = await import('./e2eWriting')
    hooks.installWritingHooks(ipcMain, dialog, shell, join(app.getPath('userData'), 'e2e-trash'))
  }

  // --- documents ------------------------------------------------------------

  ipcMain.handle('doc:read', async (_e, request: { projectId: string; path: string }) => {
    return readDocFile(
      await documentRoot(request.projectId),
      request.path,
      request.projectId
    )
  })

  // Closing a file releases its token; the next open issues a fresh one. A
  // repeated release is a no-op, because a view unmount and a store close can
  // both ask.
  ipcMain.handle(
    'doc:release',
    (_e, request: { projectId: string; path: string } | null) => {
      if (!request || typeof request.projectId !== 'string' || typeof request.path !== 'string')
        return
      docTokens.release(request.projectId, request.path)
    }
  )

  ipcMain.handle('doc:list', async (_e, request: { projectId: string; path: string }) => {
    return listProjectDir(await documentRoot(request.projectId), request.path)
  })

  // ⌘P's one walk. The same ignore rules and cap as the find tool; a folder
  // that is gone throws the same sentence the other document channels do.
  ipcMain.handle('doc:index', async (_e, request: { projectId: string }) => {
    return indexProjectFiles(await documentRoot(request.projectId))
  })

  ipcMain.handle(
    'doc:probe',
    async (_e, request: { projectId: string; paths: string[] }) => {
      const paths = Array.isArray(request?.paths) ? request.paths : []
      if (paths.length > MAX_PROBE_PATHS)
        throw new Error(`一次最多确认 ${MAX_PROBE_PATHS} 个路径`)
      if (paths.some((path) => typeof path !== 'string'))
        throw new Error('路径必须是字符串')
      return probeProjectPaths(await documentRoot(request.projectId), paths)
    }
  )

  // The file view watches one file while it is open; null stops watching.
  // Watching is an optimisation, so a project whose folder is gone has nothing
  // to report here — reading the file already says so.
  ipcMain.handle('doc:watch', async (event, target: { projectId: string; path: string } | null) => {
    stopDocWatch()
    if (!target) return
    await watchDocument(event.sender, target.projectId, target.path).catch(() => undefined)
  })

  // What the settings page needs to describe the store without guessing: how
  // many files, how big, and how much the capability cache remembers.
  ipcMain.handle('app:info', async () => {
    const dir = app.getPath('userData')
    // Count and bytes come from the index, which already stats every file.
    const sessions = await sessionStorage()
    const capabilityPath = join(dir, 'model-capabilities.json')
    const [capabilityBytes, capabilityEntries] = await readJSONFile<{ entries?: object } | null>(
      capabilityPath,
      null
    )
      .then((file) => [
        file ? Buffer.byteLength(JSON.stringify(file)) : 0,
        file?.entries ? Object.keys(file.entries).length : 0
      ] as const)
      .catch(() => [0, 0] as const)
    const attachments = await attachmentsInfo().catch(() => ({ count: 0, bytes: 0 }))
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      dataDir: dir,
      sessionCount: sessions.count,
      sessionsBytes: sessions.bytes,
      capabilityEntries,
      capabilityBytes,
      attachmentCount: attachments.count,
      attachmentsBytes: attachments.bytes
    }
  })

  ipcMain.handle('data:reveal', async () => {
    const dir = app.getPath('userData')
    await shell.openPath(dir)
    return dir
  })

  // Export is a plain JSON of whole sessions, so a file can be read, grepped or
  // handed to someone else without this application. Sessions are written one at
  // a time: collecting them and stringifying the payload holds every
  // conversation and a 20 MB string at once.
  ipcMain.handle('data:export', async () => {
    const stamp = new Date().toISOString().slice(0, 10)
    const target = await dialog.showSaveDialog({
      title: '导出对话',
      defaultPath: join(app.getPath('downloads'), `旁问对话-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (target.canceled || !target.filePath) return { canceled: true }
    const handle = await open(target.filePath, 'w')
    let count = 0
    try {
      await handle.writeFile(
        `{"app": "旁问", "exportedAt": ${JSON.stringify(new Date().toISOString())}, "sessions": [`
      )
      for (const meta of await listSessions()) {
        const session = await loadSession(meta.id)
        if (!session) continue
        await handle.writeFile(
          `${count ? ',' : ''}\n${JSON.stringify(storedSession(session), null, 2)}`
        )
        count += 1
      }
      await handle.writeFile('\n]}\n')
    } catch (error) {
      // A half-written file must not be left looking like a finished export.
      await handle.close().catch(() => undefined)
      await rm(target.filePath, { force: true }).catch(() => undefined)
      throw error
    }
    await handle.close()
    return { path: target.filePath, count }
  })

  ipcMain.handle('cache:clear', async () => {
    await clearCapabilityCache()
  })

  ipcMain.handle('session:clear', async () => {
    await deleteSessions((await listSessions()).map((meta) => meta.id))
    const settings = await getSettings()
    await saveSettings({ ...settings, activeSessionId: null })
    await gcAttachments().catch(() => undefined)
  })

  // Naming runs on the cheap preset: one short non-streaming completion.
  ipcMain.handle(
    'session:title',
    async (_event, request: { provider: Provider; model: string; text: string }) => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 25000)
      let raw = ''
      try {
        await streamChat(
          {
            requestId: 'title',
            provider: request.provider,
            model: request.model,
            temperature: 0.2,
            messages: [
              { role: 'user', content: `${TITLE_PROMPT}\n\n${request.text}` }
            ]
          },
          await keyForProvider(request.provider),
          (channel: 'answer' | 'thinking', text: string) => {
            if (channel === 'answer') raw += text
          },
          controller.signal
        )
      } finally {
        clearTimeout(timer)
      }
      return cleanTitle(raw)
    }
  )

  createWindow()

  // Anything the last run left mid-parse or mid-translation continues; a failed
  // paper waits for the reader's retry, so a missing key cannot fail it again on
  // every launch. A resume failure is the paper's own problem, not the app's.
  void papersService()
    .resume()
    .catch((error: unknown) => console.warn(`论文任务没有恢复：${String(error)}`))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/**
 * Quitting waits for the same flush a window close does, and for the same
 * reason. `quitting` lets the second `quit` through: the first one was
 * prevented, so without the flag the app would ask itself for a flush forever.
 */
app.on('before-quit', (event) => {
  // A quit stops the pipeline on purpose rather than leaving a request in flight:
  // the next launch resumes from the meta files, which is the same path a crash
  // takes and the only one that is tested.
  papers?.dispose()
  if (quitting) return
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  event.preventDefault()
  askRenderer(win.webContents, () => {
    quitting = true
    leaveAllowed = true
    app.quit()
  })
})
