import { Fragment, memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { codeToTokensWithThemes, type ThemedTokenWithVariants } from 'shiki'
import { asideIds, sourceLines, splitByRanges, type AsideRange, type SourceLine } from './docSource'
import { codeLang } from './projectFiles'
import { useChat } from './store'

/**
 * A whole file, read as code or plain text.
 *
 * One row per line: a quiet line number in its own span, then the line's text
 * in a `<span class="doc-line" data-src>`. That is the line's whole contract —
 * a selection inside it resolves exactly, so a passage can be quoted without
 * guessing at syntax. The number must therefore stay *outside* the `data-src`
 * span: `spanOf()` reads an element's `textContent`, so a digit inside it would
 * make every line read as a snapshot of the whole line and throw the selection
 * offset away.
 *
 * Long lines do not wrap: the sheet keeps one column (`--col`), and the code
 * scrolls sideways inside it. The number is sticky at the left, on the paper,
 * so it stays put while the text moves under it.
 */

/** Above this a file is shown plain: one shiki pass over a book would stall the window. */
export const HIGHLIGHT_MAX = 120_000

const THEMES = { light: 'github-light', dark: 'github-dark-default' } as const

/** No asides on this file: one stable empty list, so the memo is not defeated. */
const NO_RANGES: readonly AsideRange[] = []

/** A shiki token as two inline colours; the page picks one through CSS variables. */
function tokenStyle(token: ThemedTokenWithVariants): CSSProperties | undefined {
  const light = token.variants.light?.color
  const dark = token.variants.dark?.color
  if (!light && !dark) return undefined
  return { '--shiki-light': light, '--shiki-dark': dark } as CSSProperties
}

export const SourceCode = memo(function SourceCode({
  text,
  path,
  ranges = NO_RANGES
}: {
  text: string
  /** Only used to choose the language; the head shows the path. */
  path?: string
  /** Merged asides from `mergeRanges(docMarkers(...))`; a covered run takes the wash. */
  ranges?: readonly AsideRange[]
}) {
  const lang = codeLang(path ?? '')
  const lines = useMemo(() => sourceLines(text), [text])
  // The answer's code blocks and this sheet share one reading preference; 换行 is
  // set from a block's head and applies here too (see CodeBlock).
  const wrap = useChat((s) => s.settings?.preferences?.codeWrap === true)
  const highlight = text.length > 0 && text.length <= HIGHLIGHT_MAX
  const [near, setNear] = useState(false)
  const [tokens, setTokens] = useState<ThemedTokenWithVariants[][] | null>(null)
  const body = useRef<HTMLDivElement>(null)

  // Same rule as `CodeBlock`: colouring is invisible until the block is looked
  // at, and shiki costs a few milliseconds plus a language load. A file can be
  // thousands of lines, so waiting until it is within a screen of the pane
  // keeps opening a document cheap.
  useEffect(() => {
    if (near || !highlight) return
    const element = body.current
    if (!element) return
    if (typeof IntersectionObserver !== 'function') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      { root: element.closest<HTMLElement>('.pane-scroll'), rootMargin: '100% 0px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [near, highlight])

  useEffect(() => {
    if (!highlight || !near) return
    let alive = true
    codeToTokensWithThemes(text, { lang, themes: THEMES })
      .then((value) => {
        if (alive) setTokens(value)
      })
      .catch(() => {
        // No colour is still a readable file; the line text and offsets stand.
        if (alive) setTokens(null)
      })
    return () => {
      alive = false
    }
  }, [text, lang, highlight, near])

  // An empty file has an empty sheet, not an empty code frame.
  if (text === '') return null

  /** The line's tokens, or undefined when they do not join back to its text. */
  const lineRow = (line: SourceLine, index: number): ThemedTokenWithVariants[] | undefined => {
    const row = tokens?.[index]
    // The tokens of a line always join back to the line itself; if a grammar
    // ever disagrees, the plain text is the truth.
    return row && row.map((token) => token.content).join('') === line.text ? row : undefined
  }

  const content = (
    line: SourceLine,
    row: ThemedTokenWithVariants[] | undefined,
    from: number,
    to: number
  ): ReactNode => {
    const plain = line.text.slice(from - line.start, to - line.start)
    if (!row) return plain
    const out: ReactNode[] = []
    let at = line.start
    for (const [tokenIndex, token] of row.entries()) {
      const start = at
      at += token.content.length
      if (at <= from || start >= to) continue
      const piece = token.content.slice(
        Math.max(from - start, 0),
        Math.min(to - start, token.content.length)
      )
      if (!piece) continue
      const style = tokenStyle(token)
      out.push(
        style ? (
          <span key={tokenIndex} style={style}>
            {piece}
          </span>
        ) : (
          piece
        )
      )
    }
    return out
  }

  // A marked run is a `mark` inside the line's own span, so its text stays the
  // file's text: the offsets and the selection do not move. The same
  // `data-aside` string as a markdown mark, so one click handler opens both.
  const lineBody = (line: SourceLine, index: number): ReactNode => {
    const row = lineRow(line, index)
    if (!ranges.length) return content(line, row, line.start, line.end)
    return splitByRanges(line.text, line.start, ranges).map((piece) =>
      piece.range ? (
        <mark
          key={piece.start}
          className="aside-mark"
          data-aside={asideIds([piece.range])}
        >
          {content(line, row, piece.start, piece.end)}
        </mark>
      ) : (
        <Fragment key={piece.start}>{content(line, row, piece.start, piece.end)}</Fragment>
      )
    )
  }

  // Every number takes the same width, from the widest number in the file:
  // `ch` is the gutter's own mono digit, so a file of 9 or 900 lines still has
  // one code column. The padding is part of the width (border-box).
  const gutter = `calc(${String(lines.length).length}ch + 16px)`

  return (
    <div className={`doc-scroll${wrap ? ' is-wrap' : ''}`} ref={body}>
      {lines.map((line, index) => (
        <span className="doc-line-row" key={line.start} data-findable="">
          <span className="doc-ln" style={{ width: gutter }} aria-hidden="true">
            {index + 1}
          </span>
          <span className="doc-line" data-src={`${line.start}:${line.end}`}>
            {lineBody(line, index)}
          </span>
        </span>
      ))}
    </div>
  )
})
