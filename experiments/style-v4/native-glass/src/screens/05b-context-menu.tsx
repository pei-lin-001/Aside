import { useEffect, useLayoutEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Menu, MenuTrigger } from '@ui-sdk/react/menu'
import {
  GlassMenuItem,
  GlassMenuSeparator,
  GlassMenuSub,
  GlassMenuSubContent,
  GlassMenuSubTrigger,
} from '@/components/liquid-glass/glass-menu'
import { branches, contextMenu, currentConversation } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import { GlassMenuPanel } from '@/screens/conv/GlassMenuPanel'
import '@/screens/conv/conv.css'

export const meta = {
  id: '5b',
  name: '右键菜单',
  title: '05b 右键菜单',
  motions: [{ name: '5b-submenu-open', delayMs: 200 }],
}

const initialRow = '为什么除以 √d_k'

type Point = { x: number; y: number }

export default function ContextMenuScreen({
  native,
  theme,
  reducedMotion,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [tab, setTab] = useState<InspectorTab>('branches')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [contextRow, setContextRow] = useState(initialRow)
  const [point, setPoint] = useState<Point | null>(null)
  const [menuOpen, setMenuOpen] = useState(true)
  const [subOpen, setSubOpen] = useState(true)

  // The right-click point on the row: measured, so the still and the live screen agree.
  useLayoutEffect(() => {
    const row = [...document.querySelectorAll<HTMLElement>('.side-row')].find(
      (element) => element.textContent?.trim() === initialRow,
    )
    if (!row) return
    const rect = row.getBoundingClientRect()
    setPoint({ x: rect.left + 48, y: rect.top + rect.height - 4 })
  }, [])

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('.side-row')
      if (!row) return
      event.preventDefault()
      setContextRow(row.textContent?.trim() ?? '')
      setPoint({ x: event.clientX, y: event.clientY })
      setSubOpen(false)
      setMenuOpen(true)
    }
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [])


  useEffect(() => {
    registerMotion({
      openInspector: () => setInspectorOpen(true),
      closeInspector: () => setInspectorOpen(false),
      slideTab: () => setTab((current) => (current === 'branches' ? 'notes' : 'branches')),
      '5b-submenu-open': () => {
        setSubOpen(false)
        requestAnimationFrame(() => requestAnimationFrame(() => setSubOpen(true)))
      },
    })
  }, [registerMotion])

  const spring = reducedMotion
    ? { duration: 0.15 }
    : { type: 'spring' as const, duration: 0.38, bounce: 0.12 }

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title={currentConversation.title}
        meta={`${currentConversation.rounds} 轮`}
        tab={tab}
        onTabChange={setTab}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((open) => !open)}
        onNewConversation={() => undefined}
      />

      <div className="plates">
        <Sidebar selectedConversation="temperature" contextRow={contextRow} />

        <motion.section
          layout={!reducedMotion}
          className="plate plate--main plate--main-body"
          transition={spring}
        >
          <MainConversation showMeta showBranchEntry branchesOpen={inspectorOpen} onBranchEntry={() => setInspectorOpen((open) => !open)} />
          <div className="composer-dock">
            <Composer />
          </div>
        </motion.section>

        <Inspector
          open={inspectorOpen}
          heading="分支"
          reducedMotion={reducedMotion}
        >
          <div className="inspector-body">
            <div className="inspector-scroll">
              {branches.map((branch, index) => (
                <button
                  key={branch.id}
                  type="button"
                  className="branch-item"
                  data-selected={index === 0 ? 'true' : 'false'}
                >
                  <div className="branch-source">“{branch.source}”</div>
                  <div className="detail-meta mt-2">
                    {branch.empty ? '空分支' : `继承 ${branch.inherited} 条消息 · ${branch.rounds} 轮`}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </Inspector>
      </div>

      {point && (
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          {/* A zero-size anchor at the pointer: the menu grows out of the click, not a button. */}
          <MenuTrigger
            render={
              <button
                type="button"
                className="conv-menu-anchor"
                style={{ left: point.x, top: point.y }}
                aria-label="对话菜单"
                aria-hidden
                tabIndex={-1}
              />
            }
          />

          <GlassMenuPanel
            side="bottom"
            align="start"
            sideOffset={4}
            anchor={{ x: point.x, y: point.y }}
            container={document.body}
            className="conv-menu-from-bottom"
            animate={false}
          >
            <GlassMenuItem>{contextMenu.items[0]}</GlassMenuItem>
            <GlassMenuSub open={subOpen} onOpenChange={setSubOpen}>
              <GlassMenuSubTrigger>{contextMenu.items[1]}</GlassMenuSubTrigger>
              <GlassMenuSubContent>
                {contextMenu.submenu.map((label) => (
                  <GlassMenuItem key={label}>{label}</GlassMenuItem>
                ))}
              </GlassMenuSubContent>
            </GlassMenuSub>
            <GlassMenuItem>{contextMenu.items[2]}</GlassMenuItem>
            <GlassMenuSeparator />
            <GlassMenuItem destructive>{contextMenu.destructive}</GlassMenuItem>
          </GlassMenuPanel>
        </Menu>
      )}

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
