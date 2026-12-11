import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { conversations } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import '@/screens/conv/conv.css'

export const meta = {
  id: '1',
  name: '空状态',
  title: '01 空状态',
  motions: [{ name: '1-enter', delayMs: 120 }],
}

const recent = conversations.slice(0, 3)

export default function EmptyScreen({
  native,
  theme,
  reducedMotion,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [enterKey, setEnterKey] = useState(0)

  useEffect(() => {
    registerMotion({
      '1-enter': () => setEnterKey((key) => key + 1),
    })
  }, [registerMotion])

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title="新对话"
        tab="branches"
        onTabChange={() => undefined}
        inspectorOpen={false}
        onToggleInspector={() => undefined}
        onNewConversation={() => undefined}
      />

      <div className="plates">
        {/* A new conversation: no row is selected. */}
        <Sidebar selectedConversation="" />

        <section className="plate plate--main plate--main-body">
          <motion.div
            key={enterKey}
            className="conv-empty-stack"
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reducedMotion ? { duration: 0 } : { type: 'spring', duration: 0.38, bounce: 0.12 }}
          >
            <Composer />
            <div className="conv-recent">
              <span className="conv-recent-label">最近</span>
              <div className="conv-recent-row">
                {recent.map((conversation) => (
                  <button key={conversation.id} type="button" className="conv-recent-pill">
                    {conversation.title}
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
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
