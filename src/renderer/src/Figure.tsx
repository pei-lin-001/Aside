import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePaintedTheme } from './theme'
import {
  type WidgetPalette,
  readPalette,
  readWidgetReport,
  widgetDocument,
  widgetThemeMessage,
  widgetTokenStyle
} from './figureWidget'

/**
 * The escape hatch: a real script, a canvas, anything that needs state.
 *
 * Sandboxed without `allow-same-origin`, so the frame cannot see this document
 * or `window.api`. It reports its own height, is transparent, and copies the
 * palette, which keeps it as close to the page as a foreign document can be.
 * The document is built once per figure; a theme flip posts new token values
 * into it instead of rebuilding, so the script never reruns and its state
 * survives the flip. The iframe side of that channel lives in `figureWidget.ts`.
 */

/** What the document is built with once: its palette and the prose's type. */
interface WidgetBoot {
  style: string
  theme: WidgetPalette['theme']
}

/** The document's one-time style: the palette plus the type the prose uses. */
function readBoot(element: Element): WidgetBoot {
  const style = getComputedStyle(element)
  const palette = readPalette(style)
  const size = parseFloat(style.fontSize) || 15.4
  const leading = parseFloat(style.lineHeight)
  // A ratio, not pixels: the frame's own font-size is what it multiplies.
  const line = Number.isFinite(leading) ? +(leading / size).toFixed(3) : 1.78
  // The reader's font is named but not carried: a frame is an opaque-origin
  // document, so it cannot load the app's woff2 files (Chromium blocks font
  // requests in subframes on file://, and CORS blocks them in dev). Figures fall
  // back to the system CJK face; carrying the face over would need a custom
  // app:// scheme, or the main process handing the frame the font bytes.
  return {
    theme: palette.theme,
    style: `${widgetTokenStyle(palette.tokens, palette.theme)}
body { font-family: ${style.fontFamily}; font-size: ${size}px; line-height: ${line}; color: var(--ink); }`
  }
}

export function WidgetFigure({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = usePaintedTheme()
  const [boot, setBoot] = useState<WidgetBoot | null>(null)
  // Hidden until the frame has said how tall it is: before that it is the
  // default 150px box, which would flash as a blank gap and then jump.
  const [ready, setReady] = useState(false)

  // The iframe element sits in the prose, so its computed style is the prose's.
  // Read once: the document is built once per figure source. A theme has its
  // own channel, so it never replaces the document (and never reruns the
  // widget's script).
  useLayoutEffect(() => {
    if (frame.current) setBoot(readBoot(frame.current))
  }, [])

  // Sent when the theme changes, and again whenever a frame reports that it has
  // loaded: a flip during loading would otherwise arrive before the frame's
  // listener exists. Read the palette at send time, not at schedule time, so a
  // late report gets the values the page is painting now.
  const postTheme = useCallback(() => {
    const node = frame.current
    if (!node?.contentWindow) return
    const palette = readPalette(getComputedStyle(node))
    node.contentWindow.postMessage(widgetThemeMessage(palette.tokens, palette.theme), '*')
  }, [])

  useLayoutEffect(() => {
    postTheme()
  }, [theme, postTheme])

  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const node = frame.current
      // Only this frame may size itself or answer with its ready report; a
      // message from anywhere else is ignored.
      if (!node || event.source !== node.contentWindow) return
      const report = readWidgetReport(event.data)
      if (report.ready) postTheme()
      if (report.height === null) return
      node.style.height = `${Math.max(40, Math.min(report.height, 1400))}px`
      setReady(true)
    }
    // Layout, not passive: the frame's first ready report is a later task, and
    // the listener has to exist before it can be the resend trigger.
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [postTheme])

  const doc = useMemo(
    () => (boot ? widgetDocument({ html, style: boot.style, theme: boot.theme }) : undefined),
    [html, boot]
  )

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
