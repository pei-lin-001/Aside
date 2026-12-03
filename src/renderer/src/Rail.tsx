import { useMemo, useState } from 'react'
import { relativeStamp } from '../../shared/notes'
import { sessionProjectId } from '../../shared/docRef'
import type { Project, Session, SessionMeta } from '../../shared/types'
import { Icon } from './icons/Icon'
import { DragStrip } from './DragStrip'
import { InlineText } from './inlineRender'
import { inlinePlain } from './inlineText'
import { askConfirm } from './Confirm'
import { hasDraftForSession } from './composerDraft'
import { useNow } from './relativeClock'
import { isEmptyConversation } from './session'
import { Spinner } from './Spinner'
import { generatingSessionIds } from './streamRuns'
import { useChat } from './store'
import { paperCount } from './papersList'
import { PresenceList } from './PresenceList'
import { Row } from './Row'

/** Whether the loose conversations are folded; a reader choice, so it survives restarts. */
const CHATS_KEY = 'study-rail-chats'
const PROJECTS_KEY = 'study-rail-projects'

/** Only the spans that print a time subscribe to the clock; the list does not. */
function RailDate({ at }: { at: number }) {
  const now = useNow()
  return <span className="rail-date">{relativeStamp(at, now)}</span>
}

/**
 * Whether deleting this conversation would lose anything: its messages and
 * asides are in its file, notes name it, and a composer may still hold an
 * unsent sentence. Attachment bytes ride on message nodes and capture threads,
 * so the session's own content already covers them.
 */
async function conversationEmpty(id: string): Promise<boolean> {
  const current = useChat.getState().session
  let session: Session | null = current?.id === id ? current : null
  if (!session) {
    try {
      session = await window.api.loadSession(id)
    } catch {
      // Without the file there is no way to know; ask as before.
      return false
    }
  }
  if (!session) return false
  let notes = 0
  try {
    notes = (await window.api.listNotes()).filter((note) => note.sessionId === id).length
  } catch {
    return false
  }
  return isEmptyConversation(session, { notes, draft: hasDraftForSession(id) })
}

