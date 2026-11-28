import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePaintedTheme } from './theme'

/**
 * The escape hatch: a real script, a canvas, anything that needs state.
 *
 * Sandboxed without `allow-same-origin`, so the frame cannot see this document
 * or `window.api`. It reports its own height, is transparent, and inherits the
 * palette, which keeps it as close to the page as a foreign document can be.
 */
const WIDGET_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

const WIDGET_BASE = `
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

/**
 * Custom properties the frame inherits from the page. The names are listed, the
 * values never are: they are read from the live computed style when the frame
 * mounts, so a change to the palette cannot leave the widget behind.
 */
const TOKEN_NAMES = [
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

/** Palette plus the type the surrounding prose actually uses (the reading font). */
function readTokens(element: Element): string {
  // A frame is an opaque-origin document: it inherits nothing from the page, so
  // the palette and the colour-scheme are copied into its own :root. Reading the
  // computed style at mount, and again when the theme flips, is what keeps it
  // from carrying a stale palette.
  const style = getComputedStyle(element)
  const vars = TOKEN_NAMES.map((name) => [name, style.getPropertyValue(name).trim()])
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ')
  const size = parseFloat(style.fontSize) || 15.4
  const leading = parseFloat(style.lineHeight)
  // A ratio, not pixels: the frame's own font-size is what it multiplies.
  const line = Number.isFinite(leading) ? +(leading / size).toFixed(3) : 1.78
  // The reader's font is named but not carried: a frame is an opaque-origin
  // document, so it cannot load the app's woff2 files (Chromium blocks font
  // requests in subframes on file://, and CORS blocks them in dev). Figures fall
  // back to the system CJK face; carrying the face over would need a custom
  // app:// scheme, or the main process handing the frame the font bytes.
  return `:root { ${vars} color-scheme: ${style.colorScheme}; }
body { font-family: ${style.fontFamily}; font-size: ${size}px; line-height: ${line}; color: var(--ink); }`
}

const WIDGET_REPORTER = `
<script>
  const report = () => {
    const h = Math.ceil(document.documentElement.getBoundingClientRect().height)
    parent.postMessage({ figureHeight: h }, '*')
  }
  new ResizeObserver(report).observe(document.documentElement)
  addEventListener('load', report)
  report()
</script>
`

export function WidgetFigure({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = usePaintedTheme()
  const [tokens, setTokens] = useState<string | null>(null)
  // Hidden until the frame has said how tall it is: before that it is the
  // default 150px box, which would flash as a blank gap and then jump.
  const [ready, setReady] = useState(false)

  // The iframe element sits in the prose, so its computed style is the prose's.
  // Re-read it when the theme flips: the frame has to be rebuilt with the new
  // token values, since a sandboxed document cannot observe the page's.
  useLayoutEffect(() => {
    if (frame.current) setTokens(readTokens(frame.current))
  }, [theme])

  // A rebuilt document reports a new height; until it does, the old one would
  // be a stale box around different content.
  useEffect(() => {
    if (tokens !== null) setReady(false)
  }, [tokens])

  const doc = useMemo(
    () =>
      tokens === null
        ? undefined
        : `<!doctype html><html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}">
<style>${tokens}${WIDGET_BASE}</style>
</head><body>${html}${WIDGET_REPORTER}</body></html>`,
    [html, tokens]
  )

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const height = (event.data as { figureHeight?: number })?.figureHeight
      // Only this frame may size itself; a message from anywhere else is ignored.
      if (event.source !== frame.current?.contentWindow || !frame.current) return
      if (typeof height !== 'number' || !Number.isFinite(height)) return
      frame.current.style.height = `${Math.max(40, Math.min(height, 1400))}px`
      setReady(true)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <iframe
      ref={frame}
      className="figure figure-widget"
      style={{ opacity: ready ? 1 : 0 }}
      title="交互图示"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading="lazy"
      srcDoc={doc}
    />
  )
}
