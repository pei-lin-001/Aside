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
    className
  }: {
    /** Markdown as the model or the reader wrote it. */
    text: string
    max?: number
    className?: string
  }) {
    const pieces = useMemo(() => inlinePieces(stripInlineMarkdown(text, max), max), [text, max])
    return (
      <span className={className ? `inline-text ${className}` : 'inline-text'}>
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
  (a, b) => a.text === b.text && a.max === b.max && a.className === b.className
)
