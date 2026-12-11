/**
 * 字数: one rule, three readers.
 *
 * The list's 字数 column, the history panel and the editor's status line all
 * show a number for the same manuscript, and before this test they showed three
 * different ones (676 / 612 / 770 for `zh-proposal`; see
 * `docs/plan/writing-audit-doc.md` #7). So this file pins the rule itself — the
 * cases a rule can be wrong about, one by one — and then pins the thing the
 * audit actually asked for: the three entry points, given the same document,
 * return the same number.
 *
 * The entry points are the pure ones: the list's `wordCount` over
 * `document.json`, `takeSnapshot`'s `words` (no window, a temp folder on disk),
 * and the editor's `countWords` over a ProseMirror document. Nothing here
 * starts the app.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { takeSnapshot } from '../../src/main/writing/history/index.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript, SCHEMA_VERSION } from '../../src/shared/writing/schema/json.ts'
import { wordCount } from '../../src/shared/writing/manuscripts.ts'
import { countDocumentWords, countTextWords } from '../../src/shared/writing/wordCount.ts'
import { countRange, countWords } from '../../src/renderer/src/writing/editor/text/count.ts'

/** A `document.json` document holding `text` as one paragraph. */
function documentOf(text) {
  return {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }]
  }
}

const para = (...content) => ({ type: 'paragraph', content })
const str = (text) => ({ type: 'text', text })
const marked = (text, mark) => ({ type: 'text', text, marks: [{ type: mark }] })

/**
 * One manuscript with the shapes that make counting hard: a title with a
 * Latin number in it, a word split by a mark, a hyphenated and a
 * thousands-separated number, Chinese punctuation, and a formula.
 */
const MIXED_DOC = {
  type: 'doc',
  attrs: { lang: 'zh', headingNumbering: true },
  content: [
    { type: 'title', content: [str('开题报告 draft 2')] },
    para(str('本文讨论 GPT-4 与 '), marked('Transformer', 'strong'), str(' 模型，共 3,402 个样本。')),
    para(str('质能方程 '), { type: 'math_inline', attrs: { latex: 'E=mc^2' } }, str(' 很重要'))
  ]
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

test('字数：纯中文按字', () => {
  assert.equal(countTextWords('中文写作'), 4)
  assert.equal(countDocumentWords(documentOf('中文写作')), 4)
})

test('字数：纯英文按词', () => {
  assert.equal(countTextWords('hello brave new world'), 4)
  assert.equal(countDocumentWords(documentOf('hello brave new world')), 4)
})

test('字数：中英混排各按各的', () => {
  assert.equal(countTextWords('你好 world 世界'), 5, '2 汉字 + 1 word + 2 汉字')
  assert.equal(countDocumentWords(documentOf('你好 world 世界')), 5)
})

test('字数：数字串是一个词', () => {
  assert.equal(countTextWords('2024'), 1)
  assert.equal(countTextWords('3.14'), 1)
  assert.equal(countTextWords('3,402'), 1, 'a thousands-separated number is one word')
  assert.equal(countTextWords('GPT-4 与 mc2'), 2 + 1, 'a hyphen keeps a compound whole')
  assert.equal(countDocumentWords(documentOf('2024 3.14 3,402')), 3)
})

test('字数：全角标点算字，半角标点与空白不算', () => {
  assert.equal(countTextWords('，。！？'), 4, '中文标点每个算 1 字，与 Word 一致')
  assert.equal(countTextWords(',.?!'), 0, '半角标点不算')
  assert.equal(countTextWords('  \n\t '), 0)
  assert.equal(countDocumentWords(documentOf('，。！？')), 4)
})

test('字数：全角字符每个算 1', () => {
  assert.equal(countTextWords('正文一句。'), 5)
  assert.equal(countTextWords('你好，世界。'), 6)
  assert.equal(countTextWords('Hello, world!'), 2, '半角标点不算字')
  assert.equal(countTextWords('１２３'), 3, '全角数字各算一个')
  assert.equal(countTextWords('ＡＢＣ'), 3, '全角字母各算一个')
  assert.equal(countTextWords('你好\u3000世界'), 4, '全角空格是空白，不算')
  assert.equal(countDocumentWords(documentOf('你好\u3000世界')), 4)
})

test('字数：中英共用的标点按旁边的字算', () => {
  assert.equal(countTextWords('“你好”'), 4)
  assert.equal(countTextWords('“Hello”'), 1, '引号挨着西文就不算')
  assert.equal(countTextWords('——研究'), 4, '破折号连在一起，按它所属的中文句子算')
  assert.equal(countTextWords('中文……中文'), 6, '…… 夹在中文里，两个都算')
  assert.equal(countTextWords('研究……'), 4)
  assert.equal(countTextWords("don’t"), 1, '西文单词本来就把 ’ 吞掉了')
  assert.equal(countTextWords('Wait…'), 1)
  assert.equal(countTextWords('a — b'), 2)
})

test('字数：标点被加粗切成单独的文本节点，结果不变', () => {
  const splitStop = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [para(str('正文一句'), marked('。', 'strong'))]
  }
  assert.equal(countDocumentWords(splitStop), 5)

  const splitQuotes = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [para(marked('“', 'strong'), str('你好'), marked('”', 'strong'))]
  }
  assert.equal(countDocumentWords(splitQuotes), 4, 'a quote in a run of its own still reads the 汉字 beside it')

  const splitEnglish = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [para(marked('“', 'strong'), str('Hello'), marked('”', 'strong'))]
  }
  assert.equal(countDocumentWords(splitEnglish), 1)
})

