import assert from 'node:assert/strict'
import test from 'node:test'

import { FIGURE_MAX_CHARS, sanitizeFigures } from '../src/renderer/src/richText.ts'

/** Minimal hast builders: the plugin only walks this shape. */
const text = (value) => ({ type: 'text', value })
const el = (tagName, properties = {}, children = []) => ({
  type: 'element',
  tagName,
  properties,
  children
})
const root = (...children) => ({ type: 'root', children })
const run = (tree, options) => {
  sanitizeFigures(options)(tree)
  return tree
}
const find = (node, tagName) => {
  if (node.type === 'element' && node.tagName === tagName) return node
  for (const child of node.children ?? []) {
    const hit = find(child, tagName)
    if (hit) return hit
  }
  return null
}
const findAll = (node, tagName, out = []) => {
  if (node.type === 'element' && node.tagName === tagName) out.push(node)
  for (const child of node.children ?? []) findAll(child, tagName, out)
  return out
}

test('一张合法的图保留几何，并打上 data-figure', () => {
  const figure = el('svg', { viewBox: '0 0 720 200', width: '720', height: '200' }, [
    el('rect', { x: '10', y: '20', width: '100', height: '40', fill: 'currentColor' }, []),
    el('text', { x: '10', y: '80', 'font-size': '13', 'text-anchor': 'start' }, [text('梯度方向')])
  ])
  const tree = run(root(el('p', {}, [text('下面是示意图：')]), figure))
  const svg = find(tree, 'svg')

  assert.ok(svg, 'svg 应该留下')
  assert.equal(svg.properties['data-figure'], '')
  // Size is CSS's job; a model-chosen pixel width would overflow the column.
  assert.equal(svg.properties.width, undefined)
  assert.equal(svg.properties.height, undefined)
  assert.equal(svg.properties.viewBox, '0 0 720 200')

  const rect = find(tree, 'rect')
  assert.equal(rect.properties.width, '100')
  assert.equal(rect.properties.fill, 'currentColor')
  const label = find(tree, 'text')
  // hast writes camelCase; react-markdown turns it back into font-size in the DOM.
  assert.equal(label.properties.fontSize, '13')
  assert.equal(label.properties.textAnchor, 'start')
  assert.equal(label.children[0].value, '梯度方向')
})

test('会执行或会联网的东西整块消失，文字不受影响', () => {
  const tree = run(
    root(
      el('p', {}, [
        text('前'),
        el('script', {}, [text('alert(1)')]),
        el('style', {}, [text('.rail{display:none}')]),
        el('iframe', { src: 'https://evil.example' }, []),
        text('后')
      ])
    )
  )
  const html = JSON.stringify(tree)
  assert.ok(!html.includes('alert(1)'), 'script 必须连内容一起丢')
  assert.ok(!html.includes('.rail'), 'style 必须丢')
  assert.ok(!html.includes('evil.example'))
  assert.equal(tree.children[0].children.map((node) => node.value ?? '').join(''), '前后')
})

test('foreignObject 里的 HTML 不会漏出来', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10' }, [
        el('foreignObject', { width: '10', height: '10' }, [el('div', {}, [text('注入的段落')])])
      ])
    )
  )
  assert.ok(find(tree, 'svg'), '外层 svg 留下')
  assert.ok(!JSON.stringify(tree).includes('注入的段落'))
  assert.equal(find(tree, 'foreignObject'), null)
})

test('on* 属性与外来 href 全部去掉', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10', onload: 'steal()' }, [
        el('rect', { width: '4', onclick: 'x()' }, []),
        el('use', { href: 'file:///etc/passwd' }, []),
        el('use', { 'xlink:href': 'https://evil.example/a.svg#x' }, [])
      ])
    )
  )
  const html = JSON.stringify(tree)
  assert.ok(!html.includes('onload'))
  assert.ok(!html.includes('onclick'))
  assert.ok(!html.includes('file://'))
  assert.ok(!html.includes('evil.example'))
})

