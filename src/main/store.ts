import { app, safeStorage } from 'electron'
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  KeyStatus,
  Note,
  NoteSummary,
  Preset,
  Project,
  Provider,
  Session,
  SessionMeta,
  Settings,
  UsageRecord
} from '../shared/types'
import { sessionNotes } from '../shared/notes'
import {
  deleteNote as deleteNoteFile,
  getNote as getNoteFile,
  listNoteSummaries as listNoteSummariesIn,
  listNotes as listNotesIn,
  saveNote as saveNoteFile,
  searchNotes as searchNotesIn
} from './notesStore'
import { normalizeReading } from '../shared/reading'
import { normalizeTheme } from '../shared/theme'
import {
  isLoopbackBaseURL,
  normalizeProvider,
  providerBinding
} from '../shared/providerConfig'
import { deleteJSONFile, readJSONFile, writeJSONFile } from './atomicJson'
import { cleanTrash, moveToTrash, restoreFromTrash, trashDir } from './trash'
import { referencedAttachmentIds } from '../shared/attachments'
import { finishNotesSweep, readNotesSweepDone } from './migrationMarker'
import { SessionIndexer, entryUsage, sessionMeta } from './sessionIndex'
import { normalizeSession, storedSession } from '../shared/sessionSchema'
import { moveSessionProject, orderSessionRows, pinSession, readerRename } from '../shared/sessionRows'
import {
  isBoundSecret,
  openSecretRecord,
  type SecretCrypto,
  type SecretMap,
  type OpenedSecret
} from './secretRecord'

// Resolved lazily: the app name (and therefore userData) is set in index.ts.
export const sessionsDir = () => join(app.getPath('userData'), 'sessions')
/** Deleted conversations, kept for undo and for the 30-day sweep. */
export const trashDirectory = () => trashDir(app.getPath('userData'))
const settingsPath = () => join(app.getPath('userData'), 'settings.json')
const secretsPath = () => join(app.getPath('userData'), 'secrets.json')
const projectsPath = () => join(app.getPath('userData'), 'projects.json')

/** One index per folder per run; the folder is only known after app.setName. */
let sessionIndexer: SessionIndexer | null = null
const sessionIndex = () => (sessionIndexer ??= new SessionIndexer(sessionsDir()))

export const defaultSettings = (): Settings => ({
  providers: [
    {
      id: 'openai',
      name: 'OpenAI',
      kind: 'openai',
      baseURL: 'https://api.openai.com/v1',
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      kind: 'anthropic',
      baseURL: 'https://api.anthropic.com/v1',
    },
    {
      id: 'deepseek',
      name: 'DeepSeek',
      kind: 'openai',
      baseURL: 'https://api.deepseek.com/v1',
    },
    {
      id: 'ollama-cloud',
      name: 'Ollama Cloud',
      kind: 'ollama',
      baseURL: 'https://ollama.com',
    },
    {
      id: 'ollama',
      name: 'Ollama (本机)',
      kind: 'ollama',
      baseURL: 'http://localhost:11434',
    }
  ],
  presets: [
    {
      id: 'main',
      name: '主思考',
      providerId: 'openai',
      model: 'gpt-5',
      temperature: 0.7,
      contextLimit: 0,
      thinking: ''
    },
    {
      id: 'quick',
      name: '速答',
      providerId: 'deepseek',
      model: 'deepseek-chat',
      temperature: 0.3,
      contextLimit: 0,
      thinking: ''
    }
  ],
  mainPresetId: 'main',
  branchPresetId: 'quick',
  activeSessionId: null
})

const SCHEMA = 4

