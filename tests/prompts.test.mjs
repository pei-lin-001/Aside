import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOC_ASIDE_PROMPT,
  FIGURE_RULES,
  PROJECT_SECTION,
  TITLE_PROMPT,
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

  // The task layer opens the one system prompt; the main column never mentions branches
  // to itself, it only tells the model where to read them.
  const builtin = systemPromptFor({})
  assert.ok(builtin.startsWith('你在给一位读者讲解。'))
  assert.match(builtin, /读完能把它讲给别人听/)
  assert.doesNotMatch(builtin, /主回答/)
})

test('分支的说明是一段随首问发出的旁注，不是第二个系统提示词', () => {
  const note = branchNote()
  assert.match(note, /读者读过上面的回答/)
  assert.match(note, /选中的那句在问题里/)
  // The branch voice exists to stop the model re-explaining what it just read.
  assert.match(note, /不重讲上面的回答/)
  assert.match(note, /不展开新话题/)
  assert.match(note, /不复用原句的术语/)
  // The role already sits in the system prompt; repeating it here would read as
  // a second speaker.
  assert.ok(!note.includes('你在给一位读者讲解。'))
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
  assert.doesNotMatch(plain, /项目文件夹|你在项目文件夹里工作/)

  const withRoot = systemPromptFor({ root: '/tmp/demo' })
  assert.match(withRoot, /\/tmp\/demo/)
  assert.doesNotMatch(withRoot, /<root>/)
  // Writes wait, run or are refused depending on the permission mode, so the
  // prompt must not promise one of them: the mode is decided per request and
  // this text is in the cached prefix, where it may never change.
  assert.match(withRoot, /写入可能被拒绝/)
  assert.doesNotMatch(withRoot, /用户点允许/)
  // The figure contract survives the project section.
  assert.ok(withRoot.includes(FIGURE_RULES))
})

test('项目段只讲文件工具：没有 shell，也不提 git 子命令', () => {
  // The model's tools are read, ls, grep, find, write and edit. Anything phrased
  // as a command it could run would be a capability it does not have.
  assert.doesNotMatch(PROJECT_SECTION, /git commit|git push|git checkout|git reset|git stash/)
  assert.doesNotMatch(PROJECT_SECTION, /需要联网的命令/)
  assert.match(PROJECT_SECTION, /`ls`/)
  assert.match(PROJECT_SECTION, /`find`/)
  assert.match(PROJECT_SECTION, /`grep`/)
  assert.match(PROJECT_SECTION, /`read`/)
  assert.match(PROJECT_SECTION, /`write`/)
  assert.match(PROJECT_SECTION, /`edit`/)
  // The one part of git that stays: the reader's own working tree.
  assert.match(PROJECT_SECTION, /`\.git` 里的任何东西都不动/)
})

test('提示词不带旧产品名，也不对模型谈这个应用', () => {
  for (const prompt of [systemPromptFor({ root: '/tmp/x' }), branchNote()]) {
    assert.doesNotMatch(prompt, /边注/)
    assert.doesNotMatch(prompt, /对位|旁问/)
  }
})

