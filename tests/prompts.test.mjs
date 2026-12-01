import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOC_ASIDE_PROMPT,
  FIGURE_RULES,
  branchNote,
  captureNote,
  docAsideNote,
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
  // Writes wait, run or are refused depending on the permission mode, so the
  // prompt must not promise one of them: the mode is decided per request and
  // this text is in the cached prefix, where it may never change.
  assert.match(withRoot, /写入可能被拒绝/)
  assert.doesNotMatch(withRoot, /用户点允许/)
  // The figure contract survives the project section.
  assert.ok(withRoot.includes(FIGURE_RULES))
})

test('提示词不带旧产品名，也不对模型谈这个应用', () => {
  for (const prompt of [systemPromptFor({ root: '/tmp/x' }), branchNote()]) {
    assert.doesNotMatch(prompt, /边注/)
    assert.doesNotMatch(prompt, /对位|旁问/)
  }
})

test('系统提示词带讲解方法：具体先于定义、一步一段、新词先解释、公式用话读、数字说清大小', async () => {
  const { MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({})
  assert.ok(prompt.includes(MAIN_PROMPT), '系统提示词缺讲解任务层')
  // The reader's own stance: explain as to someone who knows nothing, in detail.
  assert.match(MAIN_PROMPT, /核心原则/)
  assert.match(MAIN_PROMPT, /十分愚蠢/)
  assert.match(MAIN_PROMPT, /尽可能细致/)
  assert.match(MAIN_PROMPT, /日常中的例子/)
  // The one length rule, and the one no step may be skipped.
  assert.match(MAIN_PROMPT, /不要省略任何的计算步骤/)
  assert.match(MAIN_PROMPT, /讲透为止/)
  // Methods that survived PLAIN_RULES (ways of explaining, not ways of sounding).
  assert.match(MAIN_PROMPT, /先给一个能看见、能算的具体东西/)
  assert.match(MAIN_PROMPT, /一段只走一步/)
  assert.match(MAIN_PROMPT, /私有叫法/)
  assert.match(MAIN_PROMPT, /用话把它读一遍/)
  assert.match(MAIN_PROMPT, /算大还是小/)
  assert.match(MAIN_PROMPT, /不确定的地方就说不确定/)
  // The old method block is gone, not stacked under the task layer.
  assert.equal('PLAIN_RULES' in (await import('../src/shared/prompts.ts')), false)
  assert.doesNotMatch(prompt, /一、先定主线，再动笔/)
  assert.doesNotMatch(prompt, /写完回头查一遍/)
  // Sentence-level taste belongs to the shared style layer instead.
  assert.match(STYLE_RULES, /negation-based contrastive phrasing/)
  assert.match(STYLE_RULES, /BAD:/)
  assert.match(STYLE_RULES, /GOOD:/)
  assert.match(branchNote(), /不要用同样的术语再说一遍/)
  assert.match(branchNote(), /小到能手算的例子/)
})

test('文风层在系统提示词里只出现一次，且默认整套共用一份', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  for (const input of [{}, { root: '/tmp/demo' }, { prompts: { main: '只说一句话。' } }]) {
    const prompt = systemPromptFor(input)
    assert.equal(prompt.split(STYLE_RULES).length - 1, 1, JSON.stringify(input))
  }
  // A scenario note never repeats it either: the layers are already in the system
  // prompt, and a second copy would be two contracts with one name.
  for (const text of [branchNote(), docAsideNote(), captureNote()]) {
    assert.doesNotMatch(text, /STYLE_RULES|negation-based contrastive phrasing|Be direct and informative/)
    assert.doesNotMatch(text, /核心原则|十分愚蠢/)
  }
  // Nothing of the old layers survives in the built-in slots.
  for (const [key, text] of Object.entries(DEFAULT_PROMPTS)) {
    assert.doesNotMatch(text, /先定主线|篇幅跟着主线走|3-5 sentences|3-5 句/, key)
  }
})

