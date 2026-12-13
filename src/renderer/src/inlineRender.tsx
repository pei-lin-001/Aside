import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { inlinePieces, inlineSource, INLINE_MAX, type InlinePiece } from './inlineText'
import { renderMath } from './mathRender'

/** A measured stop, recorded against the source and width it was measured at. */
interface Cut {
  /** Pieces fully before the cut are kept. */
  index: number
  /** Characters kept of the text piece at `index`; 0 drops that piece. */
  chars: number
  signature: string
  width: number
}

/**
 * Where this rendered line has to stop. `text-overflow` alone clips text at the
 * box edge, but an atomic formula at that edge is still painted inside the last
 * few pixels, after the ellipsis. Measuring a prefix and dropping the formula
 * that no longer fits keeps every painted descendant inside the line. Text is
 * cut inside its own piece, so no whole sentence is lost to one long formula.
 *
 * Pure measurement of the DOM the caller already rendered; layout is unchanged.
 */
function measureCut(el: HTMLElement, pieceCount: number): { index: number; chars: number } | null {
  if (el.scrollWidth <= el.clientWidth + 0.5) return null
  const root = el.getBoundingClientRect()
  const em = Number.parseFloat(getComputedStyle(el).fontSize) || 14
  // One ellipsis has to fit after the prefix. A hair over one em is safe and
  // does not depend on the font's exact ellipsis advance.
  const limit = el.clientWidth - (em * 1.1 + 2)
  const range = document.createRange()
  for (let index = 0; index < el.children.length && index < pieceCount; index += 1) {
    const child = el.children[index]
    const rect = child.getBoundingClientRect()
    if (rect.right - root.left <= limit + 0.5) continue
    // A formula is atomic: showing half of it is the bug, so the whole piece
    // goes and the ellipsis takes its place.
    if (child.classList.contains('inline-math')) return { index, chars: 0 }
    const node = child.firstChild
    if (!node || node.nodeType !== Node.TEXT_NODE) return { index, chars: 0 }
    const left = rect.left - root.left
    const length = node.textContent?.length ?? 0
    let low = 0
    let high = length
    let best = 0
    while (low <= high) {
      const middle = (low + high) >> 1
      range.setStart(node, 0)
      range.setEnd(node, middle)
      if (left + range.getBoundingClientRect().width <= limit + 0.5) {
        best = middle
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    return { index, chars: best }
  }
  // The line overflows but no box crosses the limit (ink only): the last piece
  // is the safest cut.
  return { index: Math.max(0, pieceCount - 1), chars: 0 }
}

function pieceNode(piece: InlinePiece, index: number) {
  return piece.kind === 'text' ? (
    <span key={index}>{piece.text}</span>
  ) : (
    <span
      key={index}
      className="inline-math"
      // Inline display mode would make the line two rows tall; a title with
      // `\frac` still sets small, which is what a title can hold.
      dangerouslySetInnerHTML={{ __html: renderMath(piece.tex, false) }}
    />
  )
}

/**
 * One line of model-written text, drawn where a paragraph is too much: a
 * conversation's title, a branch's label, a quote card, a jump card, a
 * breadcrumb. The markup that reads as noise on one line is gone and a formula
 * is typeset inline, without changing the line's height.
 *
 * The line is cut by its own pieces, not by raw characters: a `$…$` is atomic,
 * so a title never ends in half a formula or a dangling backslash. What still
 * does not fit after that is measured against the box and cut between pieces.
 *
 * KaTeX is called once per distinct formula (`renderMath` caches by text), and
 * the whole line is memoised: a title is re-rendered whenever its session
 * object is replaced, which during a stream is once a frame.
 */
export const InlineText = memo(
  function InlineText({
    text,
    max = INLINE_MAX,
    wrap = false,
    className
  }: {
    /** Markdown as the model or the reader wrote it. */
    text: string
    max?: number
    /** A page title: it may take a second line instead of an ellipsis. */
    wrap?: boolean
    className?: string
  }) {
    // No character cap here: `inlinePieces` cuts between pieces, so a formula
    // is never sliced in half (the old cap left a trailing `\` in the rail).
    const source = useMemo(() => inlineSource(text), [text])
    const pieces = useMemo(() => inlinePieces(source, max), [source, max])
    const signature = `${source}\u0000${max}`
    const root = useRef<HTMLSpanElement>(null)
    const [cut, setCut] = useState<Cut | null>(null)
    const [tick, setTick] = useState(0)
    // Shrink-to-fit boxes (a breadcrumb with a max-width) get narrower when
    // their content is cut. Re-measuring that narrower width would put the
    // full line back and loop; each width is allowed one retry per source.
    const retried = useRef<{ signature: string; widths: Set<number> }>({
      signature: '',
      widths: new Set()
    })
    const shown = cut && cut.signature === signature ? cut : null

    useLayoutEffect(() => {
      const el = root.current
      if (!el || wrap) return
      const width = el.clientWidth
      if (width < 1) return
      if (shown) {
        if (width === shown.width) return
        if (retried.current.signature !== signature)
          retried.current = { signature, widths: new Set() }
        if (retried.current.widths.has(width)) return
        retried.current.widths.add(width)
        // The rail or window changed width: render the whole line once more so
        // the prefix can be measured against the new box.
        setCut(null)
        return
      }
      const next = measureCut(el, pieces.length)
      if (next) setCut({ ...next, signature, width })
    }, [signature, wrap, shown, tick, pieces.length])

    // A width change does not re-render this memo, so the box itself reports it.
    useLayoutEffect(() => {
      const el = root.current
      if (!el || wrap) return
      const observer = new ResizeObserver(() => setTick((value) => value + 1))
      observer.observe(el)
      return () => observer.disconnect()
    }, [wrap])

    const body = shown ? pieces.slice(0, shown.index) : pieces
    const tail = shown && shown.chars > 0 ? pieces[shown.index] : null
    const tailText = tail?.kind === 'text' ? tail.text.slice(0, shown?.chars ?? 0) : ''
    // A source cut to `max` already ends in an ellipsis; do not print two.
    const lastBody = body[body.length - 1]
    const visibleEnd = tailText || (lastBody?.kind === 'text' ? lastBody.text : '')
    const ellipsis = shown !== null && !visibleEnd.trimEnd().endsWith('…')
    const classes = ['inline-text', shown ? 'is-cut' : '', wrap ? 'inline-wrap' : '', className ?? '']
      .filter(Boolean)
      .join(' ')
    return (
      <span className={classes} ref={root}>
        {body.map((piece, index) => pieceNode(piece, index))}
        {tailText && <span key={shown?.index}>{tailText}</span>}
        {ellipsis && <span className="inline-ellipsis">…</span>}
      </span>
    )
  },
  (a, b) =>
    a.text === b.text && a.max === b.max && a.wrap === b.wrap && a.className === b.className
)
