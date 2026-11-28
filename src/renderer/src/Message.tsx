import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MessageNode, Part, Session, ToolCall } from '../../shared/types'
import { CheckIcon, CopyIcon, ForkIcon, RetryIcon } from './Icons'
import { ErrorNote } from './ErrorNote'
import { SentAttachments } from './attachmentView'
import { MarkdownView } from './Markdown'
import { partitionAnswer, TOOL_NAME, type LiveStatus, type ProcessSummary } from './answerParts'
import { selectionText } from './selection'
import { threadLabel, threadsForkedAt } from './session'
import { useChat } from './store'

interface Props {
  node: MessageNode
  session: Session
  threadId: string
  streaming: boolean
  /** The margin speaks in a quieter, serif voice than the page. */
  voice: 'page' | 'margin'
  /** Last node of a settled thread, so this is the one a retry would replace. */
  tail?: boolean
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
        <svg className="think-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M3.5 2.5 6.5 5 3.5 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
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

function ToolRow({
  call,
  open,
  toggle,
  approve
}: {
  call: ToolCall
  open: boolean
  toggle: () => void
  approve: (callId: string, allow: boolean) => void
}) {
  return (
    <div
      className={`tool is-${call.status} ${call.status === 'pending' || open ? 'is-open' : ''}`}
      onClick={call.status === 'pending' ? undefined : toggle}
    >
      <div className="tool-head">
        <span className="tool-name">{TOOL_NAME[call.name] ?? call.name}</span>
        <span className="tool-arg">{call.args}</span>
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
  approve
}: {
  calls: ToolCall[]
  open: (id: string) => boolean
  toggle: (id: string) => void
  approve: (callId: string, allow: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  if (calls.length === 1)
    return (
      <ToolRow call={calls[0]} open={open(calls[0].id)} toggle={() => toggle(calls[0].id)} approve={approve} />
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
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Everything that led to the answer, folded into one quiet row. */
function ProcessFold({
  parts,
  summary,
  live,
  open,
  onToggle,
  openTools,
  toggleTool,
  approve,
  nodeId
}: {
  parts: Part[]
  summary: ProcessSummary
  live: LiveStatus | null
  open: boolean
  onToggle: () => void
  openTools: (id: string) => boolean
  toggleTool: (id: string) => void
  approve: (callId: string, allow: boolean) => void
  nodeId: string
}) {
  const chunks = intoChunks(parts)
  const thinkingLive = live?.label === '思考中'
  return (
    <div className={`process ${open ? 'process-open' : ''}`}>
      <button type="button" className="process-toggle" aria-expanded={open} onClick={onToggle}>
        <svg
          className="process-chevron"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
        >
          <path
            d="M3.5 2.5 6.5 5 3.5 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {live ? (
          <span className="process-live">
            <span className="process-dot" aria-hidden="true" />
            <span>{live.label}</span>
            {live.target && <span className="process-target">{live.target}</span>}
          </span>
        ) : (
          <span className="process-summary">
            {`过程${summary.thinking > 0 ? ` · 思考 ${summary.thinking} 次` : ''}${
              summary.calls > 0 ? ` · 调用 ${summary.calls} 次` : ''
            }`}
            {summary.failed > 0 && (
              <span className="process-fail">{` · 失败 ${summary.failed}`}</span>
            )}
          </span>
        )}
      </button>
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
              />
            )
          )}
        </div>
      )}
    </div>
  )
}

interface Picked {
  text: string
  x: number
  y: number
}

