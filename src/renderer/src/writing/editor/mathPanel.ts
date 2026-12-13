/**
 * The formula panel: MathLive for typing a formula visually, a LaTeX field for
 * typing or pasting one, and KaTeX showing the result the manuscript will carry.
 *
 * Showing the LaTeX is not a debug view. MathLive's serialiser is the source of
 * truth for what lands in the document, and the KaTeX preview is the same string
 * rendered the way the reader will see it — so a formula that MathLive accepts
 * but KaTeX draws differently is visible immediately, in the panel, rather than
 * after an export.
 *
 * One instance at a time, created on open and removed on close: MathLive's
 * custom element is heavy enough that a per-formula instance would be wasteful.
 *
 * The panel is anchored to the formula it edits — not parked in a corner of the
 * window. A formula in the middle of the page is exactly the one whose LaTeX you
 * cannot remember, and a panel a screen away makes the author lose the line.
 * `floating.ts` puts it below the node, flips it above when the page bottom is
 * close, and clamps it to the sheet's width.
 */
import katex from 'katex'
import { attachPanel, paneBounds, type AttachedPanel, type Rect } from './floating.ts'

export interface MathPanelOptions {
  latex: string
  /** Display equation, or inline. */
  display: boolean
  /** Called on every keystroke, so the document follows the panel. */
  onChange(latex: string): void
  onClose(): void
  /** Where the formula is on screen; re-read on scroll, since the page moves. */
  anchor(): Rect | null
  /** The line the caret is on: the panel must not cover it. */
  caret?(): Rect | null
  /** The pane the panel is clamped to. */
  scroller: HTMLElement
  /** The bottom of the bar, which the panel must not slide under. */
  topLimit(): number
}

interface MathFieldElement extends HTMLElement {
  value: string
  setOptions?(options: Record<string, unknown>): void
  focus(): void
}

let active: HTMLElement | null = null
let activePlacement: AttachedPanel | null = null
let stylesLoaded = false

export async function openMathPanel(options: MathPanelOptions): Promise<void> {
  // MathLive's stylesheet carries its fonts; loading it lazily keeps the first
  // paint of the draft free of them.
  if (!stylesLoaded) {
    stylesLoaded = true
    await import('mathlive/static.css')
  }
  await import('mathlive')
  closeMathPanel()

  const panel = document.createElement('div')
  panel.className = 'we-math'
  panel.innerHTML = `
    <div class="we-math-head">
      <span class="we-math-title">公式</span>
      <span class="we-math-mode">${options.display ? '独立' : '行内'}</span>
    </div>
    <div class="we-math-preview"></div>
    <p class="we-math-error" role="status" hidden></p>
    <math-field class="we-math-field"></math-field>
    <div class="we-math-foot">
      <input class="we-math-latex" spellcheck="false" aria-label="LaTeX" placeholder="LaTeX" />
      <button type="button" class="we-math-remove" aria-label="删除公式" title="删除公式">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="we-icon"><path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.8A1.8 1.8 0 0 1 11.3 3h1.4a1.8 1.8 0 0 1 1.8 1.8v1.7"/><path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/></svg>
      </button>
      <button type="button" class="we-math-done">完成</button>
    </div>
  `

  const field = panel.querySelector('math-field') as MathFieldElement
  const latexInput = panel.querySelector('.we-math-latex') as HTMLInputElement
  const preview = panel.querySelector('.we-math-preview') as HTMLElement
  const errorLine = panel.querySelector('.we-math-error') as HTMLElement

  field.setOptions?.({
    virtualKeyboardMode: 'manual',
    smartFence: false,
    // The panel is small; a bare keyboard layout is enough and the app already
    // draws its own surroundings.
    mathVirtualKeyboardPolicy: 'manual'
  })
  field.value = options.latex
  latexInput.value = options.latex

  const drawPreview = (latex: string): void => {
    const holder = document.createElement('div')
    holder.className = 'we-math-katex'
    let message = ''
    try {
      holder.innerHTML = katex.renderToString(latex || '\\square', {
        throwOnError: false,
        displayMode: options.display,
        strict: 'ignore'
      })
      // KaTeX draws the source in red and parks its ParseError in the error
      // span's title. A red glyph with no words tells the author *that* the
      // formula is wrong, not what to fix; the message is one line under it,
      // with KaTeX's own prefix stripped.
      const failure = holder.querySelector<HTMLElement>('.katex-error')
      message = failure?.title.replace(/^ParseError:\s*KaTeX parse error:\s*/, '') ?? ''
    } catch {
      holder.textContent = latex
    }
    preview.replaceChildren(holder)
    errorLine.textContent = message
    errorLine.title = message
    errorLine.hidden = !message
  }
  drawPreview(options.latex)

  let syncing = false
  const commit = (latex: string): void => {
    drawPreview(latex)
    options.onChange(latex)
  }

  // Two-way binding: whichever surface the author touches wins, and the other
  // follows without echoing a change back.
  field.addEventListener('input', () => {
    if (syncing) return
    syncing = true
    latexInput.value = field.value
    syncing = false
    commit(field.value)
  })
  latexInput.addEventListener('input', () => {
    if (syncing) return
    syncing = true
    field.value = latexInput.value
    syncing = false
    commit(latexInput.value)
  })

  const finish = (): void => {
    commit(field.value)
    closeMathPanel()
    options.onClose()
  }
  panel.querySelector('.we-math-done')?.addEventListener('click', finish)
  panel.querySelector('.we-math-remove')?.addEventListener('click', () => {
    // An empty formula is the schema's own "remove me" signal; the editor turns
    // a completed panel with no LaTeX into a deletion.
    field.value = ''
    latexInput.value = ''
    finish()
  })
  panel.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key !== 'Escape') return
    event.preventDefault()
    finish()
  })

  document.body.append(panel)
  active = panel

  // Below the formula, clamped to the pane; `attachPanel` also keeps it there
  // while the sheet scrolls, which is what makes it feel attached to the node
  // rather than to the viewport. The caret's line is what the panel may not
  // cover: below is the default, above is the flip, and never on the text.
  const placement = attachPanel(panel, options.anchor, () => ({
    bounds: paneBounds(options.scroller, options.topLimit()),
    prefer: 'below',
    align: 'start',
    avoid: options.caret?.() ?? undefined,
    maxHeight: Math.round(window.innerHeight * 0.55)
  }))
  activePlacement = placement
  placement.show()

  // The preview and the MathLive field both change height as the formula does,
  // so the panel is re-placed once the browser has laid it out.
  const observer = new ResizeObserver(() => placement.reposition())
  observer.observe(panel)
  const stopObserving = (): void => observer.disconnect()
  panel.addEventListener('we-math-closed', stopObserving)

  requestAnimationFrame(() => {
    field.focus()
    placement.reposition()
  })
}

export function closeMathPanel(): void {
  if (active) active.dispatchEvent(new Event('we-math-closed'))
  activePlacement?.destroy()
  activePlacement = null
  active?.remove()
  active = null
}
