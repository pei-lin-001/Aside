import assert from 'node:assert/strict'
import test from 'node:test'

import { figureFence } from '../src/renderer/src/figureFence.ts'
import { ICONS } from '../src/renderer/src/icons/icons.ts'

const text = (value) => ({ type: 'text', value })
const el = (tagName, properties = {}, children = []) => ({
  type: 'element',
  tagName,
  properties,
  children
})
/** What react-markdown hands over for a fence: pre > code.language-x > text. */
const fence = (lang, source) =>
  el('pre', {}, [el('code', { className: [`language-${lang}`] }, [text(source)])])
const root = (...children) => ({ type: 'root', children })
const run = (tree, options = { scope: 'm1' }) => {
  figureFence(options)(tree)
  return tree
}
const walk = (node, visit) => {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}
const findAll = (node, predicate) => {
  const hits = []
  walk(node, (n) => predicate(n) && hits.push(n))
  return hits
}
const tags = (node, tagName) => findAll(node, (n) => n.type === 'element' && n.tagName === tagName)
const textOf = (node) =>
  node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('')

test('pre>code.language-html 被替换成 div.figure[data-fig]', () => {
  const tree = run(root(fence('html', '<p>你好</p>')))
  const [figure] = tree.children
  assert.equal(figure.tagName, 'div')
  assert.deepEqual(figure.properties.className, ['figure'])
  assert.equal(figure.properties['data-fig'], 'm1-0')
  assert.equal(tags(tree, 'pre').length, 0)
  assert.equal(textOf(figure), '你好')
})

test('figId 跨帧稳定、带 scope，同一块里按围栏顺序编号', () => {
  const frame = () => run(root(fence('html', '<p>a</p>'), el('p', {}, [text('中间')]), fence('html', '<p>b</p>')), { scope: 'node7-2' })
  const first = frame()
  const second = frame()
  const ids = (tree) => findAll(tree, (n) => n.properties?.['data-fig']).map((n) => n.properties['data-fig'])
  assert.deepEqual(ids(first), ['node7-2-0', 'node7-2-1'])
  assert.deepEqual(ids(second), ids(first))
})

test('figId 里不能出现会破坏 CSS 选择器的字符，且以字母开头', () => {
  const tree = run(root(fence('html', '<p>a</p>')), { scope: '9"]x y' })
  const id = tree.children[0].properties['data-fig']
  assert.match(id, /^[A-Za-z][\w-]*$/)
})

test('iframe / object / embed 连内容一起丢弃，on* 属性被去掉', () => {
  // A `<script>` is not in this sample: it now sends the whole fence to the
  // widget sandbox (see below), so the html path only ever sees other droppables.
  const html =
    '<div onclick="x()" class="a"><iframe src="x"></iframe>' +
    '<object data="x"></object><embed src="x"><p onMouseOver="y()" style="color:red">留下</p>' +
    '<svg onload="z()" viewBox="0 0 1 1"></svg></div>'
  const tree = run(root(fence('html', html)))
  for (const name of ['script', 'iframe', 'object', 'embed']) assert.equal(tags(tree, name).length, 0, name)
  const handlers = findAll(tree, (n) =>
    Object.keys(n.properties ?? {}).some((key) => key.toLowerCase().startsWith('on'))
  )
  assert.equal(handlers.length, 0)
  const inner = tags(tree.children[0], 'div')[1]
  assert.deepEqual(inner.properties.className, ['a'])
  assert.equal(tags(tree, 'p')[0].properties.style, 'color:red')
  assert.equal(textOf(tree), '留下')
})

test('javascript: 链接被去掉', () => {
  const tree = run(root(fence('html', '<a href="javascript:alert(1)">x</a><a href="https://a.b">y</a>')))
  const [bad, good] = tags(tree, 'a')
  assert.equal(bad.properties.href, undefined)
  assert.equal(good.properties.href, 'https://a.b')
})

