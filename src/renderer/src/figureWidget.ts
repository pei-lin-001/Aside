import type { ResolvedTheme } from '../../shared/theme'

/**
 * The widget frame's document and its one channel with the page.
 *
 * A widget runs in a sandboxed, opaque-origin iframe, so it inherits neither
 * the page's styles nor its custom properties. The document is built once per
 * figure source with the palette in a `:root` block; a theme flip is a message
 * with the new token values, not a new document, because rebuilding would rerun
 * the widget's script and throw away its state (a slider, a simulation).
 *
 * The code below is embedded in that document as plain script, so it cannot
 * import anything: the pure builders live here, the page-side DOM reading stays
 * in `Figure.tsx`.
 */

export const WIDGET_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

export const WIDGET_BASE = `
html, body { margin: 0; padding: 0; background: transparent; }
body { overflow-wrap: anywhere; }
/* The page shows no scrollbars; a widget's own boxes follow the same rule. */
* { scrollbar-width: none !important; }
*::-webkit-scrollbar { display: none !important; }
input, select, button { font: inherit; accent-color: var(--accent); }
button {
  padding: 1px 11px; border: 1px solid var(--rule-2); border-radius: var(--r-xs);
  background: none; color: var(--ink-2); font-size: .88em; cursor: pointer;
}
button:hover { background: var(--fill-hover); color: var(--ink); }
.t1 { color: var(--tone-1); } .t2 { color: var(--tone-2); } .t3 { color: var(--tone-3); }
.t4 { color: var(--tone-4); } .t5 { color: var(--tone-5); }
.w1 { background: var(--tone-1-wash); } .w2 { background: var(--tone-2-wash); }
.w3 { background: var(--tone-3-wash); } .w4 { background: var(--tone-4-wash); }
.w5 { background: var(--tone-5-wash); }
`

/** Custom properties a widget may read; the values are always read from the page. */
export const WIDGET_TOKEN_NAMES = [
  '--paper', '--paper-raise', '--margin', '--margin-raise',
  '--ink', '--ink-2', '--ink-3',
  '--rule', '--rule-2',
  '--accent', '--accent-ink', '--accent-wash', '--danger', '--code-wash', '--ring',
  '--fill-hover', '--fill-active',
  '--tone-1', '--tone-1-wash', '--tone-2', '--tone-2-wash', '--tone-3', '--tone-3-wash',
  '--tone-4', '--tone-4-wash', '--tone-5', '--tone-5-wash',
  '--r-xs', '--r-sm', '--r-md', '--r-lg',
  '--read', '--ui', '--mono'
]

export type WidgetTokens = Record<string, string>

/** Palette plus the theme name, read from the page at the moment of asking. */
export interface WidgetPalette {
  tokens: WidgetTokens
  theme: ResolvedTheme
}

/**
 * Reads the palette off a live computed style (the iframe sits in the prose, so
 * its style is the prose's). The theme comes from the same cascade rather than
 * from a prop, so a message sent at any time carries the theme the page is
 * painting then.
 */
export function readPalette(style: CSSStyleDeclaration): WidgetPalette {
  const tokens: WidgetTokens = {}
  for (const name of WIDGET_TOKEN_NAMES) {
    const value = style.getPropertyValue(name).trim()
    if (value) tokens[name] = value
  }
  return { tokens, theme: style.colorScheme === 'dark' ? 'dark' : 'light' }
}

/** Parent → frame: the palette to paint, and the theme name for `data-theme`. */
export interface WidgetThemeMessage {
  figureTheme: WidgetTokens
  theme: ResolvedTheme
}

export const widgetThemeMessage = (
  tokens: WidgetTokens,
  theme: ResolvedTheme
): WidgetThemeMessage => ({ figureTheme: tokens, theme })

/** Frame → parent: height always, the load announcement on the first report and on load. */
export interface WidgetReport {
  ready: boolean
  height: number | null
}

export function readWidgetReport(data: unknown): WidgetReport {
  const message = data as { figureHeight?: unknown; figureReady?: unknown } | null
  const height =
    typeof message?.figureHeight === 'number' && Number.isFinite(message.figureHeight)
      ? message.figureHeight
      : null
  return { ready: message?.figureReady === true, height }
}

/**
 * Installed in the frame's head, before the widget's own markup, so a flip that
 * arrives while the document is still parsing is caught. It sets the tokens as
 * inline custom properties on :root, which is what makes a later
 * `getComputedStyle` — the way every widget reads its colours — return the new
 * values. A canvas keeps whatever it last painted until it redraws.
 */
export const WIDGET_THEME_CODE = `
(function () {
  var apply = function (data) {
    if (!data || typeof data.figureTheme !== 'object' || data.figureTheme === null) return
    if (data.theme !== 'dark' && data.theme !== 'light') return
    var root = document.documentElement
    var computed = getComputedStyle(root)
    var changed = false
    var next = data.figureTheme
    for (var name in next) {
      if (!Object.prototype.hasOwnProperty.call(next, name)) continue
      var value = next[name]
      if (typeof value !== 'string' || value === '' || name.slice(0, 2) !== '--') continue
      var current = root.style.getPropertyValue(name)
      if (!current) current = computed.getPropertyValue(name)
      if (current.trim() === value) continue
      root.style.setProperty(name, value)
      changed = true
    }
    if (root.dataset.theme !== data.theme) {
      root.dataset.theme = data.theme
      changed = true
    }
    if (root.style.colorScheme !== data.theme) root.style.colorScheme = data.theme
    if (changed) window.dispatchEvent(new Event('themechange'))
  }
  window.addEventListener('message', function (event) {
    /* The page that hosts this frame is the only one allowed to set the palette. */
    if (event.source !== parent) return
    apply(event.data)
  })
})()
`

/**
 * Heights are reported on every size change; the ready flag only on the first
 * report and on load. The page answers a ready report with the palette it is
 * painting then, which is how a frame that was still loading — or was not loaded
 * yet because it was off-screen — catches up without being rebuilt.
 */
export const WIDGET_REPORTER_CODE = `
(function () {
  var report = function (announce) {
    var height = Math.ceil(document.documentElement.getBoundingClientRect().height)
    var message = { figureHeight: height }
    if (announce) message.figureReady = true
    parent.postMessage(message, '*')
  }
  new ResizeObserver(function () { report(false) }).observe(document.documentElement)
  addEventListener('load', function () { report(true) })
  report(true)
})()
`

export const WIDGET_THEME_SCRIPT = `<script>${WIDGET_THEME_CODE}</script>`
export const WIDGET_REPORTER_SCRIPT = `<script>${WIDGET_REPORTER_CODE}</script>`

/** `:root` block for one palette. */
export function widgetTokenStyle(tokens: WidgetTokens, theme: ResolvedTheme): string {
  const vars = Object.entries(tokens)
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ')
  return `:root { ${vars} color-scheme: ${theme}; }`
}

export function widgetDocument({
  html,
  style,
  theme
}: {
  html: string
  /** `widgetTokenStyle` plus the body type the surrounding prose uses. */
  style: string
  theme: ResolvedTheme
}): string {
  return `<!doctype html><html data-theme="${theme}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}">
<style>${style}${WIDGET_BASE}</style>
${WIDGET_THEME_SCRIPT}
</head><body>${html}${WIDGET_REPORTER_SCRIPT}</body></html>`
}