export function Rail({ onFold, folded }: { onFold: () => void; folded: boolean }) {
  const sessions = useChat((s) => s.sessions)
  const projects = useChat((s) => s.projects)
  // Only the ids matter to this list, and the run map changes when one starts
  // or ends (and once when the first token arrives), never per delta.
  const runs = useChat((s) => s.runs)
  const generating = useMemo(() => generatingSessionIds(runs), [runs])
  // Only the id matters here: subscribing to the whole session would re-render
  // this list on every streamed frame.
  const currentId = useChat((s) => s.session?.id)
  // The one project whose files this conversation may browse. A legacy file
  // session names it in `session.doc`; a plain conversation has none.
  const currentProject = useChat((s) => (s.session ? sessionProjectId(s.session) : undefined))
  const openSession = useChat((s) => s.openSession)
  const browserProject = useChat((s) => s.browser?.projectId)
  const openBrowser = useChat((s) => s.openBrowser)
  const closeBrowser = useChat((s) => s.closeBrowser)
  const newSession = useChat((s) => s.newSession)
  const removeSession = useChat((s) => s.removeSession)
  const addProject = useChat((s) => s.addProject)
  const removeProject = useChat((s) => s.removeProject)
  const setSettingsOpen = useChat((s) => s.setSettingsOpen)
  const papers = useChat((s) => s.papers)
  const viewKind = useChat((s) => s.view.kind)
  // Which document the middle column holds, read from the view and not from the
  // session: the two can disagree for a moment while a paper loads (the column
  // is the paper while the session is still the conversation it took the screen
  // from), and a rail that followed the session then showed two solid places
  // (U25). `docs/model.md` §四: the fill belongs to what the middle column shows.
  const middleDoc = useChat((s) => (s.view.kind === 'file' ? s.view.doc.kind : null))
  // A paper open in the middle is a place inside the library (docs/model.md §四).
  const inPaper = middleDoc === 'paper'
  const libraryHere = viewKind === 'library' || inPaper
  const showLibrary = useChat((s) => s.showLibrary)
  const showManuscripts = useChat((s) => s.showManuscripts)
  const manuscripts = useChat((s) => s.manuscripts)
  const mac = window.api.platform === 'darwin'
  const [foldedProjects, setFoldedProjects] = useState<string[]>([])
  const [chatsOpen, setChatsOpen] = useState(() => localStorage.getItem(CHATS_KEY) !== 'closed')
  const [projectsOpen, setProjectsOpen] = useState(
    () => localStorage.getItem(PROJECTS_KEY) !== 'closed'
  )

  /** An empty conversation is deletable without a question: nothing would be lost. */
  const deleteChat = async (session: SessionMeta) => {
    if (!(await conversationEmpty(session.id))) {
      const title = session.title || '未命名的钻研'
      const yes = await askConfirm({
        title: `删除「${title}」？`,
        detail: '这场对话的全文会从磁盘上删除。'
      })
      if (!yes) return
    }
    await removeSession(session.id)
  }

  // A chat whose project is gone is still readable; it falls back to the top list.
  const known = new Set(projects.map((project) => project.id))
  // A paper's or a manuscript's conversation belongs to it, not to the rail.
  const listed = sessions.filter((session) => !session.paper && !session.manuscript)
  const loose = listed.filter((session) => !session.projectId || !known.has(session.projectId))

  const row = (session: SessionMeta, nested: boolean) => {
    const title = session.title || '未命名的钻研'
    // `is-active` is the conversation the right column is using: weight, no
    // fill. `is-here` is the rail's one solid place, and it belongs to whatever
    // the middle column is showing: the conversation itself, or a project file,
    // which belongs to the conversation that opened it. A paper and a manuscript
    // are not conversations — they are places, and their entry takes the fill
    // (U16, U25).
    const here = currentId === session.id && (viewKind === 'conversation' || (viewKind === 'file' && !inPaper))
    return (
      // A conversation row is sorted by recency, so a new one, a delete or a
      // rename that moves it is a place change for everything below: `layout`
      // is what makes those rows slide instead of jump. Arriving and leaving go
      // through `.row-in` and Row's own exit, the same as every other list.
      <Row key={session.id} layout>
        <div
          className={`rail-item ${nested ? 'rail-item-nested' : ''} ${currentId === session.id ? 'is-active' : ''} ${here ? 'is-here' : ''}`}
          data-session-id={session.id}
          data-landmark="rail-row"
        >
          <button
            className="rail-open"
            onClick={() => void openSession(session.id)}
            // The hover name is the title as words: no dollars, no asterisks.
            title={inlinePlain(session.title || '未命名的钻研', 80)}
          >
            {/* A title is model-written: a formula in it is typeset, not printed. */}
            <InlineText text={title} className="rail-title" max={80} />
            <span className="rail-meta">
              <RailDate at={session.updatedAt} />
              {generating.has(session.id) && <Spinner label="正在生成" />}
            </span>
          </button>
          <button
            className="rail-del"
            aria-label="删除这场对话"
            data-name="删除对话"
            onClick={() => void deleteChat(session)}
          >
            <Icon name="trash" size="sm" />
          </button>
        </div>
      </Row>
    )
  }

  const toggleProject = (project: Project) =>
    setFoldedProjects((previous) =>
      previous.includes(project.id)
        ? previous.filter((id) => id !== project.id)
        : [...previous, project.id]
    )

  /**
   * A project's files belong to its conversations: only the current project's
   * name opens the file browser. Every other name — and the folder glyph in
   * it — is the group's disclosure, exactly like the chevron, not a browser
   * door. A plain conversation therefore browses none of them.
   *
   * The row is the popover's trigger, so it toggles: pressing it while its
   * popover is open closes it. The store opens on every call, so the toggle is
   * decided here, from the state the row is rendered with.
   */
  const activateProject = (project: Project) => {
    if (browserProject === project.id) closeBrowser()
    else openBrowser(project.id)
  }

  const toggleChats = () => {
    const next = !chatsOpen
    setChatsOpen(next)
    localStorage.setItem(CHATS_KEY, next ? 'open' : 'closed')
  }

  /**
   * 论文库: the library is a place in the middle column, so the entry is
   * always a door — pressing it while it is open keeps the reader there rather
   * than folding to nothing. A conversation opened from the lists below leaves
   * it, which is what makes those rows the way back.
   */
  const openLibrary = () => {
    if (viewKind === 'library') return
    showLibrary()
  }

  /**
   * 文稿: like the library, a place in the middle column, so the entry is a door
   * rather than a fold. A conversation opened from below leaves it, which is
   * what makes those rows the way back.
   */
  const openManuscripts = () => {
    showManuscripts()
  }

  // Starting a conversation should reveal it, even if the list was folded.
  const startChat = () => {
    if (!chatsOpen) {
      setChatsOpen(true)
      localStorage.setItem(CHATS_KEY, 'open')
    }
    void newSession()
  }

  const showProjects = (next: boolean) => {
    setProjectsOpen(next)
    localStorage.setItem(PROJECTS_KEY, next ? 'open' : 'closed')
  }

  // A folder just opened should be seen, even if the section was folded.
  const openFolder = () => {
    showProjects(true)
    void addProject()
  }

  const chatsIn = (project: Project) => listed.filter((session) => session.projectId === project.id)

  /**
   * A project owns its conversations: they are deleted with it. The folder on
   * disk is never touched, so nothing the model or the reader wrote there is lost.
   */
  const remove = async (project: Project) => {
    const count = chatsIn(project).length
    const yes = await askConfirm({
      title: `移除项目「${project.name}」？`,
      detail: `${count ? `其中 ${count} 个对话会一起删除。` : ''}磁盘上的文件夹不会被删除。`
    })
    if (yes) await removeProject(project.id)
  }

  return (
    <aside className={`rail ${mac ? 'rail-mac' : ''}`} inert={folded} data-landmark="rail">
      <DragStrip />
      <div className="rail-head">
        <span className="rail-mark">旁问</span>
        <div className="rail-acts">
          <button
            className="rail-fold"
            onClick={onFold}
            aria-label="收起对话列表"
            aria-expanded
            data-name="收起对话列表"
          >
            <Icon name="panel" />
          </button>
          <button className="rail-new" onClick={startChat} aria-label="新对话" data-name="新对话">
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <nav className="rail-nav" aria-label="入口">
        <button
          type="button"
          className={`rail-entry${libraryHere ? ' is-here' : ''}`}
          data-landmark="rail-entry"
          aria-label="论文库"
          aria-current={viewKind === 'library' ? 'page' : undefined}
          onClick={openLibrary}
        >
          <Icon name="library" size="sm" />
          <span className="rail-entry-label">论文库</span>
          <span className="rail-entry-count">{paperCount(papers)}</span>
        </button>
        <button
          type="button"
          className={`rail-entry${viewKind === 'manuscripts' || viewKind === 'manuscript' ? ' is-here' : ''}`}
          data-landmark="rail-entry"
          aria-label="文稿"
          aria-current={
            viewKind === 'manuscripts' || viewKind === 'manuscript' ? 'page' : undefined
          }
          onClick={openManuscripts}
        >
          <Icon name="book" size="sm" />
          <span className="rail-entry-label">文稿</span>
          <span className="rail-entry-count">{manuscripts.length}</span>
        </button>
      </nav>
      <div className="rail-list">
        <div className="rail-section">
          <button
            type="button"
            className="rail-label rail-label-toggle"
            aria-expanded={projects.length > 0 ? projectsOpen : undefined}
            onClick={() => projects.length > 0 && showProjects(!projectsOpen)}
          >
            <Icon name="folder" size="sm" />
            <span className="rail-label-text">项目</span>
            {projects.length > 0 && <Icon name="chevron" size="sm" className="rail-chevron" />}
          </button>
          <button
            type="button"
            className="rail-section-add"
            onClick={openFolder}
            aria-label="打开文件夹"
            data-name="打开文件夹"
          >
            <Icon name="folder-plus" size="sm" />
          </button>
        </div>
        <div className={`disclose${projectsOpen ? ' is-open' : ''}`}>
          <div>
            <PresenceList>
              {projects.map((project) => {
                const open = !foldedProjects.includes(project.id)
                // A folded group still reports work: its conversations are out of
                // sight, so the row itself carries the mark.
                const working = !open && chatsIn(project).some((meta) => generating.has(meta.id))
                return (
                  // A project is a group with rows inside it; adding or removing
                  // one moves the groups below, so it is laid out like a row.
                  <Row key={project.id} layout className="rail-project">
                    <div className="rail-project-row" data-landmark="rail-project">
                      {currentProject === project.id ? (
                        <button
                          className="rail-project-open"
                          onClick={() => activateProject(project)}
                          title={project.root}
                          aria-expanded={browserProject === project.id}
                          data-browser-anchor={project.id}
                        >
                          <Icon name="folder" size="sm" />
                          <span className="rail-project-name">{project.name}</span>
                        </button>
                      ) : (
                        <>
                          {/* Not the conversation's project: the folder is a plain
                              glyph, and only the name discloses the group. */}
                          <span className="rail-project-glyph" aria-hidden="true">
                            <Icon name="folder" size="sm" />
                          </span>
                          <button
                            type="button"
                            className="rail-project-toggle"
                            onClick={() => toggleProject(project)}
                            aria-expanded={open}
                          >
                            <span className="rail-project-name">{project.name}</span>
                          </button>
                        </>
                      )}
                      {working && <Spinner label="正在生成" />}
                      <button
                        className="rail-del rail-project-new"
                        aria-label="在这个项目里新开对话"
                        data-name="新对话"
                        onClick={() => void newSession(project.id)}
                      >
                        <Icon name="plus" size="sm" />
                      </button>
                      <button
                        className="rail-del rail-project-del"
                        aria-label={`移除项目「${project.name}」`}
                        data-name="移除项目"
                        onClick={() => void remove(project)}
                      >
                        <Icon name="trash" size="sm" />
                      </button>
                      {/* The current project's name opens its files; another
                          project's name folds the group like this chevron. */}
                      <button
                        type="button"
                        className="rail-chevron-end"
                        aria-expanded={open}
                        aria-label={open ? '收起项目' : '展开项目'}
                        data-name={open ? '收起项目' : '展开项目'}
                        onClick={() => toggleProject(project)}
                      >
                        <Icon name="chevron" size="sm" className="rail-chevron" />
                      </button>
                    </div>
                    <div className={`disclose${open ? ' is-open' : ''}`}>
                      <div>
                        <PresenceList>
                          {chatsIn(project).map((session) => row(session, true))}
                        </PresenceList>
                      </div>
                    </div>
                  </Row>
                )
              })}
            </PresenceList>
          </div>
        </div>

        {loose.length > 0 && (
          <>
            <button
              type="button"
              className="rail-label rail-label-toggle"
              aria-expanded={chatsOpen}
              onClick={toggleChats}
            >
              <Icon name="chat" size="sm" />
              <span className="rail-label-text">对话</span>
              <Icon
                name="chevron"
                size="sm"
                className="rail-chevron"
              />
            </button>
            {/* A group folds by its own height, with the rows still mounted:
                folding a section is not deleting its conversations, and the
                rows must come back to where they were without rebuilding. */}
            <div className={`disclose${chatsOpen ? ' is-open' : ''}`}>
              <div>
                <PresenceList>{loose.map((session) => row(session, false))}</PresenceList>
              </div>
            </div>
          </>
        )}

      </div>
      <div className="rail-foot">
        <button
          className="ghost ghost-icon rail-settings"
          onClick={() => setSettingsOpen(true)}
          aria-keyshortcuts="Meta+, Control+,"
        >
          <Icon name="settings" size="sm" />
          <span className="rail-settings-label">设置</span>
          <kbd className="rail-kbd">⌘,</kbd>
        </button>
      </div>
    </aside>
  )
}
