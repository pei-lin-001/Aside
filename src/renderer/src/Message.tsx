import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { canOpenProjectFile } from '../../shared/docRef'
import { quotePath, quotePlace, quotesOf } from '../../shared/messageQuotes'
import type { MessageNode, MessageQuote, Part, ToolCall, Thread } from '../../shared/types'
import { Icon } from './icons/Icon'
import { ErrorNote } from './ErrorNote'
import { SentAttachments } from './attachmentView'
import { estimateMessageHeight } from './contentVisibility'
import { LiveMarkdown, MarkdownView } from './Markdown'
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
import { watchSelection, type PickedPassage } from './selection'
import { selectionMarkdown } from './selectionMarkdown'
import { threadLabel, threadsForkedAt } from './session'
import { useChat } from './store'

interface Props {
  node: MessageNode
  threadId: string
  streaming: boolean
  /** The margin speaks in a quieter, serif voice than the page. */
  voice: 'page' | 'margin'
  /** Last node of a settled thread, so this is the one a retry would replace. */
  tail?: boolean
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
      {open && (
        <div
          className="think-body"
          ref={body}
          onScroll={(event) => {
            const element = event.currentTarget
            stick.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 24
          }}
        >
          {reasoning}
        </div>
      )}
    </div>
  )
}