test('id 加前缀，href="#x"、xlink:href、url(#x) 同步改写', () => {
  const html =
    '<svg viewBox="0 0 10 10">' +
    '<defs><marker id="arr"><path d="M0 0"/></marker><linearGradient id="g"></linearGradient></defs>' +
    '<line marker-end="url(#arr)" style="stroke:url(#g)"/>' +
    '<use href="#arr"/><use xlink:href="#g"/><rect fill="url(&quot;#g&quot;)"/>' +
    '<a href="#nowhere">x</a></svg>'
  const tree = run(root(fence('html', html)), { scope: 'm1' })
  const [marker] = tags(tree, 'marker')
  assert.equal(marker.properties.id, 'm1-0-arr')
  assert.equal(tags(tree, 'linearGradient')[0].properties.id, 'm1-0-g')
  const [line] = tags(tree, 'line')
  assert.equal(line.properties.markerEnd, 'url(#m1-0-arr)')
  assert.equal(line.properties.style, 'stroke:url(#m1-0-g)')
  const [useA, useB] = tags(tree, 'use')
  assert.equal(useA.properties.href, '#m1-0-arr')
  assert.equal(useB.properties.xLinkHref, '#m1-0-g')
  assert.equal(tags(tree, 'rect')[0].properties.fill, 'url("#m1-0-g")')
  // An anchor to an id the figure does not define is left alone.
  assert.equal(tags(tree, 'a')[0].properties.href, '#nowhere')
})

test('图里的锚点指向已定义的 id 时跟着前缀改写', () => {
  const tree = run(
    root(fence('html', '<svg viewBox="0 0 100 40"><g id="step-1"></g><a href="#step-1">第一步</a></svg>')),
    { scope: 'm1' }
  )
  assert.equal(tags(tree, 'a')[0].properties.href, '#m1-0-step-1')
})

test('label 的 for 与 aria-labelledby 跟着 id 走', () => {
  const html = '<input id="q"><label for="q">问</label><p id="t">t</p><div aria-labelledby="t q"></div>'
  const tree = run(root(fence('html', html)))
  assert.deepEqual(tags(tree, 'label')[0].properties.htmlFor, ['m1-0-q'])
  assert.deepEqual(tags(tree, 'div').find((n) => n.properties.ariaLabelledBy).properties.ariaLabelledBy, [
    'm1-0-t',
    'm1-0-q'
  ])
})

test('文本里的 $x$ 变成 rehypeMath 认得的行内 math 节点', () => {
  const tree = run(root(fence('html', '<p>能量 $E=mc^2$ 与 $a$ 。</p>')))
  const math = findAll(tree, (n) => n.type === 'element' && n.properties?.className?.includes('math-inline'))
  assert.equal(math.length, 2)
  assert.equal(math[0].tagName, 'code')
  assert.deepEqual(math[0].properties.className, ['language-math', 'math-inline'])
  assert.equal(textOf(math[0]), 'E=mc^2')
  assert.equal(textOf(tags(tree, 'p')[0]).replace(/\s/g, ''), '能量E=mc^2与a。')
})

test('$$…$$ 变成 pre > code.language-math.math-display', () => {
  const tree = run(root(fence('html', '<div>$$\\int_0^1 x\\,dx$$</div>')))
  const [pre] = tags(tags(tree, 'div')[1], 'pre')
  assert.equal(pre.children[0].tagName, 'code')
  assert.deepEqual(pre.children[0].properties.className, ['language-math', 'math-display'])
  assert.equal(textOf(pre), '\\int_0^1 x\\,dx')
})

test('金额与转义的美元符号不当作公式', () => {
  const tree = run(root(fence('html', '<p>价格 $5 到 $10，转义 \\$x\\$ 也不算</p>')))
  assert.equal(findAll(tree, (n) => n.properties?.className?.includes('language-math')).length, 0)
})

test('style / code / pre 里的 $ 保持原样', () => {
  const html =
    '<style>.a::after{content:"$x$"}</style><code>$a$</code><pre>$$b$$</pre><p>$c$</p>'
  const tree = run(root(fence('html', html)))
  assert.equal(textOf(tags(tree, 'style')[0]), '.a::after{content:"$x$"}')
  assert.equal(textOf(tags(tree, 'code')[0]), '$a$')
  assert.equal(textOf(tags(tree, 'pre')[0]), '$$b$$')
  const math = findAll(tree, (n) => n.properties?.className?.includes('language-math'))
  assert.equal(math.length, 1)
  assert.equal(textOf(math[0]), 'c')
})

