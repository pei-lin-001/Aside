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
export function writeJSONFile(path: string, value: unknown, mode?: number): Promise<void> {
  const previous = writeQueues.get(path) ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(async () => {
    await mkdir(dirname(path), { recursive: true })
    tempCounter += 1
    const temp = `${path}.${process.pid}.${tempCounter}.tmp`
    try {
      await writeFile(temp, JSON.stringify(value, null, 2), mode === undefined ? undefined : { mode })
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
