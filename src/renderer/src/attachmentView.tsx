import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AttachmentRef } from '../../shared/types'
import {
  IMAGE_JPEG_QUALITY,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_EDGE,
  formatFileSize,
  isImageFile,
  isPdfFile,
  mimeForName,
  pickReadError
} from '../../shared/attachments'
import {
  ATTACHMENT_NAME_COLUMNS,
  imageBox,
  middleTruncate,
  sentImageLayout,
  stepImage
} from './attachmentLayout'
import { useDismiss } from './dismiss'
import { useChat } from './store'
import { Icon } from './icons/Icon'
import { Spinner } from './Spinner'

/**
 * A file waiting in the composer. It is drawn from the first frame, before its
 * bytes are read: the tray shows the name and a reading state, and the stored
 * ref lands on the same item when the read finishes.
 */
export interface PendingAttachment {
  /** Stable while the file is read; a content address is only known after. */
  key: string
  /** The file's own name, known before its bytes are read. */
  name: string
  /** Drawn as a square tile from the start, not after the read. */
  image: boolean
  /** The file's own bytes, for the chip's size while it is read. */
  size: number
  /** Present once the bytes are stored. */
  ref?: AttachmentRef
  /** A small data URL, so the tray does not read the file back from disk. */
  preview?: string
}

/** What the tray shows immediately, before the file is stored. */
export function pendingAttachment(file: File, key: string): PendingAttachment {
  const image = isImageFile({ name: file.name, mime: file.type })
  return {
    key,
    name: file.name || (image ? 'image.png' : '附件'),
    image,
    size: file.size
  }
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读不出这张图片，换一张试试'))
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
    throw new Error(`「${name}」读不出来：换一张图片试试`)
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
    throw new Error('这个窗口画不了图片：重启应用再试')
  }
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const transparent = file.type !== 'image/jpeg' && hasTransparency(context, width, height)
  const mime = transparent ? 'image/png' : 'image/jpeg'
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, IMAGE_JPEG_QUALITY)
  )
  if (!blob) throw new Error(`「${name}」读不出来：换一张图片试试`)
  if (blob.size > IMAGE_MAX_BYTES)
    throw new Error(`图片「${name}」压缩后仍超过 5 MB：换一张，或先裁剪`)
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mime,
    width,
    height,
    preview: await readAsDataUrl(blob)
  }
}

/** The stored ref for one file, plus the thumbnail an image already has in memory. */
export interface PreparedAttachment {
  ref: AttachmentRef
  preview?: string
}

/**
 * Stores one dropped, pasted or picked file. Throws the one line the reader
 * should see; the caller removes that placeholder rather than the whole batch,
 * so one bad file never stops the rest.
 */
export async function prepareFile(file: File): Promise<PreparedAttachment> {
  const looksImage = isImageFile({ name: file.name, mime: file.type })
  const name = file.name || (looksImage ? 'image.png' : '附件')
  // Size is known before a byte is read. Refusing here is what keeps a 2 GB
  // drop out of the renderer's heap; main checks again after the read.
  const tooLarge = pickReadError(
    name,
    file.size,
    looksImage ? 'image' : isPdfFile({ name: file.name, mime: file.type }) ? 'pdf' : 'text'
  )
  if (tooLarge) throw new Error(tooLarge)
  if (looksImage) {
    const image = await downscaleImage(file, name)
    const ref = await window.api.saveAttachment({
      name,
      mime: image.mime,
      bytes: image.bytes,
      width: image.width,
      height: image.height
    })
    return { ref, preview: image.preview }
  }
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error(`「${name}」读不出来：换一个文件试试`)
  }
  const ref = await window.api.saveAttachment({
    name,
    mime: file.type || mimeForName(name),
    bytes
  })
  return { ref }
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
  // The URL belongs to one content address: when the ref changes (the viewer
  // stepping to the next image), the old picture must not stand in for it.
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null)
  useEffect(() => {
    if (!ref) {
      setLoaded(null)
      return
    }
    let alive = true
    void attachmentImage(ref).then(
      (value) => alive && setLoaded({ id: ref.id, url: value }),
      () => undefined
    )
    return () => {
      alive = false
    }
  }, [ref])
  return ref && loaded?.id === ref.id ? loaded.url : null
}