test('半截 HTML 不抛错，已到达的部分照常出现', () => {
  const tree = run(root(fence('html', '<div class="a"><p>半句')))
  const [figure] = tree.children
  assert.equal(figure.properties['data-fig'], 'm1-0')
  assert.equal(textOf(figure), '半句')
  assert.doesNotThrow(() => run(root(fence('html', '<style>.a{color:'))))
  assert.doesNotThrow(() => run(root(fence('html', '<svg viewBox="0 0 1 1"><path d="M'))))
  assert.doesNotThrow(() => run(root(fence('html', ''))))
})

test('没有传 scopeCss 时 style 文本原样保留；传了就交给它改写', () => {
  const css = 'body { font-family: Arial } .box { color: var(--accent) }'
  const plain = run(root(fence('html', `<style>${css}</style><div class="box">x</div>`)))
  assert.equal(textOf(tags(plain, 'style')[0]), css)

  const calls = []
  const scoped = run(root(fence('html', `<style>${css}</style>`)), {
    scope: 'm1',
    scopeCss: (source, figId) => {
      calls.push([source, figId])
      return `/*${figId}*/`
    }
  })
  assert.deepEqual(calls, [[css, 'm1-0']])
  assert.equal(textOf(tags(scoped, 'style')[0]), '/*m1-0*/')
})

test('非 html 围栏和普通元素不受影响', () => {
  const js = fence('js', 'const a = "<p>x</p>"')
  const bare = fence('', '<p>x</p>')
  const para = el('p', { className: ['k'] }, [text('文字 $x$')])
  const tree = run(root(js, bare, para))
  assert.equal(tree.children[0], js)
  assert.equal(tree.children[1], bare)
  assert.equal(tree.children[2], para)
  assert.equal(textOf(para), '文字 $x$')
  assert.equal(tags(tree, 'pre').length, 2)
})

test('嵌在别的元素里的 html 围栏也会被找到', () => {
  const tree = run(root(el('blockquote', {}, [fence('html', '<p>x</p>')])))
  assert.equal(tags(tree, 'pre').length, 0)
  assert.equal(findAll(tree, (n) => n.properties?.['data-fig']).length, 1)
})

test('每个 .steps 追加上一步/下一步和计数，且控件由 hast 给出（React 持有）', () => {
  const html = '<div class="steps"><p>一</p><p>二</p><p>三</p></div><div class="steps other"><p>x</p></div><div class="cols"><p>y</p></div>'
  const tree = run(root(fence('html', html)))
  const hosts = findAll(tree, (n) => n.properties?.className?.includes('steps'))
  assert.equal(hosts.length, 2)
  for (const host of hosts) {
    const nav = host.children[host.children.length - 1]
    assert.equal(nav.properties['data-steps-nav'], '')
    const buttons = tags(nav, 'button')
    assert.deepEqual(buttons.map((b) => b.properties['data-step']), ['prev', 'next'])
    assert.deepEqual(buttons.map((b) => b.properties.ariaLabel), ['上一步', '下一步'])
    assert.ok(buttons.every((b) => b.properties.type === 'button'))
    // The counter is empty here: the runtime fills it, React never rewrites it.
    const [count] = findAll(nav, (n) => n.properties?.['data-steps-count'] !== undefined)
    assert.equal(count.children.length, 0)
  }
  // Steps keep their order and count; the nav is last.
  assert.equal(hosts[0].children.length, 4)
  assert.equal(textOf(hosts[0].children[0]), '一')
  // Other parts get no controls.
  assert.equal(findAll(tree, (n) => n.properties?.['data-steps-nav'] !== undefined).length, 2)
})

test('控件跨帧稳定：同一内容每次得到同一棵控件树', () => {
  const frame = () => run(root(fence('html', '<div class="steps"><p>一</p></div>')))
  const navOf = (tree) => findAll(tree, (n) => n.properties?.['data-steps-nav'] !== undefined)[0]
  assert.deepEqual(navOf(frame()), navOf(frame()))
})

test('input 的 value / checked 变成初始值，滑块不会被 React 锁死', () => {
  const html = '<input type="range" min="0" max="10" value="3" data-var="k"><input type="checkbox" checked data-var="c"><input type="text" value="a">'
  const tree = run(root(fence('html', html)))
  const [range, check, field] = tags(tree, 'input')
  assert.equal(range.properties.defaultValue, '3')
  assert.equal(range.properties.value, undefined)
  assert.equal(range.properties['data-var'] ?? range.properties.dataVar, 'k')
  assert.equal(check.properties.defaultChecked, true)
  assert.equal(check.properties.checked, undefined)
  assert.equal(field.properties.defaultValue, 'a')
})