test('class 不会活下来，id 改名后内部引用跟着走', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10' }, [
        // A model writing class="rail" would otherwise restyle the app's sidebar.
        el('rect', { class: 'rail fill-hover', width: '4' }, []),
        el('defs', {}, [el('marker', { id: 'arrow' }, [el('path', { d: 'M0 0L4 2' }, [])])]),
        el('line', { x1: '0', y1: '0', x2: '8', y2: '8', 'marker-end': 'url(#arrow)' }, [])
      ])
    )
  )
  const rect = find(tree, 'rect')
  assert.equal(rect.properties.class, undefined)

  const marker = find(tree, 'marker')
  const line = find(tree, 'line')
  const id = marker.properties.id
  assert.match(id, /^fig-\d+$/)
  assert.equal(line.properties.markerEnd, `url(#${id})`)
})

test('style 只留绘图属性，position 与 font-family 都被剥掉', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10' }, [
        el('rect', {
          style: 'fill:currentColor; stroke:#111; position:fixed; inset:0; z-index:999; font-family:Comic Sans'
        })
      ])
    )
  )
  const style = find(tree, 'rect').properties.style
  assert.equal(style, 'fill:currentColor;stroke:#111')
  assert.ok(!style.includes('position'))
  assert.ok(!style.includes('font-family'))
})

test('style 里的远程 url() 被丢掉，同文档引用保留', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10' }, [
        el('defs', {}, [el('linearGradient', { id: 'g' }, [])]),
        el('rect', { style: 'fill:url(#g)' }, []),
        el('rect', { style: 'fill:url(https://evil.example/x.svg#g)' }, [])
      ])
    )
  )
  const rects = tree.children[0].children.filter((node) => node.tagName === 'rect')
  assert.match(rects[0].properties.style, /^fill:url\(#fig-\d+\)$/)
  assert.equal(rects[1].properties.style, undefined)
})

test('没有 viewBox 的 svg 整块丢弃，而不是硬撑开', () => {
  const tree = run(root(el('p', {}, [text('前'), el('svg', {}, [el('rect', {}, [])]), text('后')])))
  assert.equal(find(tree, 'svg'), null)
  assert.equal(tree.children[0].children.length, 2)
})

test('嵌套 svg 与外层无关，直接丢弃内层', () => {
  const tree = run(
    root(el('svg', { viewBox: '0 0 10 10' }, [el('g', {}, [el('svg', { viewBox: '0 0 4 4' }, [])])]))
  )
  const svgs = []
  const collect = (node) => {
    if (node.tagName === 'svg') svgs.push(node)
    for (const child of node.children ?? []) collect(child)
  }
  collect(tree)
  assert.equal(svgs.length, 1)
})

test('超大 svg 丢整块', () => {
  const many = Array.from({ length: 2100 }, () => el('rect', { width: '1' }, []))
  const tree = run(root(el('svg', { viewBox: '0 0 10 10' }, many)))
  assert.equal(find(tree, 'svg'), null)
  assert.ok(FIGURE_MAX_CHARS > 0)
})

test('流式期间不渲染图，但文字照常', () => {
  const tree = run(root(el('p', {}, [text('前'), el('svg', { viewBox: '0 0 10 10' }, [])])), {
    figures: false
  })
  assert.equal(find(tree, 'svg'), null)
  assert.equal(tree.children[0].children[0].value, '前')
})

test('陌生标签拆掉外壳，内容留下', () => {
  const tree = run(root(el('section', { class: 'x' }, [text('还在')])))
  assert.equal(tree.children[0].type, 'text')
  assert.equal(tree.children[0].value, '还在')
})

test('损坏输入不会抛错', () => {
  const weird = { type: 'element', tagName: undefined, children: [{ type: 'comment', value: 'x' }] }
  assert.doesNotThrow(() => sanitizeFigures()({ type: 'root', children: [weird] }))
})

test('正文里的 span / mark / strong / em 可以带 data-link，值只留 [\\w-]', () => {
  for (const tag of ['span', 'mark', 'strong', 'em']) {
    const tree = run(root(el('p', {}, [el(tag, { dataLink: 'lr' }, [text('术语')])])))
    assert.equal(find(tree, tag).properties.dataLink, 'lr', tag)
  }
  // Both spellings arrive: hast's camelCase, and the literal attribute name.
  const literal = run(root(el('p', {}, [el('span', { 'data-link': 'a b"c]-d_1' }, [text('x')])])))
  assert.equal(find(literal, 'span').properties.dataLink, 'abc-d_1')
  const empty = run(root(el('p', {}, [el('span', { dataLink: '"]' }, [text('x')])])))
  assert.equal(find(empty, 'span').properties.dataLink, undefined)
})

