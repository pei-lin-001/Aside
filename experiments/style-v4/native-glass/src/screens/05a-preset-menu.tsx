import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import {
  GlassMenuCheckboxItem,
  GlassMenuItem,
  GlassMenuSeparator,
} from '@/components/liquid-glass/glass-menu'
import { branches, composer as composerCopy, currentConversation, notes, presets } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import { PresetMenu } from '@/screens/conv/PresetMenu'

export const meta = {
  id: '5a',
  name: '预设菜单',
  title: '05a 预设菜单',
  motions: [{ name: '5a-preset-open', delayMs: 75 }],
}

export default function PresetMenuScreen({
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
  const [menuOpen, setMenuOpen] = useState(true)
  const [playKey, setPlayKey] = useState(0)
  const reopen = useRef<number | null>(null)

  useEffect(() => {
    const spring = reducedMotion
      ? { duration: 0.15 }
      : { type: 'spring' as const, duration: 0.38, bounce: 0.12 }
    registerMotion({
      openInspector: () => setInspectorOpen(true),
      closeInspector: () => setInspectorOpen(false),
      slideTab: () => setTab((current) => (current === 'branches' ? 'notes' : 'branches')),
      '5a-preset-open': () => {
        if (reopen.current !== null) window.clearTimeout(reopen.current)
        // Mount the panel again so its starting style plays from the trigger's corner.
        setMenuOpen(false)
        requestAnimationFrame(() => {
          setPlayKey((key) => key + 1)
          setMenuOpen(true)
        })
      },
    })
    return () => {
      if (reopen.current !== null) window.clearTimeout(reopen.current)
    }
  }, [registerMotion, reducedMotion])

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
        <Sidebar selectedConversation="temperature" />

        <motion.section
          layout={!reducedMotion}
          className="plate plate--main plate--main-body"
          transition={spring}
        >
          <MainConversation showMeta showBranchEntry branchesOpen={inspectorOpen} onBranchEntry={() => setInspectorOpen((open) => !open)} />

          <div className="composer-dock">
            <Composer
              presetSlot={
                <PresetMenu
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  label={composerCopy.preset}
                  playKey={playKey}
                >
                  {presets.map((preset) =>
                    preset.id === 'custom' ? null : (
                      <GlassMenuCheckboxItem
                        key={preset.id}
                        value={preset.id}
                        checked={'current' in preset && preset.current === true}
                        onCheckedChange={() => undefined}
                      >
                        {preset.label}
                      </GlassMenuCheckboxItem>
                    ),
                  )}
                  <GlassMenuSeparator />
                  <GlassMenuItem>{presets.find((preset) => preset.id === 'custom')?.label}</GlassMenuItem>
                </PresetMenu>
              }
            />
          </div>
        </motion.section>

        <Inspector
          open={inspectorOpen}
          heading={tab === 'branches' ? '分支' : '笔记'}
          count={tab === 'branches' ? undefined : `${notes.length} 条`}
          reducedMotion={reducedMotion}
        >
          <div className="inspector-body">
            <div className="inspector-scroll">
              {tab === 'branches'
                ? branches.map((branch, index) => (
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
