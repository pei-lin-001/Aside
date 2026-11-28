import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOC_ASIDE_PROMPT,
  FIGURE_RULES,
  branchNote,
  docAsideNote,
  documentSectionText,
  systemPromptFor
} from '../src/shared/prompts.ts'

test('主对话与分支拿到同一份系统提示词，分支的说明另放', () => {
  const prompts = { main: '正文怎么讲。', branch: '这是分支的说明。', figure: '图示怎么画。' }
  const plain = systemPromptFor({ prompts })
  const withRoot = systemPromptFor({ prompts, root: '/tmp/demo' })

  for (const prompt of [plain, withRoot]) {
    // The branch slot is not part of it: a branch must send the same bytes as
    // the main column, or the history it inherits is never a cache hit.
    assert.doesNotMatch(prompt, /这是分支的说明/)
    assert.match(prompt, /正文怎么讲。/)
    assert.match(prompt, /图示怎么画。/)
  }
  assert.match(withRoot, /\/tmp\/demo/)
  assert.equal(systemPromptFor({ prompts, root: '/tmp/demo' }), withRoot)
  assert.ok(!plain.includes(branchNote(prompts)), '分支的说明不进系统提示词')

  // The role opens the one system prompt; the main column never mentions branches.
  const builtin = systemPromptFor({})
  assert.ok(builtin.startsWith('你是坐在读者身边的一位导师。'))
  assert.match(builtin, /卡在哪/)
  assert.doesNotMatch(builtin, /主回答/)
})

test('分支的说明是一段随首问发出的旁注，不是第二个系统提示词', () => {
  const note = branchNote()
  assert.match(note, /已经读过主回答/)
  assert.match(note, /上下文里/)
  // The branch voice exists to stop the model re-explaining what it just read.
  assert.match(note, /不要重新介绍话题/)
  assert.match(note, /不要复述/)
  assert.match(note, /不要用同样的术语再说一遍/)
  // The role already sits in the system prompt; repeating it here would read as
  // a second speaker.
  assert.ok(!note.includes('你是坐在读者身边的一位导师。'))
  // Written as an aside, because it is placed before the reader's question.
  assert.ok(note.startsWith('（'))
  assert.match(note.split('\n')[0], /）$/)
})

test('系统提示词带同一份图形契约', () => {
  const prompt = systemPromptFor({})
  assert.ok(prompt.includes(FIGURE_RULES), '系统提示词缺图示契约')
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
  assert.ok(FIGURE_RULES.length < 6000, `契约太长：${FIGURE_RULES.length}`)
})

test('项目只在给了根目录时出现', () => {
  const plain = systemPromptFor({})
  assert.doesNotMatch(plain, /项目文件夹/)

  const withRoot = systemPromptFor({ root: '/tmp/demo' })
  assert.match(withRoot, /\/tmp\/demo/)
  assert.match(withRoot, /写入要用户点允许/)
  // The figure contract survives the project section.
  assert.ok(withRoot.includes(FIGURE_RULES))
})

test('提示词不带旧产品名，也不对模型谈这个应用', () => {
  for (const prompt of [systemPromptFor({ root: '/tmp/x' }), branchNote()]) {
    assert.doesNotMatch(prompt, /边注/)
    assert.doesNotMatch(prompt, /对位|旁问/)
  }
})

test('系统提示词带「怎么讲」：主线、从具体讲起、新词先解释、句子好读', async () => {
  const { PLAIN_RULES } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({})
  assert.ok(prompt.includes(PLAIN_RULES), '系统提示词缺讲解规则')
  // One line through the answer: breadth is what left readers lost.
  assert.match(PLAIN_RULES, /先定主线/)
  assert.match(PLAIN_RULES, /宁可讲少，讲透/)
  // A broad question gets a map, with the how left for follow-ups.
  assert.match(PLAIN_RULES, /一张地图/)
  // Concrete first, then the general case, then formulas.
  assert.match(PLAIN_RULES, /先给一个能看见、能算的具体东西/)
  assert.match(PLAIN_RULES, /"所以"/)
  assert.match(PLAIN_RULES, /私有叫法/)
  // The aphoristic register that made answers tiring.
  assert.match(PLAIN_RULES, /翻转句式/)
  assert.match(PLAIN_RULES, /诚实地说/)
  assert.match(PLAIN_RULES, /讲完就停/)
  assert.match(PLAIN_RULES, /写完回头查一遍/)
  assert.match(branchNote(), /不要用同样的术语再说一遍/)
  assert.match(branchNote(), /小到能手算的例子/)
})

test('图示不限张数，能交互就做成交互的，并给出 widget 的写法', () => {
  assert.doesNotMatch(FIGURE_RULES, /不超过三张|拿不准就不画/)
  assert.match(FIGURE_RULES, /能交互就做成交互的/)
  assert.match(FIGURE_RULES, /```widget\n[\s\S]*?<script>[\s\S]*?```/)
})

test('篇幅跟着主线走；分支不要求比主回答短', () => {
  assert.doesNotMatch(branchNote(), /比主回答短/)
  assert.match(systemPromptFor({}), /篇幅跟着主线走/)
})

