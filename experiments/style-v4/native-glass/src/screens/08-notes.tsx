import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { branches, currentConversation, notes } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import '@/screens/conv/conv.css'

export const meta = {
  id: '8',
  name: '笔记',
  title: '08 笔记',
  motions: [{ name: '8-tab-notes', delayMs: 340 }],
}

export default function NotesScreen({
  native,
  theme,
  reducedMotion,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [tab, setTab] = useState<InspectorTab>('notes')
  const [instant, setInstant] = useState(false)
  const hold = useRef<number | null>(null)

  useEffect(() => {
    registerMotion({
      openInspector: () => undefined,
      closeInspector: () => undefined,
      slideTab: () => setTab((current) => (current === 'branches' ? 'notes' : 'branches')),
      // Rewind to the branch list without motion, then let the notes panel come in again.
      '8-tab-notes': () => {
        if (hold.current !== null) window.clearTimeout(hold.current)
        setInstant(true)
        setTab('branches')
        hold.current = window.setTimeout(() => {
          setInstant(false)
          requestAnimationFrame(() => setTab('notes'))
          hold.current = null
        }, 120)
      },
    })
    return () => {
      if (hold.current !== null) window.clearTimeout(hold.current)
      hold.current = null
    }
  }, [registerMotion])

  // The list that leaves goes first; the one that arrives follows, so the two never read at once.
  const transition = (visible: boolean) =>
    instant
      ? { duration: 0 }
      : reducedMotion
        ? { duration: 0.15 }
        : visible
          ? { duration: 0.3, ease: [0.23, 1, 0.32, 1] as const }
          : { duration: 0.1, ease: [0.23, 1, 0.32, 1] as const }

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title={currentConversation.title}
        meta={`${currentConversation.rounds} 轮`}
        tab={tab}
        onTabChange={setTab}
        inspectorOpen
        onToggleInspector={() => undefined}
        onNewConversation={() => undefined}
      />

      <div className="plates">
        <Sidebar selectedConversation="temperature" />

        <section className="plate plate--main plate--main-body">
          <MainConversation noteMark />
          <div className="composer-dock">
            <Composer />
          </div>
        </section>

        <Inspector open heading="笔记" reducedMotion={reducedMotion}>
          <div className="conv-tab-stack">
            <motion.div
              className="conv-tab-panel"
              aria-hidden={tab !== 'branches'}
              animate={{ opacity: tab === 'branches' ? 1 : 0, x: tab === 'branches' ? 0 : -8 }}
              initial={false}
              transition={transition(tab === 'branches')}
              style={{ pointerEvents: tab === 'branches' ? 'auto' : 'none' }}
            >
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
            </motion.div>

            <motion.div
              className="conv-tab-panel conv-tab-panel--overlay"
              aria-hidden={tab !== 'notes'}
              initial={false}
              animate={{ opacity: tab === 'notes' ? 1 : 0, x: tab === 'notes' ? 0 : 12 }}
              transition={transition(tab === 'notes')}
              style={{ pointerEvents: tab === 'notes' ? 'auto' : 'none' }}
            >
              <div className="inspector-scroll">
                {notes.map((note) => (
                  <div key={note.id} className="note-item">
                    <div className="note-text">「{note.text}」</div>
                    <div className="note-source">来自 {note.source}</div>
                  </div>
                ))}
              </div>
              <div className="conv-notes-foot">{notes.length} 条</div>
            </motion.div>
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
