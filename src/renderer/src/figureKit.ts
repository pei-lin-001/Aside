import { compile, type Compiled, type Scope } from './expr'

/**
 * Behaviour for the figures that live in the prose DOM.
 *
 * Model markup cannot carry script, so interaction is declared with attributes
 * and run here, once, by event delegation:
 *
 *   data-link   hover/focus one element, light up every twin in the same message
 *   data-var    a control writes `--name` on its figure and fills `[data-show]`
 *   data-plot   a path whose `d` is computed from an expression and the vars
 *   .steps      one child at a time, with a counter and previous/next
 *
 * React owns these elements and re-renders them on every streamed frame, so
 * runtime state is kept in attributes (`data-linked`, `data-at`,
 * `data-current`) that React never writes, never in `class`, which it resets.
 * Everything is idempotent: a scan after any DOM change can re-run safely, which
 * is how controls that arrive mid-stream get initialised.
 */

const SAMPLES = 200
const NAME = /^[\w-]+$/

const quote = (value: string) => value.replace(/["\\]/g, '\\$&')

// --- data-link ---------------------------------------------------------------

let linked: Element[] = []
let linkedKey: string | null = null

function clearLinks() {
  for (const node of linked) node.removeAttribute('data-linked')
  linked = []
  linkedKey = null
}

function showLink(origin: Element) {
  const key = origin.getAttribute('data-link') ?? ''
  // The same key under the pointer again (moving between children): nothing to redo.
  if (key === linkedKey && origin.hasAttribute('data-linked')) return
  clearLinks()
  if (!key) return
  // One message is one conversation of terms; the same key in an older answer
  // means something else.
  const scope = origin.closest('[data-msg]') ?? origin.closest('.prose') ?? document
  linked = Array.from(scope.querySelectorAll(`[data-link="${quote(key)}"]`))
  linkedKey = key
  for (const node of linked) node.setAttribute('data-linked', '')
}

function onLinkEnter(event: Event) {
  const target = event.target
  const origin = target instanceof Element ? target.closest('[data-link]') : null
  if (origin) showLink(origin)
  else if (linked.length) clearLinks()
}

// --- data-var ----------------------------------------------------------------

/** The value a control contributes, or null when it should not write (an unchecked radio). */
function controlValue(control: HTMLInputElement | HTMLSelectElement): string | null {
  if (control instanceof HTMLInputElement) {
    if (control.type === 'checkbox') return control.checked ? '1' : '0'
    if (control.type === 'radio') return control.checked ? control.value : null
  }
  return control.value
}

function controlsOf(fig: Element) {
  return Array.from(fig.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[data-var], select[data-var]'))
}

function paintRange(control: Element) {
  if (!(control instanceof HTMLInputElement) || control.type !== 'range') return
  const min = Number(control.min || 0)
  const max = Number(control.max || 100)
  const at = max > min ? ((Number(control.value) - min) / (max - min)) * 100 : 0
  // The filled part of the track is the one thing CSS cannot know on its own.
  control.style.setProperty('--fill', `${Math.max(0, Math.min(100, at))}%`)
}

function writeVar(fig: HTMLElement, key: string, value: string) {
  if (fig.style.getPropertyValue(`--${key}`) !== value) fig.style.setProperty(`--${key}`, value)
  for (const out of fig.querySelectorAll(`[data-show="${quote(key)}"]`)) {
    if (out.textContent !== value) out.textContent = value
  }
}

function syncVars(fig: HTMLElement) {
  for (const control of controlsOf(fig)) {
    const key = control.dataset.var ?? ''
    const value = controlValue(control)
    if (NAME.test(key) && value !== null) writeVar(fig, key, value)
  }
  for (const control of fig.querySelectorAll('input[type="range"]')) paintRange(control)
}

// --- data-plot ---------------------------------------------------------------

const compiled = new Map<string, Compiled | Error>()
const drawn = new WeakMap<Element, string>()

function compileCached(source: string): Compiled {
  let hit = compiled.get(source)
  if (!hit) {
    try {
      hit = compile(source)
    } catch (error) {
      hit = error instanceof Error ? error : new Error(String(error))
    }
    if (compiled.size > 200) compiled.clear()
    compiled.set(source, hit)
  }
  if (hit instanceof Error) throw hit
  return hit
}

function pair(raw: string | undefined): [number, number] | null {
  const parts = raw?.split(',').map((part) => Number(part.trim()))
  return parts && parts.length === 2 && parts.every(Number.isFinite) && parts[0] !== parts[1]
    ? [parts[0], parts[1]]
    : null
}

function box(svg: SVGSVGElement) {
  const parts = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  return parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0
    ? { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
    : null
}

/** A tick spacing of 1, 2 or 5 times a power of ten, giving roughly six marks. */
function niceStep(span: number) {
  const raw = span / 6
  const power = 10 ** Math.floor(Math.log10(raw))
  const unit = raw / power
  return (unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10) * power
}

function axesPath(
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
  vb: { x: number; y: number; w: number; h: number }
) {
  const px = (x: number) => vb.x + ((x - x0) / (x1 - x0)) * vb.w
  const py = (y: number) => vb.y + vb.h - ((y - y0) / (y1 - y0)) * vb.h
  // An axis sits at zero when zero is on the chart, else on the nearest edge.
  const atX = px(Math.min(Math.max(0, Math.min(x0, x1)), Math.max(x0, x1)))
  const atY = py(Math.min(Math.max(0, Math.min(y0, y1)), Math.max(y0, y1)))
  const tick = Math.min(vb.w, vb.h) * 0.012 + 2
  let d = `M${vb.x} ${atY.toFixed(2)}H${vb.x + vb.w}M${atX.toFixed(2)} ${vb.y}V${vb.y + vb.h}`
  const stepX = niceStep(Math.abs(x1 - x0))
  for (let x = Math.ceil(Math.min(x0, x1) / stepX) * stepX; x <= Math.max(x0, x1) + 1e-9; x += stepX) {
    if (Math.abs(x) < stepX / 1000) continue
    d += `M${px(x).toFixed(2)} ${(atY - tick).toFixed(2)}V${(atY + tick).toFixed(2)}`
  }
  const stepY = niceStep(Math.abs(y1 - y0))
  for (let y = Math.ceil(Math.min(y0, y1) / stepY) * stepY; y <= Math.max(y0, y1) + 1e-9; y += stepY) {
    if (Math.abs(y) < stepY / 1000) continue
    d += `M${(atX - tick).toFixed(2)} ${py(y).toFixed(2)}H${(atX + tick).toFixed(2)}`
  }
  return d
}

function plotOne(path: SVGPathElement, vars: Scope) {
  const svg = path.ownerSVGElement
  const source = path.getAttribute('data-plot') ?? ''
  const signature = [
    source,
    path.getAttribute('data-x'),
    path.getAttribute('data-y'),
    svg?.getAttribute('viewBox'),
    path.hasAttribute('data-axes') || svg?.hasAttribute('data-axes'),
    JSON.stringify(vars)
  ].join('|')
  if (drawn.get(path) === signature) return
  drawn.set(path, signature)

  const vb = svg && box(svg)
  if (!vb) return
  const xs = pair(path.getAttribute('data-x') ?? undefined) ?? [-10, 10]
  const fixedY = pair(path.getAttribute('data-y') ?? undefined)

  let f: Compiled
  try {
    f = compileCached(source)
    path.removeAttribute('data-plot-error')
  } catch (error) {
    path.setAttribute('data-plot-error', error instanceof Error ? error.message : String(error))
    path.setAttribute('d', '')
    return
  }

  const scope: Scope = { ...vars, x: 0 }
  const values: number[] = []
  try {
    for (let i = 0; i <= SAMPLES; i++) {
      scope.x = xs[0] + ((xs[1] - xs[0]) * i) / SAMPLES
      values.push(f(scope))
    }
  } catch (error) {
    // Typically a variable whose control has not arrived yet in a streaming figure.
    path.setAttribute('data-plot-error', error instanceof Error ? error.message : String(error))
    path.setAttribute('d', '')
    return
  }

  let ys = fixedY
  if (!ys) {
    const finite = values.filter(Number.isFinite)
    const lo = Math.min(...finite)
    const hi = Math.max(...finite)
    const pad = (hi - lo || 1) * 0.08
    ys = finite.length ? [lo - pad, hi + pad] : [-1, 1]
  }
  const [y0, y1] = ys
  const low = Math.min(y0, y1)
  const high = Math.max(y0, y1)
  const margin = high - low
  let d = ''
  let pen = false
  for (let i = 0; i <= SAMPLES; i++) {
    const y = values[i]
    // Past one chart-height out the segment is an asymptote, not data: lifting
    // the pen there stops tan() from striking a line through the figure.
    if (!Number.isFinite(y) || y < low - margin || y > high + margin) {
      pen = false
      continue
    }
    const x = xs[0] + ((xs[1] - xs[0]) * i) / SAMPLES
    const px = vb.x + ((x - xs[0]) / (xs[1] - xs[0])) * vb.w
    const py = vb.y + vb.h - ((y - y0) / (y1 - y0)) * vb.h
    d += `${pen ? 'L' : 'M'}${px.toFixed(2)} ${py.toFixed(2)}`
    pen = true
  }
  path.setAttribute('d', d)

  const wantAxes = path.hasAttribute('data-axes') || (!!svg && svg.hasAttribute('data-axes') && svg.querySelector('[data-plot]') === path)
  let axes = path.previousElementSibling
  if (axes && !axes.hasAttribute('data-axes-line')) axes = null
  if (wantAxes) {
    if (!axes) {
      axes = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      axes.setAttribute('data-axes-line', '')
      path.parentNode?.insertBefore(axes, path)
    }
    axes.setAttribute('d', axesPath(xs, ys, vb))
  } else axes?.remove()
}

function syncPlots(fig: HTMLElement) {
  const plots = fig.querySelectorAll<SVGPathElement>('[data-plot]')
  if (!plots.length) return
  const vars: Scope = {}
  for (const control of controlsOf(fig)) {
    const key = control.dataset.var ?? ''
    const value = controlValue(control)
    const number = Number(value)
    if (NAME.test(key) && value !== null && value !== '' && Number.isFinite(number)) vars[key] = number
  }
  for (const path of plots) plotOne(path, vars)
}

// --- .steps ------------------------------------------------------------------

const stepsOf = (host: Element) => Array.from(host.children).filter((child) => !child.hasAttribute('data-steps-nav'))

function syncSteps(host: HTMLElement, to?: number) {
  const steps = stepsOf(host)
  if (!steps.length) return
  const current = to ?? (Number(host.getAttribute('data-at')) || 0)
  const at = Math.max(0, Math.min(steps.length - 1, Math.round(current)))
  if (host.getAttribute('data-at') !== String(at)) host.setAttribute('data-at', String(at))
  steps.forEach((step, index) => {
    const on = index === at
    if (step.hasAttribute('data-current') !== on) {
      if (on) step.setAttribute('data-current', '')
      else step.removeAttribute('data-current')
    }
  })
  const nav = host.querySelector(':scope > [data-steps-nav]')
  if (!nav) return
  const count = nav.querySelector('[data-steps-count]')
  const label = `${at + 1} / ${steps.length}`
  if (count && count.textContent !== label) count.textContent = label
  for (const button of nav.querySelectorAll<HTMLButtonElement>('button[data-step]')) {
    const disabled = button.dataset.step === 'prev' ? at === 0 : at === steps.length - 1
    if (button.disabled !== disabled) button.disabled = disabled
  }
}

function onClick(event: Event) {
  const target = event.target
  const button = target instanceof Element ? target.closest<HTMLElement>('button[data-step]') : null
  const host = button?.closest<HTMLElement>('.steps')
  if (!button || !host) return
  const at = Number(host.getAttribute('data-at')) || 0
  syncSteps(host, button.dataset.step === 'prev' ? at - 1 : at + 1)
}

// --- wiring ------------------------------------------------------------------

function onControl(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return
  if (target instanceof HTMLInputElement) paintRange(target)
  if (!target.hasAttribute('data-var')) return
  const fig = target.closest<HTMLElement>('[data-fig]')
  if (!fig) return
  const key = target.dataset.var ?? ''
  const value = controlValue(target)
  if (NAME.test(key) && value !== null) writeVar(fig, key, value)
  syncPlots(fig)
}

function scan() {
  for (const fig of document.querySelectorAll<HTMLElement>('[data-fig]')) {
    syncVars(fig)
    syncPlots(fig)
    for (const host of fig.querySelectorAll<HTMLElement>('.steps')) syncSteps(host)
  }
}

/** Installs the delegated listeners once; returns the function that removes them. */
export function installFigureKit(): () => void {
  const slot = globalThis as { __figureKitOff?: () => void }
  // A hot reload re-runs this module: the old listeners would otherwise stay.
  slot.__figureKitOff?.()

  const on: [string, (event: Event) => void][] = [
    ['pointerover', onLinkEnter],
    ['focusin', onLinkEnter],
    ['focusout', clearLinks],
    ['input', onControl],
    ['change', onControl],
    ['click', onClick]
  ]
  for (const [type, handler] of on) document.addEventListener(type, handler)
  // Leaving the window raises no `pointerover` elsewhere to take the highlight off.
  const onLeave = (event: PointerEvent) => {
    if (!event.relatedTarget) clearLinks()
  }
  document.addEventListener('pointerout', onLeave)

  // Figures grow while they stream, so controls and steps appear a few frames
  // after the first render. One scan per frame is enough to catch them all.
  let queued = 0
  const observer = new MutationObserver(() => {
    if (queued) return
    queued = requestAnimationFrame(() => {
      queued = 0
      scan()
    })
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  queued = requestAnimationFrame(() => {
    queued = 0
    scan()
  })

  const off = () => {
    for (const [type, handler] of on) document.removeEventListener(type, handler)
    document.removeEventListener('pointerout', onLeave)
    observer.disconnect()
    if (queued) cancelAnimationFrame(queued)
    clearLinks()
  }
  slot.__figureKitOff = off
  return off
}
