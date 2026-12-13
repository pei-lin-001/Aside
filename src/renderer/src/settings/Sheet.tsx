import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useDismiss } from '../dismiss'
import { useFocusTrap } from '../focusTrap'
import { pressIsBackdrop } from '../transient'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/icons'
import { Presence } from '../Presence'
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
  // The flag the reader pressed, not the loaded settings: the store clears its
  // refresh caches before the sheet has anything to show, and a sheet whose
  // `open` came from the data would arrive a frame late or not at all.
  const open = useChat((s) => s.settingsOpen)
  const current = PAGES.find((item) => item.id === page) ?? PAGES[0]
  const sheet = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  // Each page keeps its own place. The scroller stays mounted, so the next
  // page's position is set in a layout effect — before the first paint and
  // before the fade begins — instead of the reader seeing the top for a frame.
  const positions = useRef<Partial<Record<SettingsPageId, number>>>({})
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = positions.current[page] ?? 0
  }, [page])
  // Tab cycles inside the sheet; Escape and the trigger's focus stay useDismiss's.
  useFocusTrap(sheet, open)

  // The sheet is a modal, not a popover: a press on the paper behind it closes
  // it, and so does Escape — unless a picker inside it is open, because that
  // picker is then the innermost surface and owns the key. The registry knows
  // which, so the sheet never has to guess.
  useDismiss({
    open,
    setOpen: (next) => setOpen(next),
    panel: sheet,
    kind: 'modal',
    closeOffscreen: false
  })

  /**
   * One `Presence`, not two.
   *
   * Two things happen at once — the page darkens and the sheet arrives — and
   * the obvious shape is a `Presence` for each. It does not work: Motion keeps
   * a departing node's children as they were, so the inner layer never learns
   * it is closing. The veil is therefore the one animated layer: it fades, and
   * it takes the sheet with it. The sheet's arrival is the CSS half of the
   * panel variant — `.panel-in` — which is how the confirm card, the quick
   * open and the format bar already sit inside a fading veil.
   */
  return (
    <Presence
      open={open}
      kind="fade"
      className="scrim"
      onPointerDown={(event) => {
        // A press on the paper itself, not on the sheet.
        if (pressIsBackdrop(event.target, event.currentTarget)) setOpen(false)
      }}
    >
      <div
        ref={sheet}
        className="sheet panel-in"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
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

        <div className="sheet-main">
          {/* The page's own name is the dialog's content title; the dialog is
              still 设置 to assistive technology through its aria-label. */}
          <header className="sheet-head">
            <h2>{current.label}</h2>
            <button
              className="close"
              onClick={() => setOpen(false)}
              aria-label="关闭设置"
              data-name="关闭设置"
            >
              <Icon name="close" />
            </button>
          </header>
          {/* A page swap fades the new page in; the key makes it a new arrival
              while the scroller itself stays, so its remembered position can
              be restored before the first paint. */}
          <div
            ref={scroll}
            className="sheet-scroll"
            onScroll={(event) => {
              positions.current[page] = event.currentTarget.scrollTop
            }}
          >
            <div className="sheet-page sheet-page-in" key={page}>
              <current.Page />
            </div>
          </div>
        </div>
      </div>
    </Presence>
  )
}
