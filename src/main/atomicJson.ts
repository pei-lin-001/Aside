import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** `corrupt` means the bytes are junk; anything else means we could not look. */
export class JSONReadError extends Error {
  kind: 'corrupt' | 'read'
  constructor(message: string, kind: 'corrupt' | 'read') {
    super(message)
    this.name = 'JSONReadError'
    this.kind = kind
  }
}

const writeQueues = new Map<string, Promise<void>>()
let tempCounter = 0

/** Missing files use the fallback; malformed or unreadable files stay visible. */
export async function readJSONFile<T>(path: string, fallback: T): Promise<T> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw new JSONReadError(
      `读取失败：${path}（${error instanceof Error ? error.message : String(error)}）`,
      'read'
    )
  }

  try {
    return JSON.parse(text) as T
  } catch (error) {
    throw new JSONReadError(
      `JSON 格式损坏：${path}（${error instanceof Error ? error.message : String(error)}）`,
      'corrupt'
    )
  }
}

/**
 * Serialises writes per destination and gives every attempt its own temporary
 * file. Concurrent saves therefore cannot clobber one another's `.tmp` file.
 */
function queueWrite(path: string, write: (temp: string) => Promise<void>): Promise<void> {
  const previous = writeQueues.get(path) ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(async () => {
    await mkdir(dirname(path), { recursive: true })
    tempCounter += 1
    const temp = `${path}.${process.pid}.${tempCounter}.tmp`
    try {
      await write(temp)
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
    }
  })
  writeQueues.set(path, operation)
  const cleanup = () => {
    if (writeQueues.get(path) === operation) writeQueues.delete(path)
  }
  void operation.then(cleanup, cleanup)
  return operation
}

/**
 * `space` is the JSON indentation: 2 by default (files a person may open), 0
 * for machine-read derived data such as the session index.
 */
export function writeJSONFile(
  path: string,
  value: unknown,
  mode?: number,
  space = 2
): Promise<void> {
  return queueWrite(path, (temp) =>
    writeFile(temp, JSON.stringify(value, null, space), mode === undefined ? undefined : { mode })
  )
}

/**
 * Writes JSON that is already a string, through the same queue and temp file.
 * The index assembles its text from cached entry strings, so it must not be
 * stringified a second time here.
 */
export function writeJSONText(path: string, text: string, mode?: number): Promise<void> {
  return queueWrite(path, (temp) =>
    writeFile(temp, text, mode === undefined ? undefined : { mode })
  )
}

/** Deletes after any write still queued for that path, so a pending save cannot bring it back. */
export function deleteJSONFile(path: string): Promise<void> {
  const previous = writeQueues.get(path) ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(() => rm(path, { force: true }))
  writeQueues.set(path, operation)
  const cleanup = () => {
    if (writeQueues.get(path) === operation) writeQueues.delete(path)
  }
  void operation.then(cleanup, cleanup)
  return operation
}

/**
 * Moves a file after any write still queued for its old path: a delete that
 * races a save must take the saved bytes with it, not the older ones.
 */
export function moveJSONFile(path: string, target: string): Promise<void> {
  const previous = writeQueues.get(path) ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(async () => {
    await mkdir(dirname(target), { recursive: true })
    await rename(path, target)
  })
  writeQueues.set(path, operation)
  const cleanup = () => {
    if (writeQueues.get(path) === operation) writeQueues.delete(path)
  }
  void operation.then(cleanup, cleanup)
  return operation
}
