/**
 * `audit()`: the interface checked against the rules the design states, as one
 * list of violations (docs/plan/debug-harness.md §A, 「准」).
 *
 * Every check here has a counter-example in `e2e/audit-selfcheck.e2e.mjs`: a
 * defect injected into the page must come back as exactly that check on that
 * target, and the same page without the defect must be clean. A check without a
 * counter-example is not merged — the plan's own rule.
 *
 * The checks read the page; none of them writes to it. `elementFromPoint`,
 * computed styles and boxes only, so taking an audit cannot change the picture
 * it measured.
 */
import {
  ALIGN_GROUPS,
  LANDMARKS,
  PLACE_TABLE,
  type CheckId,
  type Edge,
  type LandmarkId,
  type PlaceKind,
  type Violation
} from '../../../shared/debug'
import { useChat } from '../store'
import { contentRectOf, isVisible, landmarkElements, rectOf } from './dom'
import {
  isDisabled,
  isPainted,
  isTextLeaf,
  boxOf,
  controlsIn,
  describeControl,
  hasOwnText,
  overlapOf,
  ownerTarget,
  targetOf,
  visiblePart,
  type Box
} from './controls'
import { currentPlace, notePanelOpen } from './snapshot'

// --- the surface the reader is in ------------------------------------------

/**
 * What is judged: the page, or the one surface lying over it.
 *
 * The ported hit scan treats an open scrim as the app saying "the reader is in
 * this panel now": the page behind it is drawn but not pressable, and reporting
 * its controls as covered by the veil would name the veil as a bug. The note
 * panel is the same kind of surface (it lies over the column and the rail's
 * selection does not move), so the notebook's own page is the panel.
 */
function auditSurface(): ParentNode {
  const scrims = [...document.querySelectorAll<HTMLElement>('.scrim')].filter((node) => {
    const style = getComputedStyle(node)
    return (
      style.pointerEvents !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity) > 0.5 &&
      node.getBoundingClientRect().width > 0
    )
  })
  const scrim = scrims.pop()
  if (scrim) return scrim
  if (notePanelOpen()) {
    const panel = document.querySelector<HTMLElement>('[data-landmark="note-panel"]')
    if (panel) return panel
  }
  return document.body
}

function inSurface(surface: ParentNode, element: Element): boolean {
  return surface === document.body || (surface as Element).contains(element)
}

function pointIn(box: Box): { x: number; y: number } {
  return {
    x: Math.round(Math.min(window.innerWidth - 1, Math.max(0, (box.left + box.right) / 2))),
    y: Math.round(Math.min(window.innerHeight - 1, Math.max(0, (box.top + box.bottom) / 2)))
  }
}

/** A landmark's address at index 0: `text-col`, or `pdf-page[1]`. */
function landmarkTarget(element: Element): string {
  return ownerTarget(element) ?? '（地标外）'
}

// --- hit -------------------------------------------------------------------

/**
 * A visible control's centre must land on the control itself.
 *
 * The scan is `e2e/hitTargets.e2e.mjs`'s: a disabled control is drawn but dead
 * on purpose, an `inert` subtree is out of reach, a centre clipped away by the
 * control's own scroller belongs to whatever is on screen there, and an SVG
 * glyph inside a button is the button.
 */
function checkHit(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const control of controlsIn(surface)) {
    if (!control.centred) continue
    if (isDisabled(control.element)) continue
    const at = { x: Math.round(control.centre.x), y: Math.round(control.centre.y) }
    const hit = document.elementFromPoint(at.x, at.y)
    if (hit && (hit === control.element || control.element.contains(hit))) continue
    out.push({
      check: 'hit',
      place,
      target: targetOf(control.element),
      at,
      measured: `中心点命中了 ${describeControl(hit)}`,
      expected: '中心点命中控件自身'
    })
  }
  return out
}

// --- occlusion -------------------------------------------------------------

/** The floating controls that must never cover text, and the text they must not cover. */
const FLOATING: LandmarkId[] = ['note-button', 'quote-pick']
const CONTENT: LandmarkId[] = ['text-col', 'sheet-text', 'pdf-page']