test('提示词里没有与讲透冲突的长度上限', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES, systemPromptFor } = await import(
    '../src/shared/prompts.ts'
  )
  const texts = [
    systemPromptFor({}),
    systemPromptFor({ root: '/tmp/demo' }),
    STYLE_RULES,
    ...Object.values(DEFAULT_PROMPTS),
    branchNote(),
    docAsideNote(),
    captureNote()
  ]
  for (const text of texts) {
    assert.doesNotMatch(text, /3-5 sentences/i)
    assert.doesNotMatch(text, /3-5 句|三到五句|三至五句/)
    assert.doesNotMatch(text, /sentences max/i)
    // Every remaining length phrase is scoped to a question type or to the
    // explanation itself, never a cap on a conceptual answer.
    assert.doesNotMatch(text, /Cover the essence, not every subtopic/)
  }
  // The two rules that used to fight the core principle now say the same thing.
  assert.match(STYLE_RULES, /a simple question gets a short answer/i)
  assert.match(STYLE_RULES, /as long as the explaining takes/i)
  assert.match(STYLE_RULES, /Match depth to complexity/)
})

test('图示不限张数，能交互就做成交互的，并给出 widget 的写法', () => {
  assert.doesNotMatch(FIGURE_RULES, /不超过三张|拿不准就不画/)
  assert.match(FIGURE_RULES, /能交互就做成交互的/)
  assert.match(FIGURE_RULES, /```widget\n[\s\S]*?<script>[\s\S]*?```/)
})

test('分支不要求比主回答短，长度只在任务层规定一次', async () => {
  const { MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  assert.doesNotMatch(branchNote(), /比主回答短/)
  // The old "篇幅跟着主线走" is gone: the main layer says "讲透为止" instead.
  assert.doesNotMatch(systemPromptFor({}), /篇幅跟着主线走/)
  assert.match(MAIN_PROMPT, /讲透为止/)
  // The style layer states no explanation length of its own; that rule is the
  // task layer's, and two answers to it is what the reader was getting.
  assert.doesNotMatch(STYLE_RULES, /讲透为止|不省步骤|不要省略任何的计算步骤/)
})

test('系统提示词只由根目录和读者改写决定，没有正文入口', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  // Pinned against the assembled prompt: every thread of a conversation sends
  // these same bytes, so a file can never change them.
  const expected = [
    DEFAULT_PROMPTS.main,
    DEFAULT_PROMPTS.style,
    DEFAULT_PROMPTS.figure
  ].join('\n\n')
  assert.equal(systemPromptFor({}), expected)
  // The reader's overrides are the only other input, and they are stable too.
  const written = systemPromptFor({ prompts: { main: '只说一句话。' } })
  assert.equal(written, systemPromptFor({ prompts: { main: '只说一句话。' } }))
  assert.ok(written.startsWith('只说一句话。\n\n'), '任务层在最前')
  // The project section sits between the shared layers and the figure contract;
  // a thread with no root never gets it.
  const rooted = systemPromptFor({ root: '/tmp/demo' })
  assert.ok(
    rooted.startsWith(`${DEFAULT_PROMPTS.main}\n\n${DEFAULT_PROMPTS.style}\n\n`)
  )
  assert.ok(rooted.endsWith(`\n\n${DEFAULT_PROMPTS.figure}`))
  assert.match(rooted, /\/tmp\/demo/)
  assert.doesNotMatch(systemPromptFor({}), /项目文件夹/)
})

test('拼装顺序：任务、文风、项目、图示', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({ root: '/tmp/demo' })
  const at = [
    DEFAULT_PROMPTS.main,
    DEFAULT_PROMPTS.style,
    '/tmp/demo',
    DEFAULT_PROMPTS.figure
  ].map((part) => prompt.indexOf(part))
  assert.ok(at.every((index) => index >= 0), '四段都在')
  assert.deepEqual([...at].sort((a, b) => a - b), at, '顺序是 任务 → 文风 → 项目 → 图示')
})

