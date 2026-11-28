import { useEffect, useRef, useState } from 'react'
import { Conversation } from './Conversation'
import { Icon } from './icons/Icon'
import { MarkdownView } from './Markdown'
import { inheritedNodes, threadChain, threadLabel, threadOutline } from './session'
import { useChat } from './store'

const MIN = 330
const MAX = 800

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
  const session = useChat((s) => s.session)
  const focusId = useChat((s) => s.focusThreadId)
  const focus = useChat((s) => s.focus)
  // A width remembered from a wider window must not squeeze the main column.
  const clampWidth = (value: number) =>
    Math.min(Math.max(value, MIN), Math.min(MAX, Math.max(MIN, window.innerWidth - 480)))
  const [width, setWidth] = useState(() => {
    const stored = Number(localStorage.getItem('marginWidth'))
    return clampWidth(Number.isFinite(stored) && stored > 0 ? stored : 430)
  })
  const [openInherited, setOpenInherited] = useState(false)
  const [treeOpen, setTreeOpen] = useState(false)
  const treeRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  useEffect(() => {
    setOpenInherited(false)
    setTreeOpen(false)
  }, [focusId])

  // Opening the list should put the keyboard where the reader already is.
  useEffect(() => {
    if (treeOpen) treeRef.current?.querySelector<HTMLElement>('.is-current')?.focus()
  }, [treeOpen])

  // Click away or Escape closes the jump list, like any other popover here.
  useEffect(() => {
    if (!treeOpen) return
    const onDown = (event: PointerEvent) => {
      if (!treeRef.current?.contains(event.target as Node)) setTreeOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTreeOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [treeOpen])

  if (!session || !focusId || !session.threads[focusId]) return null

  const thread = session.threads[focusId]
  const chain = threadChain(session, focusId)
  const inherited = inheritedNodes(session, focusId)
  const outline = threadOutline(session)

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

      {treeOpen && (
        <div
          className="thread-tree"
          role="menu"
          aria-label="全部分支"
          ref={treeRef}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const rows = [...(treeRef.current?.querySelectorAll('.thread-tree-row') ?? [])]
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
                focus(row.depth === 0 ? null : row.id)
                setTreeOpen(false)
              }}
            >
              {row.empty && <span className="thread-tree-dot" aria-hidden="true" />}
              <span className="thread-tree-label">{row.label}</span>
              <span className="thread-tree-count">{row.nodeCount}</span>
            </button>
          ))}
        </div>
      )}

      <Conversation
        threadId={focusId}
        voice="margin"
        placeholder="追问…"
        head={
          <header className="margin-head">
            <nav className="crumbs" aria-label="分支层级">
              {chain.map((link, index) =>
                index === chain.length - 1 ? (
                  <span key={link.id} className="crumb crumb-here" aria-current="true">
                    {index === 0 ? '主对话' : threadLabel(session, link)}
                  </span>
                ) : (
                  <span key={link.id} className="crumb-wrap">
                    <button
                      type="button"
                      className="crumb"
                      onClick={() => focus(index === 0 ? null : link.id)}
                    >
                      {index === 0 ? '主对话' : threadLabel(session, link)}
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
              <span className="tree-count">{outline.length - 1}</span>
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
            {thread?.quote && (
              <div className="branch-quote">
                <MarkdownView content={thread.quote} scope={`quote-${thread.id}`} />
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
                {openInherited && (
                  <ol className="inherit-list">
                    {inherited.map((node) => (
                      <li key={node.id} className="inherit-item">
                        <span className="inherit-role">{node.role === 'user' ? '我' : 'AI'}</span>
                        <p>{excerpt(node.content) || (node.attachments?.length ? '附件' : '')}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}
          </>
        }
      />
    </aside>
  )
}
