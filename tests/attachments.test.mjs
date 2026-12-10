import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ATTACHMENT_MAX_BYTES,
  IMAGE_TOKEN_CAP,
  PICK_MAX_BYTES,
  PICK_TOTAL_BYTES,
  TEXT_MAX_BYTES,
  TEXT_MAX_TOKENS,
  attachmentBlocked,
  attachmentGate,
  attachmentGcCandidates,
  attachmentIdFromFile,
  attachmentRefusal,
  attachmentTokens,
  attachmentsBytes,
  expandUserText,
  fileBlock,
  formatFileSize,
  imageDataUrl,
  imageSizeError,
  isImageFile,
  isPdfFile,
  mimeForName,
  notTextError,
  pdfSizeError,
  pdfSupported,
  pickReadError,
  pickSizeError,
  pickTotalError,
  referencedAttachmentIds,
  storedExtension,
  textBytesError,
  textSizeError
} from '../src/shared/attachments.ts'
import { decodeBytes } from '../src/main/textEncoding.ts'
import { estimateTokens, messageTokens } from '../src/shared/tokens.ts'
import {
  PROVIDER_CATALOG,
  catalogEntryById,
  catalogModelMeta
} from '../src/shared/providerCatalog.ts'

const id = (char) => char.repeat(64)

const image = (extra = {}) => ({
  id: id('a'),
  kind: 'image',
  name: 'shot.png',
  mime: 'image/png',
  size: 120_000,
  width: 1600,
  height: 1200,
  ...extra
})

const textFile = (extra = {}) => ({
  id: id('b'),
  kind: 'text',
  name: 'notes.md',
  mime: 'text/plain',
  size: 2000,
  tokens: 400,
  ...extra
})

const pdf = (extra = {}) => ({
  id: id('c'),
  kind: 'pdf',
  name: 'paper.pdf',
  mime: 'application/pdf',
  size: 900_000,
  ...extra
})

test('附件按扩展名与 MIME 认出图片和 PDF', () => {
  assert.equal(mimeForName('a.PNG'), 'image/png')
  assert.equal(mimeForName('paper.pdf'), 'application/pdf')
  assert.equal(mimeForName('notes.md'), 'text/markdown')
  assert.equal(mimeForName('no-extension'), 'application/octet-stream')
  assert.equal(storedExtension('image/jpeg'), 'jpg')
  assert.equal(storedExtension('application/pdf'), 'pdf')
  assert.equal(storedExtension('text/markdown'), 'txt')
  assert.equal(isImageFile({ name: 'x.jpg', mime: '' }), true)
  assert.equal(isImageFile({ name: 'x.txt', mime: 'image/webp' }), true)
  assert.equal(isImageFile({ name: 'x.txt', mime: 'text/plain' }), false)
  assert.equal(isPdfFile({ name: 'paper.PDF' }), true)
  assert.equal(isPdfFile({ name: 'a.txt', mime: 'application/pdf' }), true)
})

test('图片按面积估算并封顶，PDF 按体积估算，文本用存下的 token 数', () => {
  assert.equal(attachmentTokens(image({ width: 750, height: 750 })), 750)
  assert.equal(attachmentTokens(image({ width: 2048, height: 2048 })), IMAGE_TOKEN_CAP)
  assert.equal(attachmentTokens(image({ width: undefined, height: undefined })), IMAGE_TOKEN_CAP)
  assert.equal(attachmentTokens(pdf({ size: 1 })), 2000)
  assert.equal(attachmentTokens(pdf({ size: 200_000 })), 6000)
  assert.equal(attachmentTokens(textFile({ tokens: 1234 })), 1234)
  // A ref from before the token estimate existed falls back to bytes.
  assert.equal(attachmentTokens(textFile({ tokens: undefined, size: 4000 })), 1000)
  assert.equal(attachmentsBytes([image(), pdf()]), 1_020_000)
  assert.equal(formatFileSize(2048), '2 KB')
  assert.equal(formatFileSize(3 * 1024 * 1024), '3.0 MB')
})

test('工具循环的预算也把附件算进用户消息', () => {
  assert.equal(
    messageTokens([{ role: 'user', content: '看图', attachments: [image({ width: 750, height: 750 })] }]),
    estimateTokens('看图') + 4 + 750
  )
})

