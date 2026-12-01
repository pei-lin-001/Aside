/**
 * The editor spike's page: toolbar, document, review panel, status bar.
 *
 * Deliberately thin — every behaviour lives in `commands.ts`, `keymap.ts`,
 * `recording.ts` and `decorations.ts`, which the tests drive directly. This file
 * builds DOM, dispatches, and exposes `window.manuscriptEditor` for the
 * Playwright harness.
 */
import { TextSelection } from 'prosemirror-state'
import type { Transaction } from 'prosemirror-state'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { tableEditing } from 'prosemirror-tables'
import { history } from 'prosemirror-history'
import { manuscriptSchema as schema } from '../schema/schema.ts'
import { SCHEMA_VERSION, type Reference } from '../schema/json.ts'
import { numberDocument } from '../schema/numbering.ts'
import { base, manuscriptInputRules, manuscriptKeymap } from './keymap.ts'
import {
  inTable,
  insertCitation,
  insertCrossRef,
  insertDisplayMath,
  insertFigure,
  insertFootnote,
  insertTable,
  isMarkActive,
  pendingSuggestions,
  resolveSuggestion,
  setHeading,
  suggestReplacement,
  tableCommands,
  toggleBlockquote,
  toggleList,
  toggleMark,
  type SuggestionOptions
} from './commands.ts'
import { decorationsPlugin, footnoteNodeView, headingIdsPlugin, mathNodeView, numberingPlugin } from './decorations.ts'
import { recordingKey, recordingPlugin } from './recording.ts'
import { attachMathEditor } from './mathEditor.ts'
import { mountShell, type Shell } from './shell.ts'

const sampleName = new URLSearchParams(location.search).get('sample') ?? 'zh-proposal'

interface LoadedSample {
  doc: unknown
  references: Reference[]
}

async function loadSample(name: string): Promise<LoadedSample> {
  const [document, references] = await Promise.all([
    fetch(`/samples/${name}.json`).then((response) => response.json()),
    fetch(`/samples/${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`).then((response) => response.json())
  ])
  return { doc: document.doc, references }
}

