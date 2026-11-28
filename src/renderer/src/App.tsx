import { useEffect, useState } from 'react'
import { ConfirmHost } from './Confirm'
import { Conversation } from './Conversation'
import { Margin } from './Margin'
import { Notebook } from './Notebook'
import { HoverNames } from './HoverNames'
import { Icon } from './icons/Icon'
import { Rail } from './Rail'
import { NoticeBar } from './Notice'
import { Settings } from './Settings'
import { describeError } from '../../shared/errors'
import { normalizeReading } from '../../shared/reading'
import { normalizeTheme } from '../../shared/theme'
import { useTheme } from './theme'
import { useChat } from './store'
import { loadWenkai } from './webfonts'

export function App() {
  const ready = useChat((s) => s.ready)
  const boot = useChat((s) => s.boot)
  const sessionId = useChat((s) => s.session?.id)
  const mainThreadId = useChat((s) => s.session?.mainThreadId)
  // What the shell itself shows: a title, and whether the column is still
  // blank. Selected apart from the session so a streamed delta (a new session
  // object every frame) does not re-render the rail, the notebook and the
  // margin, none of which read it.
  const title = useChat((s) => s.session?.title)
  const blank = useChat((s) => {
    const session = s.session
    const main = session ? session.threads[session.mainThreadId] : undefined
    return !main || main.nodeIds.length === 0
  })
  const bootError = useChat((s) => s.bootError)
  const settings = useChat((s) => s.settings)

  // The rail folds away; the choice survives a restart.
  const [rail, setRail] = useState(() => localStorage.getItem('study-rail') !== 'closed')
  const toggleRail = () =>
    setRail((open) => {
      localStorage.setItem('study-rail', open ? 'closed' : 'open')
      return !open
    })

  useEffect(() => {
    void boot()
  }, [boot])

  // Reading preferences are four CSS variables, so a change shows up in both
  // panes at once and needs no re-render of the prose. The font is a stack name:
  // the stacks themselves live in styles.css next to the rest of the type.
  const reading = normalizeReading(settings?.preferences?.reading)
  // 外观 is one attribute on <html>: the dark block in styles.css swaps the
  // colour tokens, and every component rule above already reads them. While
  // the settings are loading, main's launch stamp is left alone.
  useTheme(settings ? normalizeTheme(settings.preferences?.theme) : null)
  useEffect(() => {
    const style = document.documentElement.style
    style.setProperty('--reader-scale', String(reading.fontScale))
    style.setProperty('--reader-leading', String(reading.leading))
    style.setProperty('--col', `${reading.col}px`)
    style.setProperty('--read', `var(--stack-${reading.font})`)
    if (reading.font === 'wenkai') loadWenkai()
  }, [reading.fontScale, reading.leading, reading.col, reading.font])

  if (!ready) return <div className="boot">正在打开笔记…</div>

  if (bootError) {
    const failure = describeError(bootError, { what: '打开对话文件' })
    return (
      <div className="boot boot-failed">
        <p>{failure.text}</p>
        {failure.detail && <p className="boot-detail">{failure.detail}</p>}
        <button className="btn btn-secondary" onClick={() => void boot()}>
          <Icon name="retry" size="sm" />
          重试
        </button>
      </div>
    )
  }

  if (!sessionId || !mainThreadId) return <div className="boot">正在打开笔记…</div>

  return (
    <div className={`shell ${rail ? '' : 'rail-folded'}`}>
      <Rail onFold={toggleRail} folded={!rail} />
      <main className="page">
        <Conversation
          threadId={mainThreadId}
          voice="page"
          placeholder="问点什么…"
          head={
            <header className="page-head">
              {!rail && (
                <button
                  type="button"
                  className="rail-unfold"
                  onClick={toggleRail}
                  aria-label="展开对话列表"
                  aria-expanded={rail}
                  data-name="展开对话列表"
                >
                  <Icon name="panel" />
                </button>
              )}
              {!blank && (
                <h1 className="page-title">{title || '未命名的钻研'}</h1>
              )}
            </header>
          }
        />
        <Notebook />
      </main>
      <Margin />
      <Settings />
      <ConfirmHost />
      <NoticeBar />
      <HoverNames />
    </div>
  )
}
