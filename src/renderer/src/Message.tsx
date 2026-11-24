import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MessageNode, Part, Session, ToolCall } from '../../shared/types'
import { CheckIcon, CopyIcon, RetryIcon } from './Icons'
import { MarkdownView } from './Markdown'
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
      {open && <div className="think-body">{reasoning}</div>}
    </div>
  )
}

/**
 * KaTeX puts every formula in the DOM twice (MathML for readers, HTML for the
 * eye), so a raw selection reads "e iπ+1=0e iπ+1=0". Swap each rendered formula
 * for its TeX source before reading, which the quote can typeset again.
 */
function selectionText(range: Range): string {
  const frag = range.cloneContents()
  for (const node of frag.querySelectorAll('.katex')) {
    const tex = node.querySelector('annotation')?.textContent?.trim()
    node.replaceWith(tex ? `$${tex}$` : '')
  }
  return frag.textContent?.trim() ?? ''
}

/** Where the last selection inside a reply ended, so the button lands under it. */
const TOOL_NAME: Record<string, string> = {
  ls: '列目录',
  read: '读取',
  grep: '搜索',
  write: '写入',
  edit: '修改'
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
      {call.status !== 'pending' && call.output && <pre className="tool-out">{call.output}</pre>}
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
  const forks = threadsForkedAt(session, node.id)
  // Legacy nodes kept every call in one list; show them above the prose.
  const segments: Part[] = node.parts?.length
    ? node.parts
    : [
        ...(node.tools?.length ? node.tools.map((call) => ({ kind: 'tool' as const, call })) : []),
        ...(node.content ? [{ kind: 'text' as const, text: node.content }] : [])
      ]
  const isUser = node.role === 'user'
  const body = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [copied, setCopied] = useState(false)
  const [openTools, setOpenTools] = useState<string[]>([])
  const copy = () => {
    void navigator.clipboard.writeText(node.content)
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
      const text = selectionText(range)
      if (!text || !body.current?.contains(range.commonAncestorContainer)) return setPicked(null)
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
    <article className={`msg ${isUser ? 'msg-ask' : 'msg-reply'} voice-${voice}`}>
      <div className="msg-body" ref={body}>
        {/* Reasoning now travels inside `parts`; older nodes kept it in one blob. */}
        {!isUser && !node.parts?.length && node.reasoning && (
          <Thoughts reasoning={node.reasoning} live={streaming && !node.content.trim()} />
        )}
        {isUser ? (
          <p className="ask-text">{node.content}</p>
        ) : (
          <>
            {segments.map((part, index) =>
              part.kind === 'text' ? (
                <MarkdownView key={index} content={part.text} live={streaming} />
              ) : part.kind === 'reasoning' ? (
                <Thoughts
                  key={index}
                  reasoning={part.text}
                  live={streaming && index === segments.length - 1}
                />
              ) : (
                <ToolRow
                  key={part.call.id}
                  call={part.call}
                  open={openTools.includes(part.call.id)}
                  toggle={() =>
                    setOpenTools((previous) =>
                      previous.includes(part.call.id)
                        ? previous.filter((id) => id !== part.call.id)
                        : [...previous, part.call.id]
                    )
                  }
                  approve={approveTool}
                />
              )
            )}
            {streaming && <span className="caret" aria-label="正在生成" />}
          </>
        )}
        {node.error && <p className="msg-error">{node.error}</p>}
        {/* Nothing to copy or regenerate until the answer has finished arriving. */}
        {!streaming && node.content.trim() && (
          <div className="msg-acts">
            <button
              type="button"
              className="msg-act"
              onClick={copy}
              title={copied ? '已复制' : '复制'}
              aria-label={copied ? '已复制' : '复制'}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </button>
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
                <span aria-hidden="true">⑂</span>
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
            <span aria-hidden="true">⑂</span> 分支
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
            ⑂
          </button>
        </div>
      )}
    </article>
  )
}