export async function getSettings(): Promise<Settings> {
  const stored = await readJSONFile<Partial<Settings> | null>(settingsPath(), null)
  const base = defaultSettings()
  if (!stored) return { ...base, schema: SCHEMA }

  const providers = (Array.isArray(stored.providers) ? stored.providers : base.providers).map((provider) =>
      provider.kind === 'openai' && /:11434\/v1\/?$/.test(provider.baseURL)
        ? {
            ...provider,
            kind: 'ollama' as const,
            baseURL: provider.baseURL.replace(/\/v1\/?$/, '')
          }
        : provider
    )

  // v2: profiles created before Ollama Cloud shipped never received that provider.
  if ((stored.schema ?? 1) < 2)
    for (const provider of base.providers)
      if (!providers.some((item) => item.id === provider.id)) providers.push(provider)

  const merged: Settings = {
    ...base,
    ...stored,
    schema: SCHEMA,
    providers,
    // Presets written before context/thinking existed get the neutral defaults.
    presets: (Array.isArray(stored.presets) ? stored.presets : base.presets).map(
      (preset): Preset => ({
        ...preset,
        contextLimit: preset.contextLimit ?? 0,
        // 'off' was the old enum's "nothing"; now '' means "let the model decide".
        thinking: preset.thinking === 'off' ? '' : (preset.thinking ?? '')
      })
    ),
    ...(stored.preferences
      ? {
          preferences: {
            ...stored.preferences,
            // Absent means 跟随系统; written explicitly so the main process can
            // set nativeTheme from the file without guessing.
            theme: normalizeTheme(stored.preferences.theme),
            ...(stored.preferences.reading
              ? { reading: normalizeReading(stored.preferences.reading) }
              : {})
          }
        }
      : {})
  }

  if ((stored.schema ?? 1) < SCHEMA || providers.length !== (stored.providers?.length ?? 0))
    await writeJSONFile(settingsPath(), merged)
  return merged
}

let settingsSaveQueue: Promise<void> = Promise.resolve()

/** Saves whole settings snapshots in call order, after validating every URL. */
export function saveSettings(settings: Settings): Promise<void> {
  const operation = settingsSaveQueue.catch(() => undefined).then(async () => {
    if (!settings || !Array.isArray(settings.providers) || !Array.isArray(settings.presets))
      throw new Error('设置格式无效')
    const ids = new Set<string>()
    const providers = settings.providers.map((provider) => {
      const clean = normalizeProvider(provider)
      if (ids.has(clean.id)) throw new Error(`供应商 id 重复：${clean.id}`)
      ids.add(clean.id)
      return clean
    })
    // A translation model is a pair of ids; a blank half means "the main
    // preset", the same as the field being absent, so it is never stored.
    const { paperTranslateModel, ...rest } = settings
    const clean: Settings = {
      ...rest,
      schema: SCHEMA,
      providers,
      ...(paperTranslateModel?.providerId && paperTranslateModel.model
        ? { paperTranslateModel }
        : {})
    }
    const previous = await getSettings()
    await writeJSONFile(settingsPath(), clean)
    const removed = previous.providers
      .map((provider) => provider.id)
      .filter((id) => !providers.some((provider) => provider.id === id))
    if (removed.length) await deleteKeys(removed)
  })
  settingsSaveQueue = operation
  return operation
}

// --- projects: folders a chat may read and edit ---------------------------

export async function listProjects(): Promise<Project[]> {
  const stored = await readJSONFile<Project[]>(projectsPath(), [])
  // The tool sandbox compares real paths, so a root that is itself a symlink
  // (macOS /tmp → /private/tmp) has to be resolved here as well.
  const resolved = await Promise.all(
    stored.map(async (project) => ({
      ...project,
      root: await realpath(project.root).catch(() => project.root)
    }))
  )
  return resolved.sort((a, b) => a.createdAt - b.createdAt)
}

let projectsQueue: Promise<void> = Promise.resolve()

/**
 * Read-modify-write must not interleave: two overlapping adds would each write
 * the list they read and one project would silently vanish.
 */
export function updateProjects(
  change: (projects: Project[]) => Project[]
): Promise<Project[]> {
  const operation = projectsQueue.catch(() => undefined).then(async () => {
    const next = change(await listProjects())
    await writeJSONFile(projectsPath(), next)
    return next
  })
  projectsQueue = operation.then(
    () => undefined,
    () => undefined
  )
  return operation
}

