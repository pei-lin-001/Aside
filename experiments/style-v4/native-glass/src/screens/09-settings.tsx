import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Book02Icon,
  Cancel01Icon,
  ChartColumnIcon,
  Database01Icon,
  QuoteDownIcon,
  ServerStack01Icon,
  SlidersHorizontalIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { branches, notes } from '@/content'
import { GlassTabs } from '@/components/liquid-glass'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import { PAGE_IDS, isSettingsPage, type SettingsPageId } from './settings/data'
import { SettingsPage } from './settings/pages'
import './settings/settings.css'

export const meta = {
  id: '9',
  name: '设置',
  title: '09 设置',
  pages: PAGE_IDS,
  motions: [
    // The page switch comes first: it mounts a page's glass, which is also the
    // draw-call control the shoot runs on the first screen of a run.
    { name: '9-page-switch', delayMs: 80 },
    { name: '9-sheet-rise', delayMs: 120 },
  ],
}

const NAV = [
  { id: 'presets', label: '模型预设', icon: SlidersHorizontalIcon },
  { id: 'providers', label: '供应商', icon: ServerStack01Icon },
  { id: 'instructions', label: '指令', icon: QuoteDownIcon },
  { id: 'reading', label: '阅读', icon: Book02Icon },
  { id: 'usage', label: '用量', icon: ChartColumnIcon },
  { id: 'data', label: '数据', icon: Database01Icon },
] as const

const nextPage = (page: SettingsPageId) => PAGE_IDS[(PAGE_IDS.indexOf(page) + 1) % PAGE_IDS.length]

function writePage(page: SettingsPageId) {
  const params = new URLSearchParams(window.location.search)
  params.set('page', page)
  window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}${window.location.hash}`)
}

export default function SettingsScreen({
  native,
  theme,
  page: requestedPage,
  reducedMotion,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [page, setPage] = useState<SettingsPageId>(() =>
    isSettingsPage(requestedPage) ? requestedPage : 'presets',
  )
  const [open, setOpen] = useState(true)
  // The sheet is already open when the screen mounts; skip its entrance on that
  // first frame, so a hidden capture never catches a half-open static state.
  const [instant, setInstant] = useState(true)
  const [tab, setTab] = useState<'branches' | 'notes'>('branches')
  const pageRef = useRef(page)
  pageRef.current = page

  const selectPage = useCallback((next: SettingsPageId) => {
    setPage(next)
    writePage(next)
  }, [])

  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    registerMotion({
      '9-sheet-rise': () => {
        // Commit the closed state with transitions off, then open on the next
        // frame: the rise always starts from the bottom, not from mid-air.
        setInstant(true)
        setOpen(false)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setInstant(false)
            setOpen(true)
          })
        })
      },
      '9-page-switch': () => selectPage(pageRef.current === 'instructions' ? 'presets' : 'instructions'),
      slideTab: () => selectPage(nextPage(pageRef.current)),
      openInspector: () => setOpen(true),
      closeInspector: () => setOpen(false),
    })
  }, [registerMotion, selectPage])

  return (
    <Window native={native}>
      <div className="settings-underlay" aria-hidden="true" inert>
        <header className="title-row">
          {!native && (
            <div className="traffic-lights" aria-hidden>
              <span className="traffic-light" style={{ background: 'var(--traffic-close)' }} />
              <span className="traffic-light" style={{ background: 'var(--traffic-minimize)' }} />
              <span className="traffic-light" style={{ background: 'var(--traffic-zoom)' }} />
            </div>
          )}
          <span className="title-name">温度与缩放</span>
          <span className="title-meta">5 轮</span>
          <div className="flex-1" />
          <GlassTabs<'branches' | 'notes'>
            aria-label="检视盘"
            value={tab}
            onValueChange={setTab}
            options={[
              { value: 'branches', label: '分支' },
              { value: 'notes', label: '笔记' },
            ]}
          />
        </header>
        <div className="plates">
          <Sidebar selectedConversation="temperature" />
          <section className="plate plate--main plate--main-body">
            <MainConversation showMeta showBranchEntry branchesOpen />
          </section>
          <Inspector open heading="分支" reducedMotion={reducedMotion}>
            <div className="inspector-body">
              <div className="inspector-scroll">
                {tab === 'branches'
                  ? branches.map((branch, index) => (
                      <div key={branch.id} className="branch-item" data-selected={index === 0 ? 'true' : 'false'}>
                        <div className="branch-source">“{branch.source}”</div>
                        <div className="detail-meta mt-2">
                          {branch.empty ? '空分支' : `继承 ${branch.inherited} 条消息 · ${branch.rounds} 轮`}
                        </div>
                      </div>
                    ))
                  : notes.map((note) => (
                      <div key={note.id} className="note-item">
                        <div className="note-text">{note.text}</div>
                        <div className="note-source">{note.source}</div>
                      </div>
                    ))}
              </div>
            </div>
          </Inspector>
        </div>
      </div>

      <div className="settings-layer" data-open={open ? 'true' : 'false'} data-instant={instant ? 'true' : 'false'}>
        <div className="settings-scrim" />
        <section
          className="settings-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="设置"
          aria-hidden={!open}
        >
          <header className="settings-head">
            <h1 className="settings-title">设置</h1>
            <button type="button" className="settings-close" aria-label="关闭设置" onClick={() => setOpen(false)}>
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
            </button>
          </header>
          <div className="settings-body">
            <nav className="settings-nav" aria-label="设置分页">
              {NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="settings-nav-item"
                  data-selected={item.id === page ? 'true' : 'false'}
                  aria-current={item.id === page ? 'page' : undefined}
                  onClick={() => selectPage(item.id)}
                >
                  <HugeiconsIcon icon={item.icon} className="size-4" />
                  {item.label}
                </button>
              ))}
            </nav>
            <div className="settings-content">
              <SettingsPage page={page} theme={theme} />
            </div>
          </div>
        </section>
      </div>

      <ControlBar
        screens={screens}
        currentId={meta.id}
        onSelectScreen={onSelectScreen}
        theme={theme}
        onThemeChange={onThemeChange}
        visible={barVisible}
      />
    </Window>
  )
}