async function start(): Promise<void> {
  const sample = await loadSample(sampleName)
  let references = sample.references
  let suggestionOptions: SuggestionOptions = { author: '模型', time: new Date().toISOString() }
  let recording = false

  const shell: Shell = mountShell({
    sampleName,
    onCommand: (command) => run(command),
    onRecordToggle: () => setRecording(!recording)
  })

  const state = EditorState.create({
    doc: schema.nodeFromJSON(sample.doc),
    plugins: [
      // Input rules first: `# ` must become a heading before Enter splits it.
      manuscriptInputRules(schema),
      manuscriptKeymap(schema, { isRecording: () => recording, suggestion: () => suggestionOptions }),
      base(),
      dropCursor({ color: '#4d667f', width: 2 }),
      gapCursor(),
      tableEditing(),
      history(),
      numberingPlugin(),
      decorationsPlugin(),
      headingIdsPlugin(),
      recordingPlugin({ on: false, author: suggestionOptions.author, time: suggestionOptions.time })
    ]
  })

  const view = new EditorView(shell.documentElement, {
    state,
    dispatchTransaction(transaction: Transaction) {
      view.updateState(view.state.apply(transaction))
      refresh()
    },
    attributes: { class: 'editor', spellcheck: 'false' },
    handlePaste: (currentView, event) => pasteImages(currentView, event),
    handleDrop: (currentView, event) => dropImage(currentView, event),
    nodeViews: {
      math_inline: mathNodeView(false, (position, latex) => openMathEditor(position, latex)),
      math_display: mathNodeView(true, (position, latex) => openMathEditor(position, latex)),
      footnote: footnoteNodeView(schema)
    }
  })

  function apply(transaction: Transaction | null): void {
    if (!transaction) return
    view.dispatch(transaction)
    view.focus()
  }

  function run(command: (currentView: EditorView) => void): void {
    command(view)
    view.focus()
    refresh()
  }

  function refresh(): void {
    shell.setActiveMarks({
      strong: isMarkActive(view.state, 'strong'),
      em: isMarkActive(view.state, 'em'),
      sup: isMarkActive(view.state, 'sup'),
      sub: isMarkActive(view.state, 'sub')
    })
    shell.setHeadingLevel(headingLevel(view.state))
    shell.setTableToolsVisible(inTable(view.state))
    shell.setRecording(recording)
    shell.renderReview(pendingSuggestions(view.state.doc), {
      focus: (from) => {
        view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(from))))
        view.focus()
      },
      resolve: (id, decision) => {
        view.dispatch(resolveSuggestion(view.state, id, decision))
        refresh()
      }
    })
    shell.renderStatus(statusText())
  }

  function statusText(): string {
    const numbering = numberDocument(view.state.doc)
    const objects = [...numbering.objects.values()]
    const count = (kind: string) => objects.filter((object) => object.kind === kind).length
    return `${view.state.doc.textContent.length.toLocaleString('zh-CN')} 字 · ${count('figure')} 图 · ${count('table')} 表 · ${count('equation')} 式 · 建议 ${pendingSuggestions(view.state.doc).length}`
  }

  function setRecording(on: boolean): void {
    recording = on
    suggestionOptions = { author: '模型', time: new Date().toISOString() }
    view.dispatch(
      view.state.tr.setMeta(recordingKey, { on, suggestion: suggestionOptions, openId: null, openEnd: null })
    )
    refresh()
  }

  async function openMathEditor(position: number, latex: string): Promise<void> {
    await attachMathEditor({
      latex,
      onChange: (next) => {
        const node = view.state.doc.nodeAt(position)
        if (!node) return
        if (node.type.name === 'math_display' || node.type.name === 'math_inline') {
          view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, latex: next }))
        }
      },
      onClose: () => view.focus()
    })
  }

  // -------------------------------------------------------------------------
  // Paste and drop
  // -------------------------------------------------------------------------

  /**
   * Pasting and dropping an image file inserts a figure.
   *
   * The handlers return synchronously (ProseMirror needs the answer now) and the
   * decoding happens after: the image's real size is only known once it is
   * loaded, and the schema stores it so every exporter can scale the picture.
   */
  function pasteImages(currentView: EditorView, event: ClipboardEvent): boolean {
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return false
    event.preventDefault()
    for (const file of files) void insertImageFile(currentView, file)
    return true
  }

  function dropImage(currentView: EditorView, event: DragEvent): boolean {
    const files = [...(event.dataTransfer?.files ?? [])].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return false
    event.preventDefault()
    const position = currentView.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
    for (const file of files) void insertImageFile(currentView, file, position)
    return true
  }

  async function insertImageFile(currentView: EditorView, file: File, at?: number): Promise<void> {
    const image = await readImageFile(file)
    if (at !== undefined) {
      const position = Math.min(Math.max(at, 1), currentView.state.doc.content.size)
      currentView.dispatch(
        currentView.state.tr.setSelection(TextSelection.near(currentView.state.doc.resolve(position)))
      )
    }
    currentView.dispatch(insertFigure(currentView.state, image))
    refresh()
  }

  // -------------------------------------------------------------------------
  // Model-facing API
  // -------------------------------------------------------------------------

  const api = {
    get view() {
      return view
    },
    get state() {
      return view.state
    },
    /** Replace a range with text, recorded as a single suggestion. */
    suggest(from: number, to: number, text: string, author = '模型'): boolean {
      const transaction = suggestReplacement(view.state, {
        from,
        to,
        text,
        author,
        time: new Date().toISOString()
      })
      if (!transaction) return false
      view.dispatch(transaction)
      refresh()
      return true
    },
    suggestions: () => pendingSuggestions(view.state.doc),
    resolve(id: string, decision: 'accept' | 'reject'): void {
      view.dispatch(resolveSuggestion(view.state, id, decision))
      refresh()
    },
    setRecording,
    /** Loads a sample into the running editor, for the harness. */
    async load(name: string): Promise<void> {
      const next = await loadSample(name)
      references = next.references
      view.updateState(
        EditorState.create({
          doc: schema.nodeFromJSON(next.doc),
          plugins: view.state.plugins
        })
      )
    },
    /** Forces a full renumber, the cost a keystroke pays for after an edit. */
    renumber: () => numberDocument(view.state.doc),
    /** The references the citation picker offers. */
    references: () => references,
    numbering: () => [...numberDocument(view.state.doc).objects.values()],
    insertFootnote: (text: string) => run(() => void 0) ?? apply(insertFootnote(view.state, text)),
    insertCitation: (ids: string[]) => apply(insertCitation(view.state, ids)),
    insertCrossRef: (target: string) => apply(insertCrossRef(view.state, target)),
    insertDisplayMath: (latex: string) => apply(insertDisplayMath(view.state, latex)),
    insertTable: () => apply(insertTable(view.state)),
    exportJSON: () => ({ schemaVersion: SCHEMA_VERSION, doc: view.state.doc.toJSON() }),
    /** The text of the document, for the harness's performance checks. */
    plainText: () => view.state.doc.textContent,
    /** Positions of the paragraph containing a substring, for a selection. */
    find: (needle: string): { from: number; to: number } | null => {
      let found: { from: number; to: number } | null = null
      view.state.doc.descendants((node, position) => {
        if (found || !node.isTextblock) return true
        const index = node.textContent.indexOf(needle)
        if (index < 0) return true
        // +1 for the textblock's opening token.
        found = { from: position + 1 + index, to: position + 1 + index + needle.length }
        return false
      })
      return found
    }
  }

  ;(window as unknown as { manuscriptEditor: typeof api }).manuscriptEditor = api

  // Keyboard shortcuts for the toolbar actions, so the page can be used without
  // hunting for a button.
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey)) return
    const actions: Record<string, () => void> = {
      b: () => apply(toggleMark(view.state, 'strong')),
      i: () => apply(toggleMark(view.state, 'em')),
      '8': () => run((currentView) => toggleList(currentView.state, false, (tr) => currentView.dispatch(tr))),
      '7': () => run((currentView) => toggleList(currentView.state, true, (tr) => currentView.dispatch(tr))),
      '.': () => run((currentView) => toggleBlockquote(currentView.state, (tr) => currentView.dispatch(tr)))
    }
    const action = actions[event.key.toLowerCase()]
    if (!action) return
    event.preventDefault()
    action()
  })

  refresh()
  view.focus()
  document.body.dataset.ready = '1'
  void references
}

function headingLevel(state: EditorState): number {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name === 'heading') return Number(node.attrs.level)
    if (node.isTextblock) return 0
  }
  return 0
}

function readImageFile(file: File): Promise<{ src: string; alt: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      const src = String(reader.result)
      const image = new Image()
      image.onload = () => resolve({ src, alt: file.name, width: image.naturalWidth, height: image.naturalHeight })
      image.onerror = () => resolve({ src, alt: file.name, width: 480, height: 320 })
      image.src = src
    }
    reader.readAsDataURL(file)
  })
}

void tableCommands
void setHeading

start().catch((error: unknown) => {
  document.body.textContent = `编辑器加载失败：${(error as Error).message}`
  console.error(error)
})
