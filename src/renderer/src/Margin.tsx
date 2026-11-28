import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/shallow'
import type { MessageNode, Thread } from '../../shared/types'
import { Conversation } from './Conversation'
import { Icon } from './icons/Icon'
import { MarkdownView } from './Markdown'
import { inheritedNodes, threadChain, threadLabel, threadOutline } from './session'
import { useChat } from './store'

const MIN = 330
const MAX = 800

/** Stable empties, so a closed margin never hands React a new array. */
const NO_THREADS: Thread[] = []
const NO_LABELS: string[] = []
const NO_NODES: MessageNode[] = []

/** Inherited text is shown as prose, so strip markup that would read as noise. */
function excerpt(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    // Models often write \[...\] and \(...\) instead of $...$.
    .replace(/\\\[[\s\S]*?\\\]/g, ' [公式] ')
    .replace(/\\\(([^\n]+?)\\\)/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .slice(0, 220)
}

export function Margin() {
  const focusId = useChat((s) => s.focusThreadId)
  const focus = useChat((s) => s.focus)
  // The aside is chrome around a live pane, so it selects what it shows instead
  // of the session: a streamed delta makes a new session object every frame.
  // Threads are replaced only when one is added or edited, and the chain, the
  // labels and the inherited prefix all compare shallowly.
  const chain = useChat(
    useShallow((s) => (s.session ? threadChain(s.session, focusId ?? '') : NO_THREADS))
  )
  const labels = useChat(
    useShallow((s) =>
      s.session
        ? threadChain(s.session, focusId ?? '').map((thread) => threadLabel(s.session!, thread))
        : NO_LABELS
    )
  )
  const quote = useChat((s) => (focusId ? s.session?.threads[focusId]?.quote : undefined))
  const branches = useChat((s) => (s.session ? Object.keys(s.session.threads).length - 1 : 0))
  const known = useChat((s) => Boolean(focusId && s.session?.threads[focusId]))
  // Inherited nodes are immutable, so the same prefix keeps the same array and
  // the list built from it is not rebuilt for a delta in a node outside it.
  const inherited = useChat(
    useShallow((s) => (s.session && focusId ? inheritedNodes(s.session, focusId) : NO_NODES))
  )
  // A width remembered from a wider window must not squeeze the main column.
  const clampWidth = (value: number) =>
    Math.min(Math.max(value, MIN), Math.min(MAX, Math.max(MIN, window.innerWidth - 480)))
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem('marginWidth'))
    return clampWidth(Number.isFinite(stored) && stored > 0 ? stored : 430)
  })
  const [openInherited, setOpenInherited] = useState(false)
  const [treeOpen, setTreeOpen] = useState(false)
  const dragging = useRef(false)
  const closeTree = useCallback(() => setTreeOpen(false), [])

  useEffect(() => {
    setOpenInherited(false)
    setTreeOpen(false)
  }, [focusId])

  // Reading 220 characters of 300 nodes is not free; it is only paid while the
  // list is open, and only when the inherited prefix itself changed.
  const inheritedRows = useMemo(
    () =>
      openInherited
        ? inherited.map((node) => (
            <li key={node.id} className="inherit-item">
              <span className="inherit-role">{node.role === 'user' ? '我' : 'AI'}</span>
              <p>{excerpt(node.content) || (node.attachments?.length ? '附件' : '')}</p>
            </li>
          ))
        : null,
    [openInherited, inherited]
  )

  if (!focusId || !known) return null

  return (
    <aside className="margin" style={{ width }}>
      <div
        className="margin-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整分支面板宽度"
        onPointerDown={(event) => {
          dragging.current = true
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          if (!dragging.current) return
          setWidth(clampWidth(window.innerWidth - event.clientX))
        }}
        onPointerUp={(event) => {
          dragging.current = false
          // Persist once, not on every pointermove.
          localStorage.setItem('marginWidth', String(width))
          event.currentTarget.releasePointerCapture(event.pointerId)
        }}
      />

      {treeOpen && <ThreadTree focusId={focusId} onFocus={focus} onClose={closeTree} />}

      <Conversation
        threadId={focusId}
        voice="margin"
        placeholder="追问…"
        head={
          <header className="margin-head">
            <nav className="crumbs" aria-label="分支层级">
              {chain.map((link, index) =>
                index === chain.length - 1 ? (
                  <span
                    key={link.id}
                    className="crumb crumb-here"
                    aria-current="true"
                    title={index === 0 ? '主对话' : labels[index]}
                  >
                    {index === 0 ? '主对话' : labels[index]}
                  </span>
                ) : (
                  <span key={link.id} className="crumb-wrap">
                    <button
                      type="button"
                      className="crumb"
                      onClick={() => focus(index === 0 ? null : link.id)}
                      title={index === 0 ? '主对话' : labels[index]}
                    >
                      {index === 0 ? '主对话' : labels[index]}
                    </button>
                    <span className="crumb-sep" aria-hidden="true">
                      ›
                    </span>
                  </span>
                )
              )}
            </nav>
            <button
              type="button"
              className={`tree-btn ${treeOpen ? 'is-open' : ''}`}
              aria-expanded={treeOpen}
              aria-haspopup="menu"
              aria-label="全部分支"
              data-name="分支"
              onClick={() => setTreeOpen((open) => !open)}
            >
              <Icon name="branch-tree" size="sm" />
              <span className="tree-count">{branches}</span>
            </button>
            <button
              type="button"
              className="close"
              onClick={() => focus(null)}
              aria-label="关闭分支面板"
              data-name="关闭分支"
            >
              <Icon name="close" />
            </button>
          </header>
        }
        prefix={
          <>
            {quote && (
              <div className="branch-quote">
                <MarkdownView content={quote} scope={`quote-${focusId}`} />
              </div>
            )}
            {inherited.length > 0 && (
              <section className={`inherit ${openInherited ? 'inherit-open' : ''}`}>
                <button
                  type="button"
                  className="inherit-bar"
                  onClick={() => setOpenInherited((open) => !open)}
                  aria-expanded={openInherited}
                >
                  <Icon name="inherit" size="sm" />
                  <span>继承 {inherited.length} 条</span>
                  <span className="inherit-toggle">{openInherited ? '收起' : '展开'}</span>
                </button>
                {openInherited && <ol className="inherit-list">{inheritedRows}</ol>}
              </section>
            )}
          </>
        }
      />
    </aside>
  )
}