test('正文里的 <a> 保留 http(s)、mailto 与同文档 # 目标', () => {
  const tree = run(
    root(
      el('p', {}, [
        el('a', { href: 'https://example.com/a' }, [text('外链')]),
        el('a', { href: ' http://example.com/b ' }, [text('http')]),
        el('a', { href: 'mailto:a@b.c' }, [text('写信')])
      ]),
      el('svg', { viewBox: '0 0 10 10' }, [
        el('defs', {}, [el('marker', { id: 'arr' }, [])]),
        el('a', { href: '#arr' }, [text('图内锚点')]),
        el('a', { href: 'https://example.com/svg' }, [text('图内链接')])
      ])
    )
  )
  assert.deepEqual(
    findAll(tree, 'a').map((node) => node.properties.href),
    ['https://example.com/a', 'http://example.com/b', 'mailto:a@b.c', '#fig-1', 'https://example.com/svg']
  )
})

test('正文里的 <a> 丢掉 javascript / data / file / vbscript / 相对路径', () => {
  const bad = [
    'javascript:alert(1)',
    'data:text/html;base64,AAA',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'docs/a.md',
    '//evil.example/x',
    ''
  ]
  const tree = run(root(el('p', {}, bad.map((href) => el('a', { href }, [text('x')])))))
  // The element survives as plain text; only the address is gone.
  assert.equal(findAll(tree, 'a').length, bad.length)
  for (const node of findAll(tree, 'a')) assert.equal(node.properties.href, undefined)
})

test('链接以外的 URL 属性仍然只接受同文档目标', () => {
  const tree = run(
    root(
      el('svg', { viewBox: '0 0 10 10' }, [
        el('defs', {}, [el('marker', { id: 'arr' }, [])]),
        el('use', { href: '#arr' }, []),
        el('use', { href: 'https://evil.example/a.svg#arr' }, []),
        el('a', { xLinkHref: '#arr' }, []),
        el('a', { xLinkHref: 'https://evil.example/a.svg#arr' }, [])
      ])
    )
  )
  const [useGood, useBad] = findAll(tree, 'use')
  assert.equal(useGood.properties.href, '#fig-1')
  assert.equal(useBad.properties.href, undefined)
  const [xlinkGood, xlinkBad] = findAll(tree, 'a')
  assert.equal(xlinkGood.properties.xlinkHref, '#fig-1')
  assert.equal(xlinkBad.properties.xlinkHref, undefined)
})

test('这几个标签上的 class 只留 t1–t5、w1–w5、chip', () => {
  const tree = run(
    root(
      el('p', {}, [
        el('span', { className: ['t1', 'rail', 'w3', 'chip', 'fill-hover', 't6', 'w0'] }, [text('a')]),
        el('strong', { className: 't5 danger' }, [text('b')]),
        el('em', { className: ['rail'] }, [text('c')])
      ])
    )
  )
  assert.deepEqual(find(tree, 'span').properties.className, ['t1', 'w3', 'chip'])
  assert.deepEqual(find(tree, 'strong').properties.className, ['t5'])
  assert.equal(find(tree, 'em').properties.className, undefined)
})

test('其他标签上的 class 与 data-* 照旧被剥掉', () => {
  const tree = run(
    root(
      el('p', { className: ['t1'], dataLink: 'x' }, [text('p')]),
      el('div', { className: ['t1'], 'data-link': 'x', 'data-fig': 'y' }, [text('d')]),
      el('span', { 'data-var': 'k', 'data-plot': 'x', 'data-other': '1', onclick: 'x()' }, [text('s')])
    )
  )
  assert.deepEqual(tree.children[0].properties, {})
  assert.deepEqual(tree.children[1].properties, {})
  // On a marking tag only data-link is allowed through.
  assert.deepEqual(tree.children[2].properties, {})
})
