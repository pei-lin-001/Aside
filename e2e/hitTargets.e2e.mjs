import assert from 'node:assert/strict'
import test from 'node:test'
import { act, launchApp, settle, switchTo } from './harness.mjs'
import { seedTour, TOUR } from './tourFixtures.mjs'

/**
 * 看得见的控件，中心点按下去必须命中它自己。
 *
 * A control can be on screen and still unreachable. The library row's 删除论文
 * and 更多 were drawn under the row's own status text: on hover the text fades
 * to opacity 0, and from the first step of that fade it is a stacking context —
 * so it painted, and hit-tested, above the actions in the same grid cell, even
 * invisible (12-02). Every scenario that clicked those buttons passed anyway:
 * a locator click is dispatched at the element, not at a point on the screen.
 *
 * So this scenario presses none of the controls it judges. It walks between the
 * pages by clicking the way in (a rail entry, a row, a tab), as the tour does,
 * and then asks the compositor what is under the middle of each control the
 * reader can see — at rest, and with each row that reveals actions on hover
 * hovered. A hit test is `elementFromPoint`, not a click, so nothing here
 * deletes, sends or saves; the one check the DOM cannot answer for itself is
 * the one this scenario exists for.
 *
 * The fixture is the tour's (`seedTour`): papers in every state, manuscripts,
 * projects, conversations with suggestions and branches. The clean three-row
 * fixture of an ordinary scenario is what let the original bug through.
 */

const VIEWPORT = { width: 1280, height: 800 }

/**
 * What a press in each visible control's middle would hit. Runs in the page:
 * no imports, no closures over this file.
 *
 * "Visible" is the reader's word, not the DOM's: a box with area, on screen,
 * not in a `display: none` subtree, `visibility` not hidden, and the product of
 * every `opacity` on the way up above a half. A control faded to nothing is not
 * a target, and something faded to nothing taking a press is the whole point —
 * which is why the cover is described by `elementFromPoint` and not by a rule
 * about stacking contexts.
 *
 * Four things are left out, so a report always names a problem the reader
 * would call one:
 *
 *   - a disabled control: drawn, but pressing it does nothing on purpose;
 *   - an `inert` subtree: a panel the app has put out of the reader's reach, and
 *     `elementFromPoint` never returns it;
 *   - a control whose middle is cut away by its own scroller (half a row above
 *     a panel's edge): the reader would scroll it into view first, and the point
 *     under its middle belongs to whatever is on screen there;
 *   - the page behind an open scrim (below): the reader is in the panel.
 */
function scanHitTargets({ label, scope }) {
  const CANDIDATES = 'button, a[href], [role="button"], input, select, textarea'
  const root = document.querySelector(scope)
  if (!root) return { label, found: false, controls: 0, skipped: {}, violations: [] }

  /** A control as the reader would name it: its label first, then its class. */
  const describe = (element) => {
    if (!element) return '（画布）'
    const name = (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 28)
    const classes = [...element.classList]
      .slice(0, 2)
      .map((className) => `.${className}`)
      .join('')
    return `${element.tagName.toLowerCase()}${classes}${name ? `「${name}」` : ''}`
  }

  // A scrim is the app saying "the reader is in this panel now": everything
  // behind it is on screen but not pressable, by design. So while one is open
  // the scan is the surface inside it, and the page behind it is not reported —
  // the sheet's own controls are, which is where the reader is.
  const scrim = [...document.querySelectorAll('.scrim')]
    .filter((node) => {
      const style = getComputedStyle(node)
      return (
        style.pointerEvents !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) > 0.5 &&
        node.getBoundingClientRect().width > 0
      )
    })
    .pop()
  const surface = scrim ?? root

  const skipped = { inert: 0, disabled: 0, faded: 0, tiny: 0, clipped: 0 }
  const violations = []
  let controls = 0

  for (const element of surface.querySelectorAll(CANDIDATES)) {
    if (element.closest('[inert]')) {
      skipped.inert += 1
      continue
    }
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
      skipped.disabled += 1
      continue
    }

    // Opacity, display and visibility up the tree: a row that is fading out,
    // a page being swapped, a popover not yet opened.
    const own = getComputedStyle(element)
    if (own.visibility === 'hidden' || own.visibility === 'collapse' || own.pointerEvents === 'none') {
      skipped.faded += 1
      continue
    }
    let opacity = 1
    let painted = true
    for (let node = element; node; node = node.parentElement) {
      const style = node === element ? own : getComputedStyle(node)
      if (style.display === 'none' || style.contentVisibility === 'hidden') {
        painted = false
        break
      }
      opacity *= Number(style.opacity)
      if (opacity <= 0.5) {
        painted = false
        break
      }
    }
    if (!painted) {
      skipped.faded += 1
      continue
    }

    const rect = element.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) {
      skipped.tiny += 1
      continue
    }

    // The part of the box the readers can actually see: the element's own box
    // clipped by every scrolling ancestor's scrollport.
    let left = rect.left
    let top = rect.top
    let right = rect.right
    let bottom = rect.bottom
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
      const box = node.getBoundingClientRect()
      left = Math.max(left, box.left + node.clientLeft)
      top = Math.max(top, box.top + node.clientTop)
      right = Math.min(right, box.left + node.clientLeft + node.clientWidth)
      bottom = Math.min(bottom, box.top + node.clientTop + node.clientHeight)
    }
    left = Math.max(left, 0)
    top = Math.max(top, 0)
    right = Math.min(right, window.innerWidth)
    bottom = Math.min(bottom, window.innerHeight)

    const centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    if (centre.x < left || centre.x > right || centre.y < top || centre.y > bottom) {
      skipped.clipped += 1
      continue
    }
    controls += 1
    const hit = document.elementFromPoint(centre.x, centre.y)
    // An SVG glyph inside the button is the button: the press lands on it.
    if (hit && (hit === element || element.contains(hit))) continue
    violations.push({
      control: describe(element),
      hit: describe(hit),
      centre: [Math.round(centre.x), Math.round(centre.y)]
    })
  }

  return { label, found: true, controls, skipped, violations }
}

