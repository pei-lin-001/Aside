/**
 * The spike's page.
 *
 * The real editor, unmodified, mounted exactly as the development page mounts
 * it; the pagination plugin is added to its state afterwards (in the app it
 * would be one more entry in `index.ts`'s plugin list). Nothing in `src/` is
 * forked or copied: the page imports `createWritingEditor` from the repository.
 */
import { EditorView } from 'prosemirror-view'
import { TextSelection } from 'prosemirror-state'
import { createWritingEditor } from '../../src/renderer/src/writing/editor/index.ts'
import type { WritingEditor } from '../../src/renderer/src/writing/editor/api.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import type { ManuscriptFile, Reference } from '../../src/shared/writing/schema/json.ts'
import { paginationKey, paginate, paginationPlugin, spikeTimes, breakdown, geometryOf, breakSet } from './pagination.ts'
import { DecorationSet } from 'prosemirror-view'
import 'katex/dist/katex.min.css'
import '../../src/renderer/src/writing/editor/dev/dev.css'
import './spike.css'

const params = new URLSearchParams(location.search)
const name = params.get('doc') ?? 'zh-proposal'
const repeat = Number(params.get('repeat') ?? '1')
if (params.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark'

/**
 * The view, caught on its way out of the constructor.
 *
 * `createWritingEditor` keeps its `EditorView` private (the api is frozen, and
 * rightly so); the spike needs it to add a plugin after the fact. The real
 * implementation puts the plugin in `index.ts`'s own plugin list and this patch
 * disappears.
 */
let captured: EditorView | null = null
const originalUpdatePluginViews = EditorView.prototype.updatePluginViews
EditorView.prototype.updatePluginViews = function capture(this: EditorView, ...rest: []): void {
  captured = this
  return (originalUpdatePluginViews as (...args: unknown[]) => void).apply(this, rest)
}

const mount = document.getElementById('app') as HTMLElement
const start = performance.now()

async function fixture(): Promise<{ file: ManuscriptFile; references: Reference[] }> {
  const [file, references] = await Promise.all([
    fetch(`/fixtures/${name}.json`).then((response) => response.json() as Promise<ManuscriptFile>),
    fetch(`/fixtures/${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`).then(
      (response) => response.json() as Promise<Reference[]>
    )
  ])
  if (repeat > 1) {
    // A 50-page manuscript out of a real one: the body is repeated, the title
    // stays single. Fresh ids so numbering and heading anchors do not collide.
    const content = file.doc.content ?? []
    const body = content.filter((node) => node.type !== 'title')
    const grown = [...content]
    for (let copy = 1; copy < repeat; copy += 1) {
      for (const node of body) grown.push(reseed(node, copy))
    }
    file.doc.content = grown
  }
  return { file, references }
}

/** Copies a block with every id suffixed, so a repeated body is not a reused one. */
function reseed<T>(value: T, copy: number): T {
  if (Array.isArray(value)) return value.map((item) => reseed(item, copy)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] =
        key === 'id' && typeof item === 'string'
          ? `${item}-r${copy}`
          : key === 'text' || key === 'attrs' || key === 'content' || key === 'marks' || key === 'type'
            ? reseed(item, copy)
            : item
    }
    return out as unknown as T
  }
  return value
}