/**
 * The rail's list, from the index. Reading the index checks every file's size
 * and mtime first, so a session written (or restored) behind its back is
 * re-parsed before this returns; a file this process saved is already right.
 */
export async function listSessions(): Promise<SessionMeta[]> {
  const { entries } = await sessionIndex().load()
  // One order for every place the rail lists rows: pinned first, then newest.
  return orderSessionRows([...entries.values()].map(sessionMeta))
}

/**
 * Every answer on disk that reported usage, from the index. A file that could
 * not be read keeps whatever entry it had: one damaged session must not blank
 * the whole chart.
 */
export async function usageHistory(): Promise<UsageRecord[]> {
  const { entries } = await sessionIndex().load()
  const records: UsageRecord[] = []
  for (const entry of entries.values()) records.push(...entryUsage(entry))
  // Ties are ordered by session so a stable page does not shuffle two answers
  // that share a millisecond.
  return records.sort(
    (a, b) =>
      a.at - b.at ||
      (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)
  )
}

/**
 * The attachments every remaining session references, for the GC pass. Null
 * when a session file could not be read: a caller that deletes files must stop
 * rather than treat that conversation as empty.
 */
export async function sessionAttachmentIds(): Promise<Set<string> | null> {
  const { entries, complete } = await sessionIndex().load()
  if (!complete) return null
  const ids = new Set<string>()
  for (const entry of entries.values()) for (const id of entry.attachmentIds) ids.add(id)
  // A trashed conversation can come back within the notice's lifetime: its
  // attachments are still referenced. An unreadable trash file keeps the GC
  // away rather than losing them.
  const names = await readdir(trashDirectory()).catch((error: NodeJS.ErrnoException) =>
    error.code === 'ENOENT' ? [] : null
  )
  if (!names) return null
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const stored = await readJSONFile<unknown>(join(trashDirectory(), name), undefined)
    if (stored === undefined) return null
    for (const id of referencedAttachmentIds(stored)) ids.add(id)
  }
  return ids
}

/** Count and bytes of the session files, for the data page, without a stat pass. */
export async function sessionStorage(): Promise<{ count: number; bytes: number }> {
  const { entries } = await sessionIndex().load()
  let bytes = 0
  for (const entry of entries.values()) bytes += entry.size
  return { count: entries.size, bytes }
}

function sessionPath(id: string): string {
  // `index` would collide with the index file in the same folder.
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id) || id === 'index')
    throw new Error('会话 id 格式无效')
  return join(sessionsDir(), `${id}.json`)
}

export async function loadSession(id: string): Promise<Session | null> {
  // Reading a conversation is where the move of its old notes finishes; a
  // failure there must not keep the conversation itself from opening.
  await migrateNotes().catch(() => undefined)
  const stored = await readJSONFile<SessionFile | null>(sessionPath(id), null)
  if (!stored) return null
  // Even when the sweep could not run, the conversation must not carry the old
  // field back into later saves.
  delete stored.notes
  // Anchors are mapped here, once, so nothing downstream has to know the file
  // format; a bad anchor or doc is dropped per thread, not per session.
  return normalizeSession(stored)
}

export async function saveSession(session: Session): Promise<void> {
  if (!session || !session.nodes || !session.threads) throw new Error('会话格式无效')
  const kept = keepReaderTitle(session)
  // `storedSession()` throws on a doc that is not a DocRef: a silent drop would
  // leave a document session looking like a plain conversation.
  await writeJSONFile(sessionPath(kept.id), storedSession(kept))
  // The entry is built from the session already in hand, so a save costs one
  // stat, not a re-parse of the file it just wrote.
  await sessionIndex().saved(kept)
}