/** Scans `scope` as it stands and files the result under `label`. */
async function sweep(page, scans, label, scope = 'body') {
  const result = await page.evaluate(scanHitTargets, { label, scope })
  scans.push(result)
  return result
}

/**
 * The control each row class is supposed to reveal, so a hover that reveals
 * nothing fails here instead of passing quietly. A hover sweep over rows whose
 * actions never appeared is the same clean-fixture mistake that let the 12-02
 * bug through the clicking scenarios.
 */
const REVEALED = new Map([
  ['.library-row', '.library-row-acts .library-act'],
  ['.rail-item', '.rail-del'],
  ['.rail-project-row', '.rail-project-del'],
  ['.msg-ask', '.msg-acts button'],
  ['.msg', '.fork-glyph'],
  ['.thread-tree-item', '.thread-tree-del'],
  // Both of these are composer-tray controls: a sent question's quote is data
  // and has no ×, so the row classes are the tray's, not the message's.
  ['.quote-tray .quote-chip', '.quote-remove'],
  // An image attachment is a thumbnail, a file is a chip: both carry the ×.
  ['.attach-chip, .attach-thumb', '.attach-remove']
])

/** Whether `selector` is drawn inside `row`: area, and no faded ancestor. */
function drawnInside(row, selector) {
  return row.evaluate((node, control) => {
    const target = node.querySelector(control)
    if (!target) return false
    let opacity = 1
    for (let element = target; element; element = element.parentElement) {
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      opacity *= Number(style.opacity)
      if (opacity <= 0.5) return false
    }
    const rect = target.getBoundingClientRect()
    return rect.width >= 2 && rect.height >= 2
  }, selector)
}

/**
 * Lays a see-through box of a control's own size over it: where the control is,
 * nothing to look at, and above it in paint order.
 *
 * This is the reader's failure, not a weakened one. A control that is drawn,
 * measured and hovered while something of its own size sits on top of it is
 * exactly what 12-02 was — and the box is `transparent` with no `pointer-events`
 * trick, so the only reason the sweep can pass is that the compositor answered
 * with the control.
 *
 * `pointer-events: none` on the control itself is the cheaper injection and a
 * lie: the scan skips a control that says `none` before it asks the compositor
 * at all, so that shape is skipped rather than caught, and a green run would
 * read as a proof.
 */
async function coverRemoves(page) {
  return page.evaluate(() => {
    const placed = []
    for (const button of document.querySelectorAll('.attach-remove, .quote-remove')) {
      const box = button.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      const cover = document.createElement('div')
      cover.className = 'e2e-negative-cover'
      cover.setAttribute('aria-hidden', 'true')
      cover.style.cssText = [
        'position: fixed',
        `left: ${box.left}px`,
        `top: ${box.top}px`,
        `width: ${box.width}px`,
        `height: ${box.height}px`,
        'background: transparent',
        'z-index: 2147483647'
      ].join('; ')
      document.body.appendChild(cover)
      placed.push({ name: button.getAttribute('aria-label'), box: [box.left, box.top, box.width, box.height].map(Math.round) })
    }
    return placed
  })
}

/** What is really under each × , so the injection is a fact and not a claim. */
function underRemoves(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.attach-remove, .quote-remove')].map((button) => {
      const box = button.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      const classes = hit ? [...hit.classList].map((name) => `.${name}`).join('') : ''
      return {
        name: button.getAttribute('aria-label'),
        hit: hit ? `${hit.tagName.toLowerCase()}${classes}` : '（画布）'
      }
    })
  )
}

/** Takes the injected covers back out, so the walk can keep pressing the × . */
async function uncover(page) {
  await page.evaluate(() => document.querySelectorAll('.e2e-negative-cover').forEach((node) => node.remove()))
}