const TOOL_STATE: Record<string, string> = {
  running: '执行中',
  ok: '完成',
  error: '失败',
  denied: '已拒绝'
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
      className={`tool is-${call.status} ${call.status === 'pending' || open ? 'is-open' : ''}`}
      onClick={call.status === 'pending' ? undefined : toggle}
    >
      <div className="tool-head">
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
          <span className="tool-state">{TOOL_STATE[call.status] ?? call.status}</span>
        )}
      </div>
      {call.status === 'pending' && call.preview && (
        <pre className="tool-out" aria-label="待审批的文件改动">
          {call.preview}
        </pre>
      )}
      {call.status === 'error' && call.output && (
        <div className="tool-out tool-error">
          <ErrorNote raw={call.output} />
        </div>
      )}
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
        className="tool-run-head"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <Icon name="process" size="sm" />
        <span className="tool-run-count">
          {calls.length} 次调用{running ? ' · 执行中' : ''}
        </span>
        <span className="tool-run-summary">{runSummary(calls)}</span>
        {failed > 0 && <span className="tool-run-bad">{failed} 失败</span>}
      </button>
      {expanded && (
        <div className="tool-run-list">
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

function motionTiming(element: HTMLElement): KeyframeAnimationOptions {
  const style = getComputedStyle(element)
  const duration = parseFloat(style.getPropertyValue('--slow')) * 1000
  return {
    duration: Number.isFinite(duration) ? duration : 240,
    easing: style.getPropertyValue('--ease').trim() || 'ease-out'
  }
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
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!shown || still || motion.added === 0 || row === 0) {
      settle()
      return
    }
    const timing = motionTiming(frame)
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
  const echoed = !open && steps.length > 0 && live?.label !== '等待批准'
  return (
    <div className={`process ${open ? 'process-open' : ''}`}>
      <button type="button" className="process-toggle" aria-expanded={open} onClick={onToggle}>
        <Icon name="process" size="sm" />
        <Icon name="chevron" size="sm" className="process-chevron" />
        {live && !answering ? (
          <span className="process-live">
            <span className="process-dot" aria-hidden="true" />
            {/* The newest preview row already says what is running; the head
                then only keeps the clock and the count. */}
            <span className="process-live-label">{echoed ? '过程' : live.label}</span>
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
      {open && (
        <div className="process-body">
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
  if (!session) return null
  const forks: Thread[] = threadsForkedAt(session, nodeId)
  if (!forks.length) return null
  return (
    <div className="fork-list">
      {forks.map((thread) => (
        <button
          key={thread.id}
          type="button"
          className="fork-chip"
          onClick={() => focus(thread.id)}
        >
          <Icon name="fork" size="sm" />
          <span className="fork-chip-label">{threadLabel(session, thread)}</span>
          {thread.nodeIds.length === 0 && <span className="fork-chip-dot" />}
        </button>
      ))}
    </div>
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
        const path = quotePath(quote.doc)
        const place = quotePlace(quote.locator)
        const openable =
          quote.doc.kind === 'file' && canOpenProjectFile(session, quote.doc.projectId)
        const body = (
          <>
            <div className="quote-head">
              <span className="quote-path" title={path}>
                {path}
              </span>
              {place && <span className="quote-place">{place}</span>}
            </div>
            <div className="quote-body">
              <MarkdownView content={quote.text} scope={`${nodeId}-q${index}`} />
            </div>
          </>
        )
        if (!openable) {
          return (
            <div className="msg-quote" key={index}>
              {body}
            </div>
          )
        }
        return (
          <div
            className="msg-quote is-open"
            key={index}
            role="button"
            tabIndex={0}
            onClick={(event) => {
              // A link or a code block's copy button keeps its own action.
              if ((event.target as Element).closest('a, button')) return
              jumpToDoc(quote.doc, quote.locator)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              jumpToDoc(quote.doc, quote.locator)
            }}
          >
            {body}
          </div>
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
  voice,
  tail,
  forked
}: Props) {
  const fork = useChat((s) => s.fork)
  const retry = useChat((s) => s.retry)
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
  const foldLive = partition.liveStatus ?? (waiting ? { label: '思考中' } : null)
  const isUser = node.role === 'user'
  const quotes = isUser ? quotesOf(node) : []
  const canCopy = !streaming && Boolean(partition.answerText.trim())
  const canRetry = !streaming && !isUser && Boolean(tail) && !forked
  const canFork = !isUser && !forked
  const article = useRef<HTMLElement>(null)
  const [picked, setPicked] = useState<PickedPassage | null>(null)
  const [copied, setCopied] = useState(false)
  const [openTools, setOpenTools] = useState<string[]>([])
  const [processOpen, setProcessOpen] = useState(false)
  // A path in a tool row is the raw call's own: `args` is a line written for
  // the reader and cannot be split back into fields.
  const targets = useMemo(() => toolPaths(node), [node.wire, node.parts, node.tools])
  const copy = () => {
    void navigator.clipboard.writeText(partition.answerText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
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
      className={`msg ${isUser ? 'msg-ask' : 'msg-reply'} voice-${voice}`}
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
            {node.content.trim() ? <p className="ask-text">{node.content}</p> : null}
          </>
        ) : (
          <>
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
              />
            ))}
            {streaming && <span className="caret" aria-label="正在生成" />}
          </>
        )}
        {node.error && (
          <div className="msg-error">
            <ErrorNote
              raw={node.error}
              context={{
                ...(provider ? { provider } : {}),
                ...(node.model ? { model: node.model } : {})
              }}
            />
          </div>
        )}
        {/* One row for every action on an answer; the fork is an action like
            copy and retry, so it shares their box and still appears when an
            empty answer leaves nothing to copy. */}
        {(canCopy || canRetry || canFork) && (
          <div className="msg-acts">
            {canCopy && (
              <button
                type="button"
                className="msg-act"
                onClick={copy}
                aria-label={copied ? '已复制' : '复制'}
                data-name={copied ? '已复制' : '复制'}
              >
                <Icon name={copied ? 'check' : 'copy'} />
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
                onClick={() => fork(threadId, node.id)}
                aria-label="从这条回答开一条分支"
                data-name="开分支"
              >
                <Icon name="fork" />
              </button>
            )}
          </div>
        )}
        {forked && <ForkChips nodeId={node.id} threadId={threadId} />}
      </div>
      {picked &&
        createPortal(
          <button
            type="button"
            className="fork-pick"
            style={{ left: picked.x, top: picked.y }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const quote = selectionMarkdown(picked.range)
              setPicked(null)
              if (!quote) return
              fork(threadId, node.id, quote)
              window.getSelection()?.removeAllRanges()
            }}
          >
            <Icon name="fork" size="sm" /> 分支
          </button>,
          document.body
        )}
    </article>
  )
})
