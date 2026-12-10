import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, waitForIdle } from './harness.mjs'

/**
 * What a model writes into a ```widget fence, before any CSS of its own: a
 * sentence, two radios, a row of buttons, a list of rows where text runs
 * straight into a button (no space between `span` and `button`, as models
 * usually write it), and a conclusion. Plus a `<code>` snippet and a slider
 * row with an `<output>`, both of which the base styles have to cover.
 *
 * The dogs share one list of sounds: the point of the example is that a class
 * attribute is shared, so one 叫一声 makes both rows one 汪 longer.
 */
const WIDGET = [
  '<p>类属性归整个类，实例属性归每一只狗：<code>tags = []</code> 写在类体里，所有狗共用一份。</p>',
  '<label><input type="radio" name="where" checked> 类体里写 tags = []</label>',
  '<label><input type="radio" name="where"> __init__ 里写 self.tags = []</label>',
  '<div><button id="add">再养一只狗</button><button id="clear">清空叫声</button></div>',
  '<div id="dogs"></div>',
  '<p>结论：列表写在类体里，叫声进的是同一份列表。</p>',
  '<label>音量 <input id="volume" type="range" min="0" max="5" value="3"><output id="volume-out">3</output></label>',
  '<script>',
  'window.__widgetBoot = (window.__widgetBoot || 0) + 1',
  'var dogs = ["阿黄", "小黑"]',
  'var sounds = []',
  'var box = document.getElementById("dogs")',
  'function draw() {',
  '  box.textContent = ""',
  '  dogs.forEach(function (name, index) {',
  '    var row = document.createElement("div")',
  '    row.className = "dog"',
  '    var bark = document.createElement("button")',
  '    bark.className = "bark"',
  '    bark.textContent = "叫一声"',
  '    bark.setAttribute("data-dog", String(index))',
  '    bark.addEventListener("click", function () {',
  '      sounds.push("汪")',
  '      draw()',
  '    })',
  '    if (index === 0) {',
  '      var label = document.createElement("span")',
  '      label.className = "dog-name"',
  '      label.textContent = name',
  '      var sound = document.createElement("span")',
  '      sound.className = "sound"',
  '      sound.textContent = sounds.join("")',
  '      /* No whitespace text node between the sounds and the button: the base',
  '         style, not the model, has to keep them apart. */',
  '      row.append(label, " ", sound, bark)',
  '    } else {',
  '      /* The other row is written the way the complaint was: the name and the',
  '         sounds are bare text nodes, with no space before the button. */',
  '      row.append(name + " " + sounds.join(""), bark)',
  '    }',
  '    box.append(row)',
  '  })',
  '}',
  'document.getElementById("add").addEventListener("click", function () {',
  '  dogs.push("旺财" + dogs.length)',
  '  draw()',
  '})',
  'document.getElementById("clear").addEventListener("click", function () {',
  '  sounds.length = 0',
  '  draw()',
  '})',
  'var volume = document.getElementById("volume")',
  'var volumeOut = document.getElementById("volume-out")',
  'volume.addEventListener("input", function () { volumeOut.textContent = volume.value })',
  'draw()',
  '</script>'
].join('\n')

const REPLY = [
  '类属性和实例属性差在「谁拥有这份数据」。',
  '',
  '```widget',
  WIDGET,
  '```',
  '',
  '写在类体里的列表只有一份，写在 `__init__` 里的每个实例各有一份。'
].join('\n')

const SHOTS = '/tmp/aside-e2e/shots/widget'
// The before-change run takes its light screenshot with this prefix and then
// fails on the measurements, which is the evidence for those shots.
const PREFIX = process.env.WIDGET_SHOT_PREFIX || 'after'

/** The widget's own frame: the only cross-origin frame with our dog list in it. */
async function widgetFrame(page, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const ready = await frame
        .evaluate(() => Boolean(document.getElementById('dogs')))
        .catch(() => false)
      if (ready) return frame
    }
    await page.waitForTimeout(100)
  }
  throw new Error('widget iframe 没有出现')
}