test('字数：空文稿是零', () => {
  assert.equal(countTextWords(''), 0)
  assert.equal(countDocumentWords(null), 0)
  assert.equal(countDocumentWords(undefined), 0)
  const empty = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [{ type: 'paragraph' }]
  }
  assert.equal(countDocumentWords(empty), 0)
  assert.equal(wordCount(empty), 0)
  assert.equal(countWords(schema.nodeFromJSON(empty)), 0)
})

test('字数：公式算一词，图片不算，图题照算', () => {
  const doc = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      para(str('质能方程'), { type: 'math_inline', attrs: { latex: 'E=mc^2' } }, str('很重要')),
      {
        type: 'figure',
        attrs: { id: 'f1' },
        content: [
          { type: 'image', attrs: { src: 'assets/a.png', alt: '一张图', width: 10, height: 10 } },
          { type: 'figure_caption', content: [str('图 1　示意')] }
        ]
      }
    ]
  }
  // 质能方程 4 + 公式 1 + 很重要 3 + 图题 `图 1　示意` 4
  assert.equal(countDocumentWords(doc), 4 + 1 + 3 + 4)
})

test('字数：被标记拆开的词仍是一个词，公式把两边分开', () => {
  const split = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [para(str('hel'), marked('lo', 'strong'))]
  }
  assert.equal(countDocumentWords(split), 1, 'hel + strong lo is not two words')

  const aroundFormula = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [para(str('a'), { type: 'math_inline', attrs: { latex: 'x' } }, str('b'))]
  }
  assert.equal(countDocumentWords(aroundFormula), 3, 'a + the formula + b')
})

// ---------------------------------------------------------------------------
// The three places that show it
// ---------------------------------------------------------------------------

test('字数：列表、历史面板、编辑器底栏对同一份文稿给出同一个数', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'aside-word-count-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  // The list reads the JSON off disk through `shared/writing/manuscripts.ts`.
  const listed = wordCount(MIXED_DOC)
  // The history panel reads the number a snapshot was written with.
  const manuscript = parseManuscript({ schemaVersion: SCHEMA_VERSION, doc: MIXED_DOC }, [])
  const snapshot = await takeSnapshot(dir, { manuscript, references: [] }, 'manual')
  // The status line counts the document the editor holds.
  const statusLine = countWords(schema.nodeFromJSON(MIXED_DOC))

  // 标题 `开题报告 draft 2` = 4 + 1 + 1；正文 `本文讨论 GPT-4 与 Transformer
  // 模型，共 3,402 个样本。` = 4 + 1 + 1 + 1 + 2 + 1（，）+ 1 + 1 + 3 + 1（。）；
  // 末段 `质能方程 [公式] 很重要` = 4 + 1 + 3
  const expected = 6 + 16 + 8
  assert.equal(listed, expected, 'the list')
  assert.equal(snapshot?.words, expected, 'the history panel')
  assert.equal(statusLine, expected, 'the status line')
  assert.equal(listed, snapshot?.words, 'the list and the history panel disagree')
  assert.equal(listed, statusLine, 'the list and the status line disagree')
  // And a selection of everything is the total it is shown against.
  const editorDoc = schema.nodeFromJSON(MIXED_DOC)
  assert.equal(countRange(editorDoc, 0, editorDoc.content.size), expected)
})

test('字数：底栏的选区只数被选中的部分，规则与总数一致', () => {
  const doc = schema.nodeFromJSON(documentOf('中文english123'))
  const start = 1
  assert.equal(countRange(doc, start, start + 2), 2, 'two 汉字')
  assert.equal(countRange(doc, start + 2, start + 9), 1, 'english123 is one word')
  assert.equal(countRange(doc, start, start), 0)
})
