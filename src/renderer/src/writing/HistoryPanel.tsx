/**
 * 历史: one manuscript's versions, and the comparison view a version opens.
 *
 * Two surfaces in one file because they are one flow: the panel lists versions
 * by day, choosing one turns the page into a read-only comparison, and the
 * comparison's two buttons are 恢复此版本 and 返回. Splitting them would put the
 * "what does 返回 mean" question in two places.
 *
 * The rules this file keeps, from `docs/interaction.md`:
 *
 * - The panel is a `popover` in the app's sense: it hangs off the 历史 button,
 *   Esc closes it, a press elsewhere closes it, and one surface is open at a
 *   time. The comparison view is not a popover — it replaces the page — so it
 *   takes Esc itself, and only while it is the thing on screen.
 * - Nothing here writes the manuscript: the panel reads, and the comparison asks
 *   the view to restore. The write path stays in `autosave.ts`, the one writer.
 * - No explanatory copy: a group says a day, a row says a time, a word count and
 *   what changed, and the buttons say what they do.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Node as PMNode } from 'prosemirror-model'
import type {
  ManuscriptSnapshot,
  ManuscriptSnapshotContent,
  ManuscriptSnapshotReason
} from '../../../shared/types'
import { diffManuscripts, diffText, type BlockChange, type TextChange } from '../../../shared/writing/diff'
import { numberDocument, type Numbering } from '../../../shared/writing/schema/numbering'
import { manuscriptSchema } from '../../../shared/writing/schema/schema'
import { useDismiss } from '../dismiss'
import { attachCompareSheet } from './editor/nav/zoom'
import { Icon } from '../icons/Icon'
import { Presence } from '../Presence'
import { Spinner } from '../Spinner'
import { useChat } from '../store'
import type { ManuscriptRef } from '../store/types'
import { sheetStyle } from './pageLayout'
import {
  deltaText,
  entryWordsText,
  groupHistory,
  reasonLabel,
  timeOfDay,
  versionLabel
} from './historyGroups'

/**
 * The panel: versions by day, newest first, hanging off the 历史 button.
 *
 * `at` anchors it to the button's own corner the way the 导出 menu is anchored —
 * the head is its own stacking context, so a panel inside it would be painted
 * under the editor's toolbar.
 *
 * It reads on every opening: the point of the panel is "what is here now", and a
 * list from ten saves ago would be the wrong answer.
 */