/**
 * Parks the pointer where no row, button or head is hovered.
 *
 * `settle` is what waits for the row that was just left to finish its crossfade
 * (`--motion-instant`): measuring before that reads the reveal's resting state
 * from a row the pointer has already left, and the next scan would judge it as
 * if the reader were still on it.
 */
async function park(page) {
  await page.mouse.move(Math.round(VIEWPORT.width / 2), 4)
  await settle(page)
}

/**
 * Selects a passage on the open paper, the way the reader raises the 引用 chip.
 *
 * A real drag first: a synthetic `Range` would put the chip on screen without
 * the pointer ever having been down, and this file presses nothing it has not
 * first made ready. If the drag does not become a selection (the paragraph's
 * lines are short and a mouse wobbling two pixels misses), the same line is
 * selected as a range — `selection.ts` listens to `selectionchange` either way.
 */
async function pickPassage(page) {
  const paragraph = page.locator('.file-sheet p', { hasText: '未知数多于方程' }).first()
  if (!(await paragraph.count())) return false
  await paragraph.scrollIntoViewIfNeeded()
  await settle(page)
  const box = await paragraph.boundingBox()
  if (box) {
    const y = box.y + Math.min(10, box.height / 2)
    await page.mouse.move(box.x + 6, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 8, y + 2, { steps: 16 })
    await page.mouse.up()
    if (await page.locator('.quote-pick').count()) return true
  }
  const selected = await page.evaluate(() => {
    const node = [...document.querySelectorAll('.file-sheet p')].find((element) =>
      element.textContent.includes('未知数多于方程')
    )
    // The paragraph splits around its inline formula, so its first child is a
    // span, not the text node the sentence starts in. The range takes the
    // paragraph's own contents instead of guessing which child holds the words.
    if (!node) return false
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()
    if (!selection) return false
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  })
  if (!selected) return false
  await page.waitForSelector('.quote-pick', { timeout: 5000 }).catch(() => undefined)
  return (await page.locator('.quote-pick').count()) > 0
}

/**
 * Reveals the jump rail the way the reader does and leaves the pointer there.
 *
 * The ticks are a reading aid: drawn while the pointer is in the conversation
 * and taken away after it has been still for `HIDE_AFTER`. A scan of the
 * conversation therefore judges them only if the pointer is in the column, so
 * they are revealed on purpose instead of being left to whatever the previous
 * step did with the pointer — the old fixed wait read them in the last frames of
 * their fade, which was luck, not coverage.
 */
async function showJumpRail(page) {
  const frame = page.locator('.pane-frame').first()
  const box = await frame.boundingBox()
  if (!box) return false
  await page.mouse.move(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 3))
  await settle(page)
  return (await page.locator('.jump-rail.is-shown .jump-tick').count()) > 0
}

/**
 * Hovers each row of `selector` and scans while it is hovered.
 *
 * `settle` is what waits for the reveal's crossfade (`--motion-instant`), not
 * for the page: a scan taken in the middle of it reads the actions at opacity
 * below a half, skips them, and would miss the bug this scenario exists for.
 *
 * The scan after the hover is the whole page again, not just the row: what
 * covers a control need not be inside its row — a page head's band, a floating
 * chip or another panel can do it — and the row-local case is a subset of it.
 */
async function hoverEach(page, scans, label, selector, scope = 'body') {
  const total = await page.locator(selector).count()
  let hovered = 0
  let present = false
  let revealed = false
  const control = REVEALED.get(selector)
  for (let index = 0; index < total; index += 1) {
    const row = page.locator(selector).nth(index)
    if (!(await row.isVisible().catch(() => false))) continue
    await row.hover({ timeout: 5000 })
    await settle(page)
    if (control && !revealed) {
      if (!present) present = (await row.locator(control).count()) > 0
      if (present) revealed = await drawnInside(row, control)
    }
    await sweep(page, scans, `${label} · 悬停 ${selector} 第 ${index + 1} 个`, scope)
    hovered += 1
  }
  if (control) {
    if (present) {
      assert.ok(
        revealed,
        `悬停 ${selector} 之后没有一次画出 ${control}：这次扫描没有覆盖到这类行的悬停操作`
      )
    } else {
      // The fixture has no such row (a conversation with nothing to delete under
      // it, a message with no quote on it): the class stays uncovered, and the
      // run says so instead of counting a hover it did not make.
      console.log(`  ${label} · ${selector}：夹具里这些行都没有 ${control}，这一类悬停没有验证到`)
    }
  }
  console.log(`  ${label} · ${selector}：悬停并扫了 ${hovered}/${total} 个`)
}

/** The page is still before a page it has just drawn is judged. */
async function quiet(page) {
  await settle(page)
}

/**
 * The rail's entry, which is a place rather than a toggle for these three.
 *
 * `act` is the reader's press: `planAct` finds the entry's own centre and checks
 * the compositor answers the entry itself before any input is sent, then the
 * press goes to that coordinate (the row used to be a locator click, which lands
 * on the element even when something covers it).
 */
