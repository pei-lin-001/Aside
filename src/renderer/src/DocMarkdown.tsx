import { memo, useMemo, type ClipboardEvent } from 'react'
import Markdown from 'react-markdown'
import { exactSourceSlice } from './docSelection'
import type { AsideRange } from './docSource'
import { COMPONENTS } from './Markdown'
import { REMARK_PLUGINS, documentRehypePlugins } from './markdownPlugins'
import { normalizeMathMapped } from './mathRender'
import { copySelection, selectionIn } from './selectionMarkdown'

/**
 * A markdown document from the reader's project.
 *
 * The same plugins and the same components as an answer, plus the two passes
 * that carry the file's offsets into the DOM (`sourceSpans`) and draw the
 * asides back into the text (`asideMarks`). Math is normalised with the mapped
 * variant, because every span it writes has to point at the file, not at the
 * rewritten text remark parses.
 *
 * The whole document is parsed in one piece: it does not stream, and a re-parse
 * only happens when the text, the ranges or the figure scope change.
 */
export const DocMarkdown = memo(function DocMarkdown({
  source,
  ranges = [],
  scope = 'doc'
}: {
  source: string
  /** Merged asides, from `mergeRanges(docMarkers(...))`. */
  ranges?: readonly AsideRange[]
  /** Distinguishes this document's figure ids from any other block's. */
  scope?: string
}) {
  const { text, edits } = useMemo(() => normalizeMathMapped(source), [source])
  const plugins = useMemo(
    () => documentRehypePlugins({ figures: true, scope, source: text, edits, ranges }),
    [text, edits, ranges, scope]
  )
  // A document's selection usually maps straight back to its own text, which
  // keeps the author's markup; a selection cut through a table or a fence has
  // no clean slice and is serialised from the rendered DOM instead.
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return
    const root = event.currentTarget
    const range = selectionIn(root)
    copySelection(event, root, range ? exactSourceSlice(range, root, source) : undefined)
  }
  return (
    <div className="prose file-sheet" onCopy={onCopy} data-landmark="sheet">
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={plugins} components={COMPONENTS}>
        {text}
      </Markdown>
    </div>
  )
})