/**
 * The branch tree: mounted only while open, so its session subscription and its
 * rows cost nothing the rest of the time. Labels come from the first question of
 * each branch, which never changes; a node appended replaces the thread row, so
 * the outline is rebuilt on `threads`, not on every delta.
 */
function ThreadTree({
  focusId,
  onFocus,
  onClose
}: {
  focusId: string
  onFocus: (threadId: string | null) => void
  onClose: () => void
}) {
  const session = useChat((s) => s.session)
  const ref = useRef<HTMLDivElement>(null)
  const outline = useMemo(() => (session ? threadOutline(session) : []), [session?.threads])

  // Opening the list should put the keyboard where the reader already is.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.is-current')?.focus()
  }, [])

  // Click away or Escape closes the jump list, like any other popover here.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div
      className="thread-tree"
      role="menu"
      aria-label="全部分支"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const rows = [...(ref.current?.querySelectorAll('.thread-tree-row') ?? [])]
        const at = rows.indexOf(document.activeElement as Element)
        const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)]
        if (next) {
          event.preventDefault()
          ;(next as HTMLElement).focus()
        }
      }}
    >
      {outline.map((row) => (
        <button
          key={row.id}
          type="button"
          role="menuitem"
          className={`thread-tree-row ${row.id === focusId ? 'is-current' : ''}${
            row.depth === 0 ? ' is-root' : ''
          }`}
          aria-current={row.id === focusId ? 'true' : undefined}
          style={{ paddingLeft: 8 + Math.min(row.depth, 8) * 12 }}
          onClick={() => {
            onFocus(row.depth === 0 ? null : row.id)
            onClose()
          }}
        >
          {row.empty && <span className="thread-tree-dot" aria-hidden="true" />}
          <span className="thread-tree-label">{row.label}</span>
          <span className="thread-tree-count">{row.nodeCount}</span>
        </button>
      ))}
    </div>
  )
}