function checkOcclusion(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const id of FLOATING) {
    for (const floating of landmarkElements(id)) {
      if (!inSurface(surface, floating)) continue
      if (!isPainted(floating)) continue
      const floatingBox = boxOf(floating)
      for (const contentId of CONTENT) {
        for (const content of landmarkElements(contentId)) {
          if (!inSurface(surface, content)) continue
          if (!isVisible(content)) continue
          const overlap = overlapOf(floatingBox, boxOf(content))
          if (!overlap) continue
          out.push({
            check: 'occlusion',
            place,
            target: landmarkTarget(floating),
            at: pointIn(overlap),
            measured: `${landmarkTarget(floating)} 压在 ${landmarkTarget(content)} 上（${Math.round(overlap.right - overlap.left)}×${Math.round(overlap.bottom - overlap.top)}px）`,
            expected: '浮钮不盖住正文'
          })
        }
      }
    }
  }
  return out
}

// --- overflow --------------------------------------------------------------

/** A region that can scroll sideways pushes the column the reader is reading out of view. */
function checkOverflow(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const element of landmarkElements()) {
    const id = element.dataset.landmark as LandmarkId | undefined
    if (!id || LANDMARKS[id].kind !== 'region') continue
    if (!inSurface(surface, element)) continue
    if (!isVisible(element)) continue
    if (element.scrollWidth <= element.clientWidth + 1) continue
    // A single-line label with an ellipsis is the truncation rule's own case and
    // the product allows it there: its content is wider than the box by design,
    // and nothing is pushed sideways, so it is not overflow here.
    const style = getComputedStyle(element)
    if (
      style.textOverflow === 'ellipsis' &&
      (style.overflowX === 'hidden' || style.overflowX === 'clip')
    )
      continue
    const box = boxOf(element)
    out.push({
      check: 'overflow',
      place,
      target: landmarkTarget(element),
      at: pointIn(box),
      measured: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth}`,
      expected: '没有横向可滚动量（scrollWidth === clientWidth）'
    })
  }
  return out
}

// --- truncation ------------------------------------------------------------

/**
 * A label cut off by `overflow: hidden` with no ellipsis: the reader loses the
 * words and nothing says they were cut. An ellipsis is the honest version.
 */
function checkTruncation(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  const root = surface instanceof Element ? surface : document.body
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    if (!hasOwnText(element) && !isTextLeaf(element)) continue
    if (!isPainted(element)) continue
    const box = visiblePart(element)
    if (!box) continue
    const style = getComputedStyle(element)
    if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue
    if (style.textOverflow === 'ellipsis') continue
    if (element.clientWidth < 1) continue
    if (element.scrollWidth <= element.clientWidth + 1) continue
    out.push({
      check: 'truncation',
      place,
      target: targetOf(element),
      at: pointIn(box),
      measured: `scrollWidth ${element.scrollWidth} > clientWidth ${element.clientWidth}，overflow ${style.overflowX}，没有省略号`,
      expected: '文字被截断时用省略号，或完整显示'
    })
  }
  return out
}

// --- drag region -----------------------------------------------------------

interface AppRegionStyle extends CSSStyleDeclaration {
  webkitAppRegion?: string
}

/**
 * On macOS the empty bands of the rail and the heads drag the window, and
 * `app-region` is inherited: a control with no `no-drag` of its own reads the
 * press as a drag and never gets the click. The system rule is the nearest
 * declared value on the way up, so a control whose own value is `none` inside a
 * `drag` ancestor is still dead — that is the case this walk names.
 *
 * Every control gets the global `no-drag` rule in `styles.css`; a control that
 * is reported here is one the rule does not reach or that overrides it.
 */
function checkDragRegion(surface: ParentNode, place: PlaceKind): Violation[] {
  if (document.documentElement.dataset.platform !== 'darwin') return []
  const out: Violation[] = []
  for (const control of controlsIn(surface)) {
    let region: Element | null = null
    for (let node: Element | null = control.element; node; node = node.parentElement) {
      const value = (getComputedStyle(node) as AppRegionStyle).webkitAppRegion
      if (!value || value === 'none') continue
      if (value === 'drag') region = node
      break
    }
    if (!region) continue
    out.push({
      check: 'dragRegion',
      place,
      target: targetOf(control.element),
      at: { x: Math.round(control.centre.x), y: Math.round(control.centre.y) },
      measured: `最近声明的 -webkit-app-region 是 drag（${describeControl(region)}）`,
      expected: '控件计算后的 -webkit-app-region 是 no-drag'
    })
  }
  return out
}

// --- alignment -------------------------------------------------------------

/** `border` or `content` box, less the padding for the latter (`dom.ts`). */
function edgeBox(element: Element, edge: Edge): { x: number; w: number; y: number; h: number } {
  return edge.box === 'content' ? contentRectOf(element) : rectOf(element)
}

/**
 * The members that disagree with the rest of the group.
 *
 * A group can be wrong about more than one member, so "the odd one out" is the
 * cluster with the most members and everything outside it. When no cluster is
 * bigger than another (an audit after a defect moved one member far enough that
 * none of them agree any more) the group cannot say which edge is right; every
 * member is reported rather than picking one by position, which would blame the
 * members that did not move.
 */
function offenders(values: number[]): number[] {
  const agree = (a: number, b: number) => Math.abs(a - b) <= 1
  const unique = [...new Set(values)]
  const sizes = unique.map((value) => values.filter((other) => agree(other, value)).length)
  const largest = Math.max(...sizes)
  const winners = unique.filter((_, index) => sizes[index] === largest)
  const anchor = winners[0]
  // Two clusters of the same size: no edge the group agrees on more than
  // another, so every member is named.
  if (winners.some((value) => !agree(value, anchor))) return values.map((_, index) => index)
  return values.map((_, index) => index).filter((index) => !agree(values[index], anchor))
}

function checkAlignment(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const group of ALIGN_GROUPS) {
    if (!group.places.includes(place)) continue
    const members: Array<{ edge: Edge; element: HTMLElement; box: ReturnType<typeof edgeBox> }> = []
    let complete = true
    for (const edge of group.members) {
      const element = landmarkElements(edge.landmark).find(
        (candidate) => inSurface(surface, candidate) && isVisible(candidate) && isPainted(candidate)
      )
      if (!element) {
        complete = false
        break
      }
      members.push({ edge, element, box: edgeBox(element, edge) })
    }
    // The group's rule is about the members together; one of them absent is a
    // different page (a file view without a code column has no text column).
    if (!complete) continue
    const values = members.map((member) => (group.side === 'left' ? member.box.x : member.box.x + member.box.w))
    for (const index of offenders(values)) {
      const member = members[index]
      const value = values[index]
      const y = members[0].box.y + members[0].box.h / 2
      out.push({
        check: 'alignment',
        place,
        target: landmarkTarget(member.element),
        at: {
          x: Math.round(Math.min(window.innerWidth - 1, Math.max(0, value))),
          y: Math.round(Math.min(window.innerHeight - 1, Math.max(0, y)))
        },
        measured: `${group.side === 'left' ? '左沿' : '右沿'}：${members
          .map((item, at) => `${item.edge.landmark}=${Math.round(values[at] * 10) / 10}`)
          .join('、')}`,
        expected: `${group.id}：相差不超过 1px`
      })
    }
  }
  return out
}

// --- rail selection --------------------------------------------------------

interface Selection {
  element: HTMLElement
  kind: 'session' | 'entry'
  id: string
  label: string
}

/** The rail's solid selections (`is-here`), as the reader sees them. */
function railSelections(): Selection[] {
  const out: Selection[] = []
  for (const element of document.querySelectorAll<HTMLElement>('.rail-item.is-here, .rail-entry.is-here')) {
    if (!isPainted(element)) continue
    if (!visiblePart(element)) continue
    if (element.classList.contains('rail-item')) {
      out.push({
        element,
        kind: 'session',
        id: element.dataset.sessionId ?? '',
        label: (element.querySelector('.rail-title')?.textContent ?? '').replace(/\s+/g, ' ').trim()
      })
    } else {
      out.push({
        element,
        kind: 'entry',
        id: '',
        label:
          element.querySelector('.rail-entry-label')?.textContent?.trim() ||
          element.getAttribute('aria-label') ||
          ''
      })
    }
  }
  return out
}

/**
 * Exactly one solid selection, and the one `docs/model.md` §四 names for the
 * place: a conversation is `session` (the current one), a list is its own entry.
 */
function checkRailSelection(place: PlaceKind): Violation[] {
  const out: Violation[] = []
  const selections = railSelections()
  const expected = PLACE_TABLE[place].railSelected
  const describe = (selection: Selection) =>
    `${landmarkTarget(selection.element)}${selection.label ? `「${selection.label}」` : ''}`
  const violation = (target: string, at: { x: number; y: number }, measured: string): Violation => ({
    check: 'railSelection',
    place,
    target,
    at,
    measured,
    expected: `左栏实心选中恰好一处：${expected}`
  })

  if (expected === 'unchanged') {
    // The table says the selection does not move under this layer; it still
    // cannot be two.
    for (const extra of selections.slice(1)) {
      out.push(violation(landmarkTarget(extra.element), pointIn(boxOf(extra.element)), `实心选中：${selections.map(describe).join('、')}`))
    }
    return out
  }

  const sessionId = useChat.getState().session?.id ?? ''
  const matches = (selection: Selection) =>
    expected === 'session'
      ? selection.kind === 'session' && selection.id === sessionId
      : selection.kind === 'entry' && selection.label === expected
  const chosen = selections.filter(matches)
  if (chosen.length === 0) {
    const rail = document.querySelector<HTMLElement>('[data-landmark="rail"]')
    out.push(
      violation(
        rail ? landmarkTarget(rail) : 'rail',
        rail ? pointIn(boxOf(rail)) : { x: 0, y: 0 },
        `实心选中：${selections.map(describe).join('、') || '无'}`
      )
    )
  }
  for (const selection of selections.filter((item) => !matches(item))) {
    out.push(
      violation(
        landmarkTarget(selection.element),
        pointIn(boxOf(selection.element)),
        `实心选中：${selections.map(describe).join('、')}`
      )
    )
  }
  return out
}

// --- name ------------------------------------------------------------------

/** A button whose only content is a glyph, so its name cannot come from its text. */
function isIconOnly(element: HTMLElement): boolean {
  const role = element.tagName === 'BUTTON' || element.tagName === 'A' || element.getAttribute('role') === 'button'
  if (!role) return false
  return (element.textContent ?? '').replace(/\s+/g, '') === ''
}

function checkName(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const control of controlsIn(surface)) {
    if (!isIconOnly(control.element)) continue
    const label = (control.element.getAttribute('aria-label') ?? '').trim()
    const name = (control.element.getAttribute('data-name') ?? '').trim()
    if (label && name) continue
    out.push({
      check: 'name',
      place,
      target: targetOf(control.element),
      at: { x: Math.round(control.centre.x), y: Math.round(control.centre.y) },
      measured: `aria-label ${label ? '有' : '没有'}，data-name ${name ? '有' : '没有'}`,
      expected: '图标按钮有 aria-label 和 data-name'
    })
  }
  // A native `title` is the system tooltip, a second naming system beside
  // HoverNames' `data-name` (docs/plan/ui-polish-writing.md).
  const root = surface instanceof Element ? surface : document.body
  for (const element of root.querySelectorAll<HTMLElement>('[title]')) {
    if (!isPainted(element)) continue
    if (!visiblePart(element)) continue
    const title = (element.getAttribute('title') ?? '').trim()
    out.push({
      check: 'name',
      place,
      target: targetOf(element),
      at: pointIn(boxOf(element)),
      measured: `原生 title="${title.slice(0, 40)}"`,
      expected: '悬停名用 data-name，不用原生 title'
    })
  }
  return out
}

// --- unregistered ----------------------------------------------------------

/**
 * Every visible control sits inside a landmark. One that does not is a surface
 * the snapshot, the audit and every scenario are blind to — the hole the plan
 * closes by construction.
 */
function checkUnregistered(surface: ParentNode, place: PlaceKind): Violation[] {
  const out: Violation[] = []
  for (const control of controlsIn(surface)) {
    if (control.element.closest('[data-landmark]')) continue
    out.push({
      check: 'unregistered',
      place,
      target: describeControl(control.element),
      at: { x: Math.round(control.centre.x), y: Math.round(control.centre.y) },
      measured: `中心 (${Math.round(control.centre.x)}, ${Math.round(control.centre.y)}) 不在任何 data-landmark 里`,
      expected: '控件在某个地标内'
    })
  }
  return out
}

// --- the one entry ---------------------------------------------------------

export function audit(options?: { checks?: CheckId[] }): Violation[] {
  const place = currentPlace()
  const wanted = options?.checks ? new Set(options.checks) : null
  const on = (check: CheckId) => !wanted || wanted.has(check)
  const surface = auditSurface()
  const out: Violation[] = []
  if (on('hit')) out.push(...checkHit(surface, place))
  if (on('occlusion')) out.push(...checkOcclusion(surface, place))
  if (on('overflow')) out.push(...checkOverflow(surface, place))
  if (on('truncation')) out.push(...checkTruncation(surface, place))
  if (on('dragRegion')) out.push(...checkDragRegion(surface, place))
  if (on('alignment')) out.push(...checkAlignment(surface, place))
  if (on('railSelection')) out.push(...checkRailSelection(place))
  if (on('name')) out.push(...checkName(surface, place))
  if (on('unregistered')) out.push(...checkUnregistered(surface, place))
  return out
}