async function railEntry(page, label) {
  const entries = page.locator('.rail-entry')
  const total = await entries.count()
  for (let index = 0; index < total; index += 1) {
    if ((await entries.nth(index).getAttribute('aria-label')) !== label) continue
    await act(page, { kind: 'click', landmark: 'rail-entry', index })
    return
  }
  throw new Error(`左栏没有「${label}」这一项`)
}

/** The window the app is really laid out in, not the one it asked for. */
async function atSize(page) {
  await page.setViewportSize(VIEWPORT)
  await page.waitForFunction(
    ({ width, height }) => window.innerWidth === width && window.innerHeight === height,
    VIEWPORT,
    { timeout: 10000 }
  )
  await settle(page)
}

/**
 * The tour's pages, in the order a reader would move through them. Every page
 * gets one scan at rest, and every kind of row that only shows its actions on
 * hover gets one scan per row with the pointer on it.
 */
async function walk(page, scans) {
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForSelector('.composer-page', { timeout: 20000 })
  await page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
  await atSize(page)

  // 对话: the seeded long thread, its message actions and the rail it sits in.
  await switchTo(page, TOUR.session.long)
  await page.waitForSelector('.msg-reply', { timeout: 15000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '对话')
  // The jump rail's ticks are drawn while the pointer is in the column, so
  // they are judged with the pointer there, as the reader has it while reading.
  if (await showJumpRail(page)) await sweep(page, scans, '对话 · 滚动位置')
  else console.log('  对话：指针在正文里也没有画出滚动位置标记，跳过')
  await hoverEach(page, scans, '对话', '.rail-item')
  await hoverEach(page, scans, '对话', '.rail-project-row')
  await hoverEach(page, scans, '对话', '.msg-ask')
  await hoverEach(page, scans, '对话', '.msg')
  await hoverEach(page, scans, '对话', '.msg-quote')

  // 笔记: the panel the dock button opens over the column, its scope toggle, the
  // search box and the rows. `全部` is the scope with the search box in it; the
  // list is what the reader moves through, so both are scanned.
  await act(page, 'click:note-button')
  await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
  await quiet(page)
  await park(page)
  // The panel is a sheet lying over the column, like the project browser: the
  // reader is in it, so it is what gets judged — and the column behind it is not,
  // or every row's own actions in the conversation would be reported as covered
  // by the notes list rather than by anything wrong.
  await sweep(page, scans, '笔记', '.note-panel.is-open')
  await page.locator('.note-scope button', { hasText: '全部' }).click({ timeout: 5000 })
  await page.waitForSelector('.note-search input', { timeout: 5000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '笔记 · 全部', '.note-panel.is-open')
  await hoverEach(page, scans, '笔记 · 全部', '.note-row', '.note-panel.is-open')
  await page.locator('.note-head .note-act', { hasText: '' }).last().click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.note-panel.is-open'), undefined, { timeout: 5000 })
  await settle(page)

  // 附件: the reader's own way in — the picker answers with a file, and the
  // tray's × is only ever drawn for an attachment still being composed, so a
  // seeded conversation can carry the chip but never this button.
  await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), TOUR.attachment)
  await page.locator('.composer-page .attach-button').click({ timeout: 5000 })
  await page.waitForSelector('.attach-tray .attach-remove', { timeout: 10000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '对话 · 附件')
  await hoverEach(page, scans, '对话 · 附件', '.attach-thumb')
  await hoverEach(page, scans, '对话 · 附件', '.attach-chip')
  await page.locator('.attach-tray .attach-remove').first().click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.attach-tray'), undefined, { timeout: 5000 })
  await settle(page)

  // 分支列表: the branch bar in the right column. The pointer is parked on the
  // column first: the bar is drawn where the pointer is not, and a scan reads
  // the message actions it may be covering as hovered if the pointer sits there.
  await switchTo(page, TOUR.session.branch)
  await settle(page)
  await page.mouse.move(700, 320)
  await settle(page)
  await act(page, 'click:page-head control=分支栏')
  await page.waitForSelector('.margin .branch-list', { timeout: 5000 })
  await page.waitForFunction(() => document.querySelectorAll('.branch-list .branch-row').length >= 2, undefined, {
    timeout: 5000
  })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '分支列表')
  // The page's own jump rail: shown while the pointer is in the column, and
  // the branch list sits beside it rather than over it, so both are judged.
  if (await showJumpRail(page)) await sweep(page, scans, '分支列表 · 滚动位置')
  else console.log('  分支列表：指针在正文里也没有画出滚动位置标记，跳过')
  await hoverEach(page, scans, '分支列表', '.branch-row')
  await page.keyboard.press('Escape')
  await settle(page)

  // 论文库: rows in every state, which is where the 12-02 bug lived.
  await railEntry(page, '论文库')
  await page.waitForSelector('.library-row', { timeout: 15000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '论文库')
  await hoverEach(page, scans, '论文库', '.library-row')

  // 论文库 · 所属项目: the row's own popover, opened from its folder button.
  // The actions only take a press while the row is looked at (that is what the
  // `:not(:hover)` rule in `.library-tail` says), so the hover comes first —
  // the reader's own order, and the one `hoverEach` above already proved.
  const belong = page
    .locator('.library-row')
    .filter({ has: page.locator('.library-act[aria-label="所属项目"]') })
    .first()
  await belong.hover({ timeout: 5000 })
  await settle(page)
  await act(page, 'click:library-row control=所属项目')
  await page.waitForSelector('.library-menu', { timeout: 5000 })
  await quiet(page)
  await park(page)
  // The popover lies over the rows it was opened from.
  await sweep(page, scans, '论文库 · 所属项目', '.library-menu')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.library-menu'), undefined, { timeout: 5000 })
  await settle(page)

  // 论文: the PDF in the middle column, with its own head and controls.
  await page.locator(`.library-row[data-paper-id="${TOUR.paperId}"] .library-main`).click({ timeout: 10000 })
  await page.waitForSelector('.file-head', { timeout: 15000 })
  await page.waitForSelector('.pdf-canvas', { timeout: 20000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '论文')
  // The page control: a button while the reader reads, an input while they type
  // a page number. The input only exists after a press, so both states are one
  // scan apart.
  const pageNow = page.locator('.file-pages-now')
  if (await pageNow.count()) {
    await pageNow.click({ timeout: 5000 })
    await page.waitForSelector('.file-page-input', { timeout: 5000 })
    await quiet(page)
    await park(page)
    await sweep(page, scans, '论文 · 跳到页')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.file-page-input'), undefined, { timeout: 5000 })
    await settle(page)
  }
  await page.locator('.file-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.file-head'), undefined, { timeout: 10000 })
  await settle(page)

  // 文件: the project's file browser, then one document open in the column.
  await switchTo(page, TOUR.session.project)
  await page.locator('.rail-project-open').first().click({ timeout: 10000 })
  await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
  await quiet(page)
  await park(page)
  // The browser is a popover lying over the conversation: it is the surface the
  // reader is in, so the scan judges it and not the column it covers.
  await sweep(page, scans, '文件 · 项目文件', '.browser')
  await hoverEach(page, scans, '文件 · 项目文件', '.doc-row', '.browser')
  await page.locator('.browser .doc-row', { hasText: TOUR.readingFile }).first().click({ timeout: 10000 })
  await page.waitForSelector('.file-head', { timeout: 15000 })
  await page.waitForSelector('.file-sheet [data-src]', { timeout: 15000 })
  await settle(page)
  await park(page)
  await sweep(page, scans, '文件')

  // 文件 · 引用 Chip: a passage selected on the paper, the chip it raises, and
  // the quote tray that chip puts in the composer with its × .
  // A drag first (the reader's own gesture), then a range if the drag did not
  // become a selection — the same line either way.
  const picked = await pickPassage(page)
  if (picked) {
    await quiet(page)
    await park(page)
    await sweep(page, scans, '文件 · 引用 Chip')
    await page.locator('.quote-pick').click({ timeout: 5000 })
    await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
    await quiet(page)
    await park(page)
    await sweep(page, scans, '对话 · 引用')
    await hoverEach(page, scans, '对话 · 引用', '.quote-tray .quote-chip')
    // The passage is taken back out the way it was added: it belongs to the
    // question being written, and the next page wants the composer empty.
    await page.locator('.quote-tray .quote-remove').first().click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.quote-tray'), undefined, { timeout: 5000 })
    await settle(page)
  } else {
    console.log('  文件页：拖选没有产出可引用的片段，跳过引用 Chip')
  }
  await page.locator('.file-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.file-head'), undefined, { timeout: 10000 })

  // 文稿列表 and 文稿: the same row shape as the library, then the editor's
  // chrome (the toolbar's buttons are always drawn; the paper is not a hover).
  await railEntry(page, '文稿')
  await page.waitForSelector('.manuscript-row', { timeout: 15000 })
  await quiet(page)
  await park(page)
  await sweep(page, scans, '文稿列表')
  await hoverEach(page, scans, '文稿列表', '.manuscript-row')
  await page
    .locator(`.manuscript-row[data-manuscript-folder="${TOUR.manuscript}"] .library-main`)
    .click({ timeout: 10000 })
  await page.waitForSelector('.we-prose h1', { timeout: 20000 })
  await settle(page)
  await park(page)
  await sweep(page, scans, '文稿')

  // 文稿 · 导出: the head's four-item menu. It carries more than it used to —
  // the pending-suggestion count and its 先审阅 row — and none of it was scanned.
  await page.locator('.manuscript-export').click({ timeout: 5000 })
  await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
  await quiet(page)
  await park(page)
  // The menu hangs over the toolbar's own row; the scan is the menu, which is
  // the surface the reader just opened.
  await sweep(page, scans, '文稿 · 导出', '.manuscript-export-menu')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
    timeout: 5000
  })
  await settle(page)

  // 文稿 · 更多: the groups that did not fit the row. The row itself was scanned
  // above; this is the menu the reader at a narrow column actually presses.
  if (await page.locator('.we-bar-more').isVisible().catch(() => false)) {
    await page.locator('.we-bar-more button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
    await quiet(page)
    await park(page)
    // A menu over the row it opened from: judge the menu.
    await sweep(page, scans, '文稿 · 更多', '.we-menu-more')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.we-menu-more')?.hidden !== false, undefined, {
      timeout: 5000
    })
    await settle(page)
  } else {
    console.log('  工具条没有折起的分组，跳过「更多」')
  }

  // 线程树: the branches of the manuscript's conversation, opened from the right
  // column's head. Its rows are the other place a delete appears on hover.
  const tree = page.locator('.tree-btn[aria-label="全部分支"]')
  if (await tree.isVisible().catch(() => false)) {
    await tree.click({ timeout: 5000 })
    await page.waitForSelector('.thread-tree .thread-tree-item', { timeout: 5000 })
    await quiet(page)
    await park(page)
    await sweep(page, scans, '文稿 · 线程树')
    await hoverEach(page, scans, '文稿 · 线程树', '.thread-tree-item')
    await tree.click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.thread-tree'), undefined, { timeout: 5000 })
  } else {
    console.log('  右栏头上没有「全部分支」的入口，跳过线程树')
  }

  // 文稿对话: the branch tree that hangs off a manuscript's own conversation.
  // A manuscript's conversation is never a rail row, so the way in is the
  // manuscript: opening one puts its own conversation beside it, and this one
  // has a fork under it — which is what draws the delete a branch can have.
  await page.locator('.manuscript-back').click({ timeout: 5000 })
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page
    .locator(`.manuscript-row[data-manuscript-folder="${TOUR.manuscript}"] .library-main`)
    .click({ timeout: 10000 })
  await page.waitForSelector('.we-prose h1', { timeout: 20000 })
  await page.waitForSelector('.margin .msg-reply', { timeout: 15000 })
  await quiet(page)
  const ownTree = page.locator('.tree-btn[aria-label="全部分支"]')
  if (await ownTree.isVisible().catch(() => false)) {
    await ownTree.click({ timeout: 5000 })
    await page.waitForSelector('.thread-tree .thread-tree-item', { timeout: 5000 })
    await quiet(page)
    await park(page)
    await sweep(page, scans, '文稿对话 · 线程树')
    await hoverEach(page, scans, '文稿对话 · 线程树', '.thread-tree-item')
    await ownTree.click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.thread-tree'), undefined, { timeout: 5000 })
  } else {
    console.log('  文稿对话的右栏头上没有「全部分支」的入口，跳过线程树')
  }

  // 设置: each tab draws its own rows.
  await page.locator('.rail-settings').click({ timeout: 5000 })
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.waitForSelector('.sheet-nav-item', { timeout: 5000 })
  await settle(page)
  for (const tab of ['模型预设', '供应商', '指令', '阅读', '用量', '数据']) {
    await page.locator('.sheet-nav-item', { hasText: tab }).click({ timeout: 5000 })
    await quiet(page)
    await park(page)
    await sweep(page, scans, `设置 · ${tab}`)
  }
  await page.locator('.sheet-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, { timeout: 5000 })
}

