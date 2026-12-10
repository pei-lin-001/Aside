import type { AttachmentData, AttachmentRef, Provider, ProviderKind } from './types.ts'
import { requestKind } from './providerConfig.ts'
import { catalogEntryFacts } from './providerCatalogIndex.ts'

/**
 * Attachments are the reader's own material: a screenshot, a paper, a source
 * file. Every rule that decides whether one may be sent, what it costs and how
 * it is written into the request lives here, so the composer, the main process
 * and the protocol bodies cannot drift apart.
 */

/** The renderer downsizes to this long edge before the bytes are stored. */
export const IMAGE_MAX_EDGE = 2048
/** JPEG quality for a photo; a page screenshot usually lands well under 1 MB. */
export const IMAGE_JPEG_QUALITY = 0.85
/** Anthropic's per-image ceiling, and a sane one for every other protocol. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024
/** One request may not carry more than this; Command Code rejects 32 MiB bodies. */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024
/** A text file bigger than this is refused instead of silently truncated. */
export const TEXT_MAX_TOKENS = 50_000
/**
 * A text pick can be refused before it is decoded: at four bytes per character
 * (the widest UTF-8 and GB18030 sequences) a megabyte still holds 262k
 * characters, which is 65k tokens — already past the limit above. So this
 * bound never refuses a text file that the exact check would have kept.
 */
export const TEXT_MAX_BYTES = 1024 * 1024
/** A picker may read a large photo and let the renderer shrink it; beyond this, refuse. */
export const PICK_MAX_BYTES = 100 * 1024 * 1024
/** One pick is bounded as a whole too: its bytes are held here and in the renderer at once. */
export const PICK_TOTAL_BYTES = 100 * 1024 * 1024

/** Anthropic's rule of thumb: pixels / 750, capped per image. */
export const IMAGE_PIXELS_PER_TOKEN = 750
export const IMAGE_TOKEN_CAP = 1600

/**
 * A PDF is not parsed here, so its cost is guessed conservatively: a page of
 * text plus its layout, with a byte size standing in for the page count. It
 * only has to be pessimistic enough that trimming never overshoots.
 */
export const PDF_PAGE_TOKENS = 2000
export const PDF_ASSUMED_PAGE_BYTES = 80_000
export const PDF_TOKEN_CAP = 32_000

/**
 * A GC pass can leave recently written files alone; the main process instead
 * remembers this run's draft ids and passes 0, so a finished conversation's
 * files go on the delete that made them unreferenced.
 */
export const ATTACHMENT_GC_GRACE_MS = 10 * 60 * 1000

export const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  log: 'text/plain',
  yml: 'text/yaml',
  yaml: 'text/yaml',
  toml: 'text/plain',
  xml: 'text/xml',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  py: 'text/x-python',
  rs: 'text/x-rust',
  go: 'text/x-go',
  java: 'text/x-java',
  c: 'text/x-c',
  h: 'text/x-c',
  cpp: 'text/x-c++',
  hpp: 'text/x-c++',
  sh: 'text/x-sh',
  tex: 'text/x-tex',
  sql: 'text/x-sql',
  ini: 'text/plain',
  conf: 'text/plain'
}

