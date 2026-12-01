/**
 * Test-only writing helpers for `e2e/writing*.e2e.mjs`.
 *
 * The scenarios need three things the renderer cannot do: answer the native
 * save/open dialogs without a window, make a manuscript folder disappear behind
 * the app's back, and read a file's exact bytes. The first lives in the main
 * process (`src/main/e2eWriting.ts`, loaded under `ASIDE_E2E`); these are the
 * seed-side pieces.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Makes a folder under a test root; an e2e project. */
export async function makeFolder(root, name) {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  return dir
}

/** Writes `<root>/文稿/<folder>/{document,references}.json` and its `assets/`. */
export async function writeManuscript(root, folder, document, references = []) {
  const dir = join(root, '文稿', folder)
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 'document.json'), JSON.stringify(document, null, 2))
  await writeFile(join(dir, 'references.json'), JSON.stringify(references, null, 2))
  return dir
}

/** One title node and one paragraph, as `document.json` holds them. */
export function manuscript(title, text) {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: title }] },
        { type: 'paragraph', content: [{ type: 'text', text }] }
      ]
    }
  }
}
