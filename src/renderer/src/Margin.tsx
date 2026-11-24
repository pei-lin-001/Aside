import { useEffect, useRef, useState } from 'react'
import { Composer } from './Composer'
import { MarkdownView } from './Markdown'
import { inheritedNodes, threadChain, threadLabel } from './session'
import { useChat } from './store'
import { Thread } from './Thread'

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
  const [width, setWidth] = useState(() => Number(localStorage.getItem('marginWidth')) || 430)
  const [openInherited, setOpenInherited] = useState(false)
  const dragging = useRef(false)

  useEffect(() => setOpenInherited(false), [focusId])

  if (!session || !focusId || !session.threads[focusId]) return null

  const thread = session.threads[focusId]
  const chain = threadChain(session, focusId)
  const inherited = inheritedNodes(session, focusId)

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
          const next = Math.min(Math.max(window.innerWidth - event.clientX, MIN), MAX)
          setWidth(next)
          localStorage.setItem('marginWidth', String(next))
        }}
        onPointerUp={(event) => {
          dragging.current = false
          event.currentTarget.releasePointerCapture(event.pointerId)
        }}
      />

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
        <button type="button" className="close" onClick={() => focus(null)} aria-label="关闭分支面板">
          ×
        </button>
      </header>

      <div className="margin-scroll">
        {thread?.quote && (
          <div className="branch-quote">
            <MarkdownView content={thread.quote} />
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
              <span aria-hidden="true">↩</span>
              <span>继承 {inherited.length} 条</span>
              <span className="inherit-toggle">{openInherited ? '收起' : '展开'}</span>
            </button>
            {openInherited && (
              <ol className="inherit-list">
                {inherited.map((node) => (
                  <li key={node.id} className="inherit-item">
                    <span className="inherit-role">{node.role === 'user' ? '我' : 'AI'}</span>
                    <p>{excerpt(node.content)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        <Thread threadId={focusId} voice="margin" />

      </div>

      <Composer threadId={focusId} voice="margin" placeholder="在这条分支里追问…" />
    </aside>
  )
}
