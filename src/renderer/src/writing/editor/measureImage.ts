/**
 * The pixel size of an image file, measured by decoding it.
 *
 * The schema stores width and height on every `image`, and every exporter
 * scales the picture against them — Word and Typst both take the stored width
 * as the intent. A guessed size (480×320, the common placeholder) would show a
 * phone photo at the wrong aspect ratio on paper, so the real size is read here
 * before the figure is built.
 *
 * Decoding uses an object URL rather than a data URL: the file can be tens of
 * megabytes and a base64 string of it would double that in memory for no gain.
 * The URL is revoked on both success and failure.
 */
export interface ImageSize {
  width: number
  height: number
}

/**
 * Measures `file`, falling back to a 3:2 box when the browser cannot decode it.
 *
 * The fallback keeps a broken image (a corrupt PNG, an unsupported codec)
 * insertable and visible instead of dropping the author's paste silently; the
 * figure still shows its `src`, and the caption can explain it.
 */
export function measureImage(file: File, fallback: ImageSize = { width: 480, height: 320 }): Promise<ImageSize> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    const done = (size: ImageSize): void => {
      URL.revokeObjectURL(url)
      resolve(size)
    }
    image.onload = () => done({ width: image.naturalWidth || fallback.width, height: image.naturalHeight || fallback.height })
    image.onerror = () => done(fallback)
    image.src = url
  })
}