/** The small round × every item in the tray carries; shown on hover and focus. */
function RemoveAttachment({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      className="attach-remove"
      onClick={onRemove}
      aria-label={`去掉 ${name}`}
      data-name="去掉附件"
    >
      <Icon name="close" size="sm" />
    </button>
  )
}

/** A stored image in the composer tray: a square thumbnail. */
export function AttachmentThumb({
  image,
  preview,
  muted,
  onRemove,
  onOpen
}: {
  image: AttachmentRef
  preview?: string
  muted?: boolean
  onRemove?: () => void
  onOpen?: () => void
}) {
  // A fresh attach already has its bytes; only a sent message reads the file back.
  const loaded = useAttachmentImage(preview ? null : image)
  const url = preview ?? loaded
  return (
    <span className={`attach-thumb ${muted ? 'is-muted' : ''}`}>
      <button
        type="button"
        className="attach-thumb-open"
        onClick={onOpen}
        disabled={!onOpen}
        aria-label={image.name}
        title={image.name}
      >
        {url ? <img src={url} alt="" draggable={false} /> : <span className="attach-thumb-empty" />}
      </button>
      {onRemove && <RemoveAttachment name={image.name} onRemove={onRemove} />}
    </span>
  )
}

/** A stored file in the tray: glyph, middle-truncated name, size. */
export function AttachmentChip({
  file,
  muted,
  onRemove,
  onOpen
}: {
  file: AttachmentRef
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
        title={file.name}
        aria-label={file.name}
      >
        <span className="attach-chip-glyph" aria-hidden="true">
          <Icon name="file" size="sm" />
        </span>
        <span className="attach-chip-text">
          <span className="attach-chip-name">{middleTruncate(file.name, ATTACHMENT_NAME_COLUMNS)}</span>
          <span className="attach-chip-size">{formatFileSize(file.size)}</span>
        </span>
      </button>
      {onRemove && <RemoveAttachment name={file.name} onRemove={onRemove} />}
    </span>
  )
}

/** A file still being read: the item is already there, wearing its busy state. */
export function AttachmentReading({
  item,
  onRemove
}: {
  item: PendingAttachment
  onRemove: () => void
}) {
  return (
    <span
      className={`${item.image ? 'attach-thumb' : 'attach-chip'} is-reading`}
      aria-busy="true"
      title={item.name}
    >
      {item.image ? (
        <span className="attach-thumb-open">
          <Spinner size="md" />
        </span>
      ) : (
        <span className="attach-chip-open">
          <span className="attach-chip-glyph" aria-hidden="true">
            <Spinner size="md" />
          </span>
          <span className="attach-chip-text">
            <span className="attach-chip-name">
              {middleTruncate(item.name, ATTACHMENT_NAME_COLUMNS)}
            </span>
            <span className="attach-chip-size">{formatFileSize(item.size)}</span>
          </span>
        </span>
      )}
      <RemoveAttachment name={item.name} onRemove={onRemove} />
    </span>
  )
}

/** One image of a sent question as its own sheet, at its own aspect. */
function SentImage({ image, onOpen }: { image: AttachmentRef; onOpen: () => void }) {
  const url = useAttachmentImage(image)
  const box = imageBox(image.width ?? 0, image.height ?? 0, 320, 240)
  return (
    <button
      type="button"
      className={`attach-single ${box ? 'is-sized' : ''}`}
      // Width plus aspect keeps the picture's shape while a narrow pane
      // shrinks it below the 320px cap instead of overflowing the message.
      style={box ? { width: box.width, aspectRatio: `${box.width} / ${box.height}` } : undefined}
      onClick={onOpen}
      aria-label={image.name}
      title={image.name}
    >
      {url ? (
        <img src={url} alt="" draggable={false} />
      ) : (
        <span className="attach-single-empty" />
      )}
    </button>
  )
}

/** One 120px square in a sent question's grid; the last may carry +N. */
function SentTile({
  image,
  extra,
  onOpen
}: {
  image: AttachmentRef
  extra: number
  onOpen: () => void
}) {
  const url = useAttachmentImage(image)
  return (
    <button
      type="button"
      className="attach-tile"
      onClick={onOpen}
      aria-label={extra > 0 ? `${image.name}，另有 ${extra} 张` : image.name}
      title={image.name}
    >
      {url ? <img src={url} alt="" draggable={false} /> : <span className="attach-thumb-empty" />}
      {extra > 0 && <span className="attach-more" aria-hidden="true">{`+${extra}`}</span>}
    </button>
  )
}

