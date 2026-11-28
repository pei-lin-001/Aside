/**
 * KaTeX puts every formula in the DOM twice (MathML for readers, HTML for the
 * eye), so a raw selection reads "e iπ+1=0e iπ+1=0". Swap each rendered formula
 * for its TeX source before reading, which the quote can typeset again.
 */
export function selectionText(range: Range): string {
  const frag = range.cloneContents()
  for (const node of frag.querySelectorAll('.katex')) {
    const tex = node.querySelector('annotation')?.textContent?.trim()
    node.replaceWith(tex ? `$${tex}$` : '')
  }
  return frag.textContent?.trim() ?? ''
}

/**
 * The reader's selection when it sits inside a message. Read on open: a click
 * that blurs the pane keeps the DOM selection, but a second click elsewhere
 * would not, so there is no later moment to look.
 */
export function selectedPassage(): string {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return ''
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  if (!element?.closest('.msg')) return ''
  return selectionText(range)
}
