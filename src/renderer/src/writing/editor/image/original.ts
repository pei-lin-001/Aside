/**
 * 看原图: the picture at its own size, over the workspace.
 *
 * Not a viewer window and not the file's own application: the point is to look
 * at the pixels the document is carrying, at the size the file was made, and be
 * back on the page with one Esc. The frame is the app's own scrim — the surface
 * every dialog wears — so it stays above the page header's drag region and the
 * press that closes it is the reader's, not the window's.
 */
export interface OriginalView {
  /** Shows `src` at its own size; the caption supplies the alternative text. */
  show(src: string, alt: string): void
  hide(): void
  destroy(): void
}

export function createOriginalView(host: HTMLElement, resolve: (src: string) => string): OriginalView {
  const panel = document.createElement('div')
  panel.className = 'scrim we-image-full'
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', '原图')
  panel.hidden = true
  const picture = document.createElement('img')
  picture.className = 'we-image-full-pic'
  // The whole file, in the pane the window gives it; a picture larger than the
  // window is scaled down rather than cropped, exactly as a viewer would.
  picture.alt = ''
  panel.append(picture)
  host.append(panel)

  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    hide()
  }

  function onPointer(event: MouseEvent): void {
    // The picture itself is the thing being looked at; the space around it is
    // the way out.
    if (event.target !== panel) return
    hide()
  }

  function hide(): void {
    if (panel.hidden) return
    panel.hidden = true
    picture.removeAttribute('src')
    window.removeEventListener('keydown', onKey, true)
  }

  panel.addEventListener('click', onPointer)

  return {
    show(src: string, alt: string): void {
      if (!src) return
      picture.src = resolve(src)
      picture.alt = alt
      picture.draggable = false
      panel.hidden = false
      window.addEventListener('keydown', onKey, true)
    },
    hide,
    destroy(): void {
      hide()
      panel.remove()
    }
  }
}