test('正文旁注不进默认槽位，也不是第二个系统提示词', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  assert.equal(docAsideNote(), DOC_ASIDE_PROMPT)
  // The settings page offers exactly these four slots; the document note is
  // written into the code until a fifth slot is a deliberate decision.
  assert.deepEqual(Object.keys(DEFAULT_PROMPTS).sort(), ['branch', 'figure', 'main', 'style'])
  assert.ok(!Object.values(DEFAULT_PROMPTS).includes(DOC_ASIDE_PROMPT))
  assert.ok(!systemPromptFor({}).includes(DOC_ASIDE_PROMPT))

  // The same shape as the branch note: one parenthesised aside, not a voice.
  assert.ok(DOC_ASIDE_PROMPT.startsWith('（'))
  assert.match(DOC_ASIDE_PROMPT.split('\n')[0], /）$/)
  // The file text travels with the first question, never in the prompt above.
  assert.equal(
    DOC_ASIDE_PROMPT.split('\n')[0],
    '（这是一条文件旁问：读者在文件里划出了这一段来问你。）'
  )
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /上面给出的正文/)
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
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const custom = systemPromptFor({
    prompts: { main: '只说一句话。', figure: '不画图。' }
  })

  assert.match(custom, /只说一句话。/)
  assert.doesNotMatch(custom, /卡在哪/)
  // Rewriting the task layer leaves the shared style layer in place: one block
  // replaced, not the whole voice.
  assert.ok(custom.includes(DEFAULT_PROMPTS.style))
  // The role belongs to the main slot: rewriting it rewrites who speaks.
  assert.ok(!custom.includes(ROLE_OPENING))
  assert.doesNotMatch(custom, /图示是讲解的一部分/)
  assert.match(DEFAULT_PROMPTS.figure, /图示是讲解的一部分/)

  // The branch slot replaces the note a branch's first question opens with.
  assert.equal(branchNote({ branch: '只说一句话。' }), '只说一句话。')
  assert.equal(branchNote(), DEFAULT_PROMPTS.branch)
  assert.equal(systemPromptFor({ prompts: { branch: '只说一句话。' } }), systemPromptFor({}))
})

test('style 槽位可以单独覆盖，只换文风一层', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({ prompts: { style: '只说要点。' } })
  // The task layer is still the built-in one; only the style block changed.
  assert.ok(prompt.includes(DEFAULT_PROMPTS.main))
  assert.ok(!prompt.includes(DEFAULT_PROMPTS.style))
  assert.match(prompt, /只说要点。/)
  // And the branch note is untouched by a style override.
  assert.equal(branchNote({ style: '只说要点。' }), DEFAULT_PROMPTS.branch)
  // An empty style override falls back like every other slot.
  assert.equal(systemPromptFor({ prompts: { style: '   ' } }), systemPromptFor({}))
})

test('空白覆盖等于内置：删光文本框不会删掉规矩', async () => {
  const { DEFAULT_PROMPTS } = await import('../src/shared/prompts.ts')
  const blank = systemPromptFor({ prompts: { main: '   ', figure: '' } })
  assert.ok(blank.includes(DEFAULT_PROMPTS.main.trim()))
  assert.ok(blank.includes(DEFAULT_PROMPTS.figure))
  assert.equal(branchNote({ branch: '   ' }), DEFAULT_PROMPTS.branch)
})

test('「有新的内置版本」：刚写的覆盖不提示，旧设置提示，内置换了版本也提示', async () => {
  const { DEFAULT_PROMPTS, builtinStamp, hasNewerBuiltin, settledOverrides } = await import(
    '../src/shared/prompts.ts'
  )
  const mine = { main: '我自己的讲法。' }

  // 1. Written now: the save stamped today's built-in, so nothing is pending.
  const saved = settledOverrides(mine, {}, undefined)
  assert.deepEqual(saved.prompt, mine)
  assert.equal(saved.promptBasis.main, builtinStamp(DEFAULT_PROMPTS.main))
  assert.equal(hasNewerBuiltin('main', saved.prompt, saved.promptBasis), false)

  // 2. Old profile: an override with no basis at all. The built-ins were
  //    rewritten in the release that added the field, so it asks — and the
  //    override is still what gets sent until the reader decides.
  assert.equal(hasNewerBuiltin('main', mine, undefined), true)
  assert.equal(hasNewerBuiltin('main', mine, {}), true)
  assert.equal(systemPromptFor({ prompts: mine }).startsWith('我自己的讲法。'), true)

  // 3. The built-in moved on after the save: the recorded stamp no longer
  //    matches today's text, so the slot asks again.
  const stale = { every: '0'.repeat(8) }
  assert.equal(hasNewerBuiltin('main', saved.prompt, { main: stale.every }), true)
  assert.equal(hasNewerBuiltin('main', mine, { main: builtinStamp('上一版') }), true)

  // 4. No override, nothing to migrate: never asks.
  assert.equal(hasNewerBuiltin('main', {}, {}), false)
  assert.equal(hasNewerBuiltin('main', { main: '   ' }, undefined), false)
  assert.equal(hasNewerBuiltin('main', undefined, undefined), false)

  // 5. Per slot: a stamp on one slot says nothing about the others.
  assert.equal(hasNewerBuiltin('style', saved.prompt, saved.promptBasis), false)
  assert.equal(hasNewerBuiltin('style', { style: '只说要紧的。' }, saved.promptBasis), true)
})

