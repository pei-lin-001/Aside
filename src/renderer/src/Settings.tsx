import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from './icons/Icon'
import type { IconName } from './icons/icons'
import { useChat } from './store'
import { DataPage } from './settings/Data'
import { InstructionPage } from './settings/Instruction'
import { PresetsPage } from './settings/Presets'
import { ProvidersPage } from './settings/Providers'
import { ReadingPage } from './settings/Reading'
import { UsagePage } from './settings/Usage'

/**
 * Settings is a set of pages, not one long scroll: which models, where they
 * come from, the words the model is told, how the page reads, what it cost and
 * what is on disk. The frame stays put; only the right column scrolls.
 */
const PAGES = [
  { id: 'presets', label: '模型预设', icon: 'sliders', Page: PresetsPage },
  { id: 'providers', label: '供应商', icon: 'server', Page: ProvidersPage },
  { id: 'instruction', label: '指令', icon: 'quote', Page: InstructionPage },
  { id: 'reading', label: '阅读', icon: 'book', Page: ReadingPage },
  { id: 'usage', label: '用量', icon: 'chart', Page: UsagePage },
  { id: 'data', label: '数据', icon: 'database', Page: DataPage }
] as const satisfies readonly {
  id: string
  label: string
  icon: IconName
  Page: () => ReactNode
}[]

type PageId = (typeof PAGES)[number]['id']

export function Settings() {
  const open = useChat((s) => s.settingsOpen)
  const setOpen = useChat((s) => s.setSettingsOpen)
  const target = useChat((s) => s.settingsTarget)
  const settings = useChat((s) => s.settings)
  const [page, setPage] = useState<PageId>('presets')
  const current = PAGES.find((item) => item.id === page) ?? PAGES[0]

  // The composer can send the reader straight to the row that declares levels.
  useEffect(() => {
    if (open && target) setPage('providers')
  }, [open, target])

  // Declared before the early return: a hook after it changes the hook count
  // when the sheet opens, and React unmounts the whole app.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open || !settings) return null

  return (
    <div className="scrim" onClick={() => setOpen(false)}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <h2>设置</h2>
          <button
            className="close"
            onClick={() => setOpen(false)}
            aria-label="关闭设置"
            data-name="关闭设置"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="sheet-body">
          <nav className="sheet-nav" aria-label="设置分页">
            {PAGES.map((item) => (
              <button
                key={item.id}
                className={`sheet-nav-item${item.id === page ? ' is-current' : ''}`}
                aria-current={item.id === page ? 'page' : undefined}
                onClick={() => setPage(item.id)}
              >
                <Icon name={item.icon} size="sm" />
                {item.label}
              </button>
            ))}
          </nav>
          <div className="sheet-scroll" key={page}>
            <div className="sheet-page">
              <current.Page />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
