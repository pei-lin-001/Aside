import { describeError } from '../../../shared/errors'
import { sessionProjectId } from '../../../shared/docRef'
import type {
  ManuscriptImportResult,
  ImportPlaceholder,
  ManuscriptRecord,
  ManuscriptRow,
  Session
} from '../../../shared/types'
import {
  resolveManuscriptFilter,
  withManuscriptTitle,
  type DocumentJson,
  type ManuscriptFilter
} from '../../../shared/writing/manuscripts'
import { createSession } from '../session'
import { parkSession } from '../streamRuns'
import { flushAutosave } from '../writing/autosave'
import { reportError } from './notice'
import { returnFrom, returnTarget, sessionOfManuscript } from './ownedConversation'
import type { ManuscriptSlice, SliceCreator } from './types'

/** The first read of the list once per window; a filter change re-reads it. */
let listing = false

/**
 * 文稿: the list and the open manuscript, as the window knows them.
 *
 * The main process owns the folders and the files; this slice keeps the rows the
 * list shows, opens one manuscript into the middle column, and owns the save
 * state the head prints. The autosave debounce itself lives in `autosave.ts`
 * because it also has to answer "the reader left — write first".
 */
export const manuscriptSlice: SliceCreator<ManuscriptSlice> = (set, get) => ({
  async loadManuscripts() {
    listing = true
    try {
      const rows = await window.api.writing.list(get().manuscriptFilter)
      set({ manuscripts: rows })
    } catch (error) {
      reportError(error, { what: '读取文稿列表' })
    } finally {
      listing = false
      set({ manuscriptsReady: true })
    }
  },

  async setManuscriptFilter(filter) {
    const next = resolveManuscriptFilter(filter, get().projects.map((project) => project.id))
    set({ manuscriptFilter: next })
    await get().loadManuscripts()
  },

  showManuscripts() {
    // Leaving an open manuscript is a leave: its last keystroke is written
    // before the list takes the column, exactly as closing the view does.
    if (get().manuscriptDoc) void get().flushManuscript()
    const back = returnFrom(get())
    set({
      view: { kind: 'manuscripts' },
      manuscriptDoc: null,
      manuscriptSave: { state: 'idle' },
      browser: null,
      quickOpen: false,
      docJump: null,
      openDoc: null
    })
    if (!listing) void get().loadManuscripts()
    // The list is not a manuscript's conversation: the screen comes back to
    // the conversation the manuscript took it from.
    if (back) void get().openSession(back.id, { quiet: true, keepMiddle: true })
  },

  /**
   * 新建文稿: in the filter's project, else the open conversation's project,
   * else the first project. A project with no folder on disk throws, and the
   * reader is told which one — creating a manuscript somewhere they did not
   * choose would be worse.
   */
  async createManuscript() {
    const projectId = newManuscriptProject(get())
    if (!projectId) return
    let record
    try {
      record = await window.api.writing.create(projectId)
    } catch (error) {
      get().notifyError(error, { what: '新建文稿' })
      return
    }
    set({ manuscripts: [recordToRow(record), ...get().manuscripts] })
    await get().openManuscript({ projectId, folder: record.folder }, record)
  },

  async renameManuscript(row, title) {
    const words = title.replace(/\s+/g, ' ').trim()
    if (!words) return false
    try {
      const read = await window.api.writing.read({ projectId: row.projectId, folder: row.folder })
      if (read.status !== 'ready' && read.status !== 'invalid')
        throw new Error(`这一份现在读不出来：${row.title}`)
      const document = {
        ...read.record.document,
        doc: withManuscriptTitle(read.record.document.doc as DocumentJson, words)
      }
      await window.api.writing.save({
        projectId: row.projectId,
        folder: row.folder,
        document,
        references: read.record.references
      })
      // The row is the reader's own name immediately; the read below brings the
      // word count and timestamp of the write that just landed.
      set({
        manuscripts: get().manuscripts.map((item) =>
          item.projectId === row.projectId && item.folder === row.folder
            ? { ...item, title: words }
            : item
        )
      })
      // A manuscript already read into memory would otherwise hand the old
      // title back when the reader opens it again, and its next autosave would
      // write that old title over this one.
      const key = `manuscript:${row.projectId}:${row.folder}`
      const openDoc = get().manuscriptDoc
      if (openDoc?.key === key && openDoc.record)
        set({ manuscriptDoc: { ...openDoc, record: { ...openDoc.record, document } } })
      await get().loadManuscripts()
      return true
    } catch (error) {
      reportError(error, { what: '重命名文稿' })
      return false
    }
  },

  /**
   * 文稿 is a place of its own, like the library: opening one from the list
   * must not depend on which conversation happens to be open. The right column
   * is this manuscript's own conversation, listed or still only on screen — not
   * the conversation of its project.
   */
  async openManuscript(ref, record) {
    const key = `manuscript:${ref.projectId}:${ref.folder}`
    // Already open: keep the editor, its selection and its undo history.
    const same = get().manuscriptDoc?.key === key
    // A save still queued for the manuscript being left has to land before the
    // next one takes the screen; the debounce is owned by `autosave.ts`.
    if (!same) await get().flushManuscript()
    // A row whose project is gone has no conversation of its own to show; the
    // read below reports what happened to the folder.
    const state = get()
    if (state.projects.some((project) => project.id === ref.projectId)) {
      // The conversation this manuscript takes the screen from: never another
      // document's, and never the project's own by default.
      const leaving = returnTarget(state)
      const listed = sessionOfManuscript(state.sessions, ref)
      if (listed) await get().openSession(listed.id, { quiet: true, keepMiddle: true })
      else {
        const blank: Session = {
          ...createSession(ref.projectId),
          manuscript: { projectId: ref.projectId, folder: ref.folder }
        }
        // An unwritten blank conversation replaces the one on screen. It parks
        // the runs of the conversation being left exactly as any switch does.
        if (get().session?.id !== blank.id)
          set({
            ...parkSession(get()),
            session: blank,
            focusThreadId: null,
            quickOpen: false,
            browser: null
          })
      }
      set({ ownerReturn: leaving })
    }
    if (same) {
      const live = get().openDoc?.manuscript
      set({
        view: { kind: 'manuscript', doc: ref },
        // The manuscript is the open document: what the right column's questions
        // are about. Its live text arrives from the editor (`setManuscriptLive`).
        openDoc: {
          doc: { kind: 'manuscript', projectId: ref.projectId, folder: ref.folder },
          key,
          status: get().openDoc?.status === 'ready' ? 'ready' : 'loading',
          ...(live ? { manuscript: live } : {})
        }
      })
      return
    }
    set({
      view: { kind: 'manuscript', doc: ref },
      manuscriptDoc: { key, ref, status: record ? 'ready' : 'loading', record },
      manuscriptSave: { state: 'idle' },
      convoOpen: window.innerWidth >= 1040,
      browser: null,
      quickOpen: false,
      // The manuscript is the open document; a file left open behind the list
      // is not, and the right column's question is now about this draft.
      openDoc: {
        doc: { kind: 'manuscript', projectId: ref.projectId, folder: ref.folder },
        key,
        status: record ? 'ready' : 'loading'
      }
    })
    if (!record) await get().readManuscript(ref)
  },

  async readManuscript(ref) {
    const key = `manuscript:${ref.projectId}:${ref.folder}`
    try {
      const result = await window.api.writing.read({ projectId: ref.projectId, folder: ref.folder })
      // A newer view has taken the column; this answer is about something else.
      if (get().manuscriptDoc?.key !== key) return
      if (result.status === 'missing') {
        set({ manuscriptDoc: { key, ref, status: 'missing' } })
        return
      }
      if (result.status === 'version') {
        set({ manuscriptDoc: { key, ref, status: 'version', found: result.found } })
        return
      }
      if (result.status === 'invalid') {
        set({
          manuscriptDoc: {
            key,
            ref,
            status: 'invalid',
            record: result.record,
            problems: result.problems
          }
        })
        return
      }
      set({ manuscriptDoc: { key, ref, status: 'ready', record: result.record } })
    } catch (error) {
      if (get().manuscriptDoc?.key !== key) return
      set({
        manuscriptDoc: {
          key,
          ref,
          status: 'error',
          error: describeError(error, { what: '打开文稿' }).text
        }
      })
    }
  },

  closeManuscript() {
    // Leaving the column must not lose the last keystroke: flush, then leave.
    void get().flushManuscript()
    const back = returnFrom(get())
    set({
      view: { kind: 'conversation' },
      manuscriptDoc: null,
      manuscriptSave: { state: 'idle' },
      openDoc: null
    })
    // A manuscript's conversation has no row in the rail, so closing the view
    // is leaving it: the conversation it took the screen from comes back.
    if (back) void get().openSession(back.id, { quiet: true, keepMiddle: true })
  },

  async flushManuscript() {
    await flushAutosave()
  },

  setManuscriptSave(save) {
    set({ manuscriptSave: save })
  },

  /**
   * The editor's current document, for the next question. Written on every
   * change: a question sent between two autosaves must carry what is on screen,
   * and a closed view drops it so the conversation stops talking about a draft
   * nobody is looking at.
   */
  setManuscriptLive(live) {
    const open = get().openDoc
    if (!open || open.doc.kind !== 'manuscript') return
    const { manuscript: _previous, ...rest } = open
    set({ openDoc: { ...rest, ...(live ? { status: 'ready' as const, manuscript: live } : {}) } })
  },

  async removeManuscript(row) {
    // A deleted manuscript must not be written back by a save in flight.
    await get().flushManuscript()
    try {
      await window.api.writing.trash({ projectId: row.projectId, folder: row.folder })
    } catch (error) {
      get().notifyError(error, { what: '删除文稿' })
      return
    }
    const open = get().manuscriptDoc
    if (open?.ref.projectId === row.projectId && open.ref.folder === row.folder) {
      set({
        view: { kind: 'manuscripts' },
        manuscriptDoc: null,
        manuscriptSave: { state: 'idle' },
        openDoc: null
      })
    }
    set((state) => ({
      manuscripts: state.manuscripts.filter(
        (item) => !(item.projectId === row.projectId && item.folder === row.folder)
      )
    }))
    // The conversation belongs to the manuscript: deleting the manuscript
    // deletes it, by the same store path the rail's row takes, so a run in it
    // is stopped and a queued save cannot write the file back. The document's
    // own return takes the screen first, or the delete would fall back to
    // another conversation.
    const own = sessionOfManuscript(get().sessions, row)
    if (!own) return
    const back = returnFrom(get())
    if (back) await get().openSession(back.id, { quiet: true, keepMiddle: true })
    await get().removeSession(own.id)
  },

  revealManuscript(row) {
    void window.api.writing
      .reveal({ projectId: row.projectId, folder: row.folder })
      .catch((error: unknown) => get().notifyError(error, { what: '在访达中显示' }))
  },

  // import & history --------------------------------------------------------
  // The placeholder row, the import itself, and the versions a manuscript
  // keeps. The folders and the snapshots are the main process's; this slice
  // only decides what the list shows while an import is running and which
  // manuscript a history read is about.

  async importDraft(path, others = 0) {
    // One import at a time per window: a second file dropped on the list while
    // the first is still reading would make the reader wait behind it with no
    // sign of which one the spinner belongs to. The second is refused aloud
    // rather than swallowed.
    const state = get()
    // A failed row is the answer to the last file, not an import in flight: a
    // second file must be able to replace it. Only a running read refuses one.
    if (state.manuscriptImport && !state.manuscriptImport.error) {
      get().notifyError(new Error('上一个导入还没完成'), { what: '导入 Word' })
      return null
    }
    // The same project 新建 would land in, decided by the same function: the
    // reader pressed 导入 next to 新建, so they must not disagree.
    const projectId = newManuscriptProject(state)
    if (!projectId) {
      get().notifyError(new Error('先添加一个项目'), { what: '导入 Word' })
      return null
    }
    const placeholder: ImportPlaceholder = {
      id: `import:${Date.now()}`,
      projectId,
      fileName: fileNameOf(path)
    }
    set({ manuscriptImport: placeholder })
    try {
      const result = await window.api.writing.importDraft({ projectId, path })
      // The row the folder just became takes the placeholder's place, and the
      // import opens the manuscript: the reader asked for this draft, not for a
      // list row they would have to find.
      const row = importResultToRow(result)
      set((current) => ({
        manuscriptImport: null,
        manuscripts: [row, ...current.manuscripts.filter((item) => !sameRow(item, row))]
      }))
      await get().openManuscript({ projectId: result.projectId, folder: result.folder })
      // Warnings are the importer's own short counts ("3 条修订已按接受处理"); the
      // remaining files and the pictures are the two other things a reader needs
      // to know about a draft that arrived.
      const said = [...result.warnings]
      if (result.assets) said.unshift(`${result.assets} 张图`)
      if (others > 0) said.push(`另有 ${others} 个文件未导入`)
      if (said.length) get().notify(said.join(' · '))
      return result
    } catch (error) {
      // The placeholder stays, with the reason on it: the list is where the
      // reader was, and a notice would be gone in six seconds while they are
      // looking at the file they tried. Its × clears it, and the next import
      // replaces it with its own running row.
      const reason = describeError(error, { what: '导入 Word' }).text
      set((current) =>
        current.manuscriptImport
          ? { manuscriptImport: { ...current.manuscriptImport, error: reason } }
          : {}
      )
      return null
    }
  },

  async pickAndImportDraft() {
    const importing = get().manuscriptImport
    if (importing && !importing.error) return null
    let path: string | null = null
    try {
      path = await window.api.writing.pickDraft()
    } catch (error) {
      get().notifyError(error, { what: '导入 Word' })
      return null
    }
    if (!path) return null
    return get().importDraft(path)
  },

  dismissImport() {
    set({ manuscriptImport: null })
  },

  async listHistory(ref) {
    try {
      return await window.api.writing.listHistory({
        projectId: ref.projectId,
        folder: ref.folder
      })
    } catch (error) {
      get().notifyError(error, { what: '读取历史' })
      return []
    }
  },

  async readHistory(ref, id) {
    try {
      return await window.api.writing.readHistory({
        projectId: ref.projectId,
        folder: ref.folder,
        id
      })
    } catch (error) {
      get().notifyError(error, { what: '打开历史版本' })
      return null
    }
  },

  async snapshotHistory(ref, document, references, reason) {
    try {
      await window.api.writing.snapshotHistory({
        projectId: ref.projectId,
        folder: ref.folder,
        document,
        references,
        reason
      })
      return true
    } catch (error) {
      get().notifyError(error, { what: '保存历史版本' })
      return false
    }
  }
})

