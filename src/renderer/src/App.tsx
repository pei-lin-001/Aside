import { useEffect, useMemo } from 'react'
import { ConfirmHost } from './Confirm'
import { ConversationView } from './ConversationView'
import { FileView } from './FileView'
import { LibraryView } from './LibraryView'
import { ManuscriptView } from './ManuscriptView'
import { ManuscriptsView } from './ManuscriptsView'
import { Margin } from './Margin'
import { Notebook } from './Notebook'
import { HoverNames } from './HoverNames'
import { Icon } from './icons/Icon'
import { QuickOpen } from './QuickOpen'
import { Rail } from './Rail'
import { RailBrowser } from './RailBrowser'
import { NoticeBar } from './Notice'
import { ProjectPathsContext } from './projectPaths'
import { Settings } from './Settings'
import { describeError } from '../../shared/errors'
import { sessionProjectId } from '../../shared/docRef'
import { normalizeReading } from '../../shared/reading'
import { normalizeTheme } from '../../shared/theme'
import { useTheme } from './theme'
import { useBranchBarKeys } from './useBranchBarKeys'
import { useChat } from './store'
import { useRailShown } from './railShown'
import { RAIL_PX, railFits } from './writing/pageLayout'
import { loadWenkai } from './webfonts'

export function App() {
  const ready = useChat((s) => s.ready)
  const boot = useChat((s) => s.boot)
  const sessionId = useChat((s) => s.session?.id)
  const mainThreadId = useChat((s) => s.session?.mainThreadId)
  const view = useChat((s) => s.view)
  const bootError = useChat((s) => s.bootError)
  const settings = useChat((s) => s.settings)
  // The project every path in the text points into: the session's own, or —
  // for a legacy file session — the one inside `session.doc`. Without one,
  // nothing in the text is clickable.
  const projectId = useChat((s) => (s.session ? sessionProjectId(s.session) : undefined))
  const openProjectPath = useChat((s) => s.openProjectPath)
  const rail = useRailShown()
  const setRailOpen = useChat((s) => s.setRailOpen)
  const forceRailOpen = useChat((s) => s.forceRailOpen)
  const paths = useMemo(
    () =>
      projectId ? { projectId, open: (path: string) => void openProjectPath(projectId, path) } : null,
    [projectId, openProjectPath]
  )

  // The rail folds away; the choice survives a restart. A page that needs the
  // room shows no rail at all until the reader asks for it — and then the ask
  // is what the shell shows, not the reader's remembered preference, so a
  // window that folds the rail on its own never rewrites that preference.
  const sheetPage = view.kind === 'manuscript' || view.kind === 'file'
  const toggleRail = () => {
    if (rail) setRailOpen(false)
    else if (!sheetPage || railFits(window.innerWidth, RAIL_PX)) setRailOpen(true)
    else forceRailOpen()
  }

  // ⌘⇧B opens or closes the branch bar; Escape closes it from inside.
  useBranchBarKeys()

  useEffect(() => {
    void boot()
  }, [boot])

  // Quitting or closing the window waits for the manuscript being written: the
  // editor debounces its saves, and the last sentence may still be in that
  // window. The main process closes only after this answers.
  useEffect(
    () =>
      window.api.onLeaving(async () => {
        await useChat.getState().flushManuscript()
      }),
    []
  )

  // ⌘, is what the sheet's own key says in the rail. There is no native menu
  // item for it, so the page holds it: a shortcut the footer advertises and
  // nothing answers would be a lie.
  const setSettingsOpen = useChat((s) => s.setSettingsOpen)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key !== ',' || event.repeat || event.isComposing) return
      const state = useChat.getState()
      if (state.settingsOpen || document.querySelector('.scrim-confirm')) return
      event.preventDefault()
      void setSettingsOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setSettingsOpen])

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
      <ProjectPathsContext.Provider value={paths}>
        <main className="page" data-landmark="middle">
          {view.kind === 'library' ? (
            <LibraryView rail={rail} onToggleRail={toggleRail} />
          ) : view.kind === 'manuscripts' ? (
            <ManuscriptsView rail={rail} onToggleRail={toggleRail} />
          ) : view.kind === 'manuscript' ? (
            <ManuscriptView manuscript={view.doc} rail={rail} onToggleRail={toggleRail} />
          ) : view.kind === 'file' ? (
            <FileView doc={view.doc} rail={rail} onToggleRail={toggleRail} />
          ) : (
            <ConversationView
              threadId={mainThreadId}
              rail={rail}
              onToggleRail={toggleRail}
            />
          )}
          <Notebook />
        </main>
        <Margin />
        <RailBrowser />
        <QuickOpen />
      </ProjectPathsContext.Provider>
      <Settings />
      <ConfirmHost />
      <NoticeBar />
      <HoverNames />
    </div>
  )
}
