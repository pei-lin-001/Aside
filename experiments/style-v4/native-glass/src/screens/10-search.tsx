import { useEffect, useState } from 'react'
import {
  Add01Icon,
  Chat01Icon,
  File01Icon,
  Moon02Icon,
  Search01Icon,
  Settings01Icon,
  Sun03Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { GlassDialog, GlassDialogContent } from '@/components/liquid-glass/glass-dialog'
import { branches, currentConversation, notes, search } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import './doc/doc.css'

export const meta = {
  id: '10',
  name: '搜索',
  title: '10 ⌘K 搜索',
  motions: [{ name: '10-palette-open', delayMs: 40 }],
}

type ResultRow = {
  icon: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  trail?: React.ReactNode
}

/** ⌘K over the main conversation: the window dims behind a glass palette of grouped results. */
export default function SearchScreen({
  native,
  theme,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [tab, setTab] = useState<InspectorTab>('branches')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [open, setOpen] = useState(true)

  // Replay the pane's own arrival on the mounted glass: reset its starting style, then let its
  // transition run. Remounting the dialog would re-create the glass layer and show it blank.
  const replay = () => {
    const pane = document.querySelector<HTMLElement>('.doc-palette')
    if (!pane || !open) {
      setOpen(true)
      return
    }
    // A hidden window can leave the dialog in its starting style until the next paint; drop it
    // so the dim fades in with the pane instead of staying clear until after the screenshot.
    for (const element of document.querySelectorAll('[data-starting-style]')) {
      element.removeAttribute('data-starting-style')
    }
    // Likewise, start the dim's fade at the call, not at the screenshot's single paint.
    void document.body.offsetWidth
    pane.style.transition = 'none'
    pane.style.opacity = '0'
    pane.style.scale = '0.92'
    void pane.offsetWidth
    pane.style.transition = ''
    pane.style.opacity = ''
    pane.style.scale = ''
    void pane.offsetWidth
    // Same reason: sample the dialog's own transition at half instead of waiting for a frame
    // that a hidden window will not paint. The dim is sampled with it.
    const dim = [...document.querySelectorAll('[data-glass-skip]')].find((element) =>
      String(element.className).includes('bg-black'),
    )
    const animations = [...pane.getAnimations(), ...(dim ? dim.getAnimations() : [])]
    for (const animation of animations) {
      animation.pause()
      animation.currentTime = 100
    }
  }

  useEffect(() => {
    registerMotion({ '10-palette-open': replay })
  }, [registerMotion])

  // ⌘K brings the palette back after Escape; the dialog still owns closing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        replay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const [conversationGroup, fileGroup, commandGroup] = search.groups
  const commandIcons = [
    <HugeiconsIcon icon={Add01Icon} />,
    <HugeiconsIcon icon={theme === 'dark' ? Sun03Icon : Moon02Icon} />,
    <HugeiconsIcon icon={Settings01Icon} />,
  ]

  // The query is marked wherever the copy carries it, so the snippet stays content.ts's.
  const withHit = (text: string) => (
    <>
      {text.split(search.query).map((part, index) => (
        <span key={index}>
          {index > 0 && <mark className="doc-palette-hit">{search.query}</mark>}
          {part}
        </span>
      ))}
    </>
  )

  const rows: { group: string; rows: ResultRow[] }[] = [
    {
      group: conversationGroup.title,
      rows: conversationGroup.items.map((item) => ({
        icon: <HugeiconsIcon icon={Chat01Icon} />,
        title: item.title,
        detail: withHit(item.detail),
      })),
    },
    {
      group: fileGroup.title,
      rows: fileGroup.items.map((item) => ({
        icon: <HugeiconsIcon icon={File01Icon} />,
        title: item.title,
        trail: item.detail,
      })),
    },
    {
      group: commandGroup.title,
      rows: commandGroup.items.map((item, index) => ({
        icon: commandIcons[index],
        title: item.title,
        trail: 'detail' in item ? <kbd className="doc-palette-kbd">{item.detail}</kbd> : undefined,
      })),
    },
  ]

  let rowIndex = -1

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title={currentConversation.title}
        meta={`${currentConversation.rounds} 轮`}
        tab={tab}
        onTabChange={setTab}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((value) => !value)}
        onNewConversation={() => undefined}
      />

      <div className="plates">
        <Sidebar selectedConversation="temperature" />

        <section className="plate plate--main plate--main-body">
          <MainConversation showMeta showBranchEntry branchesOpen={inspectorOpen} />
          <div className="composer-dock">
            <Composer />
          </div>
        </section>

        <Inspector
          open={inspectorOpen}
          heading={tab === 'branches' ? '分支' : '笔记'}
          count={tab === 'branches' ? undefined : `${notes.length} 条`}
          reducedMotion={false}
        >
          <div className="inspector-body">
            <div className="inspector-scroll">
              {tab === 'branches'
                ? branches.map((branch) => (
                    <button key={branch.id} type="button" className="branch-item" data-selected="false">
                      <div className="branch-source">“{branch.source}”</div>
                      <div className="detail-meta mt-2">
                        {branch.empty ? '空分支' : `继承 ${branch.inherited} 条消息 · ${branch.rounds} 轮`}
                      </div>
                    </button>
                  ))
                : notes.map((note) => (
                    <div key={note.id} className="note-item">
                      <div className="note-text">
                        {note.marker ? <span className="marker-text">{note.text}</span> : note.text}
                      </div>
                      <div className="note-source">{note.source}</div>
                    </div>
                  ))}
            </div>
          </div>
        </Inspector>
      </div>

      <GlassDialog open={open} onOpenChange={setOpen} modal="trap-focus">
        <GlassDialogContent
          inline
          dim={theme === 'light' ? 0.14 : 0.32}
          tint={0.92}
          blur={18}
          optics={
            theme === 'dark'
              ? {
                  borderWidth: 0.5,
                  dark: { tintColor: '#242428', tint: 0.94, borderColor: '#ffffff', borderAlpha: 0.08, outlineAlpha: 0 },
                }
              : undefined
          }
          aria-label="搜索"
          className="doc-palette top-[118px]! bottom-auto! w-[560px]! max-w-[calc(100%-2rem)]! gap-0! rounded-[20px]! p-0!"
        >
          <div className="doc-palette-inner">
            <div className="doc-palette-search">
              <span className="doc-palette-search-icon">
                <HugeiconsIcon icon={Search01Icon} />
              </span>
              <input
                className="doc-palette-input"
                value={search.query}
                readOnly
                aria-label="搜索"
                spellCheck={false}
              />
              <span className="doc-palette-esc">esc</span>
            </div>

            <div className="doc-palette-list" role="listbox" aria-label="搜索结果">
              {rows.map((group) => (
                <div key={group.group} role="group" aria-label={group.group}>
                  <div className="doc-palette-group">{group.group}</div>
                  {group.rows.map((row, index) => {
                    rowIndex += 1
                    const selected = rowIndex === 0
                    return (
                      <button
                        key={`${group.group}-${index}`}
                        type="button"
                        className="doc-palette-row"
                        data-selected={selected ? 'true' : 'false'}
                        role="option"
                        aria-selected={selected}
                      >
                        <span className="doc-palette-icon">{row.icon}</span>
                        <span className="doc-palette-main">
                          <span className="doc-palette-title">{row.title}</span>
                          {row.detail && <span className="doc-palette-sub">{row.detail}</span>}
                        </span>
                        {row.trail && <span className="doc-palette-trail">{row.trail}</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </GlassDialogContent>
      </GlassDialog>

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
