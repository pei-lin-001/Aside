import { useRef, type ReactNode } from 'react'
import { useDismiss } from '../dismiss'
import { pressIsBackdrop } from '../transient'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/icons'
import { useChat } from '../store'
import { DataPage } from './Data'
import { InstructionPage } from './Instruction'
import { PaperSettings } from './Paper'
import { PresetsPage } from './Presets'
import { ProvidersPage } from './Providers'
import { ReadingPage } from './Reading'
import { UsagePage } from './Usage'

/**
 * Settings is a set of pages, not one long scroll: which models, where they
 * come from, the words the model is told, how the page reads, what it cost and
 * what is on disk. The frame stays put; only the right column scrolls.
 *
 * This module is the lazy half: the shell keeps the open flag and the current
 * page (Settings.tsx) and only renders this sheet while it is open.
 */
const PAGES = [
  { id: 'presets', label: '模型预设', icon: 'sliders', Page: PresetsPage },
  { id: 'providers', label: '供应商', icon: 'server', Page: ProvidersPage },
  { id: 'instruction', label: '指令', icon: 'quote', Page: InstructionPage },
  {
    id: 'reading',
    label: '阅读',
    icon: 'book',
    // Papers belong to how the page reads: the key that parses them and the
    // model that translates them sit beside 正文 rather than on a page of their own.
    Page: () => (
      <>
        <ReadingPage />
        <PaperSettings />
      </>
    )
  },
  { id: 'usage', label: '用量', icon: 'chart', Page: UsagePage },
  { id: 'data', label: '数据', icon: 'database', Page: DataPage }
] as const satisfies readonly {
  id: string
  label: string
  icon: IconName
  Page: () => ReactNode
}[]

export type SettingsPageId = (typeof PAGES)[number]['id']

interface Props {
  page: SettingsPageId
  onPage: (page: SettingsPageId) => void
}

export function SettingsSheet({ page, onPage }: Props) {
  const setOpen = useChat((s) => s.setSettingsOpen)
  const settings = useChat((s) => s.settings)
  const current = PAGES.find((item) => item.id === page) ?? PAGES[0]
  const sheet = useRef<HTMLDivElement>(null)

  // The sheet is a modal, not a popover: a press on the paper behind it closes
  // it, and so does Escape — unless a picker inside it is open, because that
  // picker is then the innermost surface and owns the key. The registry knows
  // which, so the sheet never has to guess.
  useDismiss({
    open: Boolean(settings),
    setOpen: (next) => setOpen(next),
    panel: sheet,
    kind: 'modal',
    closeOffscreen: false
  })

  if (!settings) return null

  return (
    <div
      className="scrim"
      onPointerDown={(event) => {
        // A press on the paper itself, not on the sheet.
        if (pressIsBackdrop(event.target, event.currentTarget)) setOpen(false)
      }}
    >
      <div
        className="sheet"
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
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
                onClick={() => onPage(item.id)}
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
