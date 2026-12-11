import { useCallback, useEffect, useRef, useState } from 'react'
import { currentConversation, generation } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { Message, StreamingCursor } from '@/shell/Message'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import '@/screens/conv/conv.css'

export const meta = {
  id: '4',
  name: '生成中',
  title: '04 生成中',
  motions: [{ name: '4-stream-append', delayMs: 700 }],
}

const answer = generation.answer

export default function StreamingScreen({
  native,
  theme,
  reducedMotion,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [revealed, setRevealed] = useState(answer.length)
  const timer = useRef<number | null>(null)

  const stream = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current)
    if (reducedMotion) {
      setRevealed(answer.length)
      return
    }
    // Start from most of the line: the append is what this screen shows, and a hidden window's
    // first painted frame is more useful with words in it than with a bare cursor.
    let count = Math.floor(answer.length * 0.55)
    setRevealed(count)
    timer.current = window.setInterval(() => {
      count += 2
      setRevealed(Math.min(count, answer.length))
      if (count >= answer.length && timer.current !== null) {
        window.clearInterval(timer.current)
        timer.current = null
      }
    }, 55)
  }, [reducedMotion])

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current)
      timer.current = null
    }
  }, [])

  useEffect(() => {
    registerMotion({ '4-stream-append': stream })
  }, [registerMotion, stream])

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title={currentConversation.title}
        meta="5 轮"
        tab="branches"
        onTabChange={() => undefined}
        inspectorOpen={false}
        onToggleInspector={() => undefined}
        onNewConversation={() => undefined}
      />

      <div className="plates">
        <Sidebar selectedConversation="temperature" />

        <section className="plate plate--main plate--main-body">
          <div className="reading-scroll" data-reading="">
            <div className="reading">
              <Message role="user">{generation.question}</Message>
              <Message role="assistant">
                <div className="process-row conv-process">{generation.process}</div>
                <p>
                  {answer.slice(0, revealed)}
                  <StreamingCursor />
                </p>
              </Message>
            </div>
          </div>
          <div className="composer-dock">
            <Composer generating onStop={() => undefined} onSend={stream} />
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