async function run(): Promise<void> {
  const { file, references } = await fixture()
  const manuscript = parseManuscript(file, references)
  const editor: WritingEditor = createWritingEditor({
    mount,
    manuscript,
    onChange: () => {},
    saveAsset: async (asset: File) => `assets/${asset.name}`,
    assetUrl: (src: string) => `/fixtures/${src}`,
    pickReference: async () => references[1] ?? references[0] ?? null
  })
  const view = captured
  if (!view) throw new Error('no EditorView captured')
  view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, paginationPlugin()] }))

  const traceLog: unknown[] = []
  const state = () => paginationKey.getState(view.state)
  const widgetTops = (): number[] => {
    const origin = view.dom.getBoundingClientRect().top
    return [...view.dom.querySelectorAll('.pg-break')].map((element) => element.getBoundingClientRect().top - origin)
  }

  /** Waits until the plugin has measured once, then records the paint time. */
  const painted = await new Promise<number>((resolve) => {
    const check = (): void => {
      if ((state()?.runs ?? 0) > 0) {
        // After the decorations are in the DOM, one frame to have them drawn.
        requestAnimationFrame(() => resolve(performance.now() - start))
        return
      }
      requestAnimationFrame(check)
    }
    check()
  })

  const find = (needle: string, occurrence = 0): { from: number; to: number } | null => {
    let found: { from: number; to: number } | null = null
    let seen = 0
    view.state.doc.descendants((node, pos) => {
      if (found || !node.isTextblock) return true
      const index = node.textContent.indexOf(needle)
      if (index < 0) return true
      if (seen < occurrence) {
        seen += 1
        return true
      }
      found = { from: pos + 1 + index, to: pos + 1 + index + needle.length }
      return false
    })
    return found
  }

  ;(window as unknown as { spike: unknown }).spike = {
    editor,
    view,
    start,
    paintedMs: painted,
    geom: () => geometryOf(view),
    pages: () => (state()?.breaks.length ?? 0) + 1,
    breaks: () => [...(state()?.breaks ?? [])],
    widgetTops,
    runs: () => state()?.runs ?? 0,
    times: () => spikeTimes.slice(),
    breakdown: () => breakdown.slice(),
    stats: () => ({
      pages: (state()?.breaks.length ?? 0) + 1,
      runs: state()?.runs ?? 0,
      lastMs: state()?.lastMs ?? 0,
      times: spikeTimes.slice()
    }),
    /** One synchronous pass, timed; used for the "full pagination" number. */
    measure: () => paginate(view, traceLog),
    /** The last pass's per-block decisions, for a look at why a break landed where it did. */
    trace: () => traceLog.slice(),
    /**
     * What one decoration dispatch costs on this document: the floor under a
     * repagination that measures without clearing first. Two dispatches of the
     * same size, timed separately.
     */
    dispatchCost() {
      const current = paginationKey.getState(view.state)
      const breaks = [...(current?.breaks ?? [])]
      const g = geometryOf(view)
      const first = performance.now()
      view.dispatch(view.state.tr.setMeta(paginationKey, { breaks: [], set: DecorationSet.empty }))
      const second = performance.now()
      if (g && breaks.length) {
        view.dispatch(view.state.tr.setMeta(paginationKey, { breaks, set: breakSet(view.state.doc, breaks, g) }))
      }
      const third = performance.now()
      return { clear: second - first, apply: third - second }
    },
    find,
    textLength: () => view.state.doc.textContent.length,
    text: () => view.state.doc.textContent,
    caret(pos: number) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.max(0, Math.min(pos, view.state.doc.content.size)))))
      view.focus()
    },
    select(from: number, to: number) {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
      view.focus()
    },
    selectionText: () => {
      const { from, to } = view.state.selection
      return view.state.doc.textBetween(from, to, '\n')
    },
    /** The document position of the nth break widget, read from the decorations. */
    breakPositions: () => [...(state()?.set.find() ?? [])].map((deco) => deco.from).sort((a, b) => a - b),
    /** Caret offsets for a line: the first and last text position of a block. */
    blockRange(index: number): { pos: number; end: number } | null {
      let found: { pos: number; end: number } | null = null
      let seen = 0
      view.state.doc.forEach((node, offset) => {
        if (found || seen !== index) {
          if (!found) seen += 1
          return
        }
        found = { pos: offset, end: offset + node.nodeSize }
      })
      return found
    },
    /** Scrolls so that a document position sits `offset` px below the pane's top. */
    scrollTo(pos: number, offset: number) {
      const coords = view.coordsAtPos(pos)
      const scroller = view.dom.closest('.we-scroll') as HTMLElement
      scroller.scrollTop += coords.top - scroller.getBoundingClientRect().top - offset
      return scroller.scrollTop
    },
    scrollTop: (value: number) => {
      const scroller = view.dom.closest('.we-scroll') as HTMLElement
      scroller.scrollTop = value
      return scroller.scrollTop
    },
    pageRect: () => {
      const page = view.dom.closest('.we-page') as HTMLElement
      const rect = page.getBoundingClientRect()
      return { top: rect.top, height: rect.height, width: rect.width }
    }
  }
  document.body.dataset.ready = '1'
}

run().catch((error: unknown) => {
  mount.textContent = `加载失败：${(error as Error).message}`
  console.error(error)
})
