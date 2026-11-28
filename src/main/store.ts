import { app, safeStorage } from 'electron'
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  KeyStatus,
  Note,
  Preset,
  Project,
  Provider,
  Session,
  SessionMeta,
  Settings,
  UsageRecord
} from '../shared/types'
import { normalizeNote, sessionNotes, sortNotes } from '../shared/notes'
import { collectUsageRecords } from '../shared/usageRecords'
import { normalizeReading } from '../shared/reading'
import { normalizeTheme } from '../shared/theme'
import {
  isLoopbackBaseURL,
  normalizeProvider,
  providerBinding
} from '../shared/providerConfig'
import { deleteJSONFile, readJSONFile, writeJSONFile } from './atomicJson'
import { mapLimit } from './limited'
import { finishNotesSweep, readNotesSweepDone } from './migrationMarker'
import {
  isBoundSecret,
  openSecretRecord,
  type SecretCrypto,
  type SecretMap,
  type OpenedSecret
} from './secretRecord'

// Resolved lazily: the app name (and therefore userData) is set in index.ts.
const sessionsDir = () => join(app.getPath('userData'), 'sessions')
const settingsPath = () => join(app.getPath('userData'), 'settings.json')
const secretsPath = () => join(app.getPath('userData'), 'secrets.json')
const projectsPath = () => join(app.getPath('userData'), 'projects.json')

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

/** Session files held in memory at once; enough to keep the disk busy, not the heap. */
const READ_CONCURRENCY = 8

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
    const clean: Settings = { ...settings, schema: SCHEMA, providers }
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

export async function listSessions(): Promise<SessionMeta[]> {
  let files: string[] = []
  try {
    files = await readdir(sessionsDir())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const metas = await mapLimit(
    files.filter((f) => f.endsWith('.json')),
    READ_CONCURRENCY,
    async (f) => {
      const s = await readJSONFile<Session | null>(join(sessionsDir(), f), null)
      if (!s) return null
      // A renamed or restored copy is not a session for this id. Skipping it
      // keeps the other fifty readable instead of failing the whole list.
      if (s.id !== f.slice(0, -5)) return null
      return {
        id: s.id,
        title: s.title,
        updatedAt: s.updatedAt,
        ...(s.projectId ? { projectId: s.projectId } : {}),
        ...(s.usage ? { usage: s.usage } : {})
      }
    }
  )
  return metas.filter((m): m is SessionMeta => m !== null).sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * Every answer on disk that reported usage. A file that will not read or parse
 * is skipped: one damaged session must not blank the whole chart.
 */
export async function usageHistory(): Promise<UsageRecord[]> {
  let files: string[]
  try {
    files = await readdir(sessionsDir())
  } catch {
    return []
  }
  const perFile = await mapLimit(
    files.filter((f) => f.endsWith('.json')),
    READ_CONCURRENCY,
    async (f) => {
      try {
        const session = await readJSONFile<Session | null>(join(sessionsDir(), f), null)
        // Same rule as listSessions: a copy under another name is not this session.
        return session && session.id === f.slice(0, -5) ? collectUsageRecords(session) : []
      } catch {
        return []
      }
    }
  )
  return perFile.flat().sort((a, b) => a.at - b.at)
}

/**
 * Every stored session, read once and handed to `visit` (in no particular
 * order), for a caller that needs more than a meta (the attachment GC).
 * Resolves false when a file could not be read or parsed: a caller that deletes
 * things must stop rather than treat a damaged conversation as empty.
 */
export async function forEachSession(visit: (session: Session) => void): Promise<boolean> {
  let files: string[]
  try {
    files = await readdir(sessionsDir())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
  const results = await mapLimit(
    files.filter((f) => f.endsWith('.json')),
    READ_CONCURRENCY,
    async (f) => {
      try {
        const session = await readJSONFile<Session | null>(join(sessionsDir(), f), null)
        // Same rule as listSessions: a copy under another name is not this session.
        if (!session || session.id !== f.slice(0, -5)) return true
        visit(session)
        return true
      } catch {
        return false
      }
    }
  )
  return results.every((read) => read)
}

function sessionPath(id: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id))
    throw new Error('会话 id 格式无效')
  return join(sessionsDir(), `${id}.json`)
}

export async function loadSession(id: string): Promise<Session | null> {
  // Reading a conversation is where the move of its old notes finishes; a
  // failure there must not keep the conversation itself from opening.
  await migrateNotes().catch(() => undefined)
  const stored = await readJSONFile<StoredSession | null>(sessionPath(id), null)
  if (!stored) return null
  // Even when the sweep could not run, the conversation must not carry the old
  // field back into later saves.
  delete stored.notes
  return stored
}

export async function saveSession(session: Session): Promise<void> {
  if (!session || !session.nodes || !session.threads) throw new Error('会话格式无效')
  await writeJSONFile(sessionPath(session.id), session)
}

export async function deleteSession(id: string): Promise<void> {
  await deleteJSONFile(sessionPath(id))
}

// --- notes: a notebook of their own ---------------------------------------

const notesDir = () => join(app.getPath('userData'), 'notes')

function notePath(id: string): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id))
    throw new Error('笔记 id 格式无效')
  return join(notesDir(), `${id}.json`)
}

/**
 * One file per note, like the conversations: autosave rewrites only the note
 * being written. A file that will not parse is skipped, not allowed to blank
 * the whole notebook.
 */
export async function listNotes(): Promise<Note[]> {
  let files: string[]
  try {
    files = await readdir(notesDir())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const notes = await Promise.all(
    files
      .filter((file) => file.endsWith('.json'))
      .map(async (file) => {
        const stored = await readJSONFile<unknown>(join(notesDir(), file), null).catch(() => null)
        const note = normalizeNote(stored)
        // A renamed or restored copy is not a note for this id.
        return note && note.id === file.slice(0, -5) ? note : null
      })
  )
  return sortNotes(notes.filter((note): note is Note => note !== null))
}

export async function saveNote(note: Note): Promise<void> {
  const clean = normalizeNote(note)
  if (!clean) throw new Error('笔记格式无效')
  await writeJSONFile(notePath(clean.id), clean)
}

export async function deleteNote(id: string): Promise<void> {
  await deleteJSONFile(notePath(id))
}

type StoredSession = Session & { notes?: unknown }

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
      const stored = await readJSONFile<StoredSession | null>(path, null)
      if (!stored || typeof stored !== 'object' || !('notes' in stored)) continue
      const sessionId = typeof stored.id === 'string' && stored.id ? stored.id : file.slice(0, -5)
      for (const note of sessionNotes(stored.notes, sessionId)) {
        if (known.has(note.id)) continue
        await writeJSONFile(notePath(note.id), note)
        known.add(note.id)
      }
      // Re-read right before the strip, so a conversation saved while the
      // sweep was working keeps every message it had; only the old field goes.
      const fresh = await readJSONFile<Record<string, unknown> | null>(path, null)
      if (!fresh || !('notes' in fresh)) continue
      delete fresh.notes
      await writeJSONFile(path, fresh)
    } catch {
      // One unreadable file must not keep the other notes out of the notebook,
      // but it does keep the marker away: the next launch tries again.
      complete = false
    }
  }
  return complete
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
