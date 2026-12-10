import { memo, useMemo } from 'react'
import { inlinePieces, stripInlineMarkdown, INLINE_MAX } from './inlineText'
import { renderMath } from './mathRender'

/**
 * One line of model-written text, drawn where a paragraph is too much: a
 * conversation's title, a branch's label, a quote card, a jump card, a
 * breadcrumb. The markup that reads as noise on one line is gone and a formula
 * is typeset inline, without changing the line's height.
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
    const pieces = useMemo(() => inlinePieces(stripInlineMarkdown(text, max), max), [text, max])
    const classes = ['inline-text', wrap ? 'inline-wrap' : '', className ?? '']
      .filter(Boolean)
      .join(' ')
    return (
      <span className={classes}>
        {pieces.map((piece, index) =>
          piece.kind === 'text' ? (
            <span key={index}>{piece.text}</span>
          ) : (
            <span
              key={index}
              className="inline-math"
              // Inline display mode would make the line two rows tall; a title
              // with `\frac` still sets small, which is what a title can hold.
              dangerouslySetInnerHTML={{ __html: renderMath(piece.tex, false) }}
            />
          )
        )}
      </span>
    )
  },
  (a, b) =>
    a.text === b.text && a.max === b.max && a.wrap === b.wrap && a.className === b.className
)
