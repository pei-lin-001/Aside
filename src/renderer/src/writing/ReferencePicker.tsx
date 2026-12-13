import { useEffect, useMemo, useRef, useState } from 'react'
import type { PaperMeta } from '../../../shared/paper'
import { cleanAuthorLines } from '../../../shared/paper.ts'
import type { Reference } from '../../../shared/writing/schema/json'
import { paperToReference } from '../../../shared/writing/citations/fromPaper'
import { useDismiss } from '../dismiss'
import { Icon } from '../icons/Icon'
import { InlineText } from '../inlineRender'
import { Presence } from '../Presence'
import { Spinner } from '../Spinner'

/**
 * 引用: pick a reference for the manuscript to cite.
 *
 * Two ways in, in one small sheet: the paper library above (a search field over
 * the rows the reader already has), and a `.bib` / `.ris` file below — the file
 * picker and the parsing happen in the main process, and the answer is CSL-JSON
 * either way.
 *
 * A transient `popover` in the app's sense: Esc cancels, a press outside
 * cancels, and the owner is told through `onPick(null)`. The manuscript itself
 * never sees this surface; it only sees the promise, so `api.ts` stays frozen.
 */
export function ReferencePicker({
  open,
  onClose,
  onPick,
  onCreate
}: {
  open: boolean
  onClose: () => void
  onPick: (reference: Reference | null, paperId?: string) => void
  /**
   * Start a bibliography entry by hand. The picker closes and the entry sheet
   * opens with an empty draft; this surface's promise stays open, so 完成 in
   * the sheet can cite the new entry where the reader pressed 引用文献.
   */
  onCreate: () => void
}) {
  const [papers, setPapers] = useState<PaperMeta[]>([])
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState<Reference[]>([])
  const [error, setError] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)

  useDismiss({
    open,
    setOpen: (next) => {
      if (!next) onClose()
    },
    panel,
    kind: 'popover',
    focusOnOpen: search
  })

  // Each opening starts clean: a query left over from the last citation would
  // quietly narrow the list the reader is about to look at.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setImported([])
    setError('')
    // The library is read here rather than kept in the store: the picker is
    // the only writing surface that needs it, and a stale list would be worse
    // than the short wait every time the sheet opens.
    void window.api.papers
      .list()
      .then(setPapers)
      .catch(() => setPapers([]))
  }, [open])

  const rows = useMemo(() => filterPapers(papers, query), [papers, query])

  const importFile = async () => {
    if (importing) return
    setImporting(true)
    setError('')
    try {
      const references = await window.api.writing.pickReferenceFile()
      if (references) setImported(references)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setImporting(false)
    }
  }

  return (
    <Presence open={open} kind="fade" ref={panel} className="reference-scrim" role="presentation">
      <div
        className="reference-sheet"
        data-landmark="popover"
        role="dialog"
        aria-label="引用文献"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="reference-head">
          <Icon name="cite" size="sm" />
          <h2 className="reference-title">引用文献</h2>
          <button
            type="button"
            className="reference-close"
            aria-label="关闭"
            data-name="关闭"
            onClick={onClose}
          >
            <Icon name="close" size="sm" />
          </button>
        </div>
        <div className="reference-search">
          <Icon name="search" size="sm" />
          <input
            ref={search}
            className="reference-input"
            value={query}
            placeholder="搜索"
            aria-label="搜索论文"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              // Escape belongs to the surface: a search field that keeps it
              // would leave the reader pressing it and nothing closing.
              event.preventDefault()
              event.stopPropagation()
              onClose()
            }}
          />
        </div>
        <div className="reference-list" role="list">
          {rows.length === 0 ? (
            <p className="reference-empty">—</p>
          ) : (
            rows.slice(0, 60).map((paper) => (
              <button
                key={paper.id}
                type="button"
                role="listitem"
                className="reference-row"
                onClick={() => onPick(paperToReference(paper), paper.id)}
              >
                <span className="reference-row-title">
                  <InlineText text={paperTitle(paper)} max={120} />
                </span>
                <span className="reference-row-byline">{byline(paper)}</span>
              </button>
            ))
          )}
        </div>
        {imported.length > 0 && (
          <div className="reference-list reference-imported" role="list">
            {imported.map((reference) => (
              <button
                key={reference.id}
                type="button"
                role="listitem"
                className="reference-row"
                onClick={() => onPick(reference)}
              >
                <span className="reference-row-title">
                  {typeof reference.title === 'string' ? reference.title : reference.id}
                </span>
                <span className="reference-row-byline">{reference.id}</span>
              </button>
            ))}
          </div>
        )}
        <div className="reference-foot">
          <button type="button" className="btn btn-secondary" onClick={onCreate}>
            <Icon name="plus" size="sm" />
            新建条目
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void importFile()}
            disabled={importing}
          >
            {importing ? <Spinner label="正在导入" /> : <Icon name="file-plus" size="sm" />}
            从 .bib / .ris 导入
          </button>
          {error && <span className="reference-error">{error}</span>}
        </div>
      </div>
    </Presence>
  )
}

/** The searchable rows: title, authors or year, case-insensitively. */
/** What a row is called: the parsed title, else the imported file's name. */
function paperTitle(meta: PaperMeta): string {
  return meta.title.trim() || meta.fileName?.trim() || meta.id
}

/** `Ada Lovelace, Alan Turing · 1998`: authors and year, one quiet line. */
function byline(meta: PaperMeta): string {
  const authors = cleanAuthorLines(meta.authors).join(', ').trim()
  const year = meta.year && meta.year > 0 ? String(meta.year) : ''
  return [authors, year].filter(Boolean).join(' · ')
}

function filterPapers(papers: readonly PaperMeta[], query: string): readonly PaperMeta[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return papers
  return papers.filter((paper) => {
    const title = paperTitle(paper).toLowerCase()
    // The stored line carries the affiliation superscripts; the reader types a
    // name, so the marks are not part of what is searched.
    const authors = cleanAuthorLines(paper.authors).join(' ').toLowerCase()
    return title.includes(needle) || authors.includes(needle) || String(paper.year ?? '').includes(needle)
  })
}
