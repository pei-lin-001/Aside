import { Fragment, memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { codeToTokensWithThemes, type ThemedTokenWithVariants } from 'shiki'
import { asideIds, sourceLines, splitByRanges, type AsideRange, type SourceLine } from './docSource'
import { Icon } from './icons/Icon'
import { codeLang } from './projectFiles'

/**
 * A whole file, read as code or plain text.
 *
 * One `<span class="doc-line">` per line, each carrying `data-src` with the
 * line's offsets in the file. That is the line's whole contract: a selection
 * inside it resolves exactly, so a passage can be quoted without guessing at
 * markdown syntax. For the same reason the body is not `codeToHtml` output —
 * shiki's markup would wrap and split the text — only its tokens: the line's
 * text stays character for character what the file holds, whitespace included.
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
  /** Only used to choose the language; the header shows the path. */
  path?: string
  /** Merged asides from `mergeRanges(docMarkers(...))`; a covered run takes the wash. */
  ranges?: readonly AsideRange[]
}) {
  const lang = codeLang(path ?? '')
  const lines = useMemo(() => sourceLines(text), [text])
  const highlight = text.length > 0 && text.length <= HIGHLIGHT_MAX
  const [near, setNear] = useState(false)
  const [tokens, setTokens] = useState<ThemedTokenWithVariants[][] | null>(null)
  const [copied, setCopied] = useState(false)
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

  // An empty file has an empty body, not an empty code frame.
  if (text === '') return null

  const copy = () => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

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

  return (
    <figure className="code doc-code">
      <figcaption className="code-bar">
        <span className="code-lang">{lang}</span>
        <button
          className="code-copy"
          onClick={copy}
          type="button"
          aria-label={copied ? '已复制' : '复制'}
          data-name={copied ? '已复制' : '复制'}
        >
          <Icon name={copied ? 'check' : 'copy'} size="sm" />
        </button>
      </figcaption>
      <div className="code-body doc-code-body" ref={body}>
        {lines.map((line, index) => (
          <span className="doc-line" data-src={`${line.start}:${line.end}`} key={line.start}>
            {lineBody(line, index)}
          </span>
        ))}
      </div>
    </figure>
  )
})
