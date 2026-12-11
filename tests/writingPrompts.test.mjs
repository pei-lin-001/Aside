import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ABSTRACT_TITLE_PROMPT,
  CITE_PROMPT,
  DRAFT_PROMPT,
  MANUSCRIPT_ASK_PROMPT,
  PAPER_FIGURE_PROMPT,
  REVIEW_PROMPT,
  REWRITE_SUGGEST_PROMPT,
  WRITING_STYLE
} from '../src/shared/writingPrompts.ts'
import { STYLE_RULES } from '../src/shared/prompts.ts'

/**
 * The writing scenarios have no caller yet, so these are the only guard on
 * their text: the constants are the measured final versions, and a rewrite
 * would be a second experiment nobody ran.
 */

const TASKS = {
  rewrite: REWRITE_SUGGEST_PROMPT,
  ask: MANUSCRIPT_ASK_PROMPT,
  draft: DRAFT_PROMPT,
  review: REVIEW_PROMPT,
  cite: CITE_PROMPT,
  abstract: ABSTRACT_TITLE_PROMPT,
  figure: PAPER_FIGURE_PROMPT
}

test('七份任务层各是一段完整的提示词，互不重复', () => {
  for (const [name, text] of Object.entries(TASKS)) {
    assert.ok(text.trim().length > 400, `${name} 太短`)
    assert.ok(!text.includes(STYLE_RULES), `${name} 不该把文风层抄进来`)
    assert.doesNotMatch(text, /^\s*## /m, `${name} 不该带定稿文件的标题`)
    assert.doesNotMatch(text, /格式契约|来源与改编/, `${name} 不该带定稿文件的其它小节`)
  }
  // Every task opens on its own role or object; none is a copy of another.
  const openings = Object.values(TASKS).map((text) => text.split('\n')[0])
  assert.equal(new Set(openings).size, openings.length)
})

test('改写场景只交一整段：不包围栏、不重复选中标记、不带理由', () => {
  assert.match(REWRITE_SUGGEST_PROMPT, /⟦选中⟧/)
  assert.match(REWRITE_SUGGEST_PROMPT, /不要包代码围栏/)
  assert.match(REWRITE_SUGGEST_PROMPT, /不要只给改动处/)
  // The three strengths exist only in the prompt; no code passes one yet.
  for (const level of ['轻：', '中：', '重：']) assert.ok(REWRITE_SUGGEST_PROMPT.includes(level), level)
  // The manuscript's own inline syntax has to be spelled the way the context
  // builder writes it, or the fragment parser drops it to plain text.
  for (const mark of ['$…$', '`[1]`', '`[^1]`', '图 3']) {
    assert.ok(REWRITE_SUGGEST_PROMPT.includes(mark), mark)
  }
})

test('写作顾问不交改写稿，也不给评分', () => {
  assert.match(MANUSCRIPT_ASK_PROMPT, /不替他动笔/)
  assert.match(MANUSCRIPT_ASK_PROMPT, /他没说要重写/)
  assert.doesNotMatch(MANUSCRIPT_ASK_PROMPT, /给出改写后的段落/)
})

test('起草用全角占位符、不加引文编号，文末给清单', () => {
  assert.match(DRAFT_PROMPT, /【待补：/)
  assert.match(DRAFT_PROMPT, /一律不加/)
  assert.match(DRAFT_PROMPT, /清单/)
  // The placeholder is never just the three characters.
  assert.match(DRAFT_PROMPT, /不要写成 `【待补】` 三个字了事/)
})

test('审稿分三级、指位置、不给分', () => {
  for (const level of ['致命：', '可修：', '小问题：']) assert.ok(REVIEW_PROMPT.includes(level), level)
  assert.match(REVIEW_PROMPT, /不要给分/)
  // It gives directions, not finished paragraphs: rewriting is 10's job.
  assert.match(REVIEW_PROMPT, /不要替他写成品段落/)
})

test('引用推荐只在候选里选，编号写法与解析器一致', () => {
  assert.match(CITE_PROMPT, /只从候选条目里选/)
  for (const form of ['`[1]`', '`[1,3]`', '`[2-4]`', '`[1]12`']) {
    assert.ok(CITE_PROMPT.includes(form), form)
  }
})

test('摘要在字数上没有代码校验，所以它自己写着', () => {
  assert.match(ABSTRACT_TITLE_PROMPT, /250 字/)
  assert.match(ABSTRACT_TITLE_PROMPT, /【待补：/)
  // Titles come first, then the abstract.
  assert.ok(ABSTRACT_TITLE_PROMPT.indexOf('### 题目') < ABSTRACT_TITLE_PROMPT.indexOf('### 摘要'))
})

test('论文配图分 SVG 与 matplotlib 两套，围栏语言与渲染器一致', () => {
  assert.match(PAPER_FIGURE_PROMPT, /只输出一个 ```svg 围栏/)
  assert.match(PAPER_FIGURE_PROMPT, /matplotlib/)
  // The data figure is source code, so it goes out as a code block, not a fence
  // the app would try to render.
  assert.match(PAPER_FIGURE_PROMPT, /可直接运行的 Python/)
  assert.doesNotMatch(PAPER_FIGURE_PROMPT, /data-var|--tone-/)
  assert.match(PAPER_FIGURE_PROMPT, /viewBox/)
  // The chat figure rules are a different set of sizes; they must not leak in.
  assert.doesNotMatch(PAPER_FIGURE_PROMPT, /360–560/)
})

test('写作文风层是独立的一层，不与讲解文风混用', () => {
  assert.ok(WRITING_STYLE.includes('学位论文'))
  assert.notEqual(WRITING_STYLE, STYLE_RULES)
  // The two layers answer "how long" differently, so neither may carry the
  // other's length rule.
  assert.doesNotMatch(WRITING_STYLE, /一两段说完|长度跟着问题走/)
  assert.doesNotMatch(STYLE_RULES, /学位论文/)
  // It is a layer, not a scenario: no delivery section of its own.
  assert.doesNotMatch(WRITING_STYLE, /^### /m)
})

test('NOTICE 列到的逐字引用都真的在代码里', () => {
  // Each entry is a sentence the source's licence obliges us to credit; if one
  // is edited away, the table in NOTICE.md becomes a lie. The rewrite wording
  // used to be a verbatim quote from dengzhe-hou/Research-Writing-Prompts; it is
  // our own phrasing now, so only Apprenticew's four sentences are credited.
  const cited = [
    '先确定具体问题，再动笔。',
    '无法明确判断改后更好时，保留原文。',
    '研究事实以提供的稿件及支持材料为依据，不编造数据、文献或研究结果。',
    '撤回没有明确收益的改写。'
  ]
  const text = `${REWRITE_SUGGEST_PROMPT}\n${MANUSCRIPT_ASK_PROMPT}`
  for (const quote of cited) assert.ok(text.includes(quote), quote)
  // And the quote that was dropped is really gone, or NOTICE.md would be wrong
  // in the other direction.
  for (const dropped of ['严禁大删大改', '是否不小心删除了某个实验参数或限定条件'])
    assert.ok(!text.includes(dropped), dropped)
})
