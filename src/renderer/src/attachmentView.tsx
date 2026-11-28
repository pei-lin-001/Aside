import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AttachmentRef } from '../../shared/types'
import {
  IMAGE_JPEG_QUALITY,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_EDGE,
  formatFileSize,
  isImageFile,
  mimeForName
} from '../../shared/attachments'
import { useChat } from './store'
import { CloseIcon, FileIcon } from './Icons'

/** A file waiting in the composer: stored already, not yet sent. */
export interface PendingAttachment {
  ref: AttachmentRef
  /** A small data URL, so the tray does not read the file back from disk. */
  preview?: string
}

/** Strip Electron's IPC wrapper, so the reader sees the sentence we wrote. */
export function ipcMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读不出这张图片。'))
    reader.readAsDataURL(blob)
  })
}

/** True when any pixel is not fully opaque, so the JPEG would lose the PNG's transparency. */
function hasTransparency(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  const { data } = context.getImageData(0, 0, width, height)
  for (let at = 3; at < data.length; at += 4) if (data[at] < 255) return true
  return false
}

/**
 * Downscales in the renderer, before the bytes are stored: the long edge stops
 * at 2048 and the file is re-encoded. A transparent image stays PNG, since JPEG
 * would fill its holes with black; everything else becomes a q≈0.85 JPEG.
 */
async function downscaleImage(
  file: File,
  name: string
): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number; preview: string }> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(`「${name}」读不出来：换一张图片试试。`)
  }
  const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('这个窗口画不了图片：重启应用再试。')
  }
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const transparent = file.type !== 'image/jpeg' && hasTransparency(context, width, height)
  const mime = transparent ? 'image/png' : 'image/jpeg'
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, IMAGE_JPEG_QUALITY)
  )
  if (!blob) throw new Error(`「${name}」读不出来：换一张图片试试。`)
  if (blob.size > IMAGE_MAX_BYTES)
    throw new Error(`图片「${name}」压缩后仍超过 5 MB：换一张，或先裁剪。`)
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mime,
    width,
    height,
    preview: await readAsDataUrl(blob)
  }
}

/**
 * Turns dropped, pasted or picked files into stored refs. One bad file does not
 * stop the rest: every refusal is collected and the first one is shown.
 */
export async function prepareFiles(
  files: readonly File[]
): Promise<{ items: PendingAttachment[]; errors: string[] }> {
  const items: PendingAttachment[] = []
  const errors: string[] = []
  for (const file of files) {
    try {
      const looksImage = isImageFile({ name: file.name, mime: file.type })
      const name = file.name || (looksImage ? 'image.png' : '附件')
      if (looksImage) {
        const image = await downscaleImage(file, name)
        const ref = await window.api.saveAttachment({
          name,
          mime: image.mime,
          bytes: image.bytes,
          width: image.width,
          height: image.height
        })
        items.push({ ref, preview: image.preview })
        continue
      }
      let bytes: Uint8Array
      try {
        bytes = new Uint8Array(await file.arrayBuffer())
      } catch {
        throw new Error(`「${name}」读不出来：换一个文件试试。`)
      }
      const ref = await window.api.saveAttachment({
        name,
        mime: file.type || mimeForName(name),
        bytes
      })
      items.push({ ref })
    } catch (error) {
      errors.push(ipcMessage(error))
    }
  }
  return { items, errors }
}

/** One notice line, never a stack of them. */
export function reportAttachmentError(message: string) {
  useChat.setState({ notice: message })
}

const imageCache = new Map<string, Promise<string>>()
/** Keep enough decoded images for a screenful of history, not a whole session. */
const IMAGE_CACHE_LIMIT = 64

/** A data URL for one stored image, fetched once per content address. */
export function attachmentImage(ref: AttachmentRef): Promise<string> {
  const hit = imageCache.get(ref.id)
  if (hit) return hit
  const request = window.api.readAttachmentImage(ref)
  if (imageCache.size >= IMAGE_CACHE_LIMIT) {
    const oldest = imageCache.keys().next().value
    if (oldest) imageCache.delete(oldest)
  }
  imageCache.set(ref.id, request)
  // A failed load must be retryable: the file may be restored later.
  request.catch(() => {
    if (imageCache.get(ref.id) === request) imageCache.delete(ref.id)
  })
  return request
}

