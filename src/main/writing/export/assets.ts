/**
 * Reading a manuscript's images for an export.
 *
 * The LaTeX and Markdown outputs are *not* self-contained: they refer to images
 * by path, so the exporter has to copy the bytes next to the document. Typst's
 * compiler has a virtual filesystem instead and does not use this.
 *
 * The bounds check matters: `src` comes from a manuscript file, which is user
 * data, and `../../etc/passwd` in it must not become a file read outside the
 * draft's `assets/` folder.
 */
import { readFileSync } from 'node:fs'
import { basename, resolve, sep } from 'node:path'

export interface Asset {
  /** The path the document should refer to, e.g. `assets/pipeline.png`. */
  path: string
  data: Uint8Array
}

/**
 * Every image the plan refers to, read from `assetsDir`.
 *
 * The returned path is *forward-slashed* and keeps the `assets/` prefix, so a
 * `.tex` compiled in the output folder and a `.md` opened in an editor both
 * find the file: the exporter writes it at exactly that relative path.
 */
export function readAsset(assetsDir: string, src: string): Asset | null {
  const relative = src.replace(/^\.?[\\/]?(assets[\\/])?/, '')
  if (!relative) return null
  try {
    const root = resolve(assetsDir)
    const full = resolve(root, relative)
    if (full !== root && !full.startsWith(root + sep)) return null
    return { path: `assets/${basename(relative)}`, data: new Uint8Array(readFileSync(full)) }
  } catch {
    return null
  }
}
