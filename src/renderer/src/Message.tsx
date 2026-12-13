import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { useShallow } from 'zustand/shallow'
import { canOpenProjectFile } from '../../shared/docRef'
import { quotePath, quotePlace, quotesOf } from '../../shared/messageQuotes'
import { versionPosition } from '../../shared/answerVersions'
import type { MessageNode, MessageQuote, Part, ToolCall, Thread } from '../../shared/types'
import { Icon } from './icons/Icon'
import { InlineText } from './inlineRender'
import { messagePieces } from './inlineText'
import { renderMath } from './mathRender'
import { EASE, MOTION, SPRING, linearEasing, prefersReducedMotion } from './motion.ts'
import { takeSendFlight } from './sendFlight'
import { PickChip } from './PickChip'
import { useHeld, useSwap } from './pop'
import { ErrorBlock } from './ErrorNote'
import { SentAttachments } from './attachmentView'
import { estimateMessageHeight } from './contentVisibility'
import { LiveMarkdown, MarkdownView } from './Markdown'
import { QuoteCard } from './QuoteCard'
import { Row } from './Row'
import { PresenceList } from './PresenceList'
import { SwapIcon } from './SwapIcon'
import {
  elapsedSeconds,
  liveSteps,
  partitionAnswer,
  processSeconds,
  TOOL_ICON,
  TOOL_NAME,
  type LiveStatus,
  type LiveStep,
  type ProcessSummary
} from './answerParts'
import { toolPaths, type ToolTarget } from './projectFiles'
import { useProjectPaths } from './projectPaths'
import { releasePick, watchSelection, type PickedPassage } from './selection'
import { selectionMarkdown } from './selectionMarkdown'
import { describeError } from '../../shared/errors'
import { questionBefore, threadLabel, threadsForkedAt } from './session'
import { useChat } from './store'

/** Stable empty list: a question's row is not given a new array every frame. */
const NO_FORKS: Thread[] = []

interface Props {
  node: MessageNode
  threadId: string
  streaming: boolean
  /** An automatic retry is waiting: the live label says 重试 1/2. */
  retrying?: { attempt: number; max: number }
  /** The margin speaks in a quieter, serif voice than the page. */
  voice: 'page' | 'margin'
  /** Last node of a settled thread, so this is the one a retry would replace. */
  tail?: boolean
  /** Last question of the thread, with an answer after it: the one 编辑 opens. */
  lastQuestion?: boolean
  /** That answer has a fork, so its text may not be replaced; 编辑 refuses. */
  editLocked?: boolean
  /** Last answer of the thread: the one whose actions stay in view. */
  lastReply?: boolean
  /** This thread has a request in flight; changing versions has to wait for it. */
  busy?: boolean
  /** Has a branch under it; whether there is one, not the list (ForkChips). */
  forked: boolean
}

/** The model's reasoning: open while it is still thinking, folded once it answers. */
function Thoughts({ reasoning, live }: { reasoning: string; live: boolean }) {
  const [manual, setManual] = useState<boolean | null>(null)
  const open = manual ?? live
  const chars = reasoning.trim().length
  // The thinking body scrolls inside its own 40vh cap, so it follows on its
  // own: the thread's scroller cannot reach inside it.
  const body = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    const element = body.current
    if (!element || !open || !stick.current) return
    element.scrollTop = element.scrollHeight
  }, [reasoning, open])

  return (
    <div className={`think ${open ? 'think-open' : ''}`}>
      <button
        type="button"
        className="think-toggle"
        aria-expanded={open}
        onClick={() => setManual(!open)}
      >
        <Icon name="chevron" size="sm" className="think-chevron" />
        <span>思考</span>
        <span className="think-count">{chars > 999 ? `${(chars / 1000).toFixed(1)}k` : chars} 字</span>
      </button>
      {/* Kept mounted so the fold has a height to go back to; `visibility`
          inside `disclose` keeps the closed body out of the keyboard's reach. */}
      <div className={`disclose${open ? ' is-open' : ''}`}>
        <div>
          <div
            className="think-body disclose-in"
            ref={body}
            onScroll={(event) => {
              const element = event.currentTarget
              stick.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 24
            }}
          >
            {reasoning}
          </div>
        </div>
      </div>    </div>
  )
}

const TOOL_STATE: Record<string, string> = {
  running: '执行中',
  ok: '完成',
  error: '失败',
  denied: '已拒绝'
}

/**
 * A write that ran without asking says so: 已写入, not 完成. The two different
 * situations (the reader clicked 允许, or the permission mode ran it) must not
 * look the same in the transcript.
 */
function toolState(call: ToolCall): string {
  if (call.status === 'ok' && call.preview) return '已写入'
  return TOOL_STATE[call.status] ?? call.status
}

