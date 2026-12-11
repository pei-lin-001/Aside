/**
 * The small strip that appears over a selected picture: alignment, replace,
 * the original.
 *
 * It is the same floating surface as the bar above the page (a raise above the
 * paper, a hairline, one row of glyph buttons), placed with the editor's own
 * placement arithmetic (`floating.ts`): straddling the picture's top edge, half
 * in the margin above it and half over its own pixels. Wholly above the picture
 * a strip of buttons would cover the line of prose over it — the one thing a
 * floating surface over a manuscript may not do — and wholly on the picture it
 * would eat the top of a short one. The strip is centred on the picture's
 * column rather than aligned to one of its edges, so it stays put while a
 * picture is scaled.
 *
 * Buttons are glyph and `aria-label` only: the icons already say align, change
 * picture and original size, and a row of words over the page would be a second
 * toolbar.
 */
import { computePlacement, paneBounds, type Rect } from '../floating.ts'
import type { ExtensionContext } from '../extensions.ts'
import { imageIcon, type ImageIconName } from './icons.ts'

export type ImageAlign = 'left' | 'center' | 'right'

export interface ImageStripOptions {
  ctx: ExtensionContext
  /** The box the strip hangs over: the picture. Read live, on every placement. */
  anchor(): Rect | null
  /** The figure's alignment, or null when the group cannot read or set one. */
  currentAlign?(): ImageAlign | null
  onAlign?(align: ImageAlign): void
  onReplace(): void
  onOriginal(): void
}

export interface ImageStrip {
  show(): void
  hide(): void
  /** Repaints the highlight; called whenever the selection or the figure changed. */
  refresh(): void
  destroy(): void
}

const ALIGNMENTS: Array<{ align: ImageAlign; icon: ImageIconName; label: string }> = [
  { align: 'left', icon: 'align-left', label: '靠左' },
  { align: 'center', icon: 'align-center', label: '居中' },
  { align: 'right', icon: 'align-right', label: '靠右' }
]

function button(icon: ImageIconName, label: string, onPress: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'we-image-bar-button'
  element.dataset.name = label
  element.setAttribute('aria-label', label)
  element.append(imageIcon(icon))
  // The press belongs to the strip, not to the page: the selection behind it has
  // to survive the click, exactly as a formatting button's does.
  element.addEventListener('mousedown', (event) => event.preventDefault())
  element.addEventListener('click', onPress)
  return element
}

export function createImageStrip(options: ImageStripOptions): ImageStrip {
  const { ctx } = options
  const root = document.createElement('div')
  root.className = 'we-image-bar'
  root.setAttribute('role', 'toolbar')
  root.setAttribute('aria-label', '图片')
  root.hidden = true

  const alignButtons: Array<{ align: ImageAlign; element: HTMLButtonElement }> = []
  if (options.onAlign && options.currentAlign) {
    for (const entry of ALIGNMENTS) {
      const element = button(entry.icon, entry.label, () => {
        options.onAlign?.(entry.align)
        refresh()
      })
      alignButtons.push({ align: entry.align, element })
      root.append(element)
    }
    // A hairline between what the picture *is* (its place on the line) and what
    // can be done to the file.
    const rule = document.createElement('span')
    rule.className = 'we-image-bar-rule'
    root.append(rule)
  }
  root.append(button('replace', '替换图片', options.onReplace))
  root.append(button('original', '看原图', options.onOriginal))

  ctx.root.append(root)

  /**
   * The bar's anchor, narrowed to the strip's own width.
   *
   * `computePlacement` lines a panel up with one edge of its anchor; centring it
   * is a matter of handing it an anchor as wide as the strip and sitting on the
   * picture's middle. Doing it here rather than with a CSS transform keeps the
   * clamping against the pane's edges honest: a transform could push the strip
   * off the paper.
   */
  function centred(): { anchor: Rect | null; width: number; height: number } {
    const rect = options.anchor()
    if (!rect) return { anchor: null, width: 0, height: 0 }
    const width = root.offsetWidth
    const height = root.offsetHeight
    const left = rect.left + rect.width / 2 - width / 2
    return { anchor: { top: rect.top, bottom: rect.bottom, left, right: left + width, width, height }, width, height }
  }

  /** The format bar above the sheet: a floating surface may not slide under it. */
  function topLimit(): number {
    const bar = ctx.scroller.querySelector('.we-bar')
    const bottom = bar?.getBoundingClientRect().bottom
    if (typeof bottom === 'number' && Number.isFinite(bottom)) return bottom
    return ctx.scroller.getBoundingClientRect().top
  }

  function place(): void {
    const { anchor, width, height } = centred()
    if (!anchor) {
      hide()
      return
    }
    // The strip straddles the picture's top edge: half in the margin, half over
    // the picture's own pixels, as Word's picture toolbar does. Wholly above the
    // picture it would cover the line of prose over it, which is what a paper
    // must never do; wholly on the picture it would eat the top of a short one.
    const straddle = Math.round(height / 2)
    const top = anchor.top + straddle
    const placement = computePlacement(
      { ...anchor, top, bottom: top },
      { width, height },
      {
        bounds: paneBounds(ctx.scroller, topLimit()),
        prefer: 'above',
        align: 'start',
        gap: 0
      }
    )
    root.style.top = `${placement.top}px`
    root.style.left = `${placement.left}px`
    root.dataset.side = placement.side
  }

  let visible = false
  let frame = 0

  function onViewportChange(): void {
    if (!visible || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (visible) place()
    })
  }

  function refresh(): void {
    const current = options.currentAlign?.() ?? null
    for (const entry of alignButtons) {
      const active = entry.align === current
      entry.element.classList.toggle('is-active', active)
      entry.element.setAttribute('aria-pressed', String(active))
    }
  }

  function show(): void {
    if (!visible) {
      visible = true
      root.hidden = false
      window.addEventListener('scroll', onViewportChange, true)
      window.addEventListener('resize', onViewportChange)
    }
    refresh()
    place()
  }

  function hide(): void {
    if (!visible) return
    visible = false
    root.hidden = true
    window.removeEventListener('scroll', onViewportChange, true)
    window.removeEventListener('resize', onViewportChange)
  }

  return {
    show,
    hide,
    refresh,
    destroy(): void {
      hide()
      if (frame) cancelAnimationFrame(frame)
      root.remove()
    }
  }
}
