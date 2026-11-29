import assert from 'node:assert/strict'
import test from 'node:test'

import { cacheKey } from '../src/cache.mjs'
import { buildGlossaryMessages, buildTranslationMessages, glossarySource, parseGlossary, relevantGlossary } from '../src/prompt.mjs'
import { captionParts, localizedCaptionLabel, buildTranslationUnits, createMockTranslator, createOpenAITranslator, cleanTranslation, maxOutputTokens } from '../src/translate.mjs'

const paper = {
  title: 'A Test Paper',
  abstract: 'This abstract defines hyperspectral image (HSI) super-resolution.',
  indexTerms: 'HSI, super-resolution',
  body: [
    { type: 'heading', source: 'I. INTRODUCTION', sectionPath: ['I. INTRODUCTION'], level: 1 },
    { type: 'text', source: 'The first introduction paragraph.', sectionPath: ['I. INTRODUCTION'] },
    { type: 'text', source: 'A second paragraph.', sectionPath: ['I. INTRODUCTION'] },
    { type: 'heading', source: 'A. Method', sectionPath: ['I. INTRODUCTION', 'A. Method'], level: 2, zh: 'A. 方法' },
    { type: 'text', source: 'The method starts here.', sectionPath: ['I. INTRODUCTION', 'A. Method'], zh: '方法从这里开始。' }
  ]
}

test('glossary 提示包含标题、摘要、小节名和每节第一段，而不是全文', () => {
  const source = glossarySource(paper)
  assert.match(source, /A Test Paper/)
  assert.match(source, /This abstract defines/)
  assert.match(source, /I\. INTRODUCTION/)
  assert.match(source, /The first introduction paragraph\./)
  assert.match(source, /The method starts here\./)
  assert.doesNotMatch(source, /A second paragraph\./)
  const messages = buildGlossaryMessages(paper)
  assert.match(messages[1].content, /TASK: GLOSSARY/)
  assert.match(messages[1].content, /JSON array/)
})

test('翻译提示包含术语表、章节路径、上一段和源文本', () => {
  const messages = buildTranslationMessages({
    source: 'The second paragraph studies HSI.',
    glossary: [{ term: 'HSI', zh: '高光谱图像', abbr: 'HSI' }, { term: 'graph', zh: '图' }],
    sectionPath: ['I. INTRODUCTION'],
    previous: 'The first paragraph.',
    strict: true
  })
  const user = messages[1].content
  assert.match(user, /HSI → 高光谱图像, HSI/)
  assert.doesNotMatch(user, /graph → 图/)
  assert.match(user, /I\. INTRODUCTION/)
  assert.match(user, /The first paragraph\./)
  assert.match(user, /<<<SOURCE>>>\nThe second paragraph studies HSI\.\n<<<END>>>/)
  assert.match(messages[0].content, /Never add parenthetical English/)
  assert.match(messages[0].content, /abbreviation/)
  assert.match(user, /previous attempt/)
  assert.match(user.trim(), /code fences\.$/)
})

test('glossary JSON 与竖线表都能解析', () => {
  assert.deepEqual(parseGlossary('[{"term":"HSI","zh":"高光谱图像","abbr":"HSI"}]'), [
    { term: 'HSI', zh: '高光谱图像', abbr: 'HSI' }
  ])
  assert.deepEqual(parseGlossary('HSI | 高光谱图像 | HSI\nSR | 超分辨率'), [
    { term: 'HSI', zh: '高光谱图像', abbr: 'HSI' },
    { term: 'SR', zh: '超分辨率', abbr: '' }
  ])
})

test('cache key：同内容相同，源/上下文/模型变化后不同', () => {
  const base = { source: 'A paragraph.', context: 'Previous.', sectionPath: ['I'], glossary: 'HSI → 高光谱', model: 'mock' }
  assert.equal(cacheKey(base), cacheKey({ ...base }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, source: 'Another paragraph.' }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, context: 'Other.' }))
  assert.notEqual(cacheKey(base), cacheKey({ ...base, model: 'openai:test' }))
})

test('标题、图注和表格标题只把正文送去翻译，编号留在外面', () => {
  assert.deepEqual(captionParts('Fig. 3. Results.', 'figure'), { label: 'Fig. 3.', body: 'Results.' })
  assert.deepEqual(captionParts('TABLE II RESULTS', 'table'), { label: 'TABLE II', body: 'RESULTS' })
  assert.equal(localizedCaptionLabel('Fig. 4.'), '图 4.')
  assert.equal(localizedCaptionLabel('TABLE II'), '表 II')
  const units = buildTranslationUnits(paper)
  assert.ok(units.some((unit) => unit.id === 'heading:0' && unit.label === 'I.' && unit.body === 'INTRODUCTION'))
})


test('mock 翻译是可重复的，且保留占位符', async () => {
  const translator = createMockTranslator()
  const messages = buildTranslationMessages({ source: 'See ⟦M1⟧ and [12].' })
  const first = await translator.translate(messages)
  const second = await translator.translate(messages)
  assert.equal(first, second)
  assert.match(first, /^【译】/)
  assert.match(first, /⟦M1⟧/)
  assert.match(first, /\[12\]/)
})


test('术语表只保留当前段落出现的词，并有上限', () => {
  const terms = [
    { term: 'HSI', zh: '高光谱图像', abbr: '' },
    { term: 'blind super-resolution', zh: '盲超分辨率', abbr: '' },
    { term: 'graph', zh: '图', abbr: '' }
  ]
  const selected = relevantGlossary(terms, 'Blind super-resolution on an HSI.')
  assert.deepEqual(selected.map((entry) => entry.term), ['blind super-resolution', 'HSI'])
  const many = Array.from({ length: 20 }, (_, index) => ({ term: `term${index}`, zh: `${index}`, abbr: '' }))
  assert.equal(relevantGlossary(many, many.map((entry) => entry.term).join(' ')).length, 12)
})

test('OpenAI-compatible 请求：温度、max_tokens、可省略的本地 key', async () => {
  let captured
  const fetchImpl = async (url, options) => {
    captured = { url, options }
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: '译文：你好' } }], usage: { prompt_tokens: 10, completion_tokens: 4 } }
      }
    }
  }
  const translator = createOpenAITranslator({
    baseUrl: 'http://127.0.0.1:3425/v1',
    model: 'ollama-cloud/gemma4:31b',
    apiKey: '',
    fetchImpl
  })
  const messages = buildTranslationMessages({ source: 'Hello HSI.', glossary: [] })
  const output = await translator.translate(messages)
  assert.equal(output, '你好')
  assert.equal(captured.url, 'http://127.0.0.1:3425/v1/chat/completions')
  assert.equal(captured.options.headers.authorization, 'Bearer local')
  const body = JSON.parse(captured.options.body)
  assert.equal(body.temperature, 0.25)
  assert.equal(body.max_tokens, 256)
  assert.equal(translator.usage.calls, 1)
})

test('模型输出清理：代码围栏和“译文：”前缀', () => {
  assert.equal(cleanTranslation('```\n译文：你好\n```'), '你好')
  assert.equal(cleanTranslation('  **译文：** 你好  '), '你好')
  assert.equal(maxOutputTokens('x'.repeat(400)), 300)
})