/** MIME by file name, for files that arrive without one (a picker, a drop). */
export function mimeForName(name: string): string {
  const dot = String(name ?? '').lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return EXTENSION_MIME[name.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream'
}

/** The extension the stored copy gets; the ref's `mime` decides, not the name. */
export function storedExtension(mime: string): string {
  switch (String(mime).toLowerCase()) {
    case 'image/png':
      return 'png'
    case 'image/jpeg':
      return 'jpg'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'application/pdf':
      return 'pdf'
    default:
      return 'txt'
  }
}

/** Image types the renderer may hand over, by MIME. */
export function isImageMime(mime: string): boolean {
  return (IMAGE_MIMES as readonly string[]).includes(String(mime).toLowerCase())
}

/** Whether a dropped or picked file should go through the image pipeline. */
export function isImageFile(file: { name: string; mime?: string }): boolean {
  if (file.mime && isImageMime(file.mime)) return true
  return isImageMime(mimeForName(file.name))
}

export function isPdfFile(file: { name: string; mime?: string }): boolean {
  return (
    String(file.mime ?? '').toLowerCase() === 'application/pdf' ||
    mimeForName(file.name) === 'application/pdf'
  )
}

/** Anthropic-style pixel cost, capped so one huge screenshot cannot swamp a window. */
export function imageTokens(ref: Pick<AttachmentRef, 'width' | 'height'>): number {
  if (!ref.width || !ref.height) return IMAGE_TOKEN_CAP
  return Math.max(1, Math.min(IMAGE_TOKEN_CAP, Math.ceil((ref.width * ref.height) / IMAGE_PIXELS_PER_TOKEN)))
}

/** Conservative: an unparsed PDF is charged by size, not by what it turns out to say. */
export function pdfTokens(ref: Pick<AttachmentRef, 'size'>): number {
  const pages = Math.max(1, Math.ceil(Math.max(0, ref.size) / PDF_ASSUMED_PAGE_BYTES))
  return Math.min(PDF_TOKEN_CAP, pages * PDF_PAGE_TOKENS)
}

/** Text is measured when it is decoded; the byte count only fills in for old refs. */
export function textTokens(ref: Pick<AttachmentRef, 'size' | 'tokens'>): number {
  // A stored 0 is a real measurement (an empty file); an absent one is an old
  // ref from before the estimate was kept.
  if (typeof ref.tokens === 'number' && Number.isFinite(ref.tokens) && ref.tokens >= 0)
    return Math.ceil(ref.tokens)
  return Math.max(1, Math.ceil(Math.max(0, ref.size) / 4))
}

export function attachmentTokens(ref: AttachmentRef): number {
  if (ref.kind === 'image') return imageTokens(ref)
  if (ref.kind === 'pdf') return pdfTokens(ref)
  return textTokens(ref)
}

export function attachmentsTokens(refs: readonly AttachmentRef[] | undefined): number {
  let total = 0
  for (const ref of refs ?? []) total += attachmentTokens(ref)
  return total
}

export function attachmentsBytes(refs: readonly AttachmentRef[] | undefined): number {
  let total = 0
  for (const ref of refs ?? []) {
    // A text file goes out as decoded UTF-8. A new ref stores that size, but an
    // old one kept the original bytes (GB18030, UTF-16), so the token estimate
    // is the conservative bound for the JSON that actually goes out.
    total +=
      ref.kind === 'text'
        ? Math.max(Math.max(0, ref.size), textTokens(ref) * 3)
        : Math.max(0, ref.size)
  }
  return total
}

export const attachmentLabel = (ref: AttachmentRef) => ref.name || '附件'

/** A size for a chip; bytes are not a place for three decimals. */
export function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0 KB'
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(size / 1024))} KB`
}

/** The refusal lines, kept beside the limits so a test can read the same text. */
export function imageSizeError(name: string, size: number): string | undefined {
  return size > IMAGE_MAX_BYTES
    ? `图片「${name}」超过 5 MB：换一张，或先压缩再发`
    : undefined
}

export function pdfSizeError(name: string, size: number): string | undefined {
  return size > ATTACHMENT_MAX_BYTES
    ? `PDF「${name}」超过 20 MB：先截取需要的部分再发`
    : undefined
}

export function textSizeError(name: string, tokens: number): string | undefined {
  return tokens > TEXT_MAX_TOKENS
    ? `「${name}」约 ${tokens} tokens，超过 5 万：先截取需要的部分再发`
    : undefined
}

/** The same refusal, reached from the byte count before anything is decoded. */
export function textBytesError(name: string, size: number): string | undefined {
  return size > TEXT_MAX_BYTES
    ? `「${name}」超过 1 MB，按文本算已超过 5 万 tokens：先截取需要的部分再发`
    : undefined
}

export function pickSizeError(name: string, size: number): string | undefined {
  return size > PICK_MAX_BYTES ? `「${name}」超过 100 MB：先截取需要的部分再发` : undefined
}

/**
 * The refusal that can be decided from a file's size alone, before a byte is
 * read. The renderer asks this on a drop; the main process asks the same
 * questions again once the bytes are there, as the second line of defence.
 * An image is checked against the pick bound, not the post-downscale one: a
 * large photo is still shrunk here and would be refused by the wrong limit.
 */
export function pickReadError(
  name: string,
  size: number,
  kind: 'image' | 'pdf' | 'text'
): string | undefined {
  if (kind === 'image') return pickSizeError(name, size)
  if (kind === 'pdf') return pdfSizeError(name, size)
  return textBytesError(name, size)
}

export function pickTotalError(size: number): string | undefined {
  // Ceiled to whole MB: just over the cap must not read as "100.0 MB > 100 MB".
  return size > PICK_TOTAL_BYTES
    ? `这批附件共 ${Math.ceil(size / 1024 / 1024)} MB，超过单次 100 MB 上限：分几次添加`
    : undefined
}

export function notTextError(name: string): string {
  return `「${name}」不是文本文件：可发图片、PDF 或文本文件`
}

/** What the request knows about the model when deciding whether a file can go. */
export interface AttachmentGate {
  /** The protocol this request speaks (`requestKind`), not only the provider's. */
  kind: ProviderKind | string
  /** Built-in catalog entry behind the provider. */
  catalogId?: string
  /** false only when the model is known not to take images; absent means "ask the server". */
  vision?: boolean
}

/** The gate for one preset, using whatever the model metadata knows about vision. */
export function attachmentGate(
  provider: Pick<Provider, 'kind' | 'catalogId'>,
  model: string,
  vision?: boolean
): AttachmentGate {
  // A reader can change the provider's protocol after it was created from the
  // catalog; the entry then no longer speaks for this endpoint.
  const entry = catalogEntryFacts(provider)
  return {
    kind: requestKind(provider, model),
    ...(entry ? { catalogId: entry.id } : {}),
    ...(typeof vision === 'boolean' ? { vision } : {})
  }
}

/**
 * PDFs are native documents only where the protocol has a block for them:
 * Anthropic's `document`, Gemini's `inlineData`, Responses' `input_file`.
 * chat/completions and Ollama have no field for one, and Command Code rejects
 * file parts on every protocol.
 */
export function pdfSupported(gate: AttachmentGate): boolean {
  if (gate.catalogId === 'commandcode') return false
  return (
    gate.kind === 'anthropic' || gate.kind === 'google' || gate.kind === 'openai-responses'
  )
}

/** Whether this preset is known to refuse this ref. Unknown models are allowed. */
export function attachmentBlocked(
  ref: Pick<AttachmentRef, 'kind'>,
  gate: AttachmentGate
): boolean {
  if (ref.kind === 'image') return gate.vision === false
  if (ref.kind === 'pdf') return !pdfSupported(gate)
  return false
}

export function unsupportedImageText(): string {
  return '当前模型不支持图片：换个预设或去掉图片'
}

export function unsupportedPdfText(gate: AttachmentGate): string {
  return gate.catalogId === 'commandcode'
    ? 'Command Code 不接收 PDF：换个预设或去掉 PDF'
    : '当前预设不能发 PDF：换个预设，或去掉 PDF'
}

/**
 * The first reason these attachments cannot go, said as what happened and what
 * to do about it. `undefined` means send. Both composers and the main process
 * ask this same question.
 */
export function attachmentRefusal(
  refs: readonly AttachmentRef[] | undefined,
  gate: AttachmentGate
): string | undefined {
  if (!refs?.length) return undefined
  const bytes = attachmentsBytes(refs)
  if (bytes > ATTACHMENT_MAX_BYTES)
    return `附件共 ${formatFileSize(bytes)}，超过单次 20 MB 上限：去掉一些再发`
  for (const ref of refs) {
    const tooLarge =
      ref.kind === 'image'
        ? imageSizeError(ref.name, ref.size)
        : ref.kind === 'pdf'
          ? pdfSizeError(ref.name, ref.size)
          : undefined
    if (tooLarge) return tooLarge
    if (attachmentBlocked(ref, gate))
      return ref.kind === 'image' ? unsupportedImageText() : unsupportedPdfText(gate)
  }
  for (const ref of refs)
    if (ref.kind === 'text' && textTokens(ref) > TEXT_MAX_TOKENS)
      return `「${attachmentLabel(ref)}」超过 5 万 tokens：先截取需要的部分再发`
  return undefined
}

/** A file name inside `<file name="...">` cannot carry the delimiters itself. */
export function escapeFileAttribute(name: string): string {
  return String(name ?? '')
    .replace(
      /[&<>\"]/g,
      (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char
    )
    // A line break inside an attribute would split the delimiter across lines.
    .replace(/\s+/g, ' ')
}

/**
 * The exact bytes a text file puts in the user message. Deterministic: the same
 * name and text always produce the same block, so replaying a turn keeps the
 * provider's cached prefix.
 */
export function fileBlock(name: string, text: string): string {
  const body = text.endsWith('\n') ? text : `${text}\n`
  return `<file name="${escapeFileAttribute(name)}">\n${body}</file>`
}

/** Text files first (in attachment order), then whatever the reader typed. */
export function expandUserText(
  content: string,
  refs: readonly AttachmentRef[] | undefined,
  data: Record<string, AttachmentData> | undefined
): string {
  const blocks: string[] = []
  for (const ref of refs ?? []) {
    if (ref.kind !== 'text') continue
    const text = data?.[ref.id]?.text
    if (typeof text === 'string') blocks.push(fileBlock(ref.name, text))
  }
  if (!blocks.length) return content
  return content ? `${blocks.join('\n\n')}\n\n${content}` : blocks.join('\n\n')
}

export const imagesOf = (refs: readonly AttachmentRef[] | undefined) =>
  (refs ?? []).filter((ref) => ref.kind === 'image')

/** Files the model gets as an image or a document part, in stored order. */
export const filePartsOf = (refs: readonly AttachmentRef[] | undefined) =>
  (refs ?? []).filter((ref) => ref.kind !== 'text')

export function dataBase64(
  ref: AttachmentRef,
  data: Record<string, AttachmentData> | undefined
): string {
  const value = data?.[ref.id]?.base64
  if (typeof value !== 'string')
    throw new Error(`附件「${attachmentLabel(ref)}」没有读到内容，去掉后重新添加`)
  return value
}

/**
 * `data:` URLs, keyed by the per-turn attachment record they were built from.
 * Every tool round rebuilds the protocol body from the same record, and an
 * image's URL is a multi-megabyte string; the record is fresh each turn, so the
 * cache goes away with it.
 */
const dataUrlCache = new WeakMap<Record<string, AttachmentData>, Map<string, string>>()

export function imageDataUrl(
  ref: AttachmentRef,
  data: Record<string, AttachmentData> | undefined
): string {
  const mime = ref.mime || 'image/jpeg'
  if (!data) return `data:${mime};base64,${dataBase64(ref, data)}`
  let byKey = dataUrlCache.get(data)
  if (!byKey) {
    byKey = new Map()
    dataUrlCache.set(data, byKey)
  }
  const key = `${ref.id}|${mime}`
  const known = byKey.get(key)
  if (known !== undefined) return known
  // dataBase64 throws for a ref whose bytes are missing; nothing is cached then.
  const url = `data:${mime};base64,${dataBase64(ref, data)}`
  byKey.set(key, url)
  return url
}

/** The attachment ids a stored session still references, for the GC pass. */
export function referencedAttachmentIds(session: unknown): Set<string> {
  const out = new Set<string>()
  const add = (value: unknown) => {
    if (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) out.add(value)
  }
  const nodes = (session as { nodes?: Record<string, { attachments?: unknown }> } | null)?.nodes
  if (nodes && typeof nodes === 'object') {
    for (const node of Object.values(nodes)) {
      if (!node || typeof node !== 'object' || !Array.isArray(node.attachments)) continue
      for (const ref of node.attachments) add((ref as { id?: unknown } | null)?.id)
    }
  }
  // A region aside's screenshot is still only referenced by the thread until
  // its first question is sent; a GC pass that ignores it deletes the draft.
  const threads = (session as { threads?: Record<string, { capture?: unknown }> } | null)?.threads
  if (threads && typeof threads === 'object') {
    for (const thread of Object.values(threads)) {
      if (!thread || typeof thread !== 'object') continue
      add((thread.capture as { id?: unknown } | null | undefined)?.id)
    }
  }
  return out
}

/** The content address inside a stored file name, or null for a foreign file. */
export function attachmentIdFromFile(name: string): string | null {
  const match = /^([a-f0-9]{64})\.[a-z0-9]+$/.exec(name)
  return match ? match[1] : null
}

/**
 * Stored files no session references. `keep` protects a draft that has not
 * reached a session file yet; `graceMs` can protect recently written files for
 * a caller that has no such list (the main process passes 0 and keeps ids).
 * Anything without a content-addressed name is left alone.
 */
export function attachmentGcCandidates(
  files: readonly { name: string; mtimeMs: number }[],
  referenced: ReadonlySet<string>,
  options: { keep?: ReadonlySet<string>; now: number; graceMs?: number }
): string[] {
  const grace = options.graceMs ?? ATTACHMENT_GC_GRACE_MS
  const out: string[] = []
  for (const file of files) {
    const id = attachmentIdFromFile(file.name)
    if (!id) continue
    if (referenced.has(id) || options.keep?.has(id)) continue
    if (options.now - file.mtimeMs < grace) continue
    out.push(file.name)
  }
  return out
}