/** The list's row for a manuscript the window just created. */
export function recordToRow(record: ManuscriptRecord): ManuscriptRow {
  return {
    projectId: record.projectId,
    folder: record.folder,
    title: record.title,
    // A new manuscript has one empty paragraph; the count follows the title's
    // own words as soon as the editor saves.
    words: 0,
    updatedAt: record.updatedAt
  }
}

/** The list's row for a draft that just arrived: its words are the draft's own. */
export function importResultToRow(result: ManuscriptImportResult): ManuscriptRow {
  return {
    projectId: result.projectId,
    folder: result.folder,
    title: result.title,
    words: 0,
    updatedAt: Date.now()
  }
}

function sameRow(a: ManuscriptRow, b: ManuscriptRow): boolean {
  return a.projectId === b.projectId && a.folder === b.folder
}

/**
 * Which project 新建 — and therefore 导入 Word — puts a new manuscript in: the
 * list's filter, else the open conversation's project, else the first one.
 *
 * One function rather than two copies: the two buttons sit beside each other,
 * and a reader who pressed one at a given moment means the same project by the
 * other. `null` means no project is open at all.
 */
export function newManuscriptProject(state: {
  manuscriptFilter: ManuscriptFilter
  session: Session | null
  projects: ReadonlyArray<{ id: string }>
}): string | null {
  const filterProject =
    state.manuscriptFilter.kind === 'project' ? state.manuscriptFilter.projectId : undefined
  return (
    filterProject ??
    (state.session ? sessionProjectId(state.session) : undefined) ??
    state.projects[0]?.id ??
    null
  )
}

/** A path's last segment: the file's name, for the placeholder row. */
export function fileNameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}
