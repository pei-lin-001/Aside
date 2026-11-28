import assert from 'node:assert/strict'
import test from 'node:test'

import {
  decodeBytes,
  encodeText,
  isLossless
} from '../src/main/textEncoding.ts'

const sample = '第一行\n第二行 · 中文\n'

test('按内容识别 UTF-8、带 BOM 的 UTF-8、UTF-16 和 GB18030', () => {
  assert.deepEqual(decodeBytes(Buffer.from(sample, 'utf8')), { text: sample, encoding: 'utf-8' })
  assert.deepEqual(decodeBytes(encodeText(sample, 'utf-8-bom')), {
    text: sample,
    encoding: 'utf-8-bom'
  })
  assert.deepEqual(decodeBytes(encodeText(sample, 'utf-16le')), {
    text: sample,
    encoding: 'utf-16le'
  })
  assert.deepEqual(decodeBytes(encodeText(sample, 'utf-16be')), {
    text: sample,
    encoding: 'utf-16be'
  })
  assert.deepEqual(decodeBytes(encodeText(sample, 'gb18030')), {
    text: sample,
    encoding: 'gb18030'
  })
  assert.deepEqual(decodeBytes(Buffer.alloc(0)), { text: '', encoding: 'utf-8' })
})

test('二进制不猜编码：NUL、坏字节和伪 UTF-16 都返回 null', () => {
  assert.equal(decodeBytes(Buffer.from([0x74, 0x00, 0x65])), null)
  assert.equal(decodeBytes(Buffer.from([0xff, 0xfe, 0x00])), null)
  assert.equal(decodeBytes(Buffer.from([0x81])), null)
  assert.equal(decodeBytes(Buffer.from([0xff])), null)
  // A BOM claiming UTF-16 over bytes that cannot be UTF-16 is not text.
  assert.equal(decodeBytes(Buffer.from([0xff, 0xfe, 0xff])), null)
  // Valid UTF-8 with a stray NUL still counts as binary.
  assert.equal(decodeBytes(Buffer.from('ok\0ok', 'utf8')), null)
})

test('UTF-8 和带 BOM 的编码可以原样写回', () => {
  for (const encoding of ['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be', 'gb18030']) {
    const raw = encodeText(sample, encoding)
    const decoded = decodeBytes(raw)
    assert.ok(decoded, encoding)
    assert.equal(decoded.text, sample, encoding)
    assert.equal(decoded.encoding, encoding, encoding)
    assert.ok(encodeText(decoded.text, decoded.encoding).equals(raw), encoding)
    assert.equal(isLossless(decoded.text, raw, decoded.encoding), true, encoding)
  }
})

test('GBK 两字节表按字节对建，常用字和标点都能编码，欧元符号是单字节', () => {
  assert.deepEqual(decodeBytes(Buffer.from([0x80])), { text: '€', encoding: 'gb18030' })
  assert.deepEqual(encodeText('€', 'gb18030'), Buffer.from([0x80]))
  assert.ok(isLossless('€', Buffer.from([0x80]), 'gb18030'))
  const text = '你好，世界！「旁问」'
  const raw = encodeText(text, 'gb18030')
  assert.deepEqual(raw, Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7, 0xa3, 0xa1, 0xa1, 0xb8, 0xc5, 0xd4, 0xce, 0xca, 0xa1, 0xb9]))
  assert.equal(decodeBytes(raw).text, text)
  // ASCII stays one byte.
  assert.deepEqual(encodeText('a\n', 'gb18030'), Buffer.from('a\n', 'utf8'))
})

test('四字节 GB18030 能读，但不猜着回写', () => {
  // U+1F600 as the four-byte GB18030 form; decoding works, encoding is refused.
  const raw = Buffer.from([0x94, 0x39, 0xfc, 0x36])
  const decoded = decodeBytes(raw)
  assert.ok(decoded)
  assert.equal(decoded.text, '😀')
  assert.equal(decoded.encoding, 'gb18030')
  assert.equal(isLossless(decoded.text, raw, 'gb18030'), false)
  assert.throws(() => encodeText(decoded.text, 'gb18030'), /GB18030 两字节区里没有字符「😀」/)
})

test('同一字符有两种字节写法时，往返检查发现不一致', () => {
  // U+3000 has two spellings in the GBK range: A1 A1 (canonical, first wins)
  // and A3 A0. A file using the latter must not be edited silently.
  const unusual = Buffer.from([0xa3, 0xa0])
  const decoded = decodeBytes(unusual)
  assert.ok(decoded)
  assert.equal(decoded.text, '\u3000')
  assert.equal(isLossless(decoded.text, unusual, 'gb18030'), false)
  assert.deepEqual(encodeText(decoded.text, 'gb18030'), Buffer.from([0xa1, 0xa1]))
})
