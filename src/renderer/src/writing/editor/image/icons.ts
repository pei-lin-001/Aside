/**
 * The picture strip's own glyphs.
 *
 * They are drawn here rather than added to `src/renderer/src/icons/icons.ts`
 * because that sheet is shared by the whole app and this group owns only its
 * own directory: a stroke on the shared 24-grid pen, kept in the same pen as
 * the rest (1.6 wide, round caps), so the strip does not look pasted in.
 */
import type { Rect } from '../floating.ts'

export const IMAGE_ICONS = {
  /* Three lines, each aligned the way the button aligns the picture. */
  'align-left': '<path d="M4 6.5h16M4 12h10M4 17.5h13"/>',
  'align-center': '<path d="M4 6.5h16M7 12h10M5.5 17.5h13"/>',
  'align-right': '<path d="M4 6.5h16M10 12h10M7 17.5h13"/>',
  /* 替换: a frame with a circular arrow in its corner — the picture is the
     object that changes, not the strip. */
  replace:
    '<rect x="3.5" y="4.5" width="12.5" height="10" rx="2.5"/><path d="M4.2 12.2l3.2-3 2.4 2.2"/><path d="M14.4 19.6a3.7 3.7 0 1 0-.3-6.2"/><path d="M14.2 10.8v2.8h2.8"/>',
  /* 看原图: the frame's corners pushed out — the picture at its own size. */
  original:
    '<path d="M9.5 4.5h-5v5M14.5 19.5h5v-5M4.5 9.5l4.5-4.5M19.5 14.5 15 19"/>'
} as const

export type ImageIconName = keyof typeof IMAGE_ICONS

/** One glyph on the 24-grid pen the app's icons use. */
export function imageIcon(name: ImageIconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'we-icon')
  svg.innerHTML = IMAGE_ICONS[name]
  return svg
}

/** The box of an element in viewport coordinates, in the shape `floating.ts` reads. */
export function rectOf(element: Element): Rect {
  const rect = element.getBoundingClientRect()
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
}
