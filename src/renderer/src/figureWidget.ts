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
/* The prose's own paragraph rhythm: a block of text carries its space below. */
p { margin: 0 0 0.85em; text-wrap: pretty; }
/* A secondary text button, the same one the notice and settings use: no frame,
   the faint --fill-hover ground instead of a border, --ctl-sm tall. 6px after
   whatever it follows, and flush with the column when it opens a line. The
   lead marker comes from WIDGET_LEAD_CODE: :first-child cannot see a text
   node, and a model writes a name and its sounds directly before the button. */
button {
  display: inline-flex; align-items: center; justify-content: center;
  height: var(--ctl-sm); padding: 0 10px;
  margin: 4px 0 4px 6px;
  border: 0; border-radius: var(--r-sm);
  background: var(--fill-hover); color: var(--ink-2);
  font-size: .88em; line-height: 1; white-space: nowrap;
  /* The baseline is the button's own label, so text beside it sits level
     instead of floating half a line above it. */
  vertical-align: baseline; cursor: pointer;
  transition: background var(--motion-instant) var(--ease-out),
    color var(--motion-instant) var(--ease-out);
}
button:hover { background: var(--fill-active); color: var(--ink); }
button:active {
  background: var(--fill-active);
  scale: .97;
  animation: press var(--motion-quick) var(--ease-spring-quick);
}
button:focus-visible { outline: var(--ring-width) solid var(--ring); outline-offset: var(--ring-offset); }
button:disabled { opacity: .4; cursor: default; }
button[data-lead] { margin-inline-start: 0; }
@keyframes press { from { scale: 1; } }
/* The dot and its words are 6px apart; two options on one line are about 16px
   apart once the source's own whitespace is counted. */
input:is([type='radio'], [type='checkbox']) {
  width: 14px; height: 14px; margin: 0 6px 0 0; vertical-align: -2px;
}
label:has(input:is([type='radio'], [type='checkbox'])) {
  display: inline-flex; align-items: center;
  margin: 6px 12px 6px 0;
}
/* The same slider as .figure input[type='range'] in the page, --fill included
   so a widget that drives one still paints the filled part of the track. */
input[type='range'] {
  -webkit-appearance: none; appearance: none;
  width: 11em; max-width: 100%; height: 22px;
  /* 8px on both sides: after the word before it and before its output. The
     lead marker lifts it when the slider itself opens the line. */
  margin: 0 8px;
  background: transparent; vertical-align: middle; cursor: pointer;
}
input[type='range'][data-lead] { margin-inline-start: 0; }
input[type='range']:focus-visible { outline: none; }
input[type='range']::-webkit-slider-runnable-track {
  height: 2px; border-radius: 1px;
  background: linear-gradient(to right, var(--accent) var(--fill, 0%), var(--rule-2) var(--fill, 0%));
}
input[type='range']::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none;
  width: 14px; height: 14px; margin-top: -6px;
  border: 0; border-radius: 50%; background: var(--accent);
  outline: 4px solid transparent;
  transition: background var(--motion-instant) var(--ease-out),
    outline-color var(--motion-instant) var(--ease-out);
}
input[type='range']:hover::-webkit-slider-thumb { background: var(--accent-ink); }
input[type='range']:focus-visible::-webkit-slider-thumb { outline-color: var(--ring); }
/* Inline code, set like the page's .prose code. */
:not(pre) > code {
  font-family: var(--mono); font-size: .88em;
  padding: .12em .34em; border-radius: var(--r-xs);
  background: var(--code-wash); color: var(--accent-ink);
}
/* A number that changes while it is read keeps its width. */
output { font-variant-numeric: tabular-nums; color: var(--accent-ink); }
.t1 { color: var(--tone-1); } .t2 { color: var(--tone-2); } .t3 { color: var(--tone-3); }
.t4 { color: var(--tone-4); } .t5 { color: var(--tone-5); }
.w1 { background: var(--tone-1-wash); } .w2 { background: var(--tone-2-wash); }
.w3 { background: var(--tone-3-wash); } .w4 { background: var(--tone-4-wash); }
.w5 { background: var(--tone-5-wash); }
/* The frame starts and ends flush with what the model wrote, and rows written as
   sibling blocks keep the prose's rhythm even when the row above ends in a
   control instead of a paragraph. Last, so it outranks a control's own margin. */
body > :first-child { margin-top: 0; }
body > :last-child { margin-bottom: 0; }
body > * + * { margin-top: 6px; }
/* Two paragraphs keep the prose's own rhythm instead of stacking both gaps. */
body > p + p { margin-top: 0; }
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
  '--ctl-sm',
  '--ring-width', '--ring-offset',
  '--motion-instant', '--motion-quick', '--ease-out', '--ease-spring-quick',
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

/**
 * Marks a control that opens its line with `data-lead`.
 *
 * `button:first-child` cannot tell the two shapes a model writes apart: in
 * `<div>名字 汪汪<button>` the text is a node, not an element, so the button is
 * the first *element* child while there is still words in front of it. The
 * marker is read from the node tree instead: whitespace and comments are
 * skipped, and any other sibling before the control means it is not leading.
 *
 * A widget that rebuilds its rows does so after paint; the observer's callback
 * is a microtask, so the indent never appears in a frame. Attribute writes are
 * not observed, so marking a button cannot loop.
 */
export const WIDGET_LEAD_CODE = `
(function () {
  var CONTROLS = 'button, input[type="range"]'
  var mark = function () {
    var nodes = document.querySelectorAll(CONTROLS)
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i]
      var lead = true
      for (var prev = node.previousSibling; prev; prev = prev.previousSibling) {
        if (prev.nodeType === 3) {
          if (prev.data.trim()) { lead = false; break }
          continue
        }
        /* A comment is not content either. */
        if (prev.nodeType === 8) continue
        lead = false
        break
      }
      if (lead) node.setAttribute('data-lead', '')
      else node.removeAttribute('data-lead')
    }
  }
  new MutationObserver(mark).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true
  })
  mark()
})()
`
export const WIDGET_LEAD_SCRIPT = `<script>${WIDGET_LEAD_CODE}</script>`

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
</head><body>${html}${WIDGET_LEAD_SCRIPT}${WIDGET_REPORTER_SCRIPT}</body></html>`
}