test('系统提示词带讲解任务层：具体先于定义、一步一段、新词先解释、公式用话读', async () => {
  const { MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({})
  assert.ok(prompt.includes(MAIN_PROMPT), '系统提示词缺讲解任务层')
  // The task opens with who the reader is and what he must be able to do after.
  assert.match(MAIN_PROMPT, /聪明、肯花时间/)
  assert.match(MAIN_PROMPT, /讲给别人听/)
  // The one length rule, and the one no step may be skipped.
  assert.match(MAIN_PROMPT, /不省步骤/)
  assert.match(MAIN_PROMPT, /讲清楚就停/)
  // Methods: concrete before definition, one step per paragraph, new words first.
  assert.match(MAIN_PROMPT, /先给一个看得见、能算的具体东西/)
  assert.match(MAIN_PROMPT, /一段只走一步/)
  assert.match(MAIN_PROMPT, /私有叫法/)
  assert.match(MAIN_PROMPT, /用话读一遍/)
  assert.match(MAIN_PROMPT, /拿不准的地方直接说拿不准/)
  // The old method block is gone, not stacked under the task layer.
  assert.equal('PLAIN_RULES' in (await import('../src/shared/prompts.ts')), false)
  assert.doesNotMatch(prompt, /一、先定主线，再动笔/)
  assert.doesNotMatch(prompt, /写完回头查一遍/)
  // Sentence-level taste belongs to the shared style layer instead.
  assert.match(STYLE_RULES, /不用对照句式做铺垫/)
  assert.match(STYLE_RULES, /✗/)
  assert.match(STYLE_RULES, /✓/)
  assert.match(branchNote(), /不复用原句的术语/)
  assert.match(branchNote(), /能手算或能想象的例子/)
})

test('文风层在系统提示词里只出现一次，且纯内置、不可覆盖', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  for (const input of [{}, { root: '/tmp/demo' }, { prompts: { main: '只说一句话。' } }]) {
    const prompt = systemPromptFor(input)
    assert.equal(prompt.split(STYLE_RULES).length - 1, 1, JSON.stringify(input))
  }
  // A stored override from an earlier release is ignored, not appended: the
  // style layer is one built-in now, and it is not a slot in DEFAULT_PROMPTS.
  assert.equal('style' in DEFAULT_PROMPTS, false)
  const legacy = systemPromptFor({ prompts: { style: '只说要点。' } })
  assert.equal(legacy, systemPromptFor({}))
  assert.doesNotMatch(legacy, /只说要点。/)
  // A scenario note never repeats it either: the layers are already in the system
  // prompt, and a second copy would be two contracts with one name.
  for (const text of [branchNote(), docAsideNote(), captureNote()]) {
    assert.doesNotMatch(text, /STYLE_RULES|不用对照句式|写法\n/)
    assert.doesNotMatch(text, /讲给别人听|聪明、肯花时间/)
  }
  // Nothing of the old layers survives in the built-in slots.
  for (const [key, text] of Object.entries(DEFAULT_PROMPTS)) {
    assert.doesNotMatch(text, /先定主线|篇幅跟着主线走|3-5 sentences|3-5 句/, key)
  }
})

test('提示词里没有与讲透冲突的长度上限', async () => {
  const { DEFAULT_PROMPTS, MAIN_PROMPT, STYLE_RULES, systemPromptFor } = await import(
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
  // Length is stated once, in the task layer, and it follows the question.
  assert.match(MAIN_PROMPT, /长度跟着问题走/)
  assert.match(MAIN_PROMPT, /一两段说完/)
  assert.doesNotMatch(STYLE_RULES, /一两段|讲清楚就停|不省步骤/)
})

test('图示不限张数，脚本一律写成 widget', () => {
  assert.doesNotMatch(FIGURE_RULES, /不超过三张|拿不准就不画/)
  assert.match(FIGURE_RULES, /张数由内容决定/)
  assert.match(FIGURE_RULES, /```widget\n[\s\S]*?<script>[\s\S]*?```/)
})

test('分支不要求比主回答短，长度只在任务层规定一次', async () => {
  const { MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  assert.doesNotMatch(branchNote(), /比主回答短/)
  // The old "篇幅跟着主线走" is gone: the main layer says the length follows
  // the question instead.
  assert.doesNotMatch(systemPromptFor({}), /篇幅跟着主线走/)
  assert.match(MAIN_PROMPT, /长度跟着问题走/)
  // The style layer states no explanation length of its own; that rule is the
  // task layer's, and two answers to it is what the reader was getting.
  assert.doesNotMatch(STYLE_RULES, /长度跟着问题走|一两段|讲清楚就停/)
})

test('系统提示词只由根目录和读者改写决定，没有正文入口', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  // Pinned against the assembled prompt: every thread of a conversation sends
  // these same bytes, so a file can never change them.
  assert.equal(
    systemPromptFor({}),
    [DEFAULT_PROMPTS.main, STYLE_RULES, DEFAULT_PROMPTS.figure].join('\n\n')
  )
  // The reader's overrides are the only other input, and they are stable too.
  const written = systemPromptFor({ prompts: { main: '只说一句话。' } })
  assert.equal(written, systemPromptFor({ prompts: { main: '只说一句话。' } }))
  assert.ok(written.startsWith('只说一句话。\n\n'), '任务层在最前')
  // The project section sits between the shared layers and the figure contract;
  // a thread with no root never gets it.
  const rooted = systemPromptFor({ root: '/tmp/demo' })
  assert.ok(rooted.startsWith(`${DEFAULT_PROMPTS.main}\n\n${STYLE_RULES}\n\n`))
  assert.ok(rooted.endsWith(`\n\n${DEFAULT_PROMPTS.figure}`))
  assert.match(rooted, /\/tmp\/demo/)
  assert.doesNotMatch(systemPromptFor({}), /项目文件夹/)
})

test('拼装顺序：任务、文风、项目、图示', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({ root: '/tmp/demo' })
  const at = [DEFAULT_PROMPTS.main, STYLE_RULES, '/tmp/demo', DEFAULT_PROMPTS.figure].map((part) =>
    prompt.indexOf(part)
  )
  assert.ok(at.every((index) => index >= 0), '四段都在')
  assert.deepEqual([...at].sort((a, b) => a - b), at, '顺序是 任务 → 文风 → 项目 → 图示')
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
  // The file text travels with the first question, never in the prompt above.
  assert.equal(
    DOC_ASIDE_PROMPT.split('\n')[0],
    '（这是一条文件旁问：读者在文件里划出了这一段来问你。）'
  )
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /上面给出的正文/)
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /你在给一位读者讲解/)
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /主回答/)
  // The habits it keeps from the branch note.
  assert.match(DOC_ASIDE_PROMPT, /划出/)
  assert.match(DOC_ASIDE_PROMPT, /卡住/)
  assert.match(DOC_ASIDE_PROMPT, /从最具体的东西讲起/)
  assert.match(DOC_ASIDE_PROMPT, /这一段/)
  assert.match(DOC_ASIDE_PROMPT, /讲清了就停/)
  // The first rule is extraction, and it says extraction plainly.
  assert.match(DOC_ASIDE_PROMPT.split('\n')[1], /^- 第一步是摘：/)
  assert.doesNotMatch(DOC_ASIDE_PROMPT, /不是讲/)
})