interface Viewing {
  images: AttachmentRef[]
  index: number
}

/**
 * A sent question keeps its material above the words: one image at its own
 * aspect, two to four as equal tiles, more as four tiles with the rest counted
 * on the last. Files follow as chips.
 */
export function SentAttachments({ refs }: { refs: AttachmentRef[] }) {
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const images = refs.filter((ref) => ref.kind === 'image')
  const files = refs.filter((ref) => ref.kind !== 'image')
  const layout = sentImageLayout(images.length)
  return (
    <div className="ask-attachments">
      {layout.mode === 'single' && images[0] && (
        <SentImage image={images[0]} onOpen={() => setViewing({ images, index: 0 })} />
      )}
      {layout.mode === 'grid' && (
        <div className="attach-grid">
          {images.slice(0, layout.tiles).map((image, index) => (
            <SentTile
              key={`${image.id}:${index}`}
              image={image}
              extra={index === layout.tiles - 1 ? layout.extra : 0}
              onOpen={() => setViewing({ images, index })}
            />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="attach-files">
          {files.map((file, index) => (
            <AttachmentChip
              key={`${file.id}:${index}`}
              file={file}
              onOpen={() => openAttachment(file)}
            />
          ))}
        </div>
      )}
      {viewing && (
        <AttachmentViewer
          images={viewing.images}
          start={viewing.index}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}

/**
 * Full-size look at one image: paper-dim backdrop, Esc or a click closes.
 * Left and right step through the set the viewer was opened with, wrapping at
 * the ends, so a message with several images reads like one sheet at a time.
 */
export function AttachmentViewer({
  images,
  start,
  onClose
}: {
  images: AttachmentRef[]
  start: number
  onClose: () => void
}) {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, start), Math.max(0, images.length - 1))
  )
  const current = images[index]
  const url = useAttachmentImage(current ?? null)
  const close = useRef<HTMLButtonElement>(null)
  const viewer = useRef<HTMLDivElement>(null)
  // The parent re-renders while an answer streams; the viewer should focus once,
  // not steal focus back on every token.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    close.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      // Escape belongs to the shared dismiss hook, which owns this dialog as
      // the innermost surface; only stepping is this viewer's own.
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      setIndex((at) => stepImage(at, event.key === 'ArrowLeft' ? -1 : 1, images.length))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [images.length])

  // A viewer is a dialog over a scrim: Escape, a press on the paper and the
  // window losing focus all close it, through the one shared hook.
  useDismiss({
    open: Boolean(current),
    setOpen: (next) => {
      if (!next) onCloseRef.current()
    },
    panel: viewer,
    refocus: close,
    kind: 'modal'
  })
  if (!current) return null
  const many = images.length > 1
  return createPortal(
    <div
      className="attach-viewer"
      ref={viewer}
      role="dialog"
      aria-modal="true"
      aria-label={current.name}
    >
      <button
        ref={close}
        type="button"
        className="attach-viewer-close"
        onClick={onClose}
        aria-label="关闭"
        data-name="关闭"
      >
        <Icon name="close" />
      </button>
      {many && (
        <button
          type="button"
          className="attach-viewer-step is-prev"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => setIndex(stepImage(index, -1, images.length))}
          aria-label="上一张"
          data-name="上一张"
        >
          <Icon name="chevron-left" />
        </button>
      )}
      {url ? (
        <img
          className="attach-viewer-image"
          src={url}
          alt={current.name}
          onMouseDown={(event) => event.stopPropagation()}
        />
      ) : (
        <span className="attach-viewer-empty">
          <Spinner size="md" />
        </span>
      )}
      {many && (
        <button
          type="button"
          className="attach-viewer-step is-next"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => setIndex(stepImage(index, 1, images.length))}
          aria-label="下一张"
          data-name="下一张"
        >
          <Icon name="chevron-right" />
        </button>
      )}
    </div>,
    document.body
  )
}

export function openAttachment(ref: AttachmentRef) {
  void window.api.openAttachment(ref).catch((error) => {
    useChat.getState().notifyError(error, { what: '打开附件' })
  })
}