test('保存即结清：编辑过的槽位记下当时的版本，清空的槽位不留覆盖', async () => {
  const { DEFAULT_PROMPTS, builtinStamp, hasNewerBuiltin, settledOverrides } = await import(
    '../src/shared/prompts.ts'
  )
  const before = { main: '旧的讲法。', figure: '不画图。' }
  const basis = { main: builtinStamp('更早的内置'), figure: builtinStamp(DEFAULT_PROMPTS.figure) }
  assert.equal(hasNewerBuiltin('main', before, basis), true)

  // The reader edits the main slot; the save re-stamps it and the tag goes away.
  const edited = settledOverrides({ ...before, main: '新的讲法。' }, before, basis)
  assert.equal(hasNewerBuiltin('main', edited.prompt, edited.promptBasis), false)
  // The untouched slot keeps its own stamp, which still matches its built-in.
  assert.equal(hasNewerBuiltin('figure', edited.prompt, edited.promptBasis), false)
  assert.equal(edited.promptBasis.figure, builtinStamp(DEFAULT_PROMPTS.figure))

  // Restoring a slot drops the override and its stamp together.
  const restored = settledOverrides({ main: '新的讲法。' }, {}, undefined)
  assert.deepEqual(restored.prompt, { main: '新的讲法。' })
  assert.deepEqual(Object.keys(restored.promptBasis), ['main'])

  // A blank or whitespace-only slot is not an override.
  const blank = settledOverrides({ main: '  ', style: '' }, {}, undefined)
  assert.deepEqual(blank, { prompt: {}, promptBasis: {} })

  // The stamp is stable for the same text and differs for different text.
  assert.equal(builtinStamp('abc'), builtinStamp('abc'))
  assert.notEqual(builtinStamp('abc'), builtinStamp('abd'))
  assert.equal(builtinStamp('abc').length, 8)
})

test('分支与旁问不重复核心原则和文风：这两层已经在系统提示里', async () => {
  const { DEFAULT_PROMPTS, MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  // The system prompt already carries both layers for every thread, so a note
  // that repeats them would be a second contract (and a second cache-prefix
  // change) for no gain.
  assert.ok(MAIN_PROMPT.includes('核心原则'))
  for (const note of [branchNote(), docAsideNote(), captureNote()]) {
    assert.doesNotMatch(note, /核心原则|十分愚蠢/)
    assert.ok(!note.includes(STYLE_RULES))
    assert.doesNotMatch(note, /negation-based contrastive phrasing|Be direct and informative/)
    assert.doesNotMatch(note, /3-5|三到五句/)
  }
  // Branch keeps only what is branch-specific: the stuck point, a different way
  // in, scope, and the narrow column.
  const branch = DEFAULT_PROMPTS.branch
  assert.match(branch, /这一句没看懂|卡住他/)
  assert.match(branch, /不要用同样的术语再说一遍/)
  assert.match(branch, /范围收在这一句上/)
  assert.match(branch, /viewBox 宽不超过 360/)
  // The main note never appears in a branch note.
  assert.ok(!branch.includes('你是坐在读者身边的一位导师'))
})

test('编辑一行不结清别行：没动过的槽位保留它自己的版本记录', async () => {
  const { DEFAULT_PROMPTS, builtinStamp, hasNewerBuiltin, settledOverrides } = await import(
    '../src/shared/prompts.ts'
  )
  // An old profile: two overrides, no basis at all. Both rows ask.
  const before = { main: '我自己的讲法。', style: '只说要点。' }
  assert.equal(hasNewerBuiltin('main', before, undefined), true)
  assert.equal(hasNewerBuiltin('style', before, undefined), true)

  // The reader edits 文风 only. 主对话 must still ask afterwards: a save that
  // re-stamped every row would quietly settle a slot nobody looked at.
  const after = settledOverrides({ ...before, style: '只说要点。再短。' }, before, undefined)
  assert.equal(hasNewerBuiltin('style', after.prompt, after.promptBasis), false)
  assert.equal(hasNewerBuiltin('main', after.prompt, after.promptBasis), true)
  assert.equal(after.promptBasis.main, undefined)
  assert.equal(after.promptBasis.style, builtinStamp(DEFAULT_PROMPTS.style))

  // A stamp that was already there is carried over verbatim, not refreshed.
  const basis = { main: builtinStamp('更早的内置') }
  const kept = settledOverrides(before, before, basis)
  assert.equal(kept.promptBasis.main, basis.main)
  assert.equal(hasNewerBuiltin('main', kept.prompt, kept.promptBasis), true)
})