export function Message({ node, session, threadId, streaming, voice, tail }: Props) {
  const fork = useChat((s) => s.fork)
  const focus = useChat((s) => s.focus)
  const retry = useChat((s) => s.retry)
  const approveTool = useChat((s) => s.approveTool)
  const provider = useChat((s) =>
    node.providerId ? s.settings?.providers.find((item) => item.id === node.providerId) : undefined
  )
  const forks = threadsForkedAt(session, node.id)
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
  const isUser = node.role === 'user'
  const body = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [copied, setCopied] = useState(false)
  const [openTools, setOpenTools] = useState<string[]>([])
  const [processOpen, setProcessOpen] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(partition.answerText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  // Select any passage of a reply to fork right there.
  useEffect(() => {
    if (isUser || streaming) return
    const read = () => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0)
        return setPicked(null)
      const range = selection.getRangeAt(0)
      // Every settled reply listens, so the cheap test comes first: cloning the
      // selection is only worth it for the one reply it actually sits in.
      // Figures are plain DOM in the reply now, so containment is enough.
      if (!body.current?.contains(range.commonAncestorContainer)) return setPicked(null)
      const text = selectionText(range)
      if (!text) return setPicked(null)
      const rects = range.getClientRects()
      const rect = rects[rects.length - 1] ?? range.getBoundingClientRect()
      setPicked({
        text,
        x: Math.max(16, Math.min(rect.right, window.innerWidth - 92)),
        y: Math.min(rect.bottom + 6, window.innerHeight - 44)
      })
    }
    const dismiss = () => setPicked(null)
    document.addEventListener('mouseup', read)
    document.addEventListener('keyup', read)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('mouseup', read)
      document.removeEventListener('keyup', read)
      document.removeEventListener('scroll', dismiss, true)
    }
  }, [isUser, streaming])

  return (
    <article
      className={`msg ${isUser ? 'msg-ask' : 'msg-reply'} voice-${voice}`}
      // The extent of `data-link` highlighting: twins are only twins within one message.
      data-msg=""
      // The jump rail finds a round's question by this, never by content.
      data-node-id={node.id}
    >
      <div className="msg-body" ref={body}>
        {isUser ? (
          <>
            {node.attachments?.length ? <SentAttachments refs={node.attachments} /> : null}
            {node.content.trim() ? <p className="ask-text">{node.content}</p> : null}
          </>
        ) : (
          <>
            {folded.length > 0 && (
              <ProcessFold
                parts={folded}
                summary={partition.summary}
                live={partition.liveStatus}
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
                nodeId={node.id}
              />
            )}
            {partition.pending.map((call) => (
              <ToolRow key={call.id} call={call} open={false} toggle={() => {}} approve={approveTool} />
            ))}
            {partition.answer.map((part, index) => (
              <MarkdownView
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
        {/* Nothing to copy or regenerate until the answer has finished arriving. */}
        {!streaming &&
          (partition.answerText.trim() || (!isUser && tail && forks.length === 0)) && (
            <div className="msg-acts">
              {partition.answerText.trim() && (
                <button
                  type="button"
                  className="msg-act"
                  onClick={copy}
                  title={copied ? '已复制' : '复制'}
                  aria-label={copied ? '已复制' : '复制'}
                >
                  {copied ? <CheckIcon /> : <CopyIcon />}
                </button>
              )}
              {!isUser && tail && forks.length === 0 && (
                <button
                  type="button"
                  className="msg-act"
                  onClick={() => void retry(threadId)}
                  title="重试"
                  aria-label="重试"
                >
                  <RetryIcon />
                </button>
              )}
            </div>
          )}
        {forks.length > 0 && (
          <div className="fork-list">
            {forks.map((thread) => (
              <button
                key={thread.id}
                type="button"
                className="fork-chip"
                onClick={() => focus(thread.id)}
                title="打开分支"
              >
                <ForkIcon size={13} />
                <span className="fork-chip-label">{threadLabel(session, thread)}</span>
                {thread.nodeIds.length === 0 && <span className="fork-chip-dot" />}
              </button>
            ))}
          </div>
        )}
      </div>
      {picked &&
        createPortal(
          <button
            type="button"
            className="fork-pick"
            style={{ left: picked.x, top: picked.y }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              fork(threadId, node.id, picked.text)
              setPicked(null)
              window.getSelection()?.removeAllRanges()
            }}
          >
            <ForkIcon size={12} /> 分支
          </button>,
          document.body
        )}
      {!isUser && (
        <div className="msg-gutter">
          <button
            type="button"
            className="fork-glyph"
            onClick={() => fork(threadId, node.id)}
            title="开分支"
            aria-label="从这条回答开一条分支"
          >
            <ForkIcon size={16} />
          </button>
        </div>
      )}
    </article>
  )
}
