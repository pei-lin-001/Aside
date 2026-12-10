import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import {
  WIDGET_BASE,
  WIDGET_CSP,
  WIDGET_LEAD_CODE,
  WIDGET_LEAD_SCRIPT,
  WIDGET_REPORTER_CODE,
  WIDGET_THEME_CODE,
  WIDGET_THEME_SCRIPT,
  WIDGET_TOKEN_NAMES,
  readPalette,
  readWidgetReport,
  widgetDocument,
  widgetThemeMessage,
  widgetTokenStyle
} from '../src/renderer/src/figureWidget.ts'

/**
 * A frame as the theme script sees it: an inline style map, a computed style
 * that falls back to the palette in the document's `:root`, a window with
 * listeners, and the hosting parent.
 */
function makeFrame({ computed = {} } = {}) {
  const inline = {}
  const root = {
    dataset: { theme: 'light' },
    style: {
      getPropertyValue: (name) => inline[name] ?? '',
      setProperty: (name, value) => {
        inline[name] = value
      },
      get colorScheme() {
        return inline['color-scheme'] ?? ''
      },
      set colorScheme(value) {
        inline['color-scheme'] = value
      }
    }
  }
  const events = []
  const listeners = {}
  const parent = { role: 'parent' }
  const window = {
    addEventListener: (type, listener) => {
      listeners[type] = listener
    },
    dispatchEvent: (event) => {
      events.push(event.type)
    }
  }
  vm.runInNewContext(WIDGET_THEME_CODE, {
    window,
    document: { documentElement: root },
    parent,
    getComputedStyle: () => ({
      getPropertyValue: (name) => inline[name] ?? computed[name] ?? ''
    }),
    Event: class {
      constructor(type) {
        this.type = type
      }
    }
  })
  return {
    root,
    events,
    inline,
    send: (data, source = parent) => listeners.message({ data, source })
  }
}

test('主题消息换掉变量，并只在真的变了时通知 widget', () => {
  const frame = makeFrame({ computed: { '--ink': '#1d211e', '--paper': '#f3f0e8' } })
  const dark = { '--ink': '#e7e3d8', '--paper': '#1d1c19' }

  frame.send(widgetThemeMessage(dark, 'dark'), { role: 'other' })
  assert.equal(frame.root.dataset.theme, 'light', '别的窗口不能改这个 frame 的调色板')
  assert.deepEqual(frame.events, [])

  frame.send(widgetThemeMessage(dark, 'dark'))
  assert.equal(frame.root.style.getPropertyValue('--ink'), '#e7e3d8')
  assert.equal(frame.root.style.getPropertyValue('--paper'), '#1d1c19')
  assert.equal(frame.root.dataset.theme, 'dark')
  assert.equal(frame.root.style.colorScheme, 'dark')
  assert.deepEqual(frame.events, ['themechange'])

  // The same palette again (a ready report after the flip): nothing changed,
  // so a widget that redraws on themechange is not asked to redraw twice.
  frame.send(widgetThemeMessage(dark, 'dark'))
  assert.deepEqual(frame.events, ['themechange'])

  frame.send(widgetThemeMessage({ '--ink': '#1d211e', '--paper': '#f3f0e8' }, 'light'))
  assert.deepEqual(frame.events, ['themechange', 'themechange'])
  assert.equal(frame.root.dataset.theme, 'light')
})

test('不完整或伪造的主题消息被忽略', () => {
  const frame = makeFrame()
  for (const data of [
    null,
    'text',
    {},
    { figureTheme: null, theme: 'dark' },
    { figureTheme: { '--ink': '#fff' }, theme: 'sepia' }
  ])
    frame.send(data)
  assert.deepEqual(frame.events, [])
  assert.equal(frame.root.dataset.theme, 'light')
  assert.deepEqual(frame.inline, {})

  // A valid theme with a broken entry still flips the page, but the entry is
  // dropped rather than written as the string "12".
  frame.send({ figureTheme: { '--ink': 12, paper: '#fff' }, theme: 'dark' })
  assert.equal(frame.root.style.getPropertyValue('--ink'), '')
  assert.equal(frame.root.dataset.theme, 'dark')
})

test('高度上报：开始和加载时各带一次 ready，大小变化不带', () => {
  const posted = []
  const listeners = {}
  let resize = null
  vm.runInNewContext(WIDGET_REPORTER_CODE, {
    Math,
    parent: {
      postMessage: (message, origin) => {
        posted.push({ message, origin })
      }
    },
    document: {
      documentElement: { getBoundingClientRect: () => ({ height: 123.4 }) }
    },
    ResizeObserver: class {
      constructor(callback) {
        resize = callback
      }
      observe() {}
    },
    addEventListener: (type, listener) => {
      listeners[type] = listener
    }
  })

  assert.deepEqual({ ...posted[0].message }, { figureHeight: 124, figureReady: true })
  assert.equal(posted[0].origin, '*')
  resize()
  assert.deepEqual({ ...posted[1].message }, { figureHeight: 124 })
  listeners.load()
  assert.deepEqual({ ...posted[2].message }, { figureHeight: 124, figureReady: true })
})

test('父页面只认自己的 frame，ready 与高度分开判断', () => {
  assert.deepEqual(readWidgetReport({ figureHeight: 80, figureReady: true }), {
    ready: true,
    height: 80
  })
  assert.deepEqual(readWidgetReport({ figureHeight: 0 }), { ready: false, height: 0 })
  assert.deepEqual(readWidgetReport({ figureHeight: Number.NaN, figureReady: true }), {
    ready: true,
    height: null
  })
  for (const data of [null, 'x', {}, { figureReady: 'yes', figureHeight: '12' }])
    assert.deepEqual(readWidgetReport(data), { ready: false, height: null })
})