/** The dog rows as numbers: what is in front of the button, and how it sits. */
async function rowMetrics(frame) {
  return frame.evaluate(() => {
    /** The right and bottom edges of the last real content before a button. */
    const before = (button) => {
      for (let node = button.previousSibling; node; node = node.previousSibling) {
        if (node.nodeType === 3) {
          if (!node.data.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          const rect = range.getBoundingClientRect()
          if (rect.width) return { right: rect.right, bottom: rect.bottom }
          continue
        }
        if (node.nodeType === 8) continue
        const rect = node.getBoundingClientRect()
        if (rect.width) return { right: rect.right, bottom: rect.bottom }
      }
      return null
    }
    const barks = [...document.querySelectorAll('#dogs .dog')].map((row) => {
      const button = row.querySelector('button')
      const b = button.getBoundingClientRect()
      const edge = before(button)
      const label = document.createRange()
      label.selectNodeContents(button.firstChild)
      return {
        gap: b.left - (edge ? edge.right : b.left),
        textBottom: edge ? edge.bottom : null,
        buttonLeft: b.left,
        buttonTop: b.top,
        buttonBottom: b.bottom,
        buttonHeight: b.height,
        buttonTextBottom: label.getBoundingClientRect().bottom
      }
    })
    const p = document.querySelector('p').getBoundingClientRect()
    const code = document.querySelector('code')
    const add = document.querySelector('#add').getBoundingClientRect()
    const clear = document.querySelector('#clear').getBoundingClientRect()
    const controls = document.querySelector('#add').parentElement.getBoundingClientRect()
    const range = document.getElementById('volume').getBoundingClientRect()
    const output = document.getElementById('volume-out').getBoundingClientRect()
    return {
      barks,
      gap: barks[0].gap,
      bareGap: barks[1].gap,
      textBottom: barks[1].textBottom,
      buttonTextBottom: barks[1].buttonTextBottom,
      topRowDiff: Math.abs(add.top - clear.top),
      textLeft: p.left,
      firstButtonLeft: add.left,
      controlsBottom: controls.bottom,
      nextRowTop: barks[0].buttonTop,
      sliderGap: output.left - range.right,
      codeFont: getComputedStyle(code).fontFamily,
      rootFont: getComputedStyle(document.body).fontFamily
    }
  })
}

async function shot(page, name) {
  const frame = page.locator('iframe.figure-widget').last()
  await frame.scrollIntoViewIfNeeded()
  // No hover in the evidence: park the pointer in the window corner first.
  await page.mouse.move(0, 0)
  await page.waitForTimeout(250)
  const box = await frame.boundingBox()
  // The window, not an emulated viewport: `viewportSize()` is null in Electron.
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const pad = 16
  const clip = {
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: Math.min(size.width, box.x + box.width + pad) - Math.max(0, box.x - pad),
    height: Math.min(size.height, box.y + box.height + pad) - Math.max(0, box.y - pad)
  }
  await mkdir(SHOTS, { recursive: true })
  const path = `${SHOTS}/${PREFIX}-${name}.png`
  await page.screenshot({ path, clip })
  return path
}

test('widget 基础样式：文字与控件有呼吸，按钮和页面同一套', { timeout: 120_000 }, async (t) => {
  const app = await launchApp({
    label: 'widget-style',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-widget', title: '类属性' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  const paths = []
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.default({ text: REPLY, chunks: 4, delay: 0 })
    await ask(page, '类属性和实例属性的区别')
    await waitForIdle(page)
    await page.waitForSelector('iframe.figure-widget', { timeout: 15000 })
    const frame = await widgetFrame(page)
    await page.waitForFunction(
      () => document.querySelector('iframe.figure-widget')?.style.height !== '',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForTimeout(300)

    // One bark before the shot: the sounds and their buttons are what the base
    // style has to keep apart, so the picture shows both dogs with 汪 on them.
    const barks = frame.locator('.bark')
    // The row's own words, without its button: the first row has a `.sound`
    // span, the second is bare text nodes.
    const dogText = () =>
      frame.evaluate(() =>
        [...document.querySelectorAll('#dogs .dog')].map((row) => {
          const copy = row.cloneNode(true)
          for (const button of copy.querySelectorAll('button')) button.remove()
          return copy.textContent.trim()
        })
      )
    await barks.first().click({ timeout: 5000 })
    assert.deepEqual(await dogText(), ['阿黄 汪', '小黑 汪'], '点一次叫一声，两只狗各多一个汪')

    const light = await rowMetrics(frame)
    paths.push(await shot(page, 'light'))

    // Space between the sounds and the button comes from the base style, not
    // from a space the model happened to type. The first row wraps its sounds
    // in a span, the second has them as a bare text node in front of the button.
    assert.ok(light.gap >= 6, `汪和按钮之间至少 6px（实际 ${light.gap.toFixed(2)}px）`)
    assert.ok(
      light.bareGap >= 6,
      `裸文字行里文字和按钮之间至少 6px（实际 ${light.bareGap.toFixed(2)}px）`
    )
    // The two-button row and the first dog row are one line apart, not touching.
    const rowGap = light.nextRowTop - light.controlsBottom
    assert.ok(rowGap >= 6, `两行按钮之间至少 6px（实际 ${rowGap.toFixed(2)}px）`)
    // Two buttons side by side sit on the same top edge.
    assert.ok(
      light.topRowDiff <= 0.5,
      `并排按钮顶边一致（差 ${light.topRowDiff.toFixed(2)}px）`
    )
    // The row's words and the button's own label share a baseline.
    const baselineDiff = Math.abs(light.textBottom - light.buttonTextBottom)
    assert.ok(baselineDiff <= 1, `行内文字与按钮文字基线差 ${baselineDiff.toFixed(2)}px`)
    // The output keeps clear of the slider's end.
    assert.ok(
      light.sliderGap >= 7,
      `滑块与数值之间约 8px（实际 ${light.sliderGap.toFixed(2)}px）`
    )
    // A button that starts a line sits on the body's left edge, unindented.
    assert.ok(
      Math.abs(light.firstButtonLeft - light.textLeft) <= 1,
      `行首按钮与正文左沿对齐（${light.firstButtonLeft} vs ${light.textLeft}）`
    )
    for (const bark of light.barks) assert.equal(bark.buttonHeight, 26, '按钮高度是 --ctl-sm')
    console.log(
      `widget 度量：汪与按钮 ${light.gap.toFixed(2)}px，裸文字与按钮 ${light.bareGap.toFixed(2)}px，` +
        `两行按钮 ${rowGap.toFixed(2)}px，并排顶差 ${light.topRowDiff.toFixed(2)}px，` +
        `基线差 ${baselineDiff.toFixed(2)}px，滑块与数值 ${light.sliderGap.toFixed(2)}px，` +
        `行首按钮左沿 ${light.firstButtonLeft.toFixed(2)} / 正文左沿 ${light.textLeft.toFixed(2)}，` +
        `按钮高 ${light.barks[0].buttonHeight}px，code ${light.codeFont}`
    )
    assert.match(light.codeFont, /mono/i, `code 用等宽字体（${light.codeFont}）`)
    assert.notEqual(light.codeFont, light.rootFont, 'code 的字体与正文不同')

    // The code snippet carries the page's inline-code look and the output uses
    // tabular figures, so counting does not make the row jump.
    const skin = await frame.evaluate(() => {
      const code = getComputedStyle(document.querySelector('code'))
      const button = getComputedStyle(document.querySelector('#add'))
      return {
        codeBackground: code.backgroundColor,
        codeRadius: parseFloat(code.borderTopLeftRadius),
        buttonRadius: parseFloat(button.borderTopLeftRadius),
        buttonBorder: button.borderTopWidth,
        outputNums: getComputedStyle(document.querySelector('output')).fontVariantNumeric
      }
    })
    assert.notEqual(skin.codeBackground, 'rgba(0, 0, 0, 0)', 'code 有自己的淡底')
    assert.equal(skin.codeRadius, 4, 'code 用 --r-xs')
    assert.equal(skin.buttonRadius, 6, '按钮圆角是 --r-sm')
    assert.equal(skin.buttonBorder, '0px', '按钮没有描边')
    assert.equal(skin.outputNums, 'tabular-nums', 'output 用等宽数字')

    // A second click makes both dogs two: the count is the shared list, and the
    // widget's own script really runs in the sandbox. The rebuild also proves
    // the lead marker runs again, before the next paint.
    await barks.first().click({ timeout: 5000 })
    assert.deepEqual(await dogText(), ['阿黄 汪汪', '小黑 汪汪'], '再点一次，两只狗再各多一个汪')
    const rebuilt = await rowMetrics(frame)
    assert.ok(
      rebuilt.bareGap >= 6,
      `重建后的裸文字行仍然隔开（实际 ${rebuilt.bareGap.toFixed(2)}px）`
    )
    const boots = await frame.evaluate(() => window.__widgetBoot)

    // Hovering paints the app's fill; the fill flips with the theme, so its
    // resolved value has to change while the frame keeps its state.
    const add = frame.locator('#add')
    await add.hover({ timeout: 5000 })
    const hoverLight = await add.evaluate((node) => getComputedStyle(node).backgroundColor)

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'dark',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForTimeout(400)
    await add.hover({ timeout: 5000 })
    const hoverDark = await add.evaluate((node) => getComputedStyle(node).backgroundColor)
    assert.notEqual(hoverDark, hoverLight, `深色下按钮底色跟着换（${hoverLight} → ${hoverDark}）`)
    assert.equal(await frame.evaluate(() => window.__widgetBoot), boots, '主题切换没有重载 iframe 脚本')
    assert.deepEqual(await dogText(), ['阿黄 汪汪', '小黑 汪汪'], '主题切换后汪数还在')
    paths.push(await shot(page, 'dark'))

    // The branch rail's width: a narrow prose column, same widget, no overflow.
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'light',
      undefined,
      { timeout: 10000 }
    )
    await app.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(300, 300)
      win.setSize(720, 800)
    })
    await page.waitForFunction(() => window.innerWidth < 760, undefined, { timeout: 5000 })
    await page.waitForTimeout(400)
    const width = await page.evaluate(
      () => document.querySelector('iframe.figure-widget')?.getBoundingClientRect().width ?? 0
    )
    assert.ok(width > 0 && width < 560, `窄栏里 widget 跟着变窄（${width.toFixed(0)}px）`)
    const narrow = await frame.evaluate(() => document.documentElement.scrollWidth)
    const inner = await frame.evaluate(() => window.innerWidth)
    assert.ok(narrow <= inner + 1, '窄栏里不横向溢出')
    paths.push(await shot(page, 'narrow'))

    for (const path of paths) console.log(path)
  } catch (error) {
    console.log(await app.screenshot('widget-style-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
