import assert from 'node:assert/strict'
import test from 'node:test'

import { buildProtocolBody } from '../src/main/protocol.ts'

const image = {
  id: 'img1',
  kind: 'image',
  name: 'shot.png',
  mime: 'image/png',
  size: 1200,
  width: 800,
  height: 600
}

const pdf = {
  id: 'pdf1',
  kind: 'pdf',
  name: 'paper.pdf',
  mime: 'application/pdf',
  size: 900_000
}

const notes = {
  id: 'txt1',
  kind: 'text',
  name: 'notes.md',
  mime: 'text/plain',
  size: 2000,
  tokens: 400
}

const data = {
  img1: { base64: 'SU1H' },
  pdf1: { base64: 'UERG' },
  txt1: { text: '# 笔记' }
}

const body = (kind, messages, extra = {}) =>
  buildProtocolBody({
    kind,
    model: 'm',
    temperature: 0.5,
    messages,
    attachmentData: data,
    ...extra
  })

const ask = (attachments, content = '看图') => [{ role: 'user', content, attachments }]

test('openai chat：图片是 image_url 数据块，文本文件排在提问前', () => {
  const built = body('openai', ask([image, notes]))
  const content = built.messages[0].content
  assert.deepEqual(content[0], {
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,SU1H' }
  })
  assert.equal(content[1].type, 'text')
  assert.equal(content[1].text, '<file name="notes.md">\n# 笔记\n</file>\n\n看图')
  // A text file alone stays a string: some compatible servers reject parts.
  const textOnly = body('openai', ask([notes], '看笔记'))
  assert.equal(typeof textOnly.messages[0].content, 'string')
  assert.equal(textOnly.messages[0].content, '<file name="notes.md">\n# 笔记\n</file>\n\n看笔记')
  // A PDF has no chat/completions part: refuse instead of dropping it silently.
  assert.throws(() => body('openai', ask([pdf], '')), /当前预设不能发 PDF/)
})

test('chat/completions 的纯文本消息保持原来的字符串形态', () => {
  const plain = body('openai', [{ role: 'user', content: '只有问题' }])
  assert.deepEqual(plain.messages[0], { role: 'user', content: '只有问题' })
})

test('Anthropic：image / document / text 块，最后一个块仍带缓存断点', () => {
  const built = body('anthropic', ask([image, notes]))
  const blocks = built.messages[0].content
  assert.deepEqual(blocks[0], {
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: 'SU1H' }
  })
  assert.equal(blocks[1].type, 'text')
  assert.equal(blocks[1].text, '<file name="notes.md">\n# 笔记\n</file>\n\n看图')
  assert.deepEqual(blocks[1].cache_control, { type: 'ephemeral' })

  const document = body('anthropic', ask([pdf], '')).messages[0].content
  assert.deepEqual(document[0], {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: 'UERG' },
    cache_control: { type: 'ephemeral' }
  })
})

test('Ollama：图片在 message.images，文本文件进 content，PDF 被拒', () => {
  const built = body('ollama', ask([image, notes]))
  assert.equal(built.messages[0].content, '<file name="notes.md">\n# 笔记\n</file>\n\n看图')
  assert.deepEqual(built.messages[0].images, ['SU1H'])
  assert.throws(() => body('ollama', ask([pdf], '')), /当前预设不能发 PDF/)
})

test('Responses：input_image / input_file / input_text', () => {
  const built = body('openai-responses', ask([image, notes]))
  assert.deepEqual(built.input[0].content[0], {
    type: 'input_image',
    image_url: 'data:image/png;base64,SU1H'
  })
  assert.equal(built.input[0].content[1].type, 'input_text')
  assert.equal(built.input[0].content[1].text, '<file name="notes.md">\n# 笔记\n</file>\n\n看图')

  const document = body('openai-responses', ask([pdf], '')).input[0].content
  assert.deepEqual(document[0], {
    type: 'input_file',
    filename: 'paper.pdf',
    file_data: 'data:application/pdf;base64,UERG'
  })
})

test('Gemini：inlineData 带 MIME，文本文件与提问合在一个 text part', () => {
  const built = body('google', ask([image, notes]))
  assert.deepEqual(built.contents[0].parts[0], {
    inlineData: { mimeType: 'image/png', data: 'SU1H' }
  })
  assert.equal(built.contents[0].parts[1].text, '<file name="notes.md">\n# 笔记\n</file>\n\n看图')

  const document = body('google', ask([pdf], '')).contents[0].parts
  assert.deepEqual(document[0], {
    inlineData: { mimeType: 'application/pdf', data: 'UERG' }
  })
})

test('同一段历史重复拼装得到逐字节相同的结果', () => {
  const messages = ask([image, notes])
  assert.deepEqual(body('openai', messages), body('openai', messages))
  assert.deepEqual(body('anthropic', messages), body('anthropic', messages))
  assert.deepEqual(body('google', messages), body('google', messages))
  assert.deepEqual(body('openai-responses', messages), body('openai-responses', messages))
  assert.deepEqual(body('ollama', messages), body('ollama', messages))
})

test('Command Code 在 Anthropic 协议上也不收 PDF', () => {
  assert.throws(
    () => body('anthropic', ask([pdf], ''), { catalogId: 'commandcode', providerKind: 'openai' }),
    /Command Code/
  )
})