/** One tool call, as one row in the fold. */
function ToolRow({
  call,
  open,
  toggle,
  approve,
  target
}: {
  call: ToolCall
  open: boolean
  toggle: () => void
  approve: (callId: string, allow: boolean) => void
  /** The place this call was pointed at, when the project can open it. */
  target?: ToolTarget
}) {
  const project = useProjectPaths()
  const place = project && target ? { path: target.path, open: project.open } : undefined
  return (
    <div
      // `has-body` is what tells the chevron there is something to unfold: a row
      // with no output is a single line and must not wear one.
      className={`tool is-${call.status} ${call.status === 'pending' || open ? 'is-open' : ''}${
        call.preview || call.output ? ' has-body' : ''
      }`}
      onClick={call.status === 'pending' ? undefined : toggle}
    >
      <div className="tool-head">
        <Icon name="chevron" size="sm" className="tool-chevron" />
        <Icon name={TOOL_ICON[call.name] ?? 'process'} size="sm" />
        <span className="tool-name">{TOOL_NAME[call.name] ?? call.name}</span>
        {place ? (
          // The row's own text stays the label: `grep` prints three fields, and
          // only the wire says which of them is the folder. The click opens it.
          <button
            type="button"
            className="tool-arg doc-path"
            onClick={(event) => {
              event.stopPropagation()
              place.open(place.path)
            }}
          >
            {call.args}
          </button>
        ) : (
          <span className="tool-arg">{call.args}</span>
        )}
        {call.status === 'pending' ? (
          <span className="tool-ask">
            <button
              type="button"
              className="tool-btn"
              onClick={(event) => {
                event.stopPropagation()
                approve(call.id, true)
              }}
            >
              允许
            </button>
            <button
              type="button"
              className="tool-btn tool-btn-no"
              onClick={(event) => {
                event.stopPropagation()
                approve(call.id, false)
              }}
            >
              拒绝
            </button>
          </span>
        ) : (
          <span className="tool-state">{toolState(call)}</span>
        )}
      </div>
      {call.status === 'pending' && call.preview && (
        <pre className="tool-out" aria-label="待审批的文件改动">
          {call.preview}
        </pre>
      )}
      {/* A write the mode ran still shows what it changed: the row is folded
          like any other, and opening it shows the same diff the reader would
          have approved. */}
      {call.status !== 'pending' && call.status !== 'error' && call.preview && open && (
        <div className="disclose-mount">
          <pre className="tool-out disclose-in" aria-label="文件改动">
            {call.preview}
          </pre>
        </div>
      )}
      {/* A tool's failure keeps its row; the block rises in and fades out like
          any other error. `className` is the row's own wash, not the default. */}
      <ErrorBlock
        open={call.status === 'error' && Boolean(call.output)}
        raw={call.output ?? ''}
        className="tool-out tool-error"
      />
      {call.status !== 'error' && call.status !== 'pending' && call.output && (
        <pre className="tool-out">{call.output}</pre>
      )}
    </div>
  )
}

/** A run of calls made back to back; a pending one always stands alone. */
type Chunk = { kind: 'text'; text: string } | { kind: 'reasoning'; text: string } | { kind: 'tool-run'; calls: ToolCall[] }

function intoChunks(parts: Part[]): Chunk[] {
  const out: Chunk[] = []
  for (const part of parts) {
    if (part.kind !== 'tool') {
      out.push(part)
      continue
    }
    // A pending call stands alone if it ever reaches the fold; Message usually
    // keeps it outside so its two buttons stay reachable.
    const last = out[out.length - 1]
    if (part.call.status === 'pending') out.push({ kind: 'tool-run', calls: [part.call] })
    else if (last?.kind === 'tool-run' && last.calls[0].status !== 'pending') last.calls.push(part.call)
    else out.push({ kind: 'tool-run', calls: [part.call] })
  }
  return out
}

function runSummary(calls: ToolCall[]) {
  const counts = new Map<string, number>()
  for (const call of calls) {
    const name = TOOL_NAME[call.name] ?? call.name
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].map(([name, count]) => `${name} ×${count}`).join(' · ')
}

