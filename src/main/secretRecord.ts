export interface BoundSecret {
  version: 1
  binding: string
  encrypted: string
}

export type SecretRecord = BoundSecret | string
export type SecretMap = Record<string, SecretRecord>

export interface SecretCrypto {
  decrypt(encrypted: string): string
  encrypt(plaintext: string): string
}

export interface OpenedSecret {
  key: string
  /** Present for a legacy record that must be replaced after it is read. */
  migrated: BoundSecret | null
}

export function isBoundSecret(record: unknown): record is BoundSecret {
  return (
    !!record &&
    typeof record === 'object' &&
    (record as Partial<BoundSecret>).version === 1 &&
    typeof (record as Partial<BoundSecret>).binding === 'string' &&
    typeof (record as Partial<BoundSecret>).encrypted === 'string' &&
    (record as Partial<BoundSecret>).encrypted!.length > 0
  )
}

/**
 * The previous release stored safeStorage ciphertext directly. Its fallback
 * was `plain:<base64>`, so both forms need a one-time read path.
 */
export function openSecretRecord(
  record: unknown,
  binding: string,
  crypto: SecretCrypto
): OpenedSecret {
  if (isBoundSecret(record))
    return { key: crypto.decrypt(record.encrypted), migrated: null }

  if (typeof record !== 'string' || !record)
    throw new Error('旧版或格式异常的 Key 记录无法读取。')

  if (record.startsWith('plain:')) {
    const plaintext = record.slice('plain:'.length)
    if (!plaintext) throw new Error('旧版明文 Key 记录为空。')
    const key = Buffer.from(plaintext, 'base64').toString('utf8')
    if (!key) throw new Error('旧版明文 Key 记录无法解码。')
    return {
      key,
      migrated: {
        version: 1,
        binding,
        encrypted: crypto.encrypt(key)
      }
    }
  }

  // Raw safeStorage ciphertext can be preserved byte-for-byte while adding the
  // endpoint metadata introduced by the newer secret format.
  return {
    key: crypto.decrypt(record),
    migrated: { version: 1, binding, encrypted: record }
  }
}
