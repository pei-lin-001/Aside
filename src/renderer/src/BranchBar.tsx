import { useMemo } from 'react'
import { relativeStamp } from '../../shared/notes'
import { branchGroups, newestAnswer } from './branchList'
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
 * The branch bar with nothing focused: the conversation's branches, grouped by
 * the answer each one was asked beside, newest first.
 *
 * This is the layer the bar opens on when nothing is picked, and the layer `←`
 * comes back to from a branch. A row is the same door as the chip under an
 * answer (`.fork-chip`) — one `focus()` — so the two can never disagree about
 * where a branch is. 「新分支」 is the same door as that answer's own fork
 * action, taken on the newest answer the reader can see.
 */
export function BranchBar({ threadId }: { threadId: string }) {
  const session = useChat((s) => s.session)
  // Threads are replaced only when one is added or edited, so the outline is
  // not rebuilt for a streamed delta inside a node.
  const groups = useMemo(() => (session ? branchGroups(session) : []), [session?.threads])
  const runs = useChat((s) => s.runs)
  const sessionId = useChat((s) => s.session?.id)
  const focus = useChat((s) => s.focus)
  const fork = useChat((s) => s.fork)

  // What 「新分支」 forks from: the newest answer of the thread the reader is
  // looking at — in the list layer, the conversation the list belongs to.
  const target = useMemo(
    () => (session ? newestAnswer(session, threadId) : null),
    [session?.threads, session?.nodes, threadId]
  )

  const start = () => {
    if (target) fork(threadId, target)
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
              <h3 className="branch-group-head">
                <Icon name="fork" size="sm" />
                <span className="branch-group-label">
                  {group.nodeId ? (
                    group.question ? (
                      <InlineText text={group.question} max={48} />
                    ) : (
                      '一条回答'
                    )
                  ) : (
                    <InlineText text={group.doc || '文件'} max={48} />
                  )}
                </span>
              </h3>
              <PresenceList>
                {group.rows.map((row) => {
                  const live = Boolean(
                    sessionId && activeRunForThread(runs, sessionId, row.id)
                  )
                  return (
                    <Row key={row.id} className="branch-row-item">
                      <button
                        type="button"
                        className="branch-row"
                        onClick={() => focus(row.id)}
                        title={inlinePlain(row.label, 48)}
                      >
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
                })}
              </PresenceList>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