test('文件类型、大小和 token 上限各有自己的说法', () => {
  assert.equal(imageSizeError('a.png', 1024), undefined)
  assert.match(imageSizeError('a.png', 6 * 1024 * 1024), /5 MB/)
  assert.equal(pdfSizeError('a.pdf', 1024), undefined)
  assert.match(pdfSizeError('a.pdf', ATTACHMENT_MAX_BYTES + 1), /20 MB/)
  assert.equal(textSizeError('a.txt', TEXT_MAX_TOKENS), undefined)
  assert.match(textSizeError('a.txt', TEXT_MAX_TOKENS + 1), /5 万/)
  assert.match(notTextError('book.docx'), /不是文本文件/)
  // A binary (zip header) is exactly what the decoder refuses, hence docx and
  // xlsx never reach the tray.
  assert.equal(decodeBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])), null)
  assert.equal(decodeBytes(Buffer.from('第一行\n', 'utf8'))?.text, '第一行\n')
})

test('PDF 只在有原生文档块的协议上放行，Command Code 一律拒绝', () => {
  assert.equal(pdfSupported({ kind: 'anthropic' }), true)
  assert.equal(pdfSupported({ kind: 'google' }), true)
  assert.equal(pdfSupported({ kind: 'openai-responses' }), true)
  assert.equal(pdfSupported({ kind: 'openai' }), false)
  assert.equal(pdfSupported({ kind: 'ollama' }), false)
  assert.equal(pdfSupported({ kind: 'anthropic', catalogId: 'commandcode' }), false)
})

test('当前模型不支持图片时拒绝，未知模型交给服务端', () => {
  assert.equal(attachmentBlocked(image(), { kind: 'openai', vision: false }), true)
  assert.equal(attachmentBlocked(image(), { kind: 'openai', vision: true }), false)
  assert.equal(attachmentBlocked(image(), { kind: 'openai' }), false)
  assert.match(
    attachmentRefusal([image()], { kind: 'openai', vision: false }),
    /当前模型不支持图片/
  )
  assert.equal(attachmentRefusal([image()], { kind: 'openai' }), undefined)
  assert.match(
    attachmentRefusal([pdf()], { kind: 'openai' }),
    /当前预设不能发 PDF/
  )
  assert.match(
    attachmentRefusal([pdf()], { kind: 'anthropic', catalogId: 'commandcode' }),
    /Command Code/
  )
  assert.equal(attachmentRefusal([pdf()], { kind: 'anthropic' }), undefined)
})

test('单次请求的附件总量和文本长度都有上限', () => {
  const huge = [image({ size: 12 * 1024 * 1024 }), pdf({ size: 12 * 1024 * 1024 })]
  assert.match(attachmentRefusal(huge, { kind: 'anthropic' }), /20 MB/)
  assert.match(
    attachmentRefusal([textFile({ tokens: TEXT_MAX_TOKENS + 1 })], { kind: 'openai' }),
    /5 万 tokens/
  )
})

test('文本文件展开成固定顺序的 <file> 块，排在提问前面', () => {
  const data = {
    [id('b')]: { text: '第一行\n第二行' },
    [id('d')]: { text: 'another' }
  }
  const other = { ...textFile(), id: id('d'), name: 'a&b.txt' }
  const once = expandUserText('解释一下', [textFile(), other, image()], data)
  const twice = expandUserText('解释一下', [textFile(), other, image()], data)
  assert.equal(once, twice)
  assert.equal(
    once,
    `<file name="notes.md">\n第一行\n第二行\n</file>\n\n<file name="a&amp;b.txt">\nanother\n</file>\n\n解释一下`
  )
  assert.equal(expandUserText('只有问题', [image()], data), '只有问题')
  assert.equal(expandUserText('', [textFile()], data), fileBlock('notes.md', '第一行\n第二行'))
  // Without a typed question the block is still exactly one message body.
  assert.equal(fileBlock('a.txt', 'x\n'), '<file name="a.txt">\nx\n</file>')
})

test('附件门取的是请求协议，不是供应商协议', () => {
  const commandCode = attachmentGate(
    { kind: 'openai', catalogId: 'commandcode' },
    'claude-sonnet-5'
  )
  assert.equal(commandCode.kind, 'anthropic')
  assert.equal(commandCode.catalogId, 'commandcode')
  assert.equal(commandCode.vision, undefined)
  assert.equal(attachmentGate({ kind: 'openai' }, 'm', false).vision, false)
})

