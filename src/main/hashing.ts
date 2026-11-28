import { createHash, webcrypto } from 'node:crypto'
import { createReadStream } from 'node:fs'

/**
 * Above this, the digest runs off the main thread: `subtle.digest` hands the
 * bytes to the libuv pool, so a 50 MB attachment no longer freezes streaming
 * deltas for the whole hash. Below it the round trip costs more than the hash
 * itself (a few milliseconds either way).
 */
export const ASYNC_HASH_MIN_BYTES = 1024 * 1024

/** The content address of an attachment: lowercase SHA-256, as the refs store it. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (bytes.length < ASYNC_HASH_MIN_BYTES)
    return createHash('sha256').update(bytes).digest('hex')
  const digest = await webcrypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Buffer.from(digest).toString('hex')
}

/**
 * The SHA-256 of a file's raw bytes, read in chunks. A PDF is up to 512 MB and
 * is never loaded whole: the stream's chunks feed the hash as they arrive, so
 * the hash costs the file's size in time but a few hundred KB in memory.
 */
export async function sha256File(full: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(full)
  try {
    await new Promise<void>((resolvePromise, reject) => {
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('error', reject)
      stream.on('end', () => resolvePromise())
    })
  } finally {
    // A read error and a normal end both reach here; destroying an ended stream
    // is a no-op.
    stream.destroy()
  }
  return hash.digest('hex')
}