/**
 * Titles the reader set by hand, for this run. A save that started before the
 * rename (a conversation still loading, a stream snapshot) carries no
 * `renamed` marker; without this it would write the old title back after the
 * rename landed. The map is enough across a run because a fresh renderer reads
 * `renamed` off the file before it can save.
 */
const readerTitles = new Map<string, string>()

function keepReaderTitle(session: Session): Session {
  if (session.renamed === true) {
    readerTitles.set(session.id, session.title)
    return session
  }
  const title = readerTitles.get(session.id)
  if (title === undefined) return session
  return { ...session, title, named: true, renamed: true }
}

/**
 * Read-modify-write on one session file, serialised per id. The session file
 * and its index entry are written the same way `saveSession()` does, so a
 * rename or pin is atomic in disk terms: the index cannot be left describing
 * the old title or the old pin state.
 */
const sessionUpdates = new Map<string, Promise<void>>()

function updateSession(id: string, change: (session: Session) => Session | null): Promise<void> {
  const previous = sessionUpdates.get(id) ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(async () => {
    const session = await loadSession(id)
    if (!session) return
    const next = change(session)
    if (!next || next === session) return
    if (next.renamed === true) readerTitles.set(next.id, next.title)
    await writeJSONFile(sessionPath(id), storedSession(next))
    await sessionIndex().saved(next)
  })
  sessionUpdates.set(id, operation)
  const cleanup = () => {
    if (sessionUpdates.get(id) === operation) sessionUpdates.delete(id)
  }
  void operation.then(cleanup, cleanup)
  return operation
}

/** The reader's title. Empty input leaves the file untouched, `updatedAt` too. */
export function renameSession(id: string, title: string): Promise<void> {
  return updateSession(id, (session) => readerRename(session, title))
}

/** Pinning is a marker, not an edit: the conversation keeps its place in time. */
export function setPinned(id: string, pinned: boolean): Promise<void> {
  return updateSession(id, (session) => pinSession(session, pinned === true))
}

/** Moving changes only the project; the file and the index are written together. */
export function moveSession(id: string, projectId: string | null): Promise<void> {
  return updateSession(id, (session) => moveSessionProject(session, projectId))
}

export async function deleteSession(id: string): Promise<void> {
  readerTitles.delete(id)
  await moveToTrash(sessionPath(id), trashDirectory(), id, Date.now())
  await sessionIndex().deleted(id)
}

/** A bulk delete updates the index once, not once per file. */
export async function deleteSessions(ids: string[]): Promise<void> {
  if (!ids.length) return
  for (const id of ids) {
    readerTitles.delete(id)
    await moveToTrash(sessionPath(id), trashDirectory(), id, Date.now())
  }
  await sessionIndex().deletedMany(ids)
}

/** Deletes without the trash: 清空全部 is the one action that means forever. */
export async function purgeSessions(ids: string[]): Promise<void> {
  if (!ids.length) return
  for (const id of ids) {
    readerTitles.delete(id)
    await deleteJSONFile(sessionPath(id))
  }
  await sessionIndex().deletedMany(ids)
}

/** Puts one trashed conversation back; throws when there is nothing to restore. */
export async function restoreSession(id: string): Promise<void> {
  sessionPath(id)
  const raw = await restoreFromTrash(sessionsDir(), trashDirectory(), id)
  const session = normalizeSession(raw)
  if (!session || session.id !== id) throw new Error('这场对话已不在回收站')
  await sessionIndex().saved(session)
}

/** Startup housekeeping: drop trashed files older than a month. */
export function sweepTrash(): Promise<string[]> {
  return cleanTrash(trashDirectory(), Date.now())
}

// --- notes: a notebook of their own ---------------------------------------

const notesDir = () => join(app.getPath('userData'), 'notes')

/**
 * The notebook. Files and shapes live in `notesStore` (no Electron, so a test
 * can read a temp folder); these are the same calls against the app's folder.
 */
