import { useEffect, useState } from 'react'
import { ConfirmHost } from './Confirm'
import { Conversation } from './Conversation'
import { Margin } from './Margin'
import { PanelIcon } from './Icons'
import { Rail } from './Rail'
import { Settings } from './Settings'
import { capEndpoint, contextSize, effectiveContextLimit, promptReserve } from './session'
import { branchNote } from '../../shared/prompts'
import { normalizeReading } from '../../shared/reading'
import { resolvePreset, useChat } from './store'

export function App() {
  const ready = useChat((s) => s.ready)
  const boot = useChat((s) => s.boot)
  const session = useChat((s) => s.session)
  const notice = useChat((s) => s.notice)
  const bootError = useChat((s) => s.bootError)
  const settings = useChat((s) => s.settings)
  const projects = useChat((s) => s.projects)
  const dismissNotice = useChat((s) => s.dismissNotice)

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
  useEffect(() => {
    const style = document.documentElement.style
    style.setProperty('--reader-scale', String(reading.fontScale))
    style.setProperty('--reader-leading', String(reading.leading))
    style.setProperty('--col', `${reading.col}px`)
    style.setProperty('--read', `var(--stack-${reading.font})`)
  }, [reading.fontScale, reading.leading, reading.col, reading.font])

  // Whatever the current model publishes about itself, fetched once per model.
  const preset = session && settings ? resolvePreset(session, settings, session.mainThreadId) : null
  const presetProvider = preset
    ? settings?.providers.find((item) => item.id === preset.providerId)
    : undefined
  const meta = useChat((s) => (preset ? s.modelMeta[`${preset.providerId}:${preset.model}`] : null))
  const cacheVersion = useChat((s) => s.cacheVersion)
  const ensureModelMeta = useChat((s) => s.ensureModelMeta)
  useEffect(() => {
    if (preset?.model) void ensureModelMeta(preset.providerId, preset.model)
  }, [preset?.providerId, preset?.model, cacheVersion, ensureModelMeta])

  if (!ready) return <div className="boot">正在打开笔记…</div>

  if (bootError)
    return (
      <div className="boot boot-failed">
        <p>打不开对话文件。</p>
        <p className="boot-detail">{bootError}</p>
        <button className="btn btn-secondary" onClick={() => void boot()}>
          重试
        </button>
      </div>
    )

  if (!session) return <div className="boot">正在打开笔记…</div>

  const main = session.threads[session.mainThreadId]
  const branches = Object.keys(session.threads).length - 1
  // A brand-new conversation has no title and no counts worth showing.
  const blank = main.nodeIds.length === 0
  // A preset's own ceiling wins; otherwise the model's own window.
  const limit = preset
    ? effectiveContextLimit(
        preset.contextLimit,
        meta?.contextLength,
        presetProvider ? capEndpoint(presetProvider) : undefined
      )
    : 0
  const root = session.projectId
    ? projects.find((project) => project.id === session.projectId)?.root
    : undefined
  const reserve = promptReserve({
    ...(root ? { root } : {}),
    ...(settings?.preferences?.prompt ? { prompts: settings.preferences.prompt } : {})
  })
  // Costed the way the send path builds the request; the main column carries no
  // note itself, so for it this argument changes nothing.
  const used = contextSize(session, session.mainThreadId, limit, undefined, reserve, {
    note: branchNote(settings?.preferences?.prompt)
  })
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

  return (
    <div className={`shell ${rail ? '' : 'rail-folded'}`}>
      <Rail onFold={toggleRail} folded={!rail} />
      <main className="page">
        <Conversation
          threadId={session.mainThreadId}
          voice="page"
          placeholder="问点什么…"
          head={
            <header className="page-head">
              {!rail && (
                <button
                  type="button"
                  className="rail-unfold"
                  onClick={toggleRail}
                  title="展开对话列表"
                  aria-label="展开对话列表"
                  aria-expanded={rail}
                >
                  <PanelIcon open={false} />
                </button>
              )}
              {!blank && (
                <>
                  <h1 className="page-title">{session.title || '未命名的钻研'}</h1>
                  <p className="page-meta">
                    {main.nodeIds.length} 条消息
                    {branches > 0 ? `，${branches} 条分支` : ''}
                    {limit > 0 ? `，${k(used)} / ${k(limit)}` : ''}
                  </p>
                </>
              )}
            </header>
          }
        />
      </main>
      <Margin />
      <Settings />
      <ConfirmHost />
      {notice && (
        <button className="notice" onClick={dismissNotice}>
          {notice}
        </button>
      )}
    </div>
  )
}
