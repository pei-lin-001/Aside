import { useEffect, useState } from 'react'
import { ConfirmHost } from './Confirm'
import { ConversationView } from './ConversationView'
import { Margin } from './Margin'
import { Notebook } from './Notebook'
import { HoverNames } from './HoverNames'
import { Icon } from './icons/Icon'
import { ProjectView } from './ProjectView'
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
  const view = useChat((s) => s.view)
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
        {view.kind === 'conversation' ? (
          <ConversationView
            threadId={mainThreadId}
            rail={rail}
            onToggleRail={toggleRail}
          />
        ) : view.kind === 'project' ? (
          <ProjectView
            projectId={view.projectId}
            path={view.path}
            rail={rail}
            onToggleRail={toggleRail}
          />
        ) : (
          // A document session is stage-two work; its column stays empty until
          // <DocumentView doc={view.doc} /> exists.
          null
        )}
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
