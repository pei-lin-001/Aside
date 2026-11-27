import assert from 'node:assert/strict'
import test from 'node:test'

import { FIGURE_RULES, systemPromptFor } from '../src/shared/prompts.ts'

test('主对话与分支是两套说法，不是同一段的改写', () => {
  const main = systemPromptFor({ voice: 'main' })
  const branch = systemPromptFor({ voice: 'branch' })

  assert.notEqual(main, branch)
  assert.match(main, /先给直觉/)
  assert.match(branch, /已经读过主回答/)
  // The branch voice exists to stop the model re-explaining what it just read.
  assert.match(branch, /不要重新介绍话题/)
  assert.match(branch, /不要复述/)
  // The main voice never mentions that branches exist; the reader is in one column.
  assert.doesNotMatch(main, /主回答/)
})

test('两个声音都带同一份图形契约', () => {
  for (const voice of ['main', 'branch']) {
    const prompt = systemPromptFor({ voice })
    assert.ok(prompt.includes(FIGURE_RULES), `${voice} 缺图示契约`)
    // HTML is the default fence; widget is the script-only exception.
    assert.match(prompt, /```html/)
    assert.match(prompt, /```widget/)
    assert.match(prompt, /viewBox/)
    // The anti-seam rules: inherit by default, no chrome, no pointing at "the figure below".
    assert.match(prompt, /继承正文的/)
    assert.match(prompt, /外框/)
    assert.match(prompt, /不是插图/)
    assert.match(prompt, /如下图所示/)
    // Palette, not invented colours.
    assert.match(prompt, /--accent/)
    assert.match(prompt, /--tone-1/)
    assert.match(prompt, /position: fixed/)
  }
})

test('图形契约列出了全部可用的东西', () => {
  for (const name of ['.t1', '.w1', '.cols', '.compare', '.steps', '.flow', '.kv', '.timeline', '.note', '.chip']) {
    assert.ok(FIGURE_RULES.includes(name), `缺 ${name}`)
  }
  for (const attribute of ['data-link', 'data-var', 'data-show', 'data-plot', 'data-axes']) {
    assert.ok(FIGURE_RULES.includes(attribute), `缺 ${attribute}`)
  }
  assert.ok(FIGURE_RULES.includes('\\htmlData{link='), '公式里的联动写法')
  assert.ok(FIGURE_RULES.includes('\\htmlClass{'), '公式里的上色写法')
  // Every function the evaluator knows is something the model may use; a name
  // here that the evaluator lacks would draw nothing.
  for (const fn of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sqrt', 'abs', 'min', 'max', 'floor']) {
    assert.match(FIGURE_RULES, new RegExp(`\\b${fn}\\b`))
  }
})

test('图形契约不再提内联 svg，也不再要求 ```svg 围栏', () => {
  assert.doesNotMatch(FIGURE_RULES, /③/)
  assert.match(FIGURE_RULES, /不要再包 ```svg/)
})

test('图形契约自带三个短例子，总长受控', () => {
  const fences = FIGURE_RULES.match(/```html\n[\s\S]*?\n```/g) ?? []
  assert.equal(fences.length, 3)
  for (const fence of fences) assert.ok(fence.length < 500, '例子要短')
  assert.ok(FIGURE_RULES.length < 4000, `契约太长：${FIGURE_RULES.length}`)
})

test('项目只在给了根目录时出现', () => {
  const plain = systemPromptFor({ voice: 'main' })
  assert.doesNotMatch(plain, /项目文件夹/)

  const withRoot = systemPromptFor({ voice: 'branch', root: '/tmp/demo' })
  assert.match(withRoot, /\/tmp\/demo/)
  assert.match(withRoot, /写入要用户点允许/)
  // The figure contract survives the project section.
  assert.ok(withRoot.includes(FIGURE_RULES))
})

test('提示词不带旧产品名，也不对模型谈这个应用', () => {
  for (const voice of ['main', 'branch']) {
    const prompt = systemPromptFor({ voice, root: '/tmp/x' })
    assert.doesNotMatch(prompt, /边注/)
    assert.doesNotMatch(prompt, /对位/)
  }
})

test('两个声音都带同一份「说人话」规则，分支另有换说法的要求', async () => {
  const { PLAIN_RULES } = await import('../src/shared/prompts.ts')
  for (const voice of ['main', 'branch']) {
    const prompt = systemPromptFor({ voice })
    assert.ok(prompt.includes(PLAIN_RULES), `${voice} 缺说人话规则`)
  }
  // The failure modes it exists for: undefined jargon, no example, crammed formulas, hidden steps.
  assert.match(PLAIN_RULES, /术语第一次出现/)
  assert.match(PLAIN_RULES, /具体的例子/)
  assert.match(PLAIN_RULES, /不要把一串公式塞进同一段/)
  assert.match(PLAIN_RULES, /显然/)
  assert.match(systemPromptFor({ voice: 'branch' }), /不要用同样的术语再说一遍/)
})

test('独立公式要求 $$ 各自单独成行', () => {
  assert.match(FIGURE_RULES, /\$\$ 各自单独占一行/)
})

const MAIN_PROMPT_PLACEHOLDER = '先给直觉，再给精确表述'

test('读者改写的一段替换内置的一段，其余照旧', async () => {
  const { DEFAULT_PROMPTS, PLAIN_RULES } = await import('../src/shared/prompts.ts')
  const custom = systemPromptFor({
    voice: 'branch',
    prompts: { branch: '只说一句话。', figure: '不画图。' }
  })

  assert.match(custom, /只说一句话。/)
  assert.doesNotMatch(custom, /读者已经读过主回答/)
  // The shared contract is not the personality: it stays.
  assert.ok(custom.includes(PLAIN_RULES))
  // A slot left blank falls back to the built-in text, not to nothing.
  assert.ok(custom.includes(MAIN_PROMPT_PLACEHOLDER) === false)
  assert.doesNotMatch(custom, /图示是讲解的一部分/)
  assert.match(DEFAULT_PROMPTS.figure, /图示是讲解的一部分/)
})

test('空白覆盖等于内置：删光文本框不会删掉规矩', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const blank = systemPromptFor({ voice: 'main', prompts: { main: '   ', figure: '' } })
  assert.ok(blank.includes(DEFAULT_PROMPTS.main.trim()))
  assert.ok(blank.includes(DEFAULT_PROMPTS.figure))
})
