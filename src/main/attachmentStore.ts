import { app, dialog, shell } from 'electron'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  AttachmentData,
  AttachmentRef,
  AttachmentUpload,
  ChatMessage,
  PickedFile,
  Session
} from '../shared/types'
import {
  attachmentGcCandidates,
  attachmentIdFromFile,
  attachmentLabel,
  imageSizeError,
  isImageMime,
  mimeForName,
  notTextError,
  pdfSizeError,
  pickSizeError,
  pickTotalError,
  referencedAttachmentIds,
  storedExtension,
  textBytesError,
  textSizeError
} from '../shared/attachments.ts'
import { estimateTokens } from '../shared/tokens.ts'
import { sha256Hex } from './hashing.ts'
import { decodeBytes } from './textEncoding.ts'
import { forEachSession } from './store.ts'

/**
 * Attachment bytes live in their own folder, named by the SHA-256 of the file.
 * A session file stores only the ref, so a conversation stays small and the
 * same screenshot attached twice is written once.
 *
 * Everything here is main-process code: the renderer gets a picker, a save, a
 * thumbnail data URL and "open with the system app", never a path.
 */

const attachmentsDir = () => join(app.getPath('userData'), 'attachments')

const SHA = /^[a-f0-9]{64}$/

/**
 * Files handed out this run are kept by the GC even before the composer's
 * session has been saved: a draft attachment is not garbage yet.
 */
const pending = new Set<string>()

let tempCounter = 0

function cleanName(raw: string): string {
  const name = basename(String(raw ?? '').replace(/\\/g, '/')).trim()
  return name || '附件'
}

function attachmentPath(id: string, mime: string): string {
  if (!SHA.test(id)) throw new Error('附件 id 格式无效')
  return join(attachmentsDir(), `${id}.${storedExtension(mime)}`)
}

function refPath(ref: AttachmentRef): string {
  return attachmentPath(String(ref?.id ?? ''), String(ref?.mime ?? ''))
}