/** The one assertion: every control a scan judged was under its own middle. */
function assertClean(scans) {
  const missing = scans.filter((scan) => !scan.found).map((scan) => scan.label)
  assert.deepEqual(missing, [], `没有找到扫描范围：${missing.join('、')}`)
  const empty = scans.filter((scan) => scan.controls === 0).map((scan) => scan.label)
  assert.deepEqual(empty, [], `这些页面一个看得见的控件都没有找到，扫描多半是空的：${empty.join('、')}`)

  // The same violation is met again by every later scan of the same page; the
  // report keeps the page it was first seen in.
  const seen = new Map()
  for (const scan of scans) {
    for (const violation of scan.violations) {
      const key = `${violation.control} → ${violation.hit}`
      if (!seen.has(key)) seen.set(key, { page: scan.label, ...violation })
    }
  }
  const offenders = [...seen.values()]
  if (!offenders.length) {
    const judged = scans.reduce((sum, scan) => sum + scan.controls, 0)
    const skipped = scans.reduce((sum, scan) => {
      for (const [reason, count] of Object.entries(scan.skipped)) sum[reason] = (sum[reason] ?? 0) + count
      return sum
    }, {})
    console.log(
      `  ${scans.length} 次扫描，共判定 ${judged} 个控件（含悬停），无违例；跳过 ${JSON.stringify(skipped)}`
    )
    // What each page contributed, so a page the walk never reached (a selector
    // that matched nothing, a popover that did not open) shows up as a zero
    // here instead of being summed away.
    const perPage = new Map()
    for (const scan of scans) {
      if (scan.label.includes(' · 悬停 ')) continue
      perPage.set(scan.label, Math.max(perPage.get(scan.label) ?? 0, scan.controls))
    }
    console.log(`  每页判定的控件：${[...perPage].map(([name, count]) => `${name} ${count}`).join('、')}`)
    return
  }
  const lines = offenders.map(
    (item) => `${item.page}：${item.control} 的中心点（${item.centre.join(',')}）命中了 ${item.hit}`
  )
  assert.fail(`看得见却按不到（${offenders.length} 处，按首次出现的页面列出）：\n  ${lines.join('\n  ')}`)
}

