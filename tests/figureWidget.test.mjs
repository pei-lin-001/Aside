import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import {
  WIDGET_CSP,
  WIDGET_REPORTER_CODE,
  WIDGET_THEME_CODE,
  WIDGET_THEME_SCRIPT,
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
  const frame = makeFrame({ computed: { '--ink': '#1a1d1c', '--paper': '#fcfbfa' } })
  const dark = { '--ink': '#eaeeed', '--paper': '#1c1c1b' }

  frame.send(widgetThemeMessage(dark, 'dark'), { role: 'other' })
  assert.equal(frame.root.dataset.theme, 'light', '别的窗口不能改这个 frame 的调色板')
  assert.deepEqual(frame.events, [])

  frame.send(widgetThemeMessage(dark, 'dark'))
  assert.equal(frame.root.style.getPropertyValue('--ink'), '#eaeeed')
  assert.equal(frame.root.style.getPropertyValue('--paper'), '#1c1c1b')
  assert.equal(frame.root.dataset.theme, 'dark')
  assert.equal(frame.root.style.colorScheme, 'dark')
  assert.deepEqual(frame.events, ['themechange'])

  // The same palette again (a ready report after the flip): nothing changed,
  // so a widget that redraws on themechange is not asked to redraw twice.
  frame.send(widgetThemeMessage(dark, 'dark'))
  assert.deepEqual(frame.events, ['themechange'])

  frame.send(widgetThemeMessage({ '--ink': '#1a1d1c', '--paper': '#fcfbfa' }, 'light'))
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
      ({ '--ink': ' #eaeeed ', '--accent': '', '--tone-1': '#c9a189' })[name] ?? ''
  }
  assert.deepEqual(readPalette(style), {
    tokens: { '--ink': '#eaeeed', '--tone-1': '#c9a189' },
    theme: 'dark'
  })
  assert.equal(readPalette({ ...style, colorScheme: 'light' }).theme, 'light')
})

test('widget 文档一次写进调色板和监听脚本，脚本在 widget 之前装好', () => {
  const tokens = { '--ink': '#eaeeed', '--accent': '#a8c5bc' }
  const html = '<div id="w">x</div><script>1</script>'
  const doc = widgetDocument({
    html,
    style: `${widgetTokenStyle(tokens, 'dark')}\nbody { color: var(--ink); }`,
    theme: 'dark'
  })

  assert.match(doc, /^<!doctype html><html data-theme="dark">/)
  assert.ok(doc.includes(`content="${WIDGET_CSP}"`))
  assert.match(doc, /:root \{ --ink: #eaeeed; --accent: #a8c5bc; color-scheme: dark; \}/)
  assert.ok(doc.indexOf(WIDGET_THEME_SCRIPT) < doc.indexOf('<div id="w">'), '主题监听晚于 widget')
  assert.ok(doc.includes(WIDGET_REPORTER_CODE), '高度上报脚本在文档里')

  const light = widgetDocument({ html, style: widgetTokenStyle(tokens, 'light'), theme: 'light' })
  assert.match(light, /<html data-theme="light">/)
  assert.match(light, /color-scheme: light;/)
})

test('主题消息的形状固定，不把页面对象直接丢进去', () => {
  const message = widgetThemeMessage({ '--ink': '#fff' }, 'dark')
  assert.deepEqual(message, { figureTheme: { '--ink': '#fff' }, theme: 'dark' })
  assert.equal(Object.keys(message).length, 2)
})
