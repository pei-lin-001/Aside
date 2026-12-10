/**
 * The macOS traffic lights: where the main process puts them and the box they
 * take. One source for both sides — the window sets the position, the page
 * keeps everything it draws in the title band clear of the box — so moving the
 * buttons can never leave a control underneath them.
 *
 * The three buttons are 14px frames 6px apart, so the row is 54px wide from
 * the close button's left edge; `height` is the frame's.
 */
export const TRAFFIC_LIGHTS = { x: 16, y: 18, width: 54, height: 16 } as const

/** Air between the zoom button and the first control after it. */
export const TRAFFIC_LIGHTS_GAP = 8

/** The first x a control in the title band may start at, on macOS. */
export const TRAFFIC_LIGHTS_END = TRAFFIC_LIGHTS.x + TRAFFIC_LIGHTS.width + TRAFFIC_LIGHTS_GAP