test('看得见的控件，中心点必须命中它自己：每个页面、每一行悬停之后', { timeout: 300_000 }, async (t) => {
  const app = await launchApp({
    label: 'hit-targets',
    seed: (context) => seedTour({ ...context, theme: 'light' })
  })
  t.after(() => app.close())
  const scans = []
  try {
    await walk(app.page, scans)
    assertClean(scans)
  } catch (error) {
    console.log(await app.screenshot('hit-targets-fail'))
    console.log(app.consoleLines.slice(-10).join('\n'))
    throw error
  }
})

/**
 * The guard's own proof that it can fail.
 *
 * `styles.css` fixes the 12-02 bug in `.library-tail` twice over: the resting
 * text takes no press, and the actions are lifted above it in the shared cell.
 * Undoing both in the page puts back the exact state the reader had — and the
 * sweep has to name the row's buttons. Then the sheet is taken away again
 * and the same row has to come back clean, so the assertion is not simply
 * "this page always fails".
 *
 * The sheet on disk is never touched: the bug is injected in the page, which
 * also keeps this proof from depending on which of the two declarations made it
 * work.
 */
test('守卫自己的证明：把 .library-tail 的修复覆盖回去，行上的按钮必须被报出来', { timeout: 180_000 }, async (t) => {
  const app = await launchApp({
    label: 'hit-targets-negative',
    seed: (context) => seedTour({ ...context, theme: 'light' })
  })
  t.after(() => app.close())
  const { page } = app
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
    await atSize(page)
    await railEntry(page, '论文库')
    await page.waitForSelector('.library-row', { timeout: 15000 })
    await quiet(page)

    const undo = await page.addStyleTag({
      content: `
        .library-tail > .library-tail-idle { pointer-events: auto !important; }
        .library-tail > .library-row-acts { position: static !important; z-index: auto !important; }
      `
    })
    const row = page
      .locator('.library-row')
      .filter({ has: page.locator('.library-row-acts') })
      .first()
    await row.hover({ timeout: 5000 })
    await settle(page)
    const broken = await sweep(page, [], '覆盖回 12-02 的状态 · 悬停第一行')
    const named = broken.violations.map((violation) => violation.control)
    console.log(`  覆盖回去之后报出 ${named.length} 处：${named.join('、') || '（无）'}`)
    assert.ok(named.length > 0, '把 .library-tail 的修复覆盖回去之后一处违例都没有：这个守卫抓不到这类问题')
    assert.ok(
      named.some((control) => control.includes('删除论文') || control.includes('所属项目')),
      `报出来的不是行尾的按钮：${named.join('、')}`
    )

    await undo.evaluate((node) => node.remove())
    await settle(page)
    const restored = await sweep(page, [], '取回修复之后 · 悬停第一行')
    assert.deepEqual(
      restored.violations.map((violation) => `${violation.control} → ${violation.hit}`),
      [],
      '把修复取回来之后仍然报违例'
    )
  } catch (error) {
    console.log(await app.screenshot('hit-targets-negative-fail'))
    console.log(app.consoleLines.slice(-10).join('\n'))
    throw error
  }
})

