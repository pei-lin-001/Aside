/**
 * The editor's development page.
 *
 * Not part of the app: the shell mounts the editor through `createWritingEditor`
 * in the real draft view, and this page exists so the editor can be looked at,
 * measured and screenshotted without running the whole application. It loads a
 * fixture, wires the four options the shell provides to local stand-ins, and
 * exposes a small API for the screenshot harness.
 */
import { readFixture, assetUrl } from './fixtures.ts'
import { parseManuscript } from '../../../../../shared/writing/schema/json.ts'
import type { Transaction } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { createWritingEditor } from '../index.ts'
import type { WritingEditor } from '../api.ts'
import type { Reference } from '../../../../../shared/writing/schema/json.ts'
// KaTeX's own stylesheet: the app loads it once for chat and notes
// (`src/renderer/src/main.tsx`), and the dev page does not go through that file.
import 'katex/dist/katex.min.css'
import './dev.css'

const name = new URLSearchParams(location.search).get('doc') ?? 'zh-proposal'
const theme = new URLSearchParams(location.search).get('theme')
if (theme === 'dark') document.documentElement.dataset.theme = 'dark'

const mount = document.getElementById('app') as HTMLElement

/**
 * Wrap the view's dispatch so the perf script can time a real keystroke.
 *
 * The constructor binds `dispatch` to the instance, so the patch has to be in
 * place *before* the view exists — that is, here rather than in the script,
 * which only connects once the page has loaded.
 */
const dispatchTimes: number[] = []
let measuring = false
const prototypeDispatch = EditorView.prototype.dispatch
EditorView.prototype.dispatch = function measured(transaction: Transaction) {
  if (!measuring) return prototypeDispatch.call(this, transaction)
  const started = performance.now()
  const result = prototypeDispatch.call(this, transaction)
  dispatchTimes.push(performance.now() - started)
  return result
}

async function start(): Promise<void> {
  const fixture = await readFixture(name)
  const manuscript = parseManuscript(fixture.file, fixture.references)
  const editor: WritingEditor = createWritingEditor({
    mount,
    manuscript,
    onChange: () => {
      onChangeCount += 1
    },
    // The shell writes into the draft's assets folder; here the file is kept in
    // memory and served back through the same URL the shell would produce.
    saveAsset: async (file) => {
      const url = URL.createObjectURL(file)
      assets.set(`assets/${file.name}`, url)
      return `assets/${file.name}`
    },
    assetUrl: (src) => assets.get(src) ?? assetUrl(src),
    // The shell opens its reference picker; here the second reference stands in
    // so a citation inserted from the bar has something to point at.
    pickReference: async (): Promise<Reference | null> => fixture.references[1] ?? fixture.references[0] ?? null
  })
  ;(window as unknown as { writingEditor: unknown }).writingEditor = {
    editor,
    /** What the harness needs to reach into, without a second public API. */
    setRecording(on: boolean) {
      const button = document.querySelectorAll<HTMLButtonElement>('.we-bar-button')
      const toggle = [...button].find((element) => element.title === '建议模式')
      if (toggle && toggle.classList.contains('is-active') !== on) toggle.click()
    },
    selectText(needle: string) {
      const found = findText(needle)
      if (found) editor.suggest(found.from, found.to, '这一段由模型改写。')
      return found
    },
    /** Opens the paragraph style menu, for the shot of it being open. */
    openStyles() {
      const button = document.querySelector<HTMLButtonElement>('.we-bar-style-button')
      button?.click()
      return Boolean(button)
    },
    /** Opens the review dropdown by pressing its own button. */
    openReview() {
      const target = [...document.querySelectorAll<HTMLButtonElement>('.we-bar-button')].find(
        (element) => element.title === '审阅'
      )
      target?.click()
      return Boolean(target)
    },
    pressButton(title: string) {
      const target = [...document.querySelectorAll<HTMLButtonElement>('.we-bar-button')].find(
        (element) => element.title === title
      )
      target?.click()
      return Boolean(target)
    },
    insertTable() {
      const target = [...document.querySelectorAll<HTMLButtonElement>('.we-bar-button')].find(
        (element) => element.title === '表格'
      )
      target?.click()
    },
    /**
     * Times the synchronous part of the keystrokes typed between these two
     * calls. Split in two because the typing happens outside the page.
     */
    beginMeasure() {
      dispatchTimes.length = 0
      measuring = true
    },
    endMeasure(): number[] {
      measuring = false
      return dispatchTimes.slice()
    },
    count: () => onChangeCount,
    doc: () => editor.getManuscript().doc.textContent.length
  }
  document.body.dataset.ready = '1'
}

let onChangeCount = 0
const assets = new Map<string, string>()

/**
 * Finds text in the manuscript and returns its absolute range.
 *
 * Positions are computed from the ProseMirror document rather than from DOM
 * offsets: the harness needs the same coordinates `suggest()` takes.
 */
function findText(needle: string): { from: number; to: number } | null {
  const editor = (window as unknown as { writingEditor: { editor: WritingEditor } }).writingEditor.editor
  const doc = editor.getManuscript().doc
  let found: { from: number; to: number } | null = null
  doc.descendants((node, pos) => {
    if (found || !node.isTextblock) return true
    const index = node.textContent.indexOf(needle)
    if (index < 0) return true
    found = { from: pos + 1 + index, to: pos + 1 + index + needle.length }
    return false
  })
  return found
}

start().catch((error: unknown) => {
  mount.textContent = `编辑器加载失败：${(error as Error).message}`
  console.error(error)
})