function useAttachmentImage(ref: AttachmentRef | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!ref) {
      setUrl(null)
      return
    }
    let alive = true
    void attachmentImage(ref).then(
      (value) => alive && setUrl(value),
      () => undefined
    )
    return () => {
      alive = false
    }
  }, [ref])
  return url
}

/** The small rounded picture in a composer tray or a sent question. */
export function AttachmentThumb({
  ref,
  preview,
  muted,
  onRemove,
  onOpen
}: {
  ref: AttachmentRef
  preview?: string
  muted?: boolean
  onRemove?: () => void
  onOpen?: () => void
}) {
  // A fresh attach already has its bytes; only a sent message reads the file back.
  const loaded = useAttachmentImage(preview ? null : ref)
  const url = preview ?? loaded
  const removable = !!onRemove
  return (
    <span className={`attach-thumb ${muted ? 'is-muted' : ''}`}>
      <button
        type="button"
        className="attach-thumb-open"
        onClick={onOpen}
        disabled={!onOpen}
        aria-label={ref.name}
        title={ref.name}
      >
        {url ? <img src={url} alt="" draggable={false} /> : <span className="attach-thumb-empty" />}
      </button>
      {removable && (
        <button type="button" className="attach-remove" onClick={onRemove} aria-label={`去掉 ${ref.name}`}>
          <CloseIcon />
        </button>
      )}
    </span>
  )
}

/** A document or a text file: icon, name, size. */
export function AttachmentChip({
  ref,
  muted,
  onRemove,
  onOpen
}: {
  ref: AttachmentRef
  muted?: boolean
  onRemove?: () => void
  onOpen?: () => void
}) {
  return (
    <span className={`attach-chip ${muted ? 'is-muted' : ''}`}>
      <button
        type="button"
        className="attach-chip-open"
        onClick={onOpen}
        disabled={!onOpen}
        title={ref.name}
        aria-label={ref.name}
      >
        <FileIcon />
        <span className="attach-chip-name">{ref.name}</span>
        <span className="attach-chip-size">{formatFileSize(ref.size)}</span>
      </button>
      {onRemove && (
        <button type="button" className="attach-remove" onClick={onRemove} aria-label={`去掉 ${ref.name}`}>
          <CloseIcon />
        </button>
      )}
    </span>
  )
}

/** A sent question's own material: thumbnails first, file chips under them. */
export function SentAttachments({ refs }: { refs: AttachmentRef[] }) {
  const [viewing, setViewing] = useState<AttachmentRef | null>(null)
  const images = refs.filter((ref) => ref.kind === 'image')
  const files = refs.filter((ref) => ref.kind !== 'image')
  return (
    <div className="ask-attachments">
      {images.length > 0 && (
        <div className="attach-thumbs">
          {images.map((ref, index) => (
            <AttachmentThumb key={`${ref.id}:${index}`} ref={ref} onOpen={() => setViewing(ref)} />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="attach-files">
          {files.map((ref, index) => (
            <AttachmentChip key={`${ref.id}:${index}`} ref={ref} onOpen={() => openAttachment(ref)} />
          ))}
        </div>
      )}
      {viewing && <AttachmentViewer ref={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}

/** Full-size look at one image: paper-dim backdrop, Esc or a click closes. */
export function AttachmentViewer({ ref, onClose }: { ref: AttachmentRef; onClose: () => void }) {
  const url = useAttachmentImage(ref)
  const close = useRef<HTMLButtonElement>(null)
  // The parent re-renders while an answer streams; the viewer should focus once,
  // not steal focus back on every token.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    close.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return createPortal(
    <div
      className="attach-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={ref.name}
      onMouseDown={onClose}
    >
      <button
        ref={close}
        type="button"
        className="attach-viewer-close"
        onClick={onClose}
        aria-label="关闭"
      >
        <CloseIcon />
      </button>
      {url && (
        <img
          className="attach-viewer-image"
          src={url}
          alt={ref.name}
          onMouseDown={(event) => event.stopPropagation()}
        />
      )}
    </div>,
    document.body
  )
}

export function openAttachment(ref: AttachmentRef) {
  void window.api.openAttachment(ref).catch((error) => reportAttachmentError(ipcMessage(error)))
}