test('标题指令是一个名词短语、八个字起，只输出标题', () => {
  assert.match(TITLE_PROMPT, /8 到 12 个字的名词短语/)
  assert.match(TITLE_PROMPT, /只输出标题本身/)
  assert.doesNotMatch(TITLE_PROMPT, /不超过 12 个字/)
})

test('独立公式要求 $$ 各自单独成行', () => {
  assert.match(FIGURE_RULES, /\$\$ 各自单独占一行/)
})

const TASK_OPENING = '你在给一位读者讲解。'

test('读者改写的一段替换内置的一段，其余照旧', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  const custom = systemPromptFor({
    prompts: { main: '只说一句话。', figure: '不画图。' }
  })

  assert.match(custom, /只说一句话。/)
  assert.doesNotMatch(custom, /聪明、肯花时间/)
  // Rewriting the task layer leaves the shared style layer in place: one block
  // replaced, not the whole voice.
  assert.ok(custom.includes(STYLE_RULES))
  // The task layer belongs to the main slot: rewriting it rewrites how the model
  // opens, and nothing of the built-in task survives.
  assert.ok(!custom.includes(TASK_OPENING))
  assert.doesNotMatch(custom, /图示是讲解的一部分/)
  assert.match(DEFAULT_PROMPTS.figure, /图示是讲解的一部分/)

  // The branch slot replaces the note a branch's first question opens with.
  assert.equal(branchNote({ branch: '只说一句话。' }), '只说一句话。')
  assert.equal(branchNote(), DEFAULT_PROMPTS.branch)
  assert.equal(systemPromptFor({ prompts: { branch: '只说一句话。' } }), systemPromptFor({}))
})

