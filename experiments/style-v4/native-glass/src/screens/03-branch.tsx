import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { branchDetail, branches, currentConversation, notes } from '@/content'
import { Composer } from '@/shell/Composer'
import { ControlBar } from '@/shell/ControlBar'
import { BranchList } from '@/shell/BranchList'
import { Inspector } from '@/shell/Inspector'
import { MainConversation } from '@/shell/MainConversation'
import { StreamingCursor } from '@/shell/Message'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow, type InspectorTab } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'

export const meta = { id: '3', motions: [{ name: '3-inspector-open', delayMs: 620 }, { name: '3-tab-slide', delayMs: 90 }], name: '分支', title: '03 分支' }

export default function BranchScreen({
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
  const [mode, setMode] = useState<'detail' | 'list'>('detail')

  useEffect(() => {
    registerMotion({
      '3-inspector-open': () => {
        setInspectorOpen(false)
        window.setTimeout(() => setInspectorOpen(true), 450)
      },
      '3-tab-slide': () => setTab((current) => (current === 'branches' ? 'notes' : 'branches')),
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
            markSource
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
          count={
            tab === 'branches'
              ? mode === 'detail'
                ? `1/${branches.length}`
                : undefined
              : `${notes.length} 条`
          }
          reducedMotion={reducedMotion}
          onBack={tab === 'branches' && mode === 'detail' ? () => setMode('list') : undefined}
        >
          <div className="inspector-body">
            <div className="inspector-scroll">
              {tab === 'branches' ? (
                mode === 'detail' ? (
                  <>
                    <blockquote className="detail-source">“{branchDetail.source}”</blockquote>
                    <div className="detail-meta mt-2">继承 {branchDetail.inherited} 条消息</div>

                    <div className="mt-5">
                      {branchDetail.rounds.map((round) => (
                        <div key={round.question} className="detail-round">
                          <p className="q">{round.question}</p>
                          <p className="a">
                            {round.answer}
                            {'streaming' in round && round.streaming && <StreamingCursor />}
                          </p>
                          {'streaming' in round && round.streaming && (
                            <div className="process-row">{branchDetail.process}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <BranchList
                    branches={branches}
                    onOpen={(id) => {
                      const branch = branches.find((item) => item.id === id)
                      if (branch && !branch.empty) setMode('detail')
                    }}
                  />
                )
              ) : (
                notes.map((note) => (
                  <div key={note.id} className="note-item">
                    <div className="note-text">
                      {note.marker ? <span className="marker-text">{note.text}</span> : note.text}
                    </div>
                    <div className="note-source">{note.source}</div>
                  </div>
                ))
              )}
            </div>

            {tab === 'branches' && mode === 'detail' && (
              <div className="inspector-foot">
                <Composer compact placeholder="继续问…" />
              </div>
            )}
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