export function HistoryPanel({
  open,
  at,
  manuscript,
  trigger,
  onClose,
  onPick
}: {
  open: boolean
  at: { right: number; y: number } | null
  manuscript: ManuscriptRef
  trigger: { current: HTMLElement | null }
  onClose: () => void
  onPick: (snapshot: ManuscriptSnapshot) => void
}) {
  const listHistory = useChat((s) => s.listHistory)
  const [snapshots, setSnapshots] = useState<ManuscriptSnapshot[] | null>(null)
  const panel = useRef<HTMLDivElement>(null)

  useDismiss({ open, setOpen: (next) => !next && onClose(), trigger, panel })

  useEffect(() => {
    if (!open) return
    let alive = true
    void listHistory(manuscript).then((rows) => {
      // A newer opening (or a closed panel) owns the list now.
      if (alive) setSnapshots(rows)
    })
    return () => {
      alive = false
    }
  }, [open, manuscript, listHistory])

  const days = useMemo(() => (snapshots ? groupHistory(snapshots) : []), [snapshots])

  return (
    <Presence
      open={open}
      kind="pop"
      ref={panel}
      className="history-panel"
      data-landmark="popover"
      role="menu"
      aria-label="历史版本"
      style={
        {
          right: at?.right ?? 0,
          top: at?.y ?? 0,
          '--origin-x': '100%',
          '--origin-y': '0px'
        } as React.CSSProperties
      }
    >
      {snapshots === null ? (
        <div className="history-waiting">
          <Spinner label="正在读取历史" />
        </div>
      ) : days.length === 0 ? (
        <div className="history-empty">暂无</div>
      ) : (
        <div className="history-days">
          {days.map((day) => (
            <section key={day.key} className="history-day" aria-label={day.label}>
              <h2 className="history-day-label">{day.label}</h2>
              {day.entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  className="history-row"
                  data-snapshot-id={entry.id}
                  onClick={() =>
                    onPick({
                      id: entry.id,
                      at: entry.at,
                      // The panel lists every reason the history module keeps;
                      // the window's own type names the four it can ask for.
                      reason: entry.reason as ManuscriptSnapshotReason,
                      words: entry.words
                    })
                  }
                >
                  {/* The reason sits beside the time, on the row's own line:
                      on a line of its own it read as a caption of the row
                      below. */}
                  <span className="history-row-when">
                    <span className="history-row-time">{timeOfDay(entry.at)}</span>
                    <span className="history-row-reason">{reasonLabel(entry.reason)}</span>
                  </span>
                  <span className="history-row-words">{entryWordsText(entry.words)}</span>
                  <span className="history-row-delta" data-delta={signOf(entry.delta)}>
                    {deltaText(entry.delta)}
                  </span>
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </Presence>
  )
}

function signOf(delta: number | null): 'up' | 'down' | 'flat' {
  if (delta === null) return 'flat'
  if (delta > 0) return 'up'
  if (delta < 0) return 'down'
  return 'flat'
}

/**
 * One version against the page, read-only, on the same paper.
 *
 * The direction is "what 恢复此版本 would do": the earlier side is the document
 * on screen, the later side is the version chosen, so text that will come back
 * reads as an addition and text that will go away reads as a deletion. The two
 * colours are the editor's suggestion language — an addition is tinted and
 * ruled, a deletion is struck through on the danger wash — because both say
 * "this is a change, not the text".
 *
 * Two levels, because a reader reading a proposal wants both: whole blocks
 * (a paragraph added, a heading rewritten) and, inside a changed block, the
 * characters and words that moved.
 */
export function HistoryCompare({
  version,
  current,
  snapshot,
  restoring,
  zoomKey,
  onRestore,
  onBack
}: {
  version: ManuscriptSnapshotContent
  current: ManuscriptSnapshotContent
  /** Which version this is: the bar names it the way the panel did. */
  snapshot: ManuscriptSnapshot
  restoring: boolean
  /** The manuscript's zoom channel: the same A4, at the same scale, as the editor. */
  zoomKey: string
  onRestore: () => void
  onBack: () => void
}) {
  const later = useMemo(() => toManuscript(version), [version])
  const changes = useMemo(() => diffManuscripts(toManuscript(current), later), [current, later])
  // The same walk the editor draws its numbers from: the comparison is another
  // reading of the same page, so a heading carries the number it has there.
  const numbering = useMemo(
    () =>
      numberDocument(later.doc, {
        headingNumbering: later.doc.attrs?.headingNumbering !== false
      }),
    [later]
  )
  const toc = useMemo(() => tocEntries(later.doc, numbering), [later, numbering])
  const back = useRef<HTMLButtonElement | null>(null)

  // The comparison replaces the page, so it takes Esc itself; the panel it was
  // opened from is already closed. Opening puts the keyboard on 返回, which is
  // the way out of something the reader did not mean to open.
  useEffect(() => {
    // The ring is the keyboard's: a reader who opened a comparison with the
    // pointer gets the focus (Tab continues from here), not a 3px outline drawn
    // around a control they did not press.
    back.current?.focus({ focusVisible: false })
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.repeat) return
      // Another surface above this one keeps its own Esc.
      if (event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  // The paper's own geometry, the same numbers the editor and the head read:
  // the comparison takes the editor's place, so it has to sit on the same sheet.
  const sheet = sheetStyle() as React.CSSProperties
  // The sheet is painted by the manuscript's own zoom channel — one scale, two
  // views (`nav/zoom.ts` → `attachCompareSheet`). The wrapper the engine inserts
  // is `.we-zoom`, the same box the editor's sheet gets.
  const scroller = useRef<HTMLDivElement | null>(null)
  const sheetEl = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const scrollerEl = scroller.current
    const sheetNode = sheetEl.current
    if (!scrollerEl || !sheetNode) return
    return attachCompareSheet({ key: zoomKey, scroller: scrollerEl, sheet: sheetNode })
  }, [zoomKey])

  return (
    <div className="history-compare" role="group" aria-label="历史版本比较" style={sheet}>
      <div className="history-compare-bar">
        <button type="button" className="history-back" onClick={onBack} ref={back} aria-label="返回">
          <Icon name="chevron-left" size="sm" />
          返回
        </button>
        <span className="history-compare-when">
          {versionLabel(snapshot.at)}
          {reasonLabel(snapshot.reason) ? (
            <span className="history-compare-reason">{reasonLabel(snapshot.reason)}</span>
          ) : null}
        </span>
        <button
          type="button"
          className="btn btn-secondary history-restore"
          onClick={onRestore}
          disabled={restoring}
        >
          {restoring ? <Spinner label="正在恢复" /> : <Icon name="restore" size="sm" />}
          恢复此版本
        </button>
      </div>
      <div className="we-scroll" ref={scroller}>
        <div className="we-sheet" ref={sheetEl}>
          <div className="we-page">
            <div className="we-prose history-prose" aria-readonly="true">
              {changes.length === 0 ? <p className="history-same">无变化</p> : null}
              {changes.map((change, index) => (
                <CompareBlock
                  key={index}
                  change={change}
                  before={current}
                  after={version}
                  numbering={numbering}
                  toc={toc}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** One block of the comparison: unchanged, added, removed, or changed word by word. */
function CompareBlock({
  change,
  before,
  after,
  numbering,
  toc
}: {
  change: BlockChange
  before: ManuscriptSnapshotContent
  after: ManuscriptSnapshotContent
  numbering: Numbering
  toc: TocEntry[]
}) {
  // A changed block is the one case that needs the second level: its words are
  // diffed so the reader sees the sentence that moved, not the whole paragraph
  // twice. Everything else is a block that arrived or left whole.
  if (change.kind === 'changed') {
    const ops = diffText(change.text?.before ?? '', change.text?.after ?? '')
    return (
      <p className="history-changed">
        {ops.map((op, index) => (
          <span key={index} className={opClass(op)}>
            {op.text}
          </span>
        ))}
      </p>
    )
  }
  const kind = change.kind === 'added' ? 'added' : change.kind === 'removed' ? 'removed' : undefined
  const node =
    change.kind === 'added' ? blockAt(after, change.after) : blockAt(before, change.before)
  if (node) return <BlockNode node={node} kind={kind} numbering={numbering} toc={toc} />
  return null
}

function opClass(op: TextChange): string {
  if (op.op === 'ins') return 'history-ins'
  if (op.op === 'del') return 'history-del'
  return 'history-eq'
}

interface TocEntry {
  level: number
  /** The heading's words with its number in front, as the manuscript's list has it. */
  text: string
}

/** The contents a `toc` block stands for, read from the version being shown. */
function tocEntries(doc: PMNode, numbering: Numbering): TocEntry[] {
  const entries: TocEntry[] = []
  doc.forEach((block) => {
    if (block.type.name !== 'heading') return
    const number = numbering.objects.get(String(block.attrs.id ?? ''))?.number ?? ''
    entries.push({
      level: Math.max(1, Number(block.attrs.level ?? 1)),
      // An unnumbered heading (摘要, 致谢) is still a section: its words, no number.
      text: number ? `${number}\u3000${block.textContent}` : block.textContent
    })
  })
  return entries
}

/**
 * A whole block the comparison shows as is, with the shape it had: a heading
 * keeps its level, a list stays a list, the title is the title and the contents
 * are the contents. A block that never had text (an empty paragraph, a bare
 * formula) draws nothing rather than an empty line.
 */
function BlockNode({
  node,
  kind,
  numbering,
  toc
}: {
  node: PMNode
  kind?: 'added' | 'removed'
  numbering: Numbering
  toc: TocEntry[]
}) {
  const cls = kind === 'added' ? 'history-block-ins' : kind === 'removed' ? 'history-block-del' : ''
  const name = node.type.name
  // The title and the contents are blocks of the page, not paragraphs of it:
  // the comparison draws them the way the manuscript does, so a reader flipping
  // between the two is not looking at two different papers.
  if (name === 'title') return <h1 className="manuscript-title">{node.textContent}</h1>
  if (name === 'toc') {
    return (
      <div className={`toc-atom ${cls}`.trim()}>
        <div className="toc-label">目录</div>
        {toc.length ? (
          <ol className="toc-list">
            {toc.map((entry, index) => (
              <li
                key={index}
                className="toc-entry"
                style={{ '--toc-level': String(entry.level) } as React.CSSProperties}
              >
                {entry.text}
              </li>
            ))}
          </ol>
        ) : (
          <div className="toc-empty">暂无标题</div>
        )}
      </div>
    )
  }
  if (name === 'heading') {
    const level = Math.min(Math.max(Number(node.attrs.level) || 1, 1), 3)
    const Tag = `h${level + 1}` as 'h2'
    const number = numbering.objects.get(String(node.attrs.id ?? ''))?.number ?? ''
    const dataNumber = node.attrs.numbered === false || !number ? undefined : number
    return (
      <Tag className={cls} data-number={dataNumber}>
        {node.textContent}
      </Tag>
    )
  }
  if (name === 'bullet_list' || name === 'ordered_list') {
    const Tag = name === 'bullet_list' ? 'ul' : 'ol'
    return (
      <Tag className={cls}>
        {node.children.map((child, index) => (
          <li key={index}>{child.textContent}</li>
        ))}
      </Tag>
    )
  }
  if (!node.textContent.trim()) return null
  return <p className={cls}>{node.textContent}</p>
}

/** `document.json` and its references, as the diff module reads them. */
function toManuscript(content: ManuscriptSnapshotContent) {
  return {
    doc: content.document.doc
      ? manuscriptSchema.nodeFromJSON(content.document.doc)
      : manuscriptSchema.nodeFromJSON({ type: 'doc', content: [] }),
    references: content.references
  }
}

/** The `index`-th top-level block of a version. */
function blockAt(content: ManuscriptSnapshotContent, index: number | undefined): PMNode | null {
  if (index === undefined) return null
  const doc = toManuscript(content).doc
  if (index < 0 || index >= doc.childCount) return null
  return doc.child(index)
}