test('文风不是槽位：覆盖值读不到，也不改变系统提示词', async () => {
  const { DEFAULT_PROMPTS, STYLE_RULES } = await import('../src/shared/prompts.ts')
  const prompt = systemPromptFor({ prompts: { style: '只说要点。' } })
  // The task layer is still the built-in one, and the style block is untouched.
  assert.ok(prompt.includes(DEFAULT_PROMPTS.main))
  assert.ok(prompt.includes(STYLE_RULES))
  assert.doesNotMatch(prompt, /只说要点。/)
  // The branch note is untouched by a style override too.
  assert.equal(branchNote({ style: '只说要点。' }), DEFAULT_PROMPTS.branch)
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
  assert.equal(hasNewerBuiltin('branch', saved.prompt, saved.promptBasis), false)
  assert.equal(hasNewerBuiltin('branch', { branch: '只说要紧的。' }, saved.promptBasis), true)
  assert.equal(hasNewerBuiltin('figure', saved.prompt, saved.promptBasis), false)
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
  const blank = settledOverrides({ main: '  ', branch: '' }, {}, undefined)
  assert.deepEqual(blank, { prompt: {}, promptBasis: {} })

  // The stamp is stable for the same text and differs for different text.
  assert.equal(builtinStamp('abc'), builtinStamp('abc'))
  assert.notEqual(builtinStamp('abc'), builtinStamp('abd'))
  assert.equal(builtinStamp('abc').length, 8)
})

test('存下的文风覆盖值被丢掉：不显示、不发送，下次保存不再带着走', async () => {
  const { settledOverrides } = await import('../src/shared/prompts.ts')
  // Exactly the shape of a profile from the release that had a style slot.
  const legacy = { main: '我自己的讲法。', style: '只说要点。' }
  const basis = { main: 'deadbeef', style: 'cafebabe' }
  const saved = settledOverrides(legacy, legacy, basis)
  assert.deepEqual(saved.prompt, { main: '我自己的讲法。' })
  assert.deepEqual(Object.keys(saved.promptBasis), ['main'])
  // Reading it back keeps the main override exactly as it was.
  assert.equal(saved.promptBasis.main, 'deadbeef')
})

test('分支与旁问不重复任务层和文风：这两层已经在系统提示里', async () => {
  const { DEFAULT_PROMPTS, MAIN_PROMPT, STYLE_RULES } = await import('../src/shared/prompts.ts')
  // The system prompt already carries both layers for every thread, so a note
  // that repeats them would be a second contract (and a second cache-prefix
  // change) for no gain.
  assert.ok(MAIN_PROMPT.includes('第一段直接回答'))
  for (const note of [branchNote(), docAsideNote(), captureNote()]) {
    assert.doesNotMatch(note, /讲给别人听|聪明、肯花时间/)
    assert.ok(!note.includes(STYLE_RULES))
    assert.doesNotMatch(note, /不用对照句式|一句一个意思/)
    assert.doesNotMatch(note, /3-5|三到五句/)
  }
  // Branch keeps only what is branch-specific: the stuck point, a different way
  // in, scope, and the narrow column.
  const branch = DEFAULT_PROMPTS.branch
  assert.match(branch, /卡在这句话的哪里/)
  assert.match(branch, /不复用原句的术语/)
  assert.match(branch, /只讲这一句/)
  assert.match(branch, /viewBox 宽不超过 360/)
  // The task layer never appears in a branch note.
  assert.ok(!branch.includes('你在给一位读者讲解'))
})

test('编辑一行不结清别行：没动过的槽位保留它自己的版本记录', async () => {
  const { DEFAULT_PROMPTS, builtinStamp, hasNewerBuiltin, settledOverrides } = await import(
    '../src/shared/prompts.ts'
  )
  // An old profile: two overrides, no basis at all. Both rows ask.
  const before = { main: '我自己的讲法。', figure: '不画图。' }
  assert.equal(hasNewerBuiltin('main', before, undefined), true)
  assert.equal(hasNewerBuiltin('figure', before, undefined), true)

  // The reader edits 图示 only. 主对话 must still ask afterwards: a save that
  // re-stamped every row would quietly settle a slot nobody looked at.
  const after = settledOverrides({ ...before, figure: '不画图。再画小一点。' }, before, undefined)
  assert.equal(hasNewerBuiltin('figure', after.prompt, after.promptBasis), false)
  assert.equal(hasNewerBuiltin('main', after.prompt, after.promptBasis), true)
  assert.equal(after.promptBasis.main, undefined)
  assert.equal(after.promptBasis.figure, builtinStamp(DEFAULT_PROMPTS.figure))

  // A stamp that was already there is carried over verbatim, not refreshed.
  const basis = { main: builtinStamp('更早的内置') }
  const kept = settledOverrides(before, before, basis)
  assert.equal(kept.promptBasis.main, basis.main)
  assert.equal(hasNewerBuiltin('main', kept.prompt, kept.promptBasis), true)
})