/**
 * The same proof for the two hovers this round added: the quote card's × and the
 * attachment tray's ×.
 *
 * Both are absolutely positioned inside a box the reader hovers, which is the
 * shape that goes wrong by being *under* something — a summary line, the
 * message's own action row, the card's expanded body. Nothing is put back in
 * the page here: the sheet is left as it is and only the absence of any
 * violation is asked for, which is what says the two hovers are real sweeps of a
 * control rather than a `count()` that quietly found nothing.
 *
 * `ASIDE_HIT_NEGATIVE=1` is the proof that this last sentence is not a claim:
 * while each × is on screen, a transparent box of its own size is laid over it,
 * and the sweep has to name that ×. Both stages run in the same walk and both
 * names are asserted at the end, so one run says whether the scan really judges
 * either button — and `uncover` puts the page back before the next stage presses
 * anything, which also keeps the red from being a Playwright click timeout.
 */
test('守卫自己的证明：引用卡与附件托盘的 × 都是扫得着的', { timeout: 180_000 }, async (t) => {
  const negative = process.env.ASIDE_HIT_NEGATIVE === '1'
  /** Each stage's sweep while its × was covered, with the assertion it belongs to. */
  const covered = []

  /** Covers the × on screen, proves the cover is in force, scans, takes it out. */
  const withCover = async (stage, assertion, run) => {
    const placed = await coverRemoves(page)
    const hit = await underRemoves(page)
    console.log(
      `  盖上之后（${stage}）：${hit.map((item) => `${item.name} → ${item.hit}`).join('、') || '（页上没有 ×）'}`
    )
    // The injection's own proof, read back from the compositor: the × centre
    // now belongs to the cover. A cover that missed (the × moved, the size was
    // read off a faded box, the box went away) would leave the sweep green for
    // the wrong reason — an empty injection proves nothing.
    assert.ok(
      placed.length > 0 && hit.every((item) => item.hit.includes('.e2e-negative-cover')),
      `ASIDE_HIT_NEGATIVE=1 没有生效（${stage}）：× 的中心仍然命中 ${hit.map((item) => item.hit).join('、') || '（什么也没有）'}，这一跑不能算自证`
    )
    const scan = await run()
    await uncover(page)
    covered.push({ stage, assertion, violations: scan.violations })
  }

  const app = await launchApp({
    label: 'hit-targets-negative-material',
    seed: (context) => seedTour({ ...context, theme: 'light' })
  })
  t.after(() => app.close())
  const { page } = app
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
    await atSize(page)

    // 附件: the composer tray, opened through the picker. First, because the
    // composer is only in the middle column while no file is open in it.
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), TOUR.attachment)
    await page.locator('.composer-page .attach-button').click({ timeout: 5000 })
    await page.waitForSelector('.attach-tray .attach-remove', { timeout: 10000 })
    await quiet(page)
    const thumb = page.locator('.attach-tray .attach-thumb').first()
    await thumb.hover({ timeout: 5000 })
    await settle(page)
    assert.ok(
      await drawnInside(thumb, '.attach-remove'),
      '悬停附件之后没有画出 ×：这一扫没走到那个按钮'
    )
    if (negative) {
      await withCover('附件', '附件的 × 按不到', () => sweep(page, [], '悬停附件'))
    } else {
      const attachScan = await sweep(page, [], '悬停附件')
      assert.deepEqual(attachScan.violations, [], '附件的 × 按不到')
    }
    await page.locator('.attach-tray .attach-remove').first().click({ timeout: 5000 })

    // 引用: a passage quoted into the composer, hovered, with its × on screen.
    // The sent question's quote card is data and has no × — the reader takes a
    // quote back out of the question they are writing, which is this tray.
    await railEntry(page, '论文库')
    await page.waitForSelector('.library-row', { timeout: 15000 })
    await page.locator(`.rail-item[data-session-id="${TOUR.session.project}"] .rail-open`).click({ timeout: 10000 })
    await page.locator('.rail-project-open').first().click({ timeout: 10000 })
    await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
    await page.locator('.browser .doc-row', { hasText: TOUR.readingFile }).first().click({ timeout: 10000 })
    await page.waitForSelector('.file-sheet [data-src]', { timeout: 15000 })
    await settle(page)
    assert.ok(await pickPassage(page), '文件页里选不出一段可引用的文字：这一次没有走到引用卡')
    await page.locator('.quote-pick').click({ timeout: 5000 })
    await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
    await quiet(page)
    const chip = page.locator('.quote-tray .quote-chip').first()
    await chip.hover({ timeout: 5000 })
    await settle(page)
    assert.ok(
      await drawnInside(chip, '.quote-remove'),
      '悬停引用卡之后没有画出 ×：这一扫没走到那个按钮'
    )
    if (negative) {
      await withCover('引用卡', '引用卡的 × 按不到', () => sweep(page, [], '悬停引用卡'))
      // One assertion over both stages, so a red run names both × rather than
      // only the one it reached first — the whole point is that each of the two
      // hovers is judged by the same zero-violation rule.
      const named = covered.flatMap((item) =>
        item.violations.map(
          (violation) =>
            `${item.assertion}（${item.stage}）：${violation.control} 的中心点（${violation.centre.join(',')}）命中了 ${violation.hit}`
        )
      )
      console.log(`  盖住之后报出 ${named.length} 处：${named.join('；') || '（无）'}`)
      assert.deepEqual(named, [], '附件的 × 按不到、引用卡的 × 按不到')
    } else {
      const quoteScan = await sweep(page, [], '悬停引用卡')
      assert.deepEqual(quoteScan.violations, [], '引用卡的 × 按不到')
    }
    await page.locator('.quote-tray .quote-remove').first().click({ timeout: 5000 })
  } catch (error) {
    console.log(await app.screenshot('hit-targets-negative-material-fail'))
    console.log(app.consoleLines.slice(-10).join('\n'))
    throw error
  }
})