test('select 里的 option selected 提到 select 的 defaultValue', () => {
  const html = '<select data-var="m"><option value="a">甲</option><option value="b" selected>乙</option></select>'
  const tree = run(root(fence('html', html)))
  const [select] = tags(tree, 'select')
  assert.equal(select.properties.defaultValue, 'b')
  assert.ok(tags(tree, 'option').every((o) => o.properties.selected === undefined))
})

test('data-link、data-plot、data-show 和 class 原样保留', () => {
  const html = '<span class="t1" data-link="a">x</span><svg viewBox="0 0 1 1"><path data-plot="sin(x)" data-x="0,1"/></svg><output data-show="k"></output>'
  const tree = run(root(fence('html', html)))
  const [span] = tags(tree, 'span')
  assert.deepEqual(span.properties.className, ['t1'])
  assert.equal(span.properties.dataLink, 'a')
  assert.equal(tags(tree, 'path')[0].properties.dataPlot, 'sin(x)')
  assert.equal(tags(tree, 'output')[0].properties.dataShow, 'k')
})

const controlRows = (tree) =>
  findAll(tree, (n) => n.type === 'element' && (n.properties?.className ?? []).includes?.('figure-controls'))

test('连续的 data-var 控件归成一行居中的控件条，图形留在外面', () => {
  const source = [
    '<label>频率 <output data-show="k"></output> <input type="range" data-var="k"></label>',
    '<label>振幅 <input type="range" data-var="a"></label>',
    '<svg viewBox="0 0 480 140"><path data-plot="a*sin(k*x)"/></svg>'
  ].join('\n')
  const tree = run(root(fence('html', source)))
  const [figure] = tree.children
  const rows = controlRows(tree)
  assert.equal(rows.length, 1)
  assert.equal(tags(rows[0], 'label').length, 2)
  // The drawing is the row's sibling, not inside it.
  assert.equal(figure.children.at(-1).tagName, 'svg')
  assert.equal(tags(rows[0], 'svg').length, 0)
})

test('没有 data-var 的 label 不归组；嵌在 div 里的控件也会归组', () => {
  const plain = run(root(fence('html', '<label>只是文字</label><p>正文</p>')))
  assert.equal(controlRows(plain).length, 0)

  const nested = run(root(fence('html', '<div><label>k <input type="range" data-var="k"></label></div>')))
  assert.equal(controlRows(nested).length, 1)
})

test('流式中控件逐个到达时，控件条的位置不变', () => {
  const first = run(root(fence('html', '<label>k <input type="range" data-var="k"></label>')))
  const both = run(
    root(fence('html', '<label>k <input type="range" data-var="k"></label><label>a <input type="range" data-var="a"></label>'))
  )
  assert.equal(first.children[0].children.indexOf(controlRows(first)[0]), 0)
  assert.equal(both.children[0].children.indexOf(controlRows(both)[0]), 0)
})

test('只装着控件的外层 div 自己变成控件条，不再把控件条压在左边', () => {
  const tree = run(
    root(fence('html', '<div style="display:flex;gap:28px"><label>k <input type="range" data-var="k"></label></div><svg viewBox="0 0 10 10"></svg>'))
  )
  const rows = controlRows(tree)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tagName, 'div')
  assert.equal(rows[0].properties.style, 'display:flex;gap:28px')
  assert.equal(tags(rows[0], 'label').length, 1)
})

test('能盖住窗口的 style 被丢掉，普通样式保留', () => {
  const html =
    '<div style="position:fixed;inset:0;z-index:99999">盖住</div>' +
    '<div style="position:relative;color:var(--accent);font-size:13px">正常</div>' +
    '<p style="background:url(https://evil.example/p.png)">拉图</p>'
  const tree = run(root(fence('html', html)))
  // [0] is the figure wrapper the transform inserts, then the two authored divs.
  const divs = tags(tree, 'div')
  assert.equal(divs[1].properties.style, undefined)
  assert.equal(divs[2].properties.style, 'position:relative;color:var(--accent);font-size:13px')
  // A remote url() fetches from inside an answer, even under a scoped selector.
  assert.equal(tags(tree, 'p')[0].properties.style, undefined)
})