export const listNotes = (): Promise<Note[]> => listNotesIn(notesDir())
export const listNoteSummaries = (): Promise<NoteSummary[]> => listNoteSummariesIn(notesDir())
export const getNote = (id: string): Promise<Note | null> => getNoteFile(notesDir(), id)
export const searchNotes = (query: string): Promise<NoteSummary[]> =>
  searchNotesIn(notesDir(), query)
export const saveNote = (note: Note): Promise<void> => saveNoteFile(notesDir(), note)
export const deleteNote = (id: string): Promise<void> => deleteNoteFile(notesDir(), id)

type SessionFile = Session & { notes?: unknown }

let notesMigration: Promise<void> | null = null

/**
 * The first version kept notes inside each session file. Move them into the
 * notebook once per install; ids and times are kept, so an interrupted move
 * simply resumes — an id already in the notebook is never written twice.
 */
export function migrateNotes(): Promise<void> {
  notesMigration ??= (async () => {
    // The sweep reads every conversation file, so it is skipped once a complete
    // pass has left its marker; a partial one writes no marker and resumes.
    const dir = app.getPath('userData')
    if (await readNotesSweepDone(dir)) return
    await finishNotesSweep(dir, await sweepSessionNotes())
  })().catch((error) => {
    notesMigration = null
    throw error
  })
  return notesMigration
}

/** Resolves false when some file could not be swept, so no marker is written. */
async function sweepSessionNotes(): Promise<boolean> {
  let files: string[]
  try {
    files = await readdir(sessionsDir())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
  let complete = true
  const known = new Set((await listNotes()).map((note) => note.id))
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    const path = join(sessionsDir(), file)
    try {
      // A damaged session is left alone: rewriting it would lose more than the
      // old notes field is worth.
      const stored = await readJSONFile<SessionFile | null>(path, null)
      if (!stored || typeof stored !== 'object' || !('notes' in stored)) continue
      const sessionId = typeof stored.id === 'string' && stored.id ? stored.id : file.slice(0, -5)
      for (const note of sessionNotes(stored.notes, sessionId)) {
        if (known.has(note.id)) continue
        await saveNoteFile(notesDir(), note)
        known.add(note.id)
      }
      // Re-read right before the strip, so a conversation saved while the
      // sweep was working keeps every message it had; only the old field goes.
      const fresh = await readJSONFile<SessionFile | null>(path, null)
      if (!fresh || !('notes' in fresh)) continue
      delete fresh.notes
      await writeJSONFile(path, fresh)
      // The file changed under the index; record it from the object we have.
      await sessionIndex().saved(fresh)
    } catch {
      // One unreadable file must not keep the other notes out of the notebook,
      // but it does keep the marker away: the next launch tries again.
      complete = false
    }
  }
  return complete
}

// --- MinerU key: the same encrypted record as a provider's ----------------

/**
 * The MinerU credential is not a provider: it has no address and no protocol,
 * so its record carries a fixed binding. It uses the same encrypted record, the
 * same `safeStorage` and the same reading rules as a provider key — a separate
 * store would be a second place where a credential could be written in clear.
 */
export const MINERU_SECRET_ID = 'mineru'
const MINERU_BINDING = 'mineru.net/api/v4'

/** Saved/usable, never the key itself: the window has no way to read it back. */
export async function mineruKeyStatus(): Promise<KeyStatus> {
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    if (!Object.prototype.hasOwnProperty.call(secrets, MINERU_SECRET_ID))
      return { saved: false, usable: false }
    if (!safeStorage.isEncryptionAvailable())
      return { saved: true, usable: false, reason: '系统安全存储不可用，读不了已保存的 Key' }
    try {
      const opened = openSecretRecord(secrets[MINERU_SECRET_ID], MINERU_BINDING, secretCrypto())
      if (!opened.key) return { saved: true, usable: false, reason: '保存的 Key 为空，请重新保存' }
      return { saved: true, usable: true }
    } catch (error) {
      return {
        saved: true,
        usable: false,
        reason: `Key 读取失败，请重新保存：${error instanceof Error ? error.message : String(error)}`
      }
    }
  })
}

