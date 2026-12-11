import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { branches, currentConversation, notes } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { BranchList } from '@/shell/BranchList'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'

export const meta = { id: '2', motions: [{ name: '2-inspector-open', delayMs: 620 }, { name: '2-tab-slide', delayMs: 90 }], name: '主对话', title: '02 主对话' }

export default function MainScreen({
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

  useEffect(() => {
    registerMotion({
      '2-inspector-open': () => {
        setInspectorOpen(false)
        window.setTimeout(() => setInspectorOpen(true), 450)
      },
      '2-tab-slide': () => setTab((current) => (current === 'branches' ? 'notes' : 'branches')),
    })
  }, [registerMotion])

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
          transition={reducedMotion ? { duration: 0.15 } : { type: 'spring', duration: 0.38, bounce: 0.12 }}
        >
          <MainConversation
            selection
            showMeta
            showBranchEntry
            branchesOpen={inspectorOpen}
            onBranchEntry={() => setInspectorOpen((open) => !open)}
          />
          <div className="composer-dock">
            <Composer />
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
              {tab === 'branches' ? (
                <BranchList branches={branches} onOpen={() => onSelectScreen('3')} />
              )                : notes.map((note) => (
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