test('会拉取或读取本地的东西：src、link、use 的外部引用全部去掉', () => {
  const html =
    '<img src="https://evil.example/pixel.gif"><img src="data:image/png;base64,AAA">' +
    '<link rel="stylesheet" href="https://evil.example/x.css">' +
    '<meta http-equiv="refresh" content="0;url=https://evil.example">' +
    '<svg viewBox="0 0 10 10"><use href="file:///etc/passwd#x"/><use href="#self"/></svg>'
  const tree = run(root(fence('html', html)))
  const [remote, inline] = tags(tree, 'img')
  assert.equal(remote.properties.src, undefined)
  assert.equal(inline.properties.src, 'data:image/png;base64,AAA')
  assert.equal(tags(tree, 'link').length, 0)
  assert.equal(tags(tree, 'meta').length, 0)
  const uses = tags(tree, 'use')
  assert.equal(uses[0].properties.href, undefined)
  assert.equal(uses[1].properties.href, '#self')
})

test('外链在 <a> 上保留（交给系统浏览器），但脚本协议仍然不行', () => {
  const tree = run(root(fence('html', '<a href="https://a.b/c">引用</a><a href="javascript:alert(1)">坏</a><a href="file:///etc/passwd">文件</a>')))
  const [ok, script, file] = tags(tree, 'a')
  assert.equal(ok.properties.href, 'https://a.b/c')
  assert.equal(script.properties.href, undefined)
  assert.equal(file.properties.href, undefined)
})

const iconPath = (name) => /<path\s+d="([^"]+)"/.exec(ICONS[name])[1]

test('图示的步骤箭头和下拉箭头取 icons.ts 的 path', () => {
  const tree = run(
    root(
      fence(
        'html',
        '<div class="steps"><p>a</p></div><select data-var="x"><option value="a">甲</option></select>'
      )
    )
  )
  const [prev, next] = tags(tree, 'button').filter((button) => button.properties['data-step'])
  assert.equal(tags(prev, 'path')[0].properties.d, iconPath('chevron-left'))
  assert.equal(tags(next, 'path')[0].properties.d, iconPath('chevron-right'))

  const wrapper = tags(tree, 'span').find((node) => node.properties?.className?.includes('figure-select'))
  assert.ok(wrapper)
  assert.equal(tags(wrapper, 'select')[0].properties.dataVar, 'x')
  assert.equal(tags(wrapper, 'path')[0].properties.d, iconPath('chevron'))
})

test('html 围栏里有 <script> 时改交给 widget 的沙箱渲染', () => {
  const html = '<label>阻尼 <input type="range" value="0.2"></label>\n<canvas id="c"></canvas>\n<script>tick()</script>'
  const tree = run(root(fence('html', html)))
  // Nothing is parsed into the prose DOM: the script would be dropped there and
  // the reader would get an empty box. The fence keeps its text and its type.
  assert.equal(tree.children.length, 1)
  assert.deepEqual(tree.children[0], fence('widget', html))
  // The fence keeps its place in the numbering, and the id is not a figure.
  assert.equal(findAll(tree, (n) => n.properties?.['data-fig']).length, 0)
  // The body is left byte for byte: the widget frame runs it as written.
  assert.equal(textOf(tree), html)
})

test('脚本改写的编号仍按围栏位置走，后面的图不受影响', () => {
  // Fresh nodes per frame, like two frames of a stream: the transform edits the
  // fence it hands over, so a reused node would already be re-labelled.
  const frame = () =>
    run(root(fence('html', '<script>draw()</script>'), fence('html', '<p>x</p>')), { scope: 'm1' })
  const ids = (tree) => tree.children.map((n) => n.properties?.['data-fig'] ?? null)
  assert.deepEqual(ids(frame()), [null, 'm1-1'])
  assert.deepEqual(ids(frame()), [null, 'm1-1'])
})

test('没有 script 的 html 围栏、svg 围栏、widget 围栏都不受影响', () => {
  const plain = run(root(fence('html', '<p>没有脚本</p>')))
  assert.equal(plain.children[0].properties?.className?.[0], 'figure')
  const svg = run(root(fence('svg', '<svg viewBox="0 0 10 10"><text>a</text></svg>')))
  assert.equal(svg.children[0].properties?.className?.[0], 'figure')
  // A widget fence is already routed by `Markdown.tsx`; it is left alone here.
  const widget = fence('widget', '<script>x()</script>')
  assert.equal(run(root(widget)).children[0], widget)
})
