/**
 * The spike's evidence: pictures and assertions, driven through a hidden
 * Electron window.
 *
 *   (vite, port 5231) node --experimental-strip-types experiments/pagination-spike/harness/shots.ts
 *
 * Pictures go to `experiments/pagination-spike/out/shots/`, numbers to stdout
 * and to `out/shots.json`. This is a probe, not a test: every picture is looked
 * at afterwards.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { open, visit, OUT } from './launch.ts'

const dir = join(OUT, 'shots')
mkdirSync(dir, { recursive: true })

const session = await open(1100, 1000)
const { page, errors } = session
const notes: Record<string, unknown> = {}

/** Scrolls so that a document position sits `offset` px below the pane's top. */
async function scrollTo(pos: number, offset = 420): Promise<void> {
  await page.evaluate(
    ({ at, gap }) => {
      window.spike.scrollTo(at, gap)
    },
    { at: pos, gap: offset }
  )
  await page.waitForTimeout(250)
}

async function shot(name: string): Promise<void> {
  await page.screenshot({ path: join(dir, `${name}.png`) })
  console.log('shot', name)
}

const stats = (): Promise<Record<string, unknown>> => page.evaluate(() => window.spike.stats())

try {
  // --- the document paginated ---------------------------------------------
  await visit(page, 'doc=long')
  const first = await stats()
  const shape = await page.evaluate(() => {
    const spike = window.spike
    const doc = spike.view.state.doc
    const breaks = spike.breakPositions()
    const inside = breaks.map((pos) => {
      const resolved = doc.resolve(pos)
      return {
        pos,
        parent: resolved.parent.type.name,
        depth: resolved.depth,
        charsIntoBlock: pos - resolved.start()
      }
    })
    const texts = spike.view.state.doc.textContent
    return {
      pages: spike.pages(),
      breaks: breaks.length,
      insideParagraph: inside.filter((item) => item.parent === 'paragraph').length,
      parents: [...new Set(inside.map((item) => item.parent))],
      lastBreakInside: inside[inside.length - 1],
      chars: texts.length,
      charsPerPage: Math.round(texts.length / spike.pages())
    }
  })
  notes.long = { ...first, ...shape }

  // The first break that splits a line of its own paragraph — the picture the
  // spike exists for: one paragraph, two pages.
  const split = await page.evaluate(() => {
    const spike = window.spike
    const doc = spike.view.state.doc
    return (
      spike.breakPositions().find((pos) => {
        const resolved = doc.resolve(pos)
        return resolved.parent.type.name === 'paragraph' && resolved.parent.textContent.length > 150
      }) ?? null
    )
  })
  notes.paragraphBreak = split
  if (split) {
    await scrollTo(split, 560)
    await shot('1a-paragraph-split')
  }

  // --- caret, arrows and selection at a break widget ----------------------
  const caret = await page.evaluate(() => {
    const spike = window.spike
    const view = spike.view
    const pos = spike.breakPositions().find((at) => view.state.doc.resolve(at).parent.type.name === 'paragraph')
    // The two text positions either side of the widget.
    const before = pos - 1
    const after = pos
    spike.caret(before)
    const placed = view.state.selection.from
    view.dispatch(view.state.tr.insertText('甲', before))
    const typedBefore = view.state.doc.textBetween(before - 1, before + 2)
    const movedAfterTyping = view.state.selection.from
    spike.caret(after)
    view.dispatch(view.state.tr.insertText('乙', after))
    const typedAfter = view.state.doc.textBetween(after - 1, after + 2)
    spike.select(pos - 6, pos + 6)
    return {
      widgetAt: pos,
      caretAtBefore: placed,
      typedBefore,
      caretMovedTo: movedAfterTyping,
      typedAfter,
      selectionLength: view.state.selection.to - view.state.selection.from,
      selectionText: spike.selectionText(),
      breaks: spike.breakPositions().length
    }
  })
  notes.caretAtWidget = caret
  await scrollTo(await page.evaluate(() => window.spike.breakPositions()[1] ?? 1), 430)
  await shot('1e-selection-across-break')

  const arrows = await page.evaluate(() => {
    const spike = window.spike
    const pos = spike.breakPositions().find(
      (at) => spike.view.state.doc.resolve(at).parent.type.name === 'paragraph'
    )
    spike.caret(pos - 1)
    return { widgetAt: pos, start: spike.view.state.selection.from }
  })
  await page.keyboard.press('ArrowRight')
  const right = await page.evaluate(() => window.spike.view.state.selection.from)
  await page.keyboard.press('ArrowLeft')
  const left = await page.evaluate(() => window.spike.view.state.selection.from)
  await page.keyboard.press('ArrowUp')
  const up = await page.evaluate(() => window.spike.view.state.selection.from)
  notes.arrows = { ...arrows, afterRight: right, afterLeft: left, afterUp: up }

  // --- typing 10 lines in the middle of page 2 ---------------------------
  const before = await page.evaluate(() => ({ pages: window.spike.pages(), breaks: window.spike.breakPositions() }))
  const middle = await page.evaluate(() => {
    const spike = window.spike
    const pos = spike.breakPositions()[1] + 2
    spike.caret(pos)
    spike.scrollTo(pos, 480)
    return pos
  })
  await page.waitForTimeout(250)
  for (let line = 0; line < 10; line += 1) {
    await page.keyboard.type('新加的一行，把第二页的内容顶到第三页去。')
    await page.keyboard.press('Enter')
  }
  await page.waitForTimeout(600)
  const after = await page.evaluate(() => ({ pages: window.spike.pages(), breaks: window.spike.breakPositions() }))
  notes.typingMidPage2 = {
    caret: middle,
    pagesBefore: before.pages,
    pagesAfter: after.pages,
    breaksBefore: before.breaks.length,
    breaksAfter: after.breaks.length,
    firstBreakMoved: before.breaks[0] !== after.breaks[0]
  }
  await scrollTo(await page.evaluate(() => window.spike.breakPositions()[1] ?? 1), 240)
  await shot('1b-typed-ten-lines-page2')

  // --- an image that does not fit is pushed whole -------------------------
  await visit(page, 'doc=stress')
  const stress = await page.evaluate(() => {
    const spike = window.spike
    const doc = spike.view.state.doc
    const blocks: Array<{ type: string; pos: number }> = []
    doc.forEach((node, offset) => {
      if (['figure', 'table_block', 'math_display'].includes(node.type.name)) blocks.push({ type: node.type.name, pos: offset })
    })
    const breaks = spike.breakPositions()
    return { pages: spike.pages(), breaks, blocks, pushedWhole: blocks.filter((block) => breaks.includes(block.pos)) }
  })
  notes.stress = stress
  const figure = stress.blocks.find((block) => block.type === 'figure')
  if (figure) await scrollTo(figure.pos, 260)
  await shot('1d-image-pushed')

  // --- IME ---------------------------------------------------------------
  await visit(page, 'doc=long')
  const ime = await page.evaluate(async () => {
    const spike = window.spike
    const view = spike.view
    const pos = spike.breakPositions()[0] + 40
    spike.caret(pos)
    spike.scrollTo(pos, 460)
    const runsBefore = spike.runs()
    const dom = view.dom
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))
    const composing = view.composing
    view.dispatch(view.state.tr.insertText('输入法', pos, pos))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const runsDuring = spike.runs()
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '输入法' }))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    return { composing, runsBefore, runsDuring, runsAfter: spike.runs(), pages: spike.pages() }
  })
  notes.ime = ime
  await shot('3-ime')
} finally {
  writeFileSync(join(OUT, 'shots.json'), JSON.stringify(notes, null, 2))
  console.log(JSON.stringify(notes, null, 2))
  console.log(errors.length ? `page errors:\n  ${errors.join('\n  ')}` : 'no page errors')
  await session.close()
}
