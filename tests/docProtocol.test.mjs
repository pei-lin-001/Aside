import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOC_TOKEN_TTL_MS,
  DocTokenStore,
  contentType,
  docUrl,
  inside,
  parseRange,
  pdfjsAssetPath
} from '../src/main/docProtocol.ts'

test('parseRange：单段、开放结尾、后缀与越界结尾', () => {
  assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 })
  assert.deepEqual(parseRange('bytes=10-', 100), { start: 10, end: 99 })
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 })
  assert.deepEqual(parseRange('bytes=0-', 1), { start: 0, end: 0 })
  assert.deepEqual(parseRange('bytes=99-99', 100), { start: 99, end: 99 })
  // An end past the file clamps; the response still says 206 with a real end.
  assert.deepEqual(parseRange('bytes=90-1000', 100), { start: 90, end: 99 })
  // A suffix longer than the file is the whole file.
  assert.deepEqual(parseRange('bytes=-1000', 100), { start: 0, end: 99 })
  // Case and surrounding spaces are not a different request.
  assert.deepEqual(parseRange(' Bytes=0-1 ', 100), { start: 0, end: 1 })
})

test('parseRange：没有 Range 是 undefined，空值是 undefined', () => {
  assert.equal(parseRange(null, 100), undefined)
  assert.equal(parseRange(undefined, 100), undefined)
  assert.equal(parseRange('', 100), undefined)
  assert.equal(parseRange('   ', 100), undefined)
})

test('parseRange：多段、反向、负长度、坏单位与越界起点都是 invalid', () => {
  for (const header of [
    'bytes=0-1,4-5',
    'bytes=5-4',
    'bytes=5--1',
    'bytes=-0',
    'bytes=',
    'bytes=-',
    'items=0-1',
    'bytes=abc-def',
    'bytes=100-',
    'bytes=100-200',
    'bytes=0-1-2',
    'bytes=1.5-2',
    'bytes=0-1,'
  ]) {
    assert.equal(parseRange(header, 100), 'invalid', header)
  }
  // A zero-byte file has no satisfiable range at all.
  assert.equal(parseRange('bytes=0-0', 0), 'invalid')
  assert.equal(parseRange('bytes=-10', 0), 'invalid')
})

test('contentType：wasm 与 pdf.js 的二进制资源各自的 MIME', () => {
  assert.equal(contentType('/pdfjs/wasm/openjpeg.wasm'), 'application/wasm')
  assert.equal(contentType('cmaps/Adobe-Japan1-UCS2.bcmap'), 'application/octet-stream')
  assert.equal(contentType('standard_fonts/FoxitSans.pfb'), 'application/octet-stream')
  assert.equal(contentType('iccs/sRGB.icc'), 'application/octet-stream')
  assert.equal(contentType('build/pdf.worker.min.mjs'), 'text/javascript')
  assert.equal(contentType('manifest.json'), 'application/json')
  assert.equal(contentType('sizes.map'), 'application/json')
  assert.equal(contentType('LICENSE'), 'application/octet-stream')
})

test('DocTokenStore：同一文件复用 token，未知与过期都取不到', () => {
  let now = 1_000
  let counter = 0
  const store = new DocTokenStore({
    now: () => now,
    random: () => (counter++).toString(16).padStart(32, '0')
  })
  const target = { projectId: 'p1', path: 'papers/a.pdf', mime: 'application/pdf' }
  const token = store.issue(target)
  assert.match(token, /^[a-f0-9]{32}$/)

  // The same file, spelled differently, is the same token and the same record.
  assert.equal(store.issue({ ...target, path: './papers//a.pdf' }), token)
  assert.deepEqual(store.get(token), {
    projectId: 'p1',
    path: 'papers/a.pdf',
    mime: 'application/pdf'
  })
  // A re-read may classify the same path differently; the token follows it.
  assert.equal(store.issue({ ...target, mime: 'image/png' }), token)
  assert.equal(store.get(token).mime, 'image/png')
  assert.equal(store.get('f'.repeat(32)), undefined)

  now += DOC_TOKEN_TTL_MS - 1
  assert.ok(store.get(token))
  now += 1
  assert.equal(store.get(token), undefined)

  // After expiry the next read issues a new token for the same file.
  const fresh = store.issue(target)
  assert.notEqual(fresh, token)
  assert.ok(store.get(fresh))
})

test('DocTokenStore：release 忘掉文件，下一次打开换新 token', () => {
  let counter = 0
  const store = new DocTokenStore({ random: () => (counter++).toString(16).padStart(32, '0') })
  const target = { projectId: 'p1', path: 'a.png', mime: 'image/png' }
  const first = store.issue(target)
  store.release('p1', './a.png')
  assert.equal(store.get(first), undefined)
  const second = store.issue(target)
  assert.notEqual(second, first)
  // Releasing something that is not there is a no-op.
  store.release('p1', 'a.png')
  store.release('p2', 'a.png')
  assert.equal(store.get(second), undefined)
})

test('docUrl：token 在路径里，哈希在 v 里', () => {
  assert.equal(docUrl('a'.repeat(32), 'b'.repeat(64)), `aside://doc/${'a'.repeat(32)}?v=${'b'.repeat(64)}`)
})

test('inside：根自身与根内的路径通过，前缀相同的邻居不通过', () => {
  assert.equal(inside('/tmp/project', '/tmp/project'), true)
  assert.equal(inside('/tmp/project', '/tmp/project/a/b'), true)
  assert.equal(inside('/tmp/project', '/tmp/project2/a'), false)
  assert.equal(inside('/tmp/project/', '/tmp/project/a'), true)
  assert.equal(inside('/tmp/project', '/etc/passwd'), false)
})

test('pdfjsAssetPath：只允许资源根内的普通相对路径', () => {
  const root = '/tmp/project/out/renderer/pdfjs'
  assert.equal(
    pdfjsAssetPath(root, '/cmaps/Adobe-Japan1-UCS2.bcmap'),
    '/tmp/project/out/renderer/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap'
  )
  assert.equal(
    pdfjsAssetPath(root, '/wasm/openjpeg.wasm'),
    '/tmp/project/out/renderer/pdfjs/wasm/openjpeg.wasm'
  )

  for (const pathname of [
    '/',
    '/..',
    '/../etc/passwd',
    '/cmaps/../../etc/passwd',
    '/cmaps/%2e%2e/%2e%2e/etc/passwd',
    '/cmaps\\..\\..\\etc\\passwd',
    '//etc/passwd',
    '/cmaps/./x.bcmap',
    '/cmaps/%00x.bcmap',
    '/%'
  ]) {
    assert.equal(pdfjsAssetPath(root, pathname), undefined, pathname)
  }
  // The root itself is not a file.
  assert.equal(pdfjsAssetPath(root, '/.'), undefined)
})
