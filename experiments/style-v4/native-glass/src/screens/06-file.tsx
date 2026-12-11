import { Tick02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { notesFile } from '@/content'
import { ControlBar } from '@/shell/ControlBar'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import { DocConversation } from './doc/DocConversation'
import { notesConversation } from './doc/copy'
import './doc/doc.css'

export const meta = { id: '6', name: 'notes.md', title: '06 notes.md' }

const noop = () => undefined

/** Opening a project file: the file fills the middle plate, its conversation the right one. */
export default function FileScreen({
  native,
  theme,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
}: ScreenProps) {
  const [quoteLead, quoteSelection] = notesFile.quote.split('：')

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title="notes.md"
        subtitle="Transformer 精读"
        controls="none"
        tab="notes"
        onTabChange={noop}
        inspectorOpen={false}
        onToggleInspector={noop}
        onNewConversation={noop}
      />

      <div className="plates">
        <Sidebar selectedConversation="" selectedFile="notes" />

        <section className="plate plate--main plate--main-body">
          <div className="doc-file-scroll" data-reading="">
            <article className="doc-md">
              <h1>{notesFile.title}</h1>

              {notesFile.sections.map((section) => (
                <section key={section.heading}>
                  <h2>{section.heading}</h2>
                  {section.items.some((item) => item.done !== null) ? (
                    <ul className="doc-task">
                      {section.items.map((item) => (
                        <li key={item.text}>
                          <span
                            className="doc-check"
                            data-done={item.done ? 'true' : 'false'}
                            role="img"
                            aria-label={item.done ? '已完成' : '未完成'}
                          >
                            {item.done && <HugeiconsIcon icon={Tick02Icon} />}
                          </span>
                          <span className="doc-task-label" data-done={item.done ? 'true' : 'false'}>
                            {item.text}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul>
                      {section.items.map((item) => (
                        <li key={item.text}>{item.text}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}

              <blockquote>
                {quoteLead}：<span className="selected-text">{quoteSelection}</span>
              </blockquote>
            </article>
          </div>
        </section>

        <DocConversation
          source={notesConversation.source}
          question={notesConversation.question}
          answer={notesConversation.answer}
        />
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