test('目录里的图片能力来自 pi 的 input；未知模型留空', () => {
  const openai = { kind: 'openai-responses', catalogId: 'openai' }
  assert.equal(catalogModelMeta(openai, 'gpt-4').vision, false)
  assert.equal(catalogModelMeta(openai, 'gpt-5.5').vision, true)
  const deepseek = { kind: 'openai', catalogId: 'deepseek' }
  assert.equal(catalogModelMeta(deepseek, 'deepseek-v4-pro').vision, false)
  const anthropic = { kind: 'anthropic', catalogId: 'anthropic' }
  assert.equal(catalogModelMeta(anthropic, 'claude-sonnet-5').vision, true)
  const commandCode = { kind: 'openai', catalogId: 'commandcode' }
  assert.equal(
    catalogModelMeta(commandCode, 'deepseek/deepseek-v4-pro').vision,
    false
  )
  // The same family that pi sees through another provider can take images.
  assert.equal(catalogModelMeta(commandCode, 'zai-org/GLM-5.3').vision, false)
  assert.equal(catalogModelMeta(commandCode, 'z-ai/glm-5.3-flash').vision, true)
  assert.equal(catalogModelMeta(openai, 'not-in-the-catalog'), undefined)
  assert.ok(catalogEntryById('openai'))
})

test('GC 只删除没人引用、也不是刚写下的附件', () => {
  const now = 10_000_000
  const files = [
    { name: `${id('a')}.png`, mtimeMs: now - 60_000 },
    { name: `${id('b')}.txt`, mtimeMs: now - 60_000 },
    { name: `${id('c')}.pdf`, mtimeMs: now - 600 },
    { name: `${id('d')}.pdf`, mtimeMs: now - 60_000 },
    { name: 'notes.txt', mtimeMs: now - 60_000 }
  ]
  const referenced = new Set([id('a')])
  const keep = new Set([id('b')])
  assert.deepEqual(
    attachmentGcCandidates(files, referenced, { keep, now, graceMs: 60_000 }),
    [`${id('d')}.pdf`]
  )
  // Only content-addressed names are ever deleted; a stray file is left alone.
  assert.equal(attachmentIdFromFile('notes.txt'), null)
  assert.equal(attachmentIdFromFile(`${id('a')}.png`), id('a'))
})

test('会话只收集节点上真正存在的附件 id', () => {
  const session = {
    nodes: {
      u1: { attachments: [image(), { id: 'not-a-hash' }] },
      a1: {},
      u2: { attachments: [textFile()] }
    }
  }
  assert.deepEqual([...referencedAttachmentIds(session)].sort(), [id('a'), id('b')].sort())
  assert.deepEqual([...referencedAttachmentIds(null)], [])
})

test('目录里每个模型都记下了 pi 的输入模态', () => {
  for (const entry of PROVIDER_CATALOG) {
    for (const model of entry.models) {
      assert.ok(Array.isArray(model.input), `${entry.id}/${model.id} 没有 input`)
      assert.equal(model.input.includes('text'), true, `${entry.id}/${model.id}`)
      for (const modality of model.input)
        assert.ok(modality === 'text' || modality === 'image', `${entry.id}/${model.id}`)
    }
  }
})

test('读文件之前的大小预检：刚好等于上限通过，超一字节拒绝', () => {
  assert.equal(pickReadError('a.png', PICK_MAX_BYTES, 'image'), undefined)
  assert.match(pickReadError('a.png', PICK_MAX_BYTES + 1, 'image'), /100 MB/)
  assert.equal(pickReadError('a.pdf', ATTACHMENT_MAX_BYTES, 'pdf'), undefined)
  assert.match(pickReadError('a.pdf', ATTACHMENT_MAX_BYTES + 1, 'pdf'), /20 MB/)
  assert.equal(pickReadError('a.txt', TEXT_MAX_BYTES, 'text'), undefined)
  assert.match(pickReadError('a.txt', TEXT_MAX_BYTES + 1, 'text'), /1 MB/)
  // The refusal is the main process's own line, not a second copy of it.
  assert.equal(
    pickReadError('a.pdf', ATTACHMENT_MAX_BYTES + 1, 'pdf'),
    pdfSizeError('a.pdf', ATTACHMENT_MAX_BYTES + 1)
  )
  assert.equal(
    pickReadError('a.png', PICK_MAX_BYTES + 1, 'image'),
    pickSizeError('a.png', PICK_MAX_BYTES + 1)
  )
})

