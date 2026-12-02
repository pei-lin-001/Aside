import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { relativeStamp } from '../../shared/notes'
import { branchGroups, newestAnswer, type BranchRow } from './branchList'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { inlinePlain } from './inlineText'
import { PresenceList } from './PresenceList'
import { useNow } from './relativeClock'
import { Row } from './Row'
import { activeRunForThread } from './streamRuns'
import { Spinner } from './Spinner'
import { useChat } from './store'

/** Only the rows that print a time subscribe to the clock; the list does not. */
function BranchDate({ at }: { at: number }) {
  const now = useNow()
  return <span className="branch-date">{relativeStamp(at, now)}</span>
}

/**
 * The branch bar with nothing focused: the conversation's branches as a tree,
 * grouped by what each one was forked from, newest first.
 *
 * This is the layer the bar opens on when nothing is picked, and the layer `←`
 * comes back to from a branch. A row is the same door as the chip under an
 * answer (`.fork-chip`) — one `focus()` — so the two can never disagree about
 * where a branch is. An answer group's heading is the other door: it goes back
 * to the answer the group hangs off, in the main conversation. A file group's
 * heading names the file and is only a heading. 「新分支」 is the same door as
 * the newest answer's own fork action, taken on the answer the reader can see.
 */
export function BranchBar({
  threadId,
  lastBranchId
}: {
  threadId: string
  /** The branch the reader stepped back from; the list marks its row. */
  lastBranchId?: string | null
}) {
  const session = useChat((s) => s.session)
  // Threads are replaced only when one is added or edited, so the outline is
  // not rebuilt for a streamed delta inside a node.
  const groups = useMemo(() => (session ? branchGroups(session) : []), [session?.threads])
  const runs = useChat((s) => s.runs)
  const sessionId = useChat((s) => s.session?.id)
  const viewKind = useChat((s) => s.view.kind)
  const convoOpen = useChat((s) => s.convoOpen)
  const focus = useChat((s) => s.focus)
  const fork = useChat((s) => s.fork)
  const openAnswer = useChat((s) => s.openAnswer)
  const setConvoOpen = useChat((s) => s.setConvoOpen)

  // What 「新分支」 forks from: the newest answer of the thread the reader is
  // looking at — in the list layer, the conversation the list belongs to.
  const target = useMemo(
    () => (session ? newestAnswer(session, threadId) : null),
    [session?.threads, session?.nodes, threadId]
  )

  // The row the reader just stepped out of stays marked while the column is
  // open; the list itself has no branch focused. Scroll it into view once, so
  // its siblings and children are where the reader can see them.
  const lastRow = useRef<HTMLButtonElement | null>(null)
  const scrolled = useRef(false)
  useEffect(() => {
    if (scrolled.current || !lastBranchId) return
    const row = lastRow.current
    if (!row) return
    scrolled.current = true
    row.scrollIntoView({ block: 'nearest' })
  })

  const start = () => {
    if (target) fork(threadId, target)
  }

  /**
   * A group heading is the question of the answer the group hangs off. It goes
   * back to that answer: the main conversation is the middle column, or — with
   * a document in the middle — the column's conversation layer, which has to be
   * the one on screen before the jump can land.
   */
  const reveal = (nodeId: string) => {
    if (!session) return
    if ((viewKind === 'file' || viewKind === 'manuscript') && !convoOpen) setConvoOpen(true)
    focus(null)
    void openAnswer(session.id, nodeId)
  }

  // Every row of one group, depth first: the rows are direct children of the
  // list so a deleted branch can still animate away, and the guides cells carry
  // the nesting the reader sees.
  const renderRows = (rows: BranchRow[]): ReactNode[] => {
    const out: ReactNode[] = []
    const walk = (row: BranchRow) => {
      const live = Boolean(sessionId && activeRunForThread(runs, sessionId, row.id))
      const current = row.id === lastBranchId
      out.push(
        <Row key={row.id} className="branch-row-item">
          <button
            type="button"
            className={`branch-row${current ? ' is-current' : ''}`}
            data-landmark="branch-row"
            aria-current={current ? 'true' : undefined}
            ref={current ? lastRow : undefined}
            onClick={() => focus(row.id)}
            title={inlinePlain(row.label, 48)}
          >
            <span className="tree-guides" aria-hidden="true">
              {row.guides.map((line, index) => (
                <span key={index} className={`tree-cell ${line ? 'is-line' : 'is-blank'}`} />
              ))}
              <span className={`tree-cell ${row.last ? 'is-end' : 'is-branch'}`} />
            </span>
            <Icon name="aside-column" size="sm" />
            <span className="branch-row-label">
              <InlineText text={row.label} max={48} />
            </span>
            {live && <Spinner label="正在生成" />}
            <span className="branch-row-data">
              {row.rounds > 0 && <span className="branch-row-rounds">{row.rounds} 轮</span>}
              <BranchDate at={row.createdAt} />
            </span>
          </button>
        </Row>
      )
      row.children.forEach(walk)
    }
    rows.forEach(walk)
    return out
  }

  return (
    // Focusable so a press anywhere in the list lands the keyboard here: the
    // bar closes on Escape only while the keyboard is inside it, and the reader
    // must be able to get in without typing in the composer.
    <div className="branch-list" tabIndex={-1} aria-label="本对话的分支">
      <div className="branch-list-head">
        <button
          type="button"
          className="branch-new"
          onClick={start}
          disabled={!target}
          data-name="新分支"
          aria-label="从最新一条回答开新分支"
        >
          <Icon name="plus" size="sm" />
          新分支
        </button>
      </div>
      <div className="branch-list-scroll">
        {groups.length === 0 ? (
          <p className="branch-empty">暂无</p>
        ) : (
          groups.map((group) => (
            <section key={group.nodeId ?? `doc:${group.doc ?? ''}`} className="branch-group">
              {group.nodeId ? (
                <button
                  type="button"
                  className="branch-group-head"
                  onClick={() => reveal(group.nodeId!)}
                  title={inlinePlain(group.question, 48)}
                >
                  <Icon name="fork" size="sm" />
                  <span className="branch-group-label">
                    {group.question ? (
                      <InlineText text={group.question} max={48} />
                    ) : (
                      '一条回答'
                    )}
                  </span>
                </button>
              ) : (
                <h3 className="branch-group-head">
                  <Icon name="fork" size="sm" />
                  <span className="branch-group-label">
                    <InlineText text={group.doc || '文件'} max={48} />
                  </span>
                </h3>
              )}
              <PresenceList>{renderRows(group.rows)}</PresenceList>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