test('正文段有三种写法，位置在讲解规则之后、项目沙箱之前', async () => {
  const { DEFAULT_PROMPTS, PLAIN_RULES } = await import('../src/shared/prompts.ts')
  const whole = { title: '优化笔记', text: '# 梯度下降\n\n往低处走。', mode: 'whole' }
  const outline = { title: '优化笔记', text: 'L120 # 梯度下降', mode: 'outline' }
  const title = { title: '优化笔记', text: '', mode: 'title' }

  assert.equal(
    documentSectionText(whole),
    '（以下是读者正在读的正文：优化笔记）\n# 梯度下降\n\n往低处走。'
  )
  assert.equal(
    documentSectionText(outline),
    '（以下是读者正在读的正文：优化笔记）\nL120 # 梯度下降\n\n（正文太长，这里只有提纲；与问题相关的那一段会随问题附上。）'
  )
  // One merged line with no body: only the quote will arrive with the question.
  assert.equal(
    documentSectionText(title),
    '（读者正在读的正文：优化笔记。这个模型的窗口放不下全文，只有引文会随问题附上。）'
  )
  assert.equal(documentSectionText(title).split('\n').length, 1)

  // Material first, then where to work in it, then the figure contract.
  for (const document of [whole, outline, title]) {
    const prompt = systemPromptFor({ document, root: '/tmp/demo' })
    const at = prompt.indexOf(documentSectionText(document))
    assert.ok(at > prompt.indexOf(PLAIN_RULES), '正文段应在讲解规则之后')
    assert.ok(at < prompt.indexOf('/tmp/demo'), '正文段应在项目沙箱之前')
    assert.ok(at < prompt.indexOf(DEFAULT_PROMPTS.figure), '图示契约留在末尾')
  }
})

test('没有正文时系统提示词逐字节不变', async () => {
  const { DEFAULT_PROMPTS, PLAIN_RULES } = await import('../src/shared/prompts.ts')
  // Pinned against the pre-document concatenation: a caller that predates the
  // document section must send exactly the bytes providers have cached.
  const expected = [DEFAULT_PROMPTS.main, PLAIN_RULES, DEFAULT_PROMPTS.figure].join('\n\n')
  assert.equal(systemPromptFor({}), expected)
  assert.equal(systemPromptFor({ document: undefined }), expected)

  const rooted = systemPromptFor({ root: '/tmp/demo' })
  assert.ok(rooted.startsWith(`${DEFAULT_PROMPTS.main}\n\n${PLAIN_RULES}\n\n`))
  assert.ok(rooted.endsWith(`\n\n${DEFAULT_PROMPTS.figure}`))
  assert.equal(rooted, systemPromptFor({ root: '/tmp/demo', document: undefined }))
})

test('正文旁注不进默认槽位，也不是第二个系统提示词', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  assert.equal(docAsideNote(), DOC_ASIDE_PROMPT)
  // The settings page offers exactly these three slots; the document note is
  // written into the code until a fourth slot is a deliberate decision.
  assert.deepEqual(Object.keys(DEFAULT_PROMPTS).sort(), ['branch', 'figure', 'main'])
  assert.ok(!Object.values(DEFAULT_PROMPTS).includes(DOC_ASIDE_PROMPT))
  assert.ok(!systemPromptFor({}).includes(DOC_ASIDE_PROMPT))

  // The same shape as the branch note: one parenthesised aside, not a voice.
  assert.ok(DOC_ASIDE_PROMPT.startsWith('（'))
  assert.match(DOC_ASIDE_PROMPT.split('\n')[0], /）$/)
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /你是坐在读者身边的一位导师/)
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /主回答/)
  // The four habits it keeps from the branch note.
  assert.match(DOC_ASIDE_PROMPT, /划出/)
  assert.match(DOC_ASIDE_PROMPT, /卡住/)
  assert.match(DOC_ASIDE_PROMPT, /从最具体的东西讲起/)
  assert.match(DOC_ASIDE_PROMPT, /这一段/)
  assert.match(DOC_ASIDE_PROMPT, /讲清了就停/)
})

test('独立公式要求 $$ 各自单独成行', () => {
  assert.match(FIGURE_RULES, /\$\$ 各自单独占一行/)
})

const ROLE_OPENING = '你是坐在读者身边的一位导师。'

test('读者改写的一段替换内置的一段，其余照旧', async () => {
  const { DEFAULT_PROMPTS, PLAIN_RULES } = await import('../src/shared/prompts.ts')
  const custom = systemPromptFor({
    prompts: { main: '只说一句话。', figure: '不画图。' }
  })

  assert.match(custom, /只说一句话。/)
  assert.doesNotMatch(custom, /卡在哪/)
  // The shared contract is not the personality: it stays.
  assert.ok(custom.includes(PLAIN_RULES))
  // The role belongs to the main slot: rewriting it rewrites who speaks.
  assert.ok(!custom.includes(ROLE_OPENING))
  assert.doesNotMatch(custom, /图示是讲解的一部分/)
  assert.match(DEFAULT_PROMPTS.figure, /图示是讲解的一部分/)

  // The branch slot replaces the note a branch's first question opens with.
  assert.equal(branchNote({ branch: '只说一句话。' }), '只说一句话。')
  assert.equal(branchNote(), DEFAULT_PROMPTS.branch)
  assert.equal(systemPromptFor({ prompts: { branch: '只说一句话。' } }), systemPromptFor({}))
})

test('空白覆盖等于内置：删光文本框不会删掉规矩', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const blank = systemPromptFor({ prompts: { main: '   ', figure: '' } })
  assert.ok(blank.includes(DEFAULT_PROMPTS.main.trim()))
  assert.ok(blank.includes(DEFAULT_PROMPTS.figure))
  assert.equal(branchNote({ branch: '   ' }), DEFAULT_PROMPTS.branch)
})