export function setMineruKey(key: string): Promise<void> {
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    if (!key) {
      delete secrets[MINERU_SECRET_ID]
      await writeSecrets(secrets)
      return
    }
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('系统安全存储不可用，未保存 MinerU key；启用钥匙串或系统凭据存储后重试')
    let encrypted: string
    try {
      encrypted = safeStorage.encryptString(key).toString('base64')
    } catch (error) {
      throw new Error(
        `系统安全存储加密失败，未保存 MinerU key：${error instanceof Error ? error.message : String(error)}`
      )
    }
    secrets[MINERU_SECRET_ID] = { version: 1, binding: MINERU_BINDING, encrypted }
    await writeSecrets(secrets)
  })
}

/**
 * The decrypted MinerU key, or ''. The end-to-end harness has no keychain entry
 * and its MinerU is a local fake, so a fixed credential stands in for the
 * reader's — the same rule `keyForProvider` follows, and only under the test
 * flag.
 */
export async function mineruKey(): Promise<string> {
  if (process.env.ASIDE_E2E === '1' && process.env.ASIDE_E2E_MINERU_KEY)
    return process.env.ASIDE_E2E_MINERU_KEY
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    if (!Object.prototype.hasOwnProperty.call(secrets, MINERU_SECRET_ID)) return ''
    const record = secrets[MINERU_SECRET_ID]
    if (!isBoundSecret(record) && typeof record !== 'string')
      throw new Error('MinerU key 记录格式异常，请重新保存')
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('系统安全存储不可用，读不了 MinerU key；启用钥匙串或系统凭据存储后重试')
    const opened = openSecretRecord(record, MINERU_BINDING, secretCrypto())
    if (opened.migrated) {
      secrets[MINERU_SECRET_ID] = opened.migrated
      await writeSecrets(secrets)
    }
    return opened.key
  })
}

// --- API keys: encrypted at rest through the OS keychain -------------------

export async function readSecrets(): Promise<SecretMap> {
  return readJSONFile<SecretMap>(secretsPath(), {})
}

async function writeSecrets(secrets: SecretMap): Promise<void> {
  await writeJSONFile(secretsPath(), secrets, 0o600)
}

let secretsQueue: Promise<void> = Promise.resolve()

function mutateSecrets<T>(work: () => Promise<T>): Promise<T> {
  const operation = secretsQueue.catch(() => undefined).then(work)
  secretsQueue = operation.then(
    () => undefined,
    () => undefined
  )
  return operation
}

export function deleteKeys(providerIds: string[]): Promise<void> {
  if (!providerIds.length) return Promise.resolve()
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    let changed = false
    for (const id of providerIds) changed = delete secrets[id] || changed
    if (changed) await writeSecrets(secrets)
  })
}

export function setKey(provider: Provider, key: string): Promise<void> {
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    const providerId = String(provider?.id ?? '').trim()
    if (!providerId) throw new Error('供应商 id 不能为空')
    if (!key) {
      delete secrets[providerId]
      await writeSecrets(secrets)
      return
    }

    const clean = normalizeProvider(provider)
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('系统安全存储不可用，未保存 API key；启用钥匙串或系统凭据存储后重试')
    let encrypted: string
    try {
      encrypted = safeStorage.encryptString(key).toString('base64')
    } catch (error) {
      throw new Error(
        `系统安全存储加密失败，未保存 API key：${error instanceof Error ? error.message : String(error)}`
      )
    }
    secrets[providerId] = {
      version: 1,
      binding: providerBinding(clean),
      encrypted
    }
    await writeSecrets(secrets)
  })
}

