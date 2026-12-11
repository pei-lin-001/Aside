import {
  Copy01Icon,
  GitBranchIcon,
  HighlighterIcon,
  NoteEditIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass'
import { currentConversation, currentRound, earlierRound } from '@/content'
import { BranchEntry, Message, MessageMeta } from './Message'
import { RichText } from './RichText'

type MainConversationProps = {
  /** The current turn is selected and carries its selection toolbar. */
  selection?: boolean
  /** Phase 1's branch screen marks the sentence the branch came from. */
  markSource?: boolean
  /** Notes screens: the closing sentence carries the yellow marker and no selection toolbar. */
  noteMark?: boolean
  showMeta?: boolean
  showBranchEntry?: boolean
  branchesOpen?: boolean
  onBranchEntry?: () => void
}

/** The shared reading surface behind screens 02 and 03. */
export function MainConversation({
  selection = false,
  markSource = false,
  noteMark = false,
  showMeta = false,
  showBranchEntry = false,
  branchesOpen = false,
  onBranchEntry,
}: MainConversationProps) {
  const answer = currentRound.answer
  // The branch is quoted with its full stop; the sentence inside the answer ends at its colon.
  const source = currentRound.branchSource.replace(/。$/, '')
  const [beforeSource, afterSource] = answer.intro.split(source)
  const earlierTail = `${earlierRound.answer.split('。').filter(Boolean).slice(-1)[0]}。`
  const showToolbar = selection && !noteMark

  return (
    <div className="reading-scroll" data-reading="">
      <div className="reading">
        <div className="earlier-round">
          <p>{earlierTail}</p>
        </div>

        <Message role="user">{currentRound.question}</Message>

        <Message role="assistant">
          <p>
            {markSource && afterSource !== undefined ? (
              <>
                <RichText text={beforeSource} />
                <mark className="source-mark">
                  <RichText text={source} />
                </mark>
                <RichText text={afterSource} />
              </>
            ) : (
              <RichText text={answer.intro} />
            )}
          </p>

          <p>
            <RichText text={answer.variance} />
          </p>

          <h3>{answer.heading}</h3>

          <table className="data-table">
            <thead>
              <tr>
                {answer.table.head.map((cell) => (
                  <th key={cell}>{cell}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {answer.table.rows.map((row) => (
                <tr key={row[0]}>
                  {row.map((cell) => (
                    <td key={cell}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          <pre className="code-block">
            <code>{answer.code}</code>
          </pre>

          <div className={showToolbar ? 'selection-wrap' : undefined}>
            <p>
              {answer.closing.before}
              {noteMark ? (
                <mark className="marker-text">{answer.closing.selected}</mark>
              ) : selection ? (
                <span className="selected-text">{answer.closing.selected}</span>
              ) : (
                answer.closing.selected
              )}
              {answer.closing.after}
            </p>
            {showToolbar && (
              <div className="selection-toolbar">
                <GlassButtonGroup
                  aria-label="选区操作"
                  size="sm"
                  className="bg-white/85 text-neutral-900 dark:bg-white/15 dark:text-white"
                >
                  <GlassButtonGroupItem aria-label="复制">
                    <HugeiconsIcon icon={Copy01Icon} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem aria-label="分支">
                    <HugeiconsIcon icon={GitBranchIcon} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem aria-label="笔记">
                    <HugeiconsIcon icon={NoteEditIcon} />
                  </GlassButtonGroupItem>
                  <GlassButtonGroupItem aria-label="高亮">
                    <HugeiconsIcon icon={HighlighterIcon} />
                  </GlassButtonGroupItem>
                </GlassButtonGroup>
              </div>
            )}
          </div>

          {showMeta && (
            <div className={showToolbar ? 'mt-12' : 'mt-3'}>
              <MessageMeta
                parts={[
                  currentRound.meta.preset,
                  currentRound.meta.model,
                  `用时 ${currentRound.meta.time}`,
                  currentRound.meta.tokens,
                  currentRound.meta.rate,
                  currentRound.meta.cache,
                ]}
              />
            </div>
          )}

          {showBranchEntry && (
            <BranchEntry count={currentConversation.branches} active={branchesOpen} onClick={onBranchEntry} />
          )}
        </Message>
      </div>
    </div>
  )
}

export default MainConversation
