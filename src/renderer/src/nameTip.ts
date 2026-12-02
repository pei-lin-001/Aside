/**
 * Where a hover name goes. The tip belongs above its control, unless that would
 * put it in the window's title-bar drag strip (and, on macOS, over the traffic
 * lights); then it opens below. A control on one of the window's top bands (the
 * editor bar, the page head) opens below in any case. It also stays inside the
 * window's edges.
 */

/** Space between the control and the tip. */
const GAP = 7
/** Smallest distance from the tip to a window edge. */
const EDGE = 12

export interface Anchor {
  left: number
  top: number
  width: number
  height: number
}

/** A rectangle in window coordinates; the traffic-light cluster is one. */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface TipInput {
  anchor: Anchor
  tipWidth: number
  tipHeight: number
  viewportWidth: number
  viewportHeight: number
  /** The strip the window can be dragged by at the top; 0 off macOS. */
  dragRegionHeight: number
  trafficLights?: Box | null
  /**
   * Open downward first, whatever is above: a control on a band at the top of
   * the window (the editor bar, the page head) has chrome, not page, above it.
   */
  preferBelow?: boolean
}

export interface TipPlacement {
  x: number
  y: number
  below: boolean
}

const overlaps = (x: number, y: number, w: number, h: number, box: Box) =>
  x < box.x + box.w && x + w > box.x && y < box.y + box.h && y + h > box.y

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max))

export function placeNameTip({
  anchor,
  tipWidth,
  tipHeight,
  viewportWidth,
  viewportHeight,
  dragRegionHeight,
  trafficLights,
  preferBelow = false
}: TipInput): TipPlacement {
  const aboveY = anchor.top - GAP - tipHeight
  const belowY = anchor.top + anchor.height + GAP
  // A tip that reaches into the drag strip would be over the title bar, not
  // over the page: open below whenever the full height does not fit above.
  let below = preferBelow || aboveY < dragRegionHeight
  let y = below ? belowY : aboveY

  // Near the bottom there is no room below; go back above if that still fits.
  if (below && y + tipHeight > viewportHeight - EDGE && aboveY >= dragRegionHeight) {
    below = false
    y = aboveY
  }

  const center = anchor.left + anchor.width / 2
  let x = clamp(center - tipWidth / 2, EDGE, viewportWidth - EDGE - tipWidth)

  if (trafficLights && overlaps(x, y, tipWidth, tipHeight, trafficLights)) {
    // Move right of the lights when there is room; otherwise drop below them.
    const right = trafficLights.x + trafficLights.w + GAP
    if (right + tipWidth <= viewportWidth - EDGE) {
      x = right
    } else {
      y = trafficLights.y + trafficLights.h + GAP
      below = true
    }
  }

  return { x, y, below }
}