export async function keyStatus(providers: Provider[]): Promise<Record<string, KeyStatus>> {
  if (!Array.isArray(providers)) throw new Error('供应商列表格式无效')
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    const result: Record<string, KeyStatus> = {}
    for (const provider of providers) {
      if (!Object.prototype.hasOwnProperty.call(secrets, provider.id)) {
        result[provider.id] = { saved: false, usable: isLoopbackBaseURL(provider.baseURL) }
        continue
      }
      const record = secrets[provider.id]
      if (!isBoundSecret(record) && typeof record !== 'string') {
        result[provider.id] = {
          saved: true,
          usable: false,
          reason: '格式异常的 Key 记录已保留但不会发送，请重新保存'
        }
        continue
      }
      let binding: string
      try {
        binding = providerBinding(provider)
      } catch (error) {
        result[provider.id] = {
          saved: true,
          usable: false,
          reason: error instanceof Error ? error.message : String(error)
        }
        continue
      }
      if (isBoundSecret(record) && record.binding !== binding) {
        result[provider.id] = {
          saved: true,
          usable: false,
          reason: '接口协议或地址已变更，重新保存 Key'
        }
        continue
      }
      if (!safeStorage.isEncryptionAvailable()) {
        result[provider.id] = {
          saved: true,
          usable: false,
          reason: '系统安全存储不可用，读不了已保存的 Key'
        }
        continue
      }
      try {
        const opened = openSecretRecord(record, binding, secretCrypto())
        if (!opened.key) {
          result[provider.id] = {
            saved: true,
            usable: false,
            reason: '保存的 API key 为空，请重新保存'
          }
          continue
        }
        result[provider.id] = opened.migrated
          ? { saved: true, usable: true, reason: '旧版 Key' }
          : { saved: true, usable: true }
      } catch (error) {
        result[provider.id] = {
          saved: true,
          usable: false,
          reason: `API key 读取失败，请重新保存：${error instanceof Error ? error.message : String(error)}`
        }
      }
    }
    return result
  })
}

function secretCrypto(): SecretCrypto {
  return {
    decrypt: (encrypted) =>
      safeStorage.decryptString(Buffer.from(encrypted, 'base64')),
    encrypt: (plaintext) =>
      safeStorage.encryptString(plaintext).toString('base64')
  }
}

/**
 * Returns a key after binding it to this exact endpoint. Legacy records have no
 * historical address, so their first real use adopts the current endpoint and
 * atomically replaces the old record with the bound format.
 */
export async function keyForProvider(provider: Provider): Promise<string> {
  const clean = normalizeProvider(provider)
  // The end-to-end harness has no keychain entry to read and its model is a
  // local fake, so a fixed credential stands in for the reader's. Nothing else
  // changes: the record is still bound to this endpoint and the header is
  // built by the same code.
  if (process.env.ASIDE_E2E === '1' && process.env.ASIDE_E2E_KEY)
    return process.env.ASIDE_E2E_KEY
  return mutateSecrets(async () => {
    const secrets = await readSecrets()
    if (!Object.prototype.hasOwnProperty.call(secrets, clean.id)) return ''
    const record = secrets[clean.id]
    if (!isBoundSecret(record) && typeof record !== 'string')
      throw new Error(`${clean.name} 的 API key 记录格式异常，请重新保存`)

    const binding = providerBinding(clean)
    if (isBoundSecret(record) && record.binding !== binding)
      throw new Error(`${clean.name} 的接口协议或地址已变更，请重新保存 API key`)
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('系统安全存储不可用，读不了 API key；启用钥匙串或系统凭据存储后重试')

    let opened: OpenedSecret
    try {
      opened = openSecretRecord(record, binding, secretCrypto())
    } catch (error) {
      throw new Error(
        `${clean.name} 的 API key 读取失败，请重新保存：${error instanceof Error ? error.message : String(error)}`
      )
    }

    if (!opened.key) throw new Error(`${clean.name} 的 API key 为空，请重新保存`)
    if (opened.migrated) {
      secrets[clean.id] = opened.migrated
      await writeSecrets(secrets)
    }
    return opened.key
  })
}
