/**
 * MathLive formula editor.
 *
 * A floating panel with a MathLive `<math-field>`, a LaTeX field, and the KaTeX
 * rendering side by side. The LaTeX box is not a fallback: MathLive's own
 * serialiser is the source of truth, and showing its output is what lets a user
 * see (and paste) the exact LaTeX that will go into the manuscript — and what
 * lets the spike verify that MathLive and KaTeX agree on the same string.
 *
 * The panel is created fresh per edit and removed on close, so there is never
 * more than one instance (MathLive's custom element is heavy).
 */
export interface MathEditorOptions {
  latex: string
  /** Display equation (`$$…$$`) or inline. */
  display?: boolean
  /** Called on every committed change, so the node updates live. */
  onChange: (latex: string) => void
  onClose: () => void
}

let active: HTMLElement | null = null

export async function attachMathEditor(options: MathEditorOptions): Promise<void> {
  // MathLive registers a custom element; importing it lazily keeps the first
  // paint fast and the spike honest about its weight.
  await import('mathlive')
  closeActive()

  const panel = document.createElement('div')
  panel.className = 'math-panel'
  panel.innerHTML = `
    <div class="math-panel-head">
      <span class="math-panel-title">公式</span>
      <span class="math-panel-mode"></span>
    </div>
    <div class="math-panel-body">
      <math-field class="math-input"></math-field>
      <div class="math-panel-preview"></div>
    </div>
    <div class="math-panel-foot">
      <input class="math-latex" spellcheck="false" aria-label="LaTeX" />
      <button type="button" class="tool is-primary" data-action="done">完成</button>
    </div>
  `

  const field = panel.querySelector('math-field') as HTMLElement & {
    value: string
    setOptions?: (options: Record<string, unknown>) => void
    addEventListener: (type: string, listener: (event: Event) => void) => void
  }
  const latexInput = panel.querySelector('.math-latex') as HTMLInputElement
  const preview = panel.querySelector('.math-panel-preview') as HTMLElement
  const mode = panel.querySelector('.math-panel-mode') as HTMLElement

  field.setOptions?.({
    virtualKeyboardMode: 'manual',
    smartFence: false,
    // The panel is a spike UI; a bare keyboard layout keeps it small.
    fontsDirectory: '/node_modules/mathlive/fonts'
  })
  field.value = options.latex
  latexInput.value = options.latex
  mode.textContent = options.display ? '独立公式' : '行内公式'

  const katexPreview = (latex: string): void => {
    preview.replaceChildren(renderKatex(latex))
  }
  katexPreview(options.latex)

  let syncing = false
  const commit = (latex: string): void => {
    options.onChange(latex)
    katexPreview(latex)
  }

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
    closeActive()
    options.onClose()
  }
  panel.querySelector('[data-action="done"]')?.addEventListener('click', finish)
  panel.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Escape') {
      event.preventDefault()
      finish()
    }
  })

  document.body.append(panel)
  active = panel
  requestAnimationFrame(() => field.focus())
}

function renderKatex(latex: string): HTMLElement {
  const holder = document.createElement('div')
  holder.className = 'math-katex'
  import('katex')
    .then((module) => {
      holder.innerHTML = module.default.renderToString(latex || '\\square', {
        throwOnError: false,
        displayMode: true,
        strict: 'ignore'
      })
    })
    .catch(() => {
      holder.textContent = latex
    })
  return holder
}

export function closeActive(): void {
  active?.remove()
  active = null
}