test('文本字节预检在解码前拒绝，且 1 MB 的界限不会误伤能发出去的文件', () => {
  assert.equal(textBytesError('a.txt', TEXT_MAX_BYTES), undefined)
  assert.match(textBytesError('a.txt', TEXT_MAX_BYTES + 1), /1 MB/)
  assert.match(textBytesError('a.txt', TEXT_MAX_BYTES + 1), /5 万 tokens/)
  assert.match(textBytesError('a.txt', TEXT_MAX_BYTES + 1), /截取/)

  // Every encoding the reader accepts holds at least this many characters in
  // TEXT_MAX_BYTES, and even latin text costs a token per four characters, so
  // a file past the bound is over 50k tokens whatever it really contains. The
  // sparsest case is UTF-16 latin at two bytes per character.
  const sparse = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('a'.repeat(TEXT_MAX_BYTES / 2), 'utf16le')
  ])
  assert.ok(sparse.length > TEXT_MAX_BYTES)
  const decoded = decodeBytes(sparse)
  assert.ok(decoded)
  assert.ok(estimateTokens(decoded.text) > TEXT_MAX_TOKENS)
})

test('选择的文件逐个和整体都设上限，超出时说明怎么办', () => {
  assert.equal(pickSizeError('a.bin', PICK_MAX_BYTES), undefined)
  assert.match(pickSizeError('a.bin', PICK_MAX_BYTES + 1), /100 MB/)
  assert.match(pickSizeError('a.bin', PICK_MAX_BYTES + 1), /截取/)
  assert.equal(pickTotalError(PICK_TOTAL_BYTES), undefined)
  assert.match(pickTotalError(PICK_TOTAL_BYTES + 1), /分几次添加/)
})

test('data: URL 每轮只建一次，同一个附件在各轮之间复用', () => {
  const ref = image({ id: id('f'), mime: 'image/jpeg' })
  let reads = 0
  const data = {
    [ref.id]: Object.defineProperty({}, 'base64', {
      get() {
        reads += 1
        return 'AAAA'
      }
    })
  }
  assert.equal(imageDataUrl(ref, data), 'data:image/jpeg;base64,AAAA')
  assert.equal(imageDataUrl(ref, data), 'data:image/jpeg;base64,AAAA')
  // A rebuilt string would read the bytes again; a cached one does not, so a
  // 5 MB image costs one 6.7 M-char string per turn rather than one per round.
  assert.equal(reads, 1)

  // A new turn loads its own record, and that record builds its own URL.
  const next = { [ref.id]: { base64: 'BBBB' } }
  assert.equal(imageDataUrl(ref, next), 'data:image/jpeg;base64,BBBB')
  // Bytes that are not there are still an error, and nothing is cached.
  assert.throws(() => imageDataUrl({ ...ref, id: id('e') }, data), /没有读到内容/)
  assert.throws(() => imageDataUrl(ref, undefined), /没有读到内容/)
})

test('thread.capture 计入引用：未发送的截图不会被 GC 删掉', () => {
  const session = {
    nodes: { u1: { attachments: [image()] } },
    threads: {
      main: { nodeIds: ['u1'] },
      aside: {
        nodeIds: [],
        capture: { id: id('c'), kind: 'image', name: 'pdf-p3.png', mime: 'image/png', size: 900 }
      }
    }
  }
  assert.deepEqual([...referencedAttachmentIds(session)].sort(), [id('a'), id('c')].sort())

  // A draft capture is referenced while its first question is still unsent:
  // the GC sees it and leaves the file alone.
  const now = 10_000_000
  const files = [{ name: `${id('c')}.png`, mtimeMs: now - 60_000 }]
  assert.deepEqual(
    attachmentGcCandidates(files, referencedAttachmentIds(session), { now, graceMs: 0 }),
    []
  )

  // Once the session is gone the file is collectable again.
  assert.deepEqual(
    attachmentGcCandidates(files, referencedAttachmentIds(null), { now, graceMs: 0 }),
    [`${id('c')}.png`]
  )

  // A damaged capture is not a reference: the same hash test the schema uses.
  const damaged = { threads: { aside: { capture: { id: 'not-a-hash' } } } }
  assert.deepEqual([...referencedAttachmentIds(damaged)], [])
})