/** Writes bytes under their content address; an existing copy is the same file. */
async function writeOnce(id: string, mime: string, bytes: Buffer): Promise<void> {
  const path = attachmentPath(id, mime)
  const exists = await stat(path).then(
    (info) => info.size === bytes.length,
    () => false
  )
  if (exists) return
  await mkdir(attachmentsDir(), { recursive: true })
  const temp = `${path}.${process.pid}.${++tempCounter}.tmp`
  try {
    await writeFile(temp, bytes)
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

/**
 * Classifies one uploaded file and stores it. Text is recognised by its bytes
 * (the same decoder the file tools use), not by its extension: a `.md` that is
 * really a binary is refused, and a `.log` that is really Chinese text is kept.
 * Any refusal is the line the reader sees, so it says what happened and what to
 * do next.
 */
export async function saveAttachment(file: AttachmentUpload): Promise<AttachmentRef> {
  if (!file || typeof file !== 'object') throw new Error('附件格式无效')
  const name = cleanName(file.name)
  const mime = String(file.mime ?? '').toLowerCase()
  const bytes = Buffer.from(file.bytes ?? [])

  if (isImageMime(mime)) {
    if (!bytes.length) throw new Error(`「${name}」是空文件：换一个再发`)
    const tooLarge = imageSizeError(name, bytes.length)
    if (tooLarge) throw new Error(tooLarge)
    const id = await sha256Hex(bytes)
    await writeOnce(id, mime, bytes)
    pending.add(id)
    const width = Number(file.width)
    const height = Number(file.height)
    return {
      id,
      kind: 'image',
      name,
      mime,
      size: bytes.length,
      ...(Number.isFinite(width) && width > 0 ? { width: Math.round(width) } : {}),
      ...(Number.isFinite(height) && height > 0 ? { height: Math.round(height) } : {})
    }
  }

  // A PDF picked without an extension still starts with %PDF-. A text file
  // that really begins with those bytes would be classified as one too, which
  // is a harmless misread compared with refusing a real paper.
  const pdf = mime === 'application/pdf' || bytes.subarray(0, 5).toString('latin1') === '%PDF-'
  if (pdf) {
    if (!bytes.length) throw new Error(`「${name}」是空文件：换一个再发`)
    const tooLarge = pdfSizeError(name, bytes.length)
    if (tooLarge) throw new Error(tooLarge)
    const id = await sha256Hex(bytes)
    // Store under the canonical type even when the picker only knew the magic.
    await writeOnce(id, 'application/pdf', bytes)
    pending.add(id)
    return { id, kind: 'pdf', name, mime: 'application/pdf', size: bytes.length }
  }

  // Byte size before decoding: tokenising a 100 MB pick just to refuse it
  // blocks the main thread for seconds, and any encoding this app reads fits
  // the 50k-token budget in under a megabyte.
  const tooBig = textBytesError(name, bytes.length)
  if (tooBig) throw new Error(tooBig)
  const decoded = decodeBytes(bytes)
  if (!decoded) throw new Error(notTextError(name))
  const tokens = estimateTokens(decoded.text)
  const tooLarge = textSizeError(name, tokens)
  if (tooLarge) throw new Error(tooLarge)
  // The stored copy is the decoded text as UTF-8, not the file's original bytes:
  // the chip opens it with the system app, and a GB18030 note would otherwise
  // open as mojibake. The model gets exactly this text too.
  const stored = Buffer.from(decoded.text, 'utf8')
  const id = await sha256Hex(stored)
  await writeOnce(id, 'text/plain', stored)
  pending.add(id)
  return { id, kind: 'text', name, mime: 'text/plain', size: stored.length, tokens }
}

/** The native multi-select picker; an empty list means the reader cancelled. */
export async function pickAttachments(): Promise<PickedFile[]> {
  const picked = await dialog.showOpenDialog({
    title: '添加附件',
    properties: ['openFile', 'multiSelections']
  })
  if (picked.canceled) return []
  // Sizes are checked before a single byte is read: the whole pick is held here
  // and again in the renderer, so the cap is on the pick, not only on one file.
  const chosen: { name: string; path: string; size: number }[] = []
  let total = 0
  for (const path of picked.filePaths) {
    const name = basename(path)
    const size = await stat(path).then(
      (info) => info.size,
      () => {
        throw new Error(`读不了「${name}」：换一个文件，或检查文件权限`)
      }
    )
    const tooLarge = pickSizeError(name, size)
    if (tooLarge) throw new Error(tooLarge)
    total += size
    chosen.push({ name, path, size })
  }
  const tooMuch = pickTotalError(total)
  if (tooMuch) throw new Error(tooMuch)

  const out: PickedFile[] = []
  for (const file of chosen) {
    let bytes: Buffer
    try {
      bytes = await readFile(file.path)
    } catch {
      throw new Error(`读不了「${file.name}」：换一个文件，或检查文件权限`)
    }
    out.push({ name: file.name, mime: mimeForName(file.name), bytes: new Uint8Array(bytes) })
  }
  return out
}

/**
 * A saved session now holds these refs on disk, so the GC no longer needs the
 * in-memory draft protection for them.
 */
export function settleAttachments(session: Session): void {
  for (const id of referencedAttachmentIds(session)) pending.delete(id)
}

/** Loads the bytes behind every ref in a request, once per content address. */
export async function loadAttachmentData(
  messages: ChatMessage[]
): Promise<Record<string, AttachmentData>> {
  const refs = new Map<string, AttachmentRef>()
  for (const message of messages)
    if (message.role === 'user')
      for (const ref of message.attachments ?? []) refs.set(ref.id, ref)
  const data: Record<string, AttachmentData> = {}
  for (const [id, ref] of refs) {
    let bytes: Buffer
    try {
      bytes = await readFile(refPath(ref))
    } catch {
      throw new Error(`附件「${attachmentLabel(ref)}」已不在磁盘上：去掉后重新添加`)
    }
    if (ref.kind === 'text') {
      const decoded = decodeBytes(bytes)
      if (!decoded) throw new Error(`附件「${attachmentLabel(ref)}」已损坏：去掉后重新添加`)
      data[id] = { text: decoded.text }
    } else data[id] = { base64: bytes.toString('base64') }
  }
  return data
}

/** A data URL for a stored image: thumbnails and the full-size viewer. */
export async function readAttachmentImage(ref: AttachmentRef): Promise<string> {
  if (!ref || ref.kind !== 'image' || !isImageMime(ref.mime))
    throw new Error('这不是图片附件')
  const bytes = await readFile(refPath(ref))
  return `data:${ref.mime};base64,${bytes.toString('base64')}`
}

/** Opens the stored copy in whatever the system uses for that file type. */
export async function openAttachment(ref: AttachmentRef): Promise<void> {
  const path = refPath(ref)
  const exists = await stat(path).then(
    () => true,
    () => false
  )
  if (!exists)
    throw new Error(`附件「${attachmentLabel(ref)}」已不在磁盘上：重新添加后再打开`)
  const failure = await shell.openPath(path)
  if (failure) throw new Error(`打不开「${attachmentLabel(ref)}」：${failure}`)
}

/** Bytes and count of the attachment folder, for the settings pages. */
export async function attachmentsInfo(): Promise<{ count: number; bytes: number }> {
  const names = await readdir(attachmentsDir()).catch(() => [] as string[])
  let bytes = 0
  let count = 0
  for (const name of names) {
    if (!attachmentIdFromFile(name)) continue
    const size = await stat(join(attachmentsDir(), name))
      .then((info) => info.size)
      .catch(() => 0)
    count += 1
    bytes += size
  }
  return { count, bytes }
}

let gcQueue: Promise<void> = Promise.resolve()

/**
 * One pass after a conversation is deleted: remove every stored file no
 * remaining session references. A session whose file cannot be read is skipped
 * rather than treated as empty — deleting its attachments would lose them for a
 * conversation that may reappear after a repair.
 */
export function gcAttachments(): Promise<void> {
  const operation = gcQueue.catch(() => undefined).then(async () => {
    const names = await readdir(attachmentsDir()).catch(() => [] as string[])
    if (!names.length) return
    const referenced = new Set<string>()
    // One pass over the folder: listing and then loading every session parsed
    // each file twice, only to read its attachment ids.
    const complete = await forEachSession((session) => {
      for (const id of referencedAttachmentIds(session)) referenced.add(id)
    })
    if (!complete) return
    const files = await Promise.all(
      names.map(async (name) => ({
        name,
        mtimeMs: await stat(join(attachmentsDir(), name))
          .then((info) => info.mtimeMs)
          .catch(() => Date.now())
      }))
    )
    const doomed = attachmentGcCandidates(files, referenced, {
      keep: pending,
      now: Date.now(),
      // Draft attachments saved this run are protected by `pending`; a file the
      // deleted sessions no longer name goes now, not after a timeout.
      graceMs: 0
    })
    for (const name of doomed)
      await rm(join(attachmentsDir(), name), { force: true }).catch(() => undefined)
  })
  gcQueue = operation.then(
    () => undefined,
    () => undefined
  )
  return operation
}
