import { useEffect, useState } from 'react'
import type { DocBinaryFile } from '../../shared/types'

/**
 * One image of the reader's project, laid on the file's sheet.
 *
 * The image is the document, so it sits on the PDF paper rather than on the
 * app's raised sheet: a transparent PNG shows the warm paper in both themes,
 * and no checkerboard is drawn under it. Fit is width only — a wide picture
 * shrinks to the reading column, a small one keeps its own size in the middle
 * of the sheet, and a tall one scrolls like any other page.
 *
 * The bytes come over `aside://doc`, so nothing here holds or revokes a blob.
 */

export interface ImageSize {
  width: number
  height: number
}

export function ImageView({
  file,
  onSize
}: {
  file: DocBinaryFile
  /** The image's natural pixel size, for the head; null while it is unknown. */
  onSize?: (size: ImageSize | null) => void
}) {
  const [failed, setFailed] = useState(false)

  // Another file replaces this one: its dimensions must not stay in the head.
  useEffect(() => () => onSize?.(null), [onSize])

  return (
    <article className="file-sheet file-image">
      {failed ? (
        <p className="file-error">图片读不出来：换一张试试</p>
      ) : (
        <img
          src={file.url}
          alt=""
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            if (naturalWidth > 0 && naturalHeight > 0)
              onSize?.({ width: naturalWidth, height: naturalHeight })
          }}
          onError={() => setFailed(true)}
        />
      )}
    </article>
  )
}
