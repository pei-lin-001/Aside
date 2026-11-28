import { createHash, webcrypto } from 'node:crypto'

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