test('从 iframe 的计算样式读出调色板和主题，空值不进消息', () => {
  const style = {
    colorScheme: 'dark',
    getPropertyValue: (name) =>
      ({ '--ink': ' #e7e3d8 ', '--accent': '', '--tone-1': '#c9a189' })[name] ?? ''
  }
  assert.deepEqual(readPalette(style), {
    tokens: { '--ink': '#e7e3d8', '--tone-1': '#c9a189' },
    theme: 'dark'
  })
  assert.equal(readPalette({ ...style, colorScheme: 'light' }).theme, 'light')
})

test('widget 文档一次写进调色板和监听脚本，脚本在 widget 之前装好', () => {
  const tokens = { '--ink': '#e7e3d8', '--accent': '#7db8a1' }
  const html = '<div id="w">x</div><script>1</script>'
  const doc = widgetDocument({
    html,
    style: `${widgetTokenStyle(tokens, 'dark')}\nbody { color: var(--ink); }`,
    theme: 'dark'
  })

  assert.match(doc, /^<!doctype html><html data-theme="dark">/)
  assert.ok(doc.includes(`content="${WIDGET_CSP}"`))
  assert.match(doc, /:root \{ --ink: #e7e3d8; --accent: #7db8a1; color-scheme: dark; \}/)
  assert.ok(doc.indexOf(WIDGET_THEME_SCRIPT) < doc.indexOf('<div id="w">'), '主题监听晚于 widget')
  assert.ok(doc.includes(WIDGET_REPORTER_CODE), '高度上报脚本在文档里')
  assert.ok(doc.includes(WIDGET_LEAD_SCRIPT), '行首标记脚本在文档里')
  assert.ok(doc.indexOf(WIDGET_LEAD_SCRIPT) > doc.indexOf(html), '行首标记在模型写的标记之后运行')

  const light = widgetDocument({ html, style: widgetTokenStyle(tokens, 'light'), theme: 'light' })
  assert.match(light, /<html data-theme="light">/)
  assert.match(light, /color-scheme: light;/)
})

test('主题消息的形状固定，不把页面对象直接丢进去', () => {
  const message = widgetThemeMessage({ '--ink': '#fff' }, 'dark')
  assert.deepEqual(message, { figureTheme: { '--ink': '#fff' }, theme: 'dark' })
  assert.equal(Object.keys(message).length, 2)
})

test('行首标记：跳过空白与注释，前面有文字或元素就不算行首', () => {
  const text = (data) => ({ nodeType: 3, data })
  const element = () => ({ nodeType: 1 })
  const comment = () => ({ nodeType: 8, data: 'x' })
  /** Siblings in document order; the closest one is first. */
  const chain = (nodes) => {
    let previous = null
    for (const node of [...nodes].reverse()) {
      node.previousSibling = previous
      previous = node
    }
    return previous
  }
  const control = (nodes) => {
    const attrs = {}
    return {
      previousSibling: chain(nodes),
      attrs,
      setAttribute: (name) => {
        attrs[name] = ''
      },
      removeAttribute: (name) => {
        delete attrs[name]
      }
    }
  }

  const none = control([])
  const blank = control([text('  \n')])
  const noted = control([comment(), text(' ')])
  const worded = control([text(' \n'), text('阿黄 汪汪')])
  const boxed = control([text(' '), element()])
  const controls = [none, blank, noted, worded, boxed]
  let observer = null
  let observed = null
  const documentElement = {}
  vm.runInNewContext(WIDGET_LEAD_CODE, {
    document: { documentElement, querySelectorAll: () => controls },
    MutationObserver: class {
      constructor(callback) {
        observer = callback
      }
      observe(target, options) {
        observed = { target, options }
      }
    }
  })

  for (const node of [none, blank, noted]) assert.ok('data-lead' in node.attrs, '行首控件有标记')
  for (const node of [worded, boxed]) assert.equal('data-lead' in node.attrs, false, '前面有内容就不标记')
  assert.equal(observed.target, documentElement, '观察整棵文档')
  assert.equal(observed.options.subtree, true, '子树里的重建也要看到')
  assert.equal(typeof observer, 'function', '装了监听，脚本重建的行也能重新标记')

  // A rebuild puts words in front of a control that was leading before.
  worded.previousSibling = null
  worded.attrs['data-lead'] = ''
  observer()
  assert.ok('data-lead' in worded.attrs, '没有前文时重新标记')
  none.previousSibling = text('名字')
  observer()
  assert.equal('data-lead' in none.attrs, false, '有了前文就删掉标记')
})

test('基础样式用到的控件与动效 token 都由页面传进来', () => {
  // The base is written once for every widget; it may only name values the
  // page hands over, so both themes (and a theme flip) paint the same way.
  const local = new Set(['--fill'])
  for (const [, name] of WIDGET_BASE.matchAll(/var\((--[\w-]+)/g))
    if (!local.has(name)) assert.ok(WIDGET_TOKEN_NAMES.includes(name), `WIDGET_BASE 里的 ${name} 有来源`)
  for (const name of [
    '--ctl-sm',
    '--ring-width',
    '--ring-offset',
    '--motion-instant',
    '--motion-quick',
    '--ease-out',
    '--ease-spring-quick'
  ])
    assert.ok(WIDGET_TOKEN_NAMES.includes(name), `${name} 传给 widget`)
})