/** Twelve chips in a column hide the answer; one line keeps it readable. */
function ToolRun({
  calls,
  open,
  toggle,
  approve,
  targets
}: {
  calls: ToolCall[]
  open: (id: string) => boolean
  toggle: (id: string) => void
  approve: (callId: string, allow: boolean) => void
  targets: Record<string, ToolTarget>
}) {
  const [expanded, setExpanded] = useState(false)
  if (calls.length === 1)
    return (
      <ToolRow
        call={calls[0]}
        open={open(calls[0].id)}
        toggle={() => toggle(calls[0].id)}
        approve={approve}
        target={targets[calls[0].id]}
      />
    )
  // One failure in sixty is not a failed round; say how many, keep the line calm.
  const failed = calls.filter((call) => call.status === 'error' || call.status === 'denied').length
  const running = calls.some((call) => call.status === 'running')
  return (
    <div className="tool-run">
      <button
        type="button"
        className={`tool-run-head${expanded ? ' is-open' : ''}`}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon name="chevron" size="sm" className="tool-run-chevron" />
        <Icon name="process" size="sm" />
        <span className="tool-run-count">
          {calls.length} 次调用{running ? ' · 执行中' : ''}
        </span>
        <span className="tool-run-summary">{runSummary(calls)}</span>
        {failed > 0 && <span className="tool-run-bad">{failed} 失败</span>}
      </button>
      {/* Mounted on demand (each row is a full ToolRow), so the fold opens by
          keyframes: there is no element to transition from. */}
      {expanded && (
        <div className="disclose-mount">
          <div className="tool-run-list disclose-in">
            {calls.map((call) => (
              <ToolRow
                key={call.id}
                call={call}
                open={open(call.id)}
                toggle={() => toggle(call.id)}
                approve={approve}
                target={targets[call.id]}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The live clock. It keeps its own interval, so a tick repaints this line and
 * nothing else in a reply that is still streaming.
 */
function Elapsed({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <span className="process-meta">{`· ${elapsedSeconds(startedAt, now)} 秒`}</span>
}

/** The rows under a closed fold as they were, plus the ones rolling off the top. */
interface StepMotion {
  newest: number
  leaving: LiveStep[]
  added: number
  seq: number
}

function translateY(element: HTMLElement): number {
  const { transform } = getComputedStyle(element)
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42
}

/**
 * The row slide under the fold runs on the layout spring's clock. WAAPI takes
 * the same `linear()` curve the stylesheet uses, generated from the same
 * numbers, so the ticker and the grid row settle together.
 */
const MOTION_TIMING: KeyframeAnimationOptions = {
  duration: MOTION.layout * 1000,
  easing: linearEasing(SPRING.layout.visualDuration, SPRING.layout.bounce)
}

/**
 * The last few steps under a closed fold, newest at the bottom. It stays mounted
 * while the fold is open or the message settles so its height can close; the
 * grid row is what transitions, not the rows.
 *
 * A new step rolls in like a ticker: the track sits bottom-aligned in a window
 * as tall as the visible rows, the rows that fell off stay rendered above the
 * window for one slide, and the track slides from where the old rows were up to
 * rest. A slide cut short by the next step starts from wherever it had got to.
 */
function LivePreview({ steps, shown }: { steps: LiveStep[]; shown: boolean }) {
  const windowRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const previous = useRef<LiveStep[]>(steps)
  const newest = steps.at(-1)?.id ?? -1
  const [motion, setMotion] = useState<StepMotion>(() => ({
    newest,
    leaving: [],
    added: 0,
    seq: 0
  }))

  // Derived during render, so a row rolling off keeps its node (and fades out)
  // instead of being dropped and remounted a commit later.
  if (newest !== motion.newest) {
    const forward = newest > motion.newest
    const oldest = steps[0]?.id ?? Number.POSITIVE_INFINITY
    setMotion({
      newest,
      leaving: forward
        ? [...motion.leaving, ...previous.current].filter((step) => step.id < oldest)
        : [],
      added: forward ? steps.filter((step) => step.id > motion.newest).length : 0,
      seq: motion.seq + 1
    })
  }

  useLayoutEffect(() => {
    previous.current = steps
  })

  useLayoutEffect(() => {
    const track = trackRef.current
    const frame = windowRef.current
    if (motion.seq === 0 || !track || !frame) return
    const offset = translateY(track)
    const fromHeight = frame.getBoundingClientRect().height
    for (const animation of [...track.getAnimations(), ...frame.getAnimations()]) animation.cancel()
    const seq = motion.seq
    const settle = (): void =>
      setMotion((current) =>
        current.seq === seq && current.leaving.length ? { ...current, leaving: [] } : current
      )
    const row = (track.lastElementChild as HTMLElement | null)?.offsetHeight ?? 0
    const still = prefersReducedMotion()
    if (!shown || still || motion.added === 0 || row === 0) {
      settle()
      return
    }
    const timing = MOTION_TIMING
    const slide = track.animate(
      [
        { transform: `translateY(${offset + motion.added * row}px)` },
        { transform: 'translateY(0)' }
      ],
      timing
    )
    const toHeight = steps.length * row
    if (Math.abs(fromHeight - toHeight) > 0.5) {
      frame.animate([{ height: `${fromHeight}px` }, { height: `${toHeight}px` }], timing)
    }
    slide.onfinish = settle
  }, [motion.seq])

  return (
    <div className={`process-steps ${shown ? 'process-steps-open' : ''}`} aria-hidden={!shown}>
      <div className="process-steps-inner">
        <div
          className="process-steps-window"
          ref={windowRef}
          style={{ '--rows': steps.length } as React.CSSProperties}
        >
          <div className="process-steps-track" ref={trackRef}>
            {/* One list, so a row moving from the visible set to the leaving
                set keeps its node and fades instead of being remounted. */}
            {[...motion.leaving, ...steps].map((step, index) => (
              <StepRow step={step} leaving={index < motion.leaving.length} key={step.id} />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function StepRow({ step, leaving = false }: { step: LiveStep; leaving?: boolean }) {
  return (
    <div className={`process-step is-${step.state}${leaving ? ' is-leaving' : ''}`}>
      <span className="process-step-mark">
        {step.kind === 'tool' && step.icon ? <Icon name={step.icon} size="sm" /> : null}
      </span>
      <span className="process-step-text">{step.text}</span>
      {step.kind === 'tool' && step.state === 'running' && (
        <span className="process-dot process-step-dot" aria-hidden="true" />
      )}
      {step.kind === 'tool' && step.state === 'done' && step.detail && (
        <span className="process-step-detail">
          <Icon name="check" size="sm" />
          <span>{step.detail}</span>
        </span>
      )}
      {step.kind === 'tool' && step.state === 'failed' && (
        <span className="process-step-detail">失败</span>
      )}
    </div>
  )
}

/**
 * What the reader typed, with its formulas typeset.
 *
 * A question is not markdown: `*`, `_`, `#` and single newlines are the
 * reader's own characters, and rendering the paragraph as markdown would eat
 * them. Only formulas come out of the text — `$…$` in a sentence, `$$…$$` or
 * `\[…\]` on lines of their own — and every other character is drawn exactly
 * as it was typed, in the same `pre-wrap` paragraph.
 */
const UserText = memo(function UserText({ content }: { content: string }) {
  const pieces = useMemo(() => messagePieces(content), [content])
  // One kind of child throughout: a piece is either text or a formula box, and
  // a block formula takes a line of its own.
  return (
    <p className="ask-text" data-findable="">
      {pieces.map((piece, index) =>
        piece.kind === 'text' ? (
          <span key={index}>{piece.text}</span>
        ) : piece.display ? (
          <span
            key={index}
            className="ask-math ask-math-display"
            dangerouslySetInnerHTML={{ __html: renderMath(piece.tex, true) }}
          />
        ) : (
          <span
            key={index}
            className="ask-math"
            dangerouslySetInnerHTML={{ __html: renderMath(piece.tex, false) }}
          />
        )
      )}
    </p>
  )
})

/**
 * Editing the last question in place of its bubble. Enter sends, Shift+Enter
 * keeps a line, Esc gives the old text back; an IME's confirming Enter is not a
 * send. The box is as tall as what is in it, up to the CSS cap.
 */
function QuestionEditor({
  initial,
  pending,
  onCancel,
  onSend
}: {
  initial: string
  /** A send is on its way through the gate; a second one would race it. */
  pending: boolean
  onCancel: () => void
  onSend: (text: string) => void
}) {
  const [text, setText] = useState(initial)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [text])
  useEffect(() => {
    const element = box.current
    if (!element) return
    element.focus()
    element.setSelectionRange(element.value.length, element.value.length)
  }, [])
  const empty = !text.trim()
  const send = () => {
    if (empty || pending) return
    onSend(text)
  }
  return (
    <div className="ask-edit">
      <textarea
        ref={box}
        className="ask-edit-input"
        value={text}
        rows={1}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
            return
          }
          if (event.key !== 'Enter' || event.shiftKey) return
          // While an IME composes, Enter belongs to the candidate list.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          send()
        }}
      />
      <div className="ask-edit-acts">
        <button type="button" className="btn btn-quiet ask-edit-cancel" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-primary ask-edit-send"
          onClick={send}
          disabled={empty || pending}
        >
          发送
        </button>
      </div>
    </div>
  )
}

/**
 * The running word, crossing over to the next one in place (重试 1/2 → 思考中)
 * instead of blinking between two frames. Both spans keep the slot occupied
 * for one quick beat, so the row never goes empty or jumps.
 */
function LiveLabel({ label }: { label: string }) {
  const { now, before } = useSwap(label, MOTION.quick * 1000)
  return (
    <span className="process-live-label swap-text">
      {before !== null && (
        <span className="swap-text-out" aria-hidden="true">
          {before}
        </span>
      )}
      <span key={now} className="swap-text-in">
        {now}
      </span>
    </span>
  )
}

/** Everything that led to the answer, folded into one quiet row. */
function ProcessFold({
  parts,
  summary,
  live,
  startedAt,
  processMs,
  open,
  onToggle,
  openTools,
  toggleTool,
  approve,
  targets,
  nodeId
}: {
  parts: Part[]
  summary: ProcessSummary
  live: LiveStatus | null
  startedAt: number
  processMs?: number
  open: boolean
  onToggle: () => void
  openTools: (id: string) => boolean
  toggleTool: (id: string) => void
  approve: (callId: string, allow: boolean) => void
  /** Each row's path in the project, from the raw calls this answer made. */
  targets: Record<string, ToolTarget>
  nodeId: string
}) {
  const chunks = intoChunks(parts)
  const thinkingLive = live?.label === '思考中'
  // Once the answer starts it is no longer process: the header becomes the
  // summary, whose 用时 is the clock the reader was just watching.
  const answering = live?.label === '回答中'
  const elapsed = processSeconds(processMs)
  const steps = liveSteps(parts)
  const echoed = !open && steps.length > 0 && live?.label !== '等待批准' && !live?.retry
  return (
    <div className={`process ${open ? 'process-open' : ''}`}>
      <button type="button" className="process-toggle" aria-expanded={open} onClick={onToggle}>
        <Icon name="process" size="sm" />
        {/* A retry is a state line, not a fold: no chevron and no pulse dot in
            front of it, or the row reads as a string of punctuation before the
            reason does. The row still opens. */}
        {!live?.retry && <Icon name="chevron" size="sm" className="process-chevron" />}
        {live && !answering ? (
          <span className="process-live">
            {!live.retry && <span className="process-dot" aria-hidden="true" />}
            {/* The newest preview row already says what is running; the head
                then only keeps the clock and the count. */}
            {/* A retry row appears once with its reason; it does not cross-fade
                from the label before it, which would put two sentences in the
                same box for a fifth of a second. */}
            {live.retry ? (
              <span className="process-live-label">{live.label}</span>
            ) : (
              <LiveLabel label={echoed ? '过程' : live.label} />
            )}
            {!echoed && live.target && <span className="process-target">{live.target}</span>}
            <Elapsed startedAt={startedAt} />
            {summary.calls > 0 && (
              <span className="process-meta">{`· 调用 ${summary.calls} 次`}</span>
            )}
          </span>
        ) : (
          <span className="process-summary">
            {`过程${summary.thinking > 0 ? ` · 思考 ${summary.thinking} 次` : ''}${
              summary.calls > 0 ? ` · 调用 ${summary.calls} 次` : ''
            }`}
            {summary.failed > 0 && (
              <span className="process-fail">{` · 失败 ${summary.failed}`}</span>
            )}
            {elapsed !== undefined && ` · 用时 ${elapsed} 秒`}
          </span>
        )}
      </button>
      <LivePreview steps={steps} shown={Boolean(live) && !answering && !open} />
      {/* The body mounts on demand: an open fold renders markdown, highlights
          code and draws figures, which is not worth paying for a closed one.
          `disclose-mount` opens the row by keyframes so the height still grows
          instead of jumping. */}
      {open && (
        <div className="disclose-mount">
          <div className="process-body disclose-in">
            {chunks.map((part, index) =>
              part.kind === 'text' ? (
                <div className="process-text" key={index}>
                  <MarkdownView content={part.text} scope={`${nodeId}-process-${index}`} />
                </div>
              ) : part.kind === 'reasoning' ? (
                <Thoughts
                  key={index}
                  reasoning={part.text}
                  live={thinkingLive && index === chunks.length - 1}
                />
              ) : (
                <ToolRun
                  key={part.calls[0].id}
                  calls={part.calls}
                  open={openTools}
                  toggle={toggleTool}
                  approve={approve}
                  targets={targets}
                />
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The forks of one answer, with their labels. It subscribes on its own because
 * a label is read from the session's nodes: this row then re-renders on a delta,
 * instead of the reply it hangs under.
 */
const ForkChips = memo(function ForkChips({
  nodeId,
  threadId
}: {
  nodeId: string
  threadId: string
}) {
  const session = useChat((s) => s.session)
  const focus = useChat((s) => s.focus)
  const forks: Thread[] = session ? threadsForkedAt(session, nodeId) : NO_FORKS
  // A chip added is a chip the reader can see arrive; one removed gives its
  // width back to the row. The list itself closes when the last one goes.
  return (
    <AnimatePresence initial={false}>
      {forks.length > 0 && (
        <Row key="forks" className="fork-list">
          <PresenceList>
            {forks.map((thread) => (
              <Row key={thread.id} className="fork-slot" axis="x">
                <button type="button" className="fork-chip" onClick={() => focus(thread.id)}>
                  <Icon name="fork" size="sm" />
                  <span className="fork-chip-label">
                    <InlineText text={threadLabel(session!, thread)} max={28} />
                  </span>
                  {thread.nodeIds.length === 0 && <span className="fork-chip-dot" />}
                </button>
              </Row>
            ))}
          </PresenceList>
        </Row>
      )}
    </AnimatePresence>
  )
})

/**
 * The file passages the reader quoted into this question, above their words.
 * Each one is a door back to the file — but only when this conversation may
 * open that project's files; otherwise it is a quote and nothing more.
 */
const SentQuotes = memo(function SentQuotes({
  quotes,
  nodeId
}: {
  quotes: MessageQuote[]
  nodeId: string
}) {
  const projectId = useChat((s) => s.session?.projectId)
  const sessionDoc = useChat((s) => s.session?.doc)
  const jumpToDoc = useChat((s) => s.jumpToDoc)
  const session = { projectId, ...(sessionDoc ? { doc: sessionDoc } : {}) }
  return (
    <div className="msg-quotes">
      {quotes.map((quote, index) => {
        // A file opens inside the conversation's project; a manuscript is
        // opened by its own folder, so it needs no project check — and the
        // click is the reader's way back from a quoted passage to the page.
        const openable =
          quote.doc.kind === 'manuscript'
            ? true
            : quote.doc.kind === 'file' && canOpenProjectFile(session, quote.doc.projectId)
        return (
          <QuoteCard
            key={index}
            text={quote.text}
            path={quotePath(quote.doc)}
            place={quotePlace(quote.locator)}
            scope={`${nodeId}-q${index}`}
            voice="message"
            onJump={openable ? () => jumpToDoc(quote.doc, quote.locator) : undefined}
          />
        )
      })}
    </div>
  )
})

/**
 * Memoised on props: a settled reply's node, thread, voice and flags only change
 * when that reply does, so a delta in another node (or the session object being
 * replaced every frame) no longer re-runs its partition and subtree.
 */
export const Message = memo(function Message({
  node,
  threadId,
  streaming,
  retrying,
  voice,
  tail,
  lastQuestion,
  lastReply,
  editLocked,
  busy,
  forked
}: Props) {
  const fork = useChat((s) => s.fork)
  const retry = useChat((s) => s.retry)
  const continueAnswer = useChat((s) => s.continueAnswer)
  const editQuestion = useChat((s) => s.editQuestion)
  const switchVersion = useChat((s) => s.switchVersion)
  const notify = useChat((s) => s.notify)
  const approveTool = useChat((s) => s.approveTool)
  const provider = useChat((s) =>
    node.providerId ? s.settings?.providers.find((item) => item.id === node.providerId) : undefined
  )
  // Legacy nodes kept reasoning and calls outside `parts`; fold them in the
  // same order instead of showing a second transcript.
  const segments: Part[] = node.parts?.length
    ? node.parts
    : [
        ...(node.reasoning ? [{ kind: 'reasoning' as const, text: node.reasoning }] : []),
        ...(node.tools?.length ? node.tools.map((call) => ({ kind: 'tool' as const, call })) : []),
        ...(node.content ? [{ kind: 'text' as const, text: node.content }] : [])
      ]
  const partition = partitionAnswer(segments, streaming)
  // An approval keeps its own row outside the fold: opening a long transcript
  // just to answer one write would be louder than the decision itself.
  const folded = partition.process.filter(
    (part) => !(part.kind === 'tool' && part.call.status === 'pending')
  )
  // A provider that hides its reasoning still makes the reader wait; the
  // header is the whole progress report until the first step arrives.
  const waiting =
    streaming && !partition.liveStatus && !partition.answer.length && folded.length === 0
  // A retry says why before it says what: the failure's own short line, then the
  // attempt, then the clock the row already carries (see `describeError`).
  const retryReason = retrying && streaming ? describeError(node.error ?? '').text : ''
  const foldLive =
    retrying && streaming
      ? {
          label: `${retryReason ? `${retryReason} · ` : ''}重试 ${retrying.attempt}/${retrying.max}`,
          retry: true
        }
      : (partition.liveStatus ?? (waiting ? { label: '思考中' } : null))
  const isUser = node.role === 'user'
  const quotes = isUser ? quotesOf(node) : []
  const canCopy = !streaming && Boolean(partition.answerText.trim())
  const canRetry = !streaming && !isUser && Boolean(tail) && !forked
  // A stop, by the button or by a crash, is a fact about the answer itself and
  // outlives the run that stopped it.
  const stopped = !isUser && node.stopped === true
  // A stopped answer can be carried on: the same node, the same round, one more
  // request from where the words end. Only the thread's last answer, and only
  // while nothing runs.
  const canContinue =
    stopped && !streaming && !busy && Boolean(tail) && Boolean(partition.answerText.trim())
  // An answer that failed has nothing to branch from; its anchor would be an
  // empty box the branch inherits.
  const canFork = !isUser && !streaming && !node.error
  // A whole answer is worth keeping the moment it has words; a selection of it
  // has its own chip, on the passage itself.
  const canKeep = !isUser && !streaming && Boolean(partition.answerText.trim())
  // This answer's branches, oldest first: what the fork action goes back to.
  const forks = useChat(
    useShallow((s) => (s.session && !isUser ? threadsForkedAt(s.session, node.id) : NO_FORKS))
  )
  const focus = useChat((s) => s.focus)
  const recentFork = useChat((s) => s.recentFork)
  const keepInNote = useChat((s) => s.keepInNote)
  // The question this answer answered: the label a note keeps for the link.
  const question = useChat((s) => (s.session ? questionBefore(s.session, node.id) : ''))
  const article = useRef<HTMLElement>(null)

  // The first question of an empty conversation is set down, not just printed:
  // the composer left a record of where its words stood, and this message is
  // the one that claims it. Every other message — and every question after the
  // first — finds nothing to claim, which is what keeps the move a one-off.
  useLayoutEffect(() => {
    if (!isUser) return
    const record = takeSendFlight(threadId)
    const bubble = article.current?.querySelector<HTMLElement>('.ask-text')
    if (!record || !bubble) return
    const last = bubble.getBoundingClientRect()
    const calm = prefersReducedMotion()
    const frames: Keyframe[] = calm
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          {
            transform: `translate(${record.rect.left - last.left}px, ${record.rect.top - last.top}px)`,
            // The bubble itself is what travels: its tint arrives with it, so
            // a bare question is not a coloured block sliding across the page.
            backgroundColor: 'rgba(0, 0, 0, 0)'
          },
          { transform: 'none', backgroundColor: getComputedStyle(bubble).backgroundColor }
        ]
    const flight = bubble.animate(frames, {
      duration: calm ? MOTION.content * 1000 : 320,
      easing: calm
        ? EASE.out
        : linearEasing(SPRING.layout.visualDuration, SPRING.layout.bounce)
    })
    // On its way the bubble crosses the thread: it must not be the thing a
    // press or a drag lands on while it is there, or a reader aiming at the
    // page under it would start selecting the question.
    bubble.style.pointerEvents = 'none'
    const release = () => {
      bubble.style.pointerEvents = ''
    }
    // A cancelled flight (the message went away) also gives the pointer back.
    void flight.finished.then(release, release)
    // The record is a one-shot; nothing keeps it alive after this message.
  }, [])
  const [picked, setPicked] = useState<PickedPassage | null>(null)
  // The row leaves through its exit, so the place it was shown at is held for
  // one departure after the selection that put it there is gone.
  const pickedAt = useHeld(picked, MOTION.popOut * 1000)
  const [copied, setCopied] = useState(false)
  // The copy state is a timer, not a one-shot: pressing copy again while the
  // check is showing restarts the same state instead of letting the first timer
  // pull it back halfway. The timer dies with the message.
  const copyTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])
  const [openTools, setOpenTools] = useState<string[]>([])
  const [processOpen, setProcessOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editPending, setEditPending] = useState(false)
  // A path in a tool row is the raw call's own: `args` is a line written for
  // the reader and cannot be split back into fields.
  const targets = useMemo(() => toolPaths(node), [node.wire, node.parts, node.tools])
  const copy = () => {
    void navigator.clipboard.writeText(partition.answerText)
    setCopied(true)
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopied(false), 1400)
  }
  // 编辑 belongs to the thread's last question, and only while nothing runs.
  const canEdit = !streaming && !busy && isUser && Boolean(lastQuestion)
  // The version pager: hidden under a fork (its anchor points into the active
  // text) and shown disabled while this thread generates.
  const position = isUser ? null : versionPosition(node)
  const canSwitch = Boolean(position) && forks.length === 0
  const switchBlocked = Boolean(streaming || busy)
  // A version switch replaces the words under the reader; a short crossfade
  // says the page changed rather than the text being rewritten in place. The
  // counter remounts the content so the CSS keyframes replay on every switch.
  const shown = isUser ? node.content : String(node.activeVersion ?? 0)
  const [previousShown, setPreviousShown] = useState(shown)
  const [swaps, setSwaps] = useState(0)
  if (shown !== previousShown) {
    setPreviousShown(shown)
    setSwaps(swaps + 1)
  }
  useEffect(() => {
    if (!lastQuestion) setEditing(false)
  }, [lastQuestion])
  const sendEdit = (text: string) => {
    setEditPending(true)
    void editQuestion(threadId, text).then((ok) => {
      setEditPending(false)
      if (ok) setEditing(false)
    })
  }

  // Select any passage of a reply to fork right there. The document listeners
  // are shared by every reply (selection.ts) and only live while this one is
  // settled: one set, not three per message.
  useEffect(() => {
    if (isUser || streaming || !article.current) return
    return watchSelection(article.current, setPicked)
  }, [isUser, streaming])

  return (
    <article
      ref={article}
      className={`msg ${isUser ? 'msg-ask' : 'msg-reply'} voice-${voice}${
        lastReply && !isUser ? ' msg-tail' : ''
      }${editing ? ' msg-editing' : ''}`}
      // The extent of `data-link` highlighting: twins are only twins within one message.
      data-msg=""
      // The jump rail finds a round's question by this, never by content.
      data-node-id={node.id}
      // A message that is still arriving is on screen and growing: it is never
      // the one content-visibility may skip (see `.thread-long` in styles.css).
      data-live={streaming ? '' : undefined}
      // What the pane assumes this message is tall until it has laid it out once.
      // The streaming message keeps measuring itself, so it gets none.
      style={streaming ? undefined : { containIntrinsicSize: `auto ${estimateMessageHeight(node)}px` }}
    >
      <div className="msg-body">
        {isUser ? (
          <>
            {quotes.length > 0 && <SentQuotes quotes={quotes} nodeId={node.id} />}
            {node.attachments?.length ? <SentAttachments refs={node.attachments} /> : null}
            {editing ? (
              <QuestionEditor
                initial={node.content}
                pending={editPending}
                onCancel={() => setEditing(false)}
                onSend={sendEdit}
              />
            ) : node.content.trim() ? (
              <div key={swaps} className={swaps ? 'version-swap' : undefined}>
                <UserText content={node.content} />
              </div>
            ) : null}
          </>
        ) : (
          <div key={swaps} className={swaps ? 'version-swap' : undefined}>
            {(folded.length > 0 || waiting) && (
              <ProcessFold
                parts={folded}
                summary={partition.summary}
                live={foldLive}
                startedAt={node.createdAt}
                processMs={node.processMs}
                open={processOpen}
                onToggle={() => setProcessOpen((value) => !value)}
                openTools={(id) => openTools.includes(id)}
                toggleTool={(id) =>
                  setOpenTools((previous) =>
                    previous.includes(id)
                      ? previous.filter((item) => item !== id)
                      : [...previous, id]
                  )
                }
                approve={approveTool}
                targets={targets}
                nodeId={node.id}
              />
            )}
            {partition.pending.map((call) => (
              <ToolRow
                key={call.id}
                call={call}
                open={false}
                toggle={() => {}}
                approve={approveTool}
                target={targets[call.id]}
              />
            ))}
            {partition.answer.map((part, index) => (
              <LiveMarkdown
                key={index}
                content={part.text}
                live={streaming}
                // A reply can hold several answer blocks; the index keeps their
                // figures from sharing an id.
                scope={`${node.id}-answer-${index}`}
                // The caret ends the answer's text, so it is appended inside the
                // last prose block rather than left as a sibling of it.
                tail={
                  streaming && index === partition.answer.length - 1 ? (
                    <span className="caret" aria-label="正在生成" />
                  ) : undefined
                }
              />
            ))}
            {streaming && !partition.answer.length && (
              <span className="caret" aria-label="正在生成" />
            )}
          </div>
        )}
        <ErrorBlock
          open={Boolean(node.error)}
          raw={node.error ?? ''}
          className="msg-error"
          context={{
            ...(provider ? { provider } : {}),
            ...(node.model ? { model: node.model } : {})
          }}
        />
        {/* One row for every action on an answer; the fork is an action like
            copy and retry, so it shares their box and still appears when an
            empty answer leaves nothing to copy. */}
        {(canCopy || canRetry || canFork || canKeep || stopped || canSwitch || canEdit) &&
          !editing && (
          <div className="msg-acts">
            {canEdit && (
              <button
                type="button"
                className="msg-act"
                onClick={() => {
                  // A fork's anchor points into this answer's text, so the
                  // question may not be replaced underneath it.
                  if (editLocked) {
                    notify('这条回答已有分支，不能修改问题', { kind: 'error' })
                    return
                  }
                  setEditing(true)
                }}
                aria-label="编辑"
                data-name="编辑"
              >
                <Icon name="edit" />
              </button>
            )}
            {canSwitch && position && (
              <div className="version-switch" role="group" aria-label="回答版本">
                <button
                  type="button"
                  className="msg-act version-step"
                  onClick={() => void switchVersion(threadId, node.id, position.index - 2)}
                  disabled={switchBlocked || position.index <= 1}
                  aria-label="上一版"
                >
                  <Icon name="chevron-left" size="sm" />
                </button>
                <span className="version-count">{`${position.index}/${position.total}`}</span>
                <button
                  type="button"
                  className="msg-act version-step"
                  onClick={() => void switchVersion(threadId, node.id, position.index)}
                  disabled={switchBlocked || position.index >= position.total}
                  aria-label="下一版"
                >
                  <Icon name="chevron-right" size="sm" />
                </button>
              </div>
            )}
            {stopped && <span className="msg-stopped">已停止</span>}
            {canContinue && (
              <button
                type="button"
                className="msg-act"
                onClick={() => void continueAnswer(threadId)}
                aria-label="继续"
                data-name="继续"
              >
                <Icon name="send" size="sm" />
              </button>
            )}
            {canCopy && (
              <button
                type="button"
                className="msg-act"
                onClick={copy}
                aria-label={copied ? '已复制' : '复制'}
                data-name={copied ? '已复制' : '复制'}
              >
                <SwapIcon from="copy" to="check" swapped={copied} />
              </button>
            )}
            {canKeep && (
              <button
                type="button"
                className="msg-act"
                onClick={() => void keepInNote({ nodeId: node.id, question })}
                aria-label="存入笔记"
                data-name="存入笔记"
              >
                <Icon name="note" />
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                className="msg-act"
                onClick={() => void retry(threadId)}
                aria-label="重试"
                data-name="重试"
              >
                <Icon name="retry" />
              </button>
            )}
            {canFork && (
              <button
                type="button"
                className="msg-act fork-glyph"
                data-forked={forks.length > 0 ? 'true' : undefined}
                onClick={() => {
                  // A branch under this answer is a door back to it, not a
                  // reason to open a second, empty one. With several, the one
                  // the reader was in last is the one they meant; the chips
                  // below list the others.
                  const back = recentFork(threadId, node.id) ?? forks[0]?.id
                  if (back) focus(back)
                  else fork(threadId, node.id)
                }}
                aria-label={forks.length ? '回到这条回答的分支' : '从这条回答开一条分支'}
                data-name={forks.length ? '回到分支' : '开分支'}
              >
                <Icon name="fork" />
              </button>
            )}
          </div>
        )}
        {forked && <ForkChips nodeId={node.id} threadId={threadId} />}
      </div>
      {pickedAt &&
        createPortal(
          // Two actions on one passage, side by side: ask beside it, or keep it.
          // 分支 stays the one solid vermilion mark; 存入笔记 is a paper chip, so
          // the two never read as one button. `pickedAt` outlives `picked` by one
          // exit, so the row leaves where the reader saw it.
          <PickChip open={Boolean(picked)} at={pickedAt}>
            <div className="pick-acts">
              <button
                type="button"
                className="fork-pick"
                // The press must not touch the selection the chip is about to read.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const quote = picked && selectionMarkdown(picked.range)
                  // The reader acted on the selection, so the chip and the claim on
                  // it go together: no press after this may bring it back.
                  releasePick()
                  setPicked(null)
                  if (!quote) return
                  fork(threadId, node.id, quote)
                  window.getSelection()?.removeAllRanges()
                }}
              >
                <Icon name="fork" size="sm" /> 分支
              </button>
              <button
                type="button"
                className="note-pick"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  const markdown = picked && selectionMarkdown(picked.range)
                  releasePick()
                  setPicked(null)
                  if (!markdown) return
                  void keepInNote({ nodeId: node.id, question, markdown })
                  window.getSelection()?.removeAllRanges()
                }}
              >
                <Icon name="note" size="sm" /> 存入笔记
              </button>
            </div>
          </PickChip>,
          document.body
        )}
    </article>
  )
})
