import { describeError } from '../../../shared/errors'
import { sessionProjectId } from '../../../shared/docRef'
import type { ManuscriptRecord, ManuscriptRow } from '../../../shared/types'
import { resolveManuscriptFilter } from '../../../shared/writing/manuscripts'
import { followProject } from '../manuscriptOpen'
import { flushAutosave } from '../writing/autosave'
import { reportError } from './notice'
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
    set({
      view: { kind: 'manuscripts' },
      manuscriptDoc: null,
      manuscriptSave: { state: 'idle' },
      browser: null,
      quickOpen: false,
      docJump: null
    })
    if (!listing) void get().loadManuscripts()
  },

  /**
   * 新建文稿: in the filter's project, else the open conversation's project,
   * else the first project. A project with no folder on disk throws, and the
   * reader is told which one — creating a manuscript somewhere they did not
   * choose would be worse.
   */
  async createManuscript() {
    const { manuscriptFilter, projects, session } = get()
    const filterProject =
      manuscriptFilter.kind === 'project' ? manuscriptFilter.projectId : undefined
    const projectId =
      filterProject ??
      (session ? sessionProjectId(session) : undefined) ??
      projects[0]?.id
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

  /**
   * 文稿 is a place of its own, like the library: opening one from the list
   * must not depend on which conversation happens to be open. The window
   * follows the manuscript's project first — the conversation already there,
   * that project's latest one, or a new one when the project has none.
   */
  async openManuscript(ref, record) {
    const key = `manuscript:${ref.projectId}:${ref.folder}`
    // Already open: keep the editor, its selection and its undo history.
    const same = get().manuscriptDoc?.key === key
    // A save still queued for the manuscript being left has to land before the
    // next one takes the screen; the debounce is owned by `autosave.ts`.
    if (!same) await get().flushManuscript()
    // A row whose project is gone has no conversation to show either; the read
    // below reports what happened to the folder, and no conversation is made
    // for a project that is not in the list anymore.
    if (get().projects.some((project) => project.id === ref.projectId))
      await followProject(
        { session: get().session, projectId: ref.projectId, conversations: get().sessions },
        {
          // The middle column is the manuscript's in a moment: the switch must
          // not put the project's last file there on the way, and a quiet read
          // failure becomes a new conversation rather than a notice about one.
          open: (id) => get().openSession(id, { quiet: true, keepMiddle: true }),
          start: (projectId) => get().newSession(projectId, { keepMiddle: true })
        }
      )
    if (same) {
      set({ view: { kind: 'manuscript', doc: ref }, openDoc: null })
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
      // is not, and the right column's aside must not read its text.
      openDoc: null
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
    set({ view: { kind: 'conversation' }, manuscriptDoc: null, manuscriptSave: { state: 'idle' } })
  },

  async flushManuscript() {
    await flushAutosave()
  },

  setManuscriptSave(save) {
    set({ manuscriptSave: save })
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
      set({ view: { kind: 'manuscripts' }, manuscriptDoc: null, manuscriptSave: { state: 'idle' } })
    }
    set((state) => ({
      manuscripts: state.manuscripts.filter(
        (item) => !(item.projectId === row.projectId && item.folder === row.folder)
      )
    }))
  },

  revealManuscript(row) {
    void window.api.writing
      .reveal({ projectId: row.projectId, folder: row.folder })
      .catch((error: unknown) => get().notifyError(error, { what: '在访达中显示' }))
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
