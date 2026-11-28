import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  indexProjectFiles,
  listProjectDir,
  probeProjectPaths,
  projectRootOf,
  readDocFile
} from '../src/main/docRead.ts'
import { encodeText } from '../src/main/textEncoding.ts'

async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'study-chat-docRead-'))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  await mkdir(root)
  await mkdir(outside)
  t.after(async () => {
    await rm(base, { recursive: true, force: true })
  })
  return { base, root, outside }
}

const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

test('读 UTF-8 / GB18030 / UTF-16：解码、换行归一、字节数与文本哈希', async (t) => {
  const { root } = await workspace(t)
  const raw = '第一行\r\n第二行 · 中文\r\n'
  const text = '第一行\n第二行 · 中文\n'

  await writeFile(join(root, 'utf8.txt'), Buffer.from(raw, 'utf8'))
  const utf8 = await readDocFile(root, 'utf8.txt', 'p1')
  assert.equal(utf8.text, text)
  assert.equal(utf8.encoding, 'utf-8')
  // Bytes on disk, not characters, and not the normalised length.
  assert.equal(utf8.bytes, Buffer.byteLength(raw, 'utf8'))
  assert.equal(utf8.truncated, false)
  // The hash names the text the view shows, so the same words hash alike.
  assert.equal(utf8.hash, sha256(text))

  await writeFile(join(root, 'gbk.txt'), encodeText(raw, 'gb18030'))
  const gbk = await readDocFile(root, './gbk.txt', 'p1')
  assert.equal(gbk.text, text)
  assert.equal(gbk.encoding, 'gb18030')
  assert.equal(gbk.hash, utf8.hash)

  await writeFile(join(root, 'le.txt'), encodeText(raw, 'utf-16le'))
  assert.equal((await readDocFile(root, 'le.txt', 'p1')).encoding, 'utf-16le')
  await writeFile(join(root, 'be.txt'), encodeText(raw, 'utf-16be'))
  assert.equal((await readDocFile(root, 'be.txt', 'p1')).encoding, 'utf-16be')
  assert.equal((await readDocFile(root, 'be.txt', 'p1')).text, text)
})

test('空文件是空文本，不是错误', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'empty.txt'), Buffer.alloc(0))
  assert.deepEqual(await readDocFile(root, 'empty.txt', 'p1'), {
    kind: 'text',
    text: '',
    encoding: 'utf-8',
    hash: sha256(''),
    bytes: 0,
    truncated: false
  })
})

test('超过 240 000 字符截断，正文里没有提示句', async (t) => {
  const { root } = await workspace(t)
  const long = 'a'.repeat(240_001)
  await writeFile(join(root, 'long.txt'), long)
  const file = await readDocFile(root, 'long.txt', 'p1')
  assert.equal(file.text.length, 240_000)
  assert.equal(file.truncated, true)
  assert.equal(file.bytes, 240_001)
  // The cut is not written into the text: it would become part of the request.
  assert.equal(file.text.includes('…（已截断）'), false)
  assert.equal(file.hash, sha256(file.text))

  // Exactly the cap is not truncated.
  await writeFile(join(root, 'exact.txt'), 'a'.repeat(240_000))
  assert.equal((await readDocFile(root, 'exact.txt', 'p1')).truncated, false)
})

test('二进制、文件夹和不存在的路径各自拒绝', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'bin.dat'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
  await assert.rejects(readDocFile(root, 'bin.dat', 'p1'), /这不是文本文件：bin\.dat/)
  await mkdir(join(root, 'folder'))
  await assert.rejects(readDocFile(root, 'folder', 'p1'), /这不是文件：folder/)
  await assert.rejects(readDocFile(root, 'gone.txt', 'p1'), /没有这个路径或链接已失效：gone\.txt/)
})

test('项目外、绝对路径与指向外面的符号链接都拒绝', async (t) => {
  const { root, outside } = await workspace(t)
  await writeFile(join(outside, 'secret.txt'), 'secret')
  await assert.rejects(
    readDocFile(root, '../outside/secret.txt', 'p1'),
    /路径跑到项目外面了/
  )
  await assert.rejects(readDocFile(root, '/etc/hosts', 'p1'), /只接受项目内的相对路径/)
  await symlink(join(outside, 'secret.txt'), join(root, 'link.txt'))
  await assert.rejects(readDocFile(root, 'link.txt', 'p1'), /链接到了项目外面/)
})

test('超过 2 MB：文本拒绝大小，二进制仍报不是文本', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'big.txt'), Buffer.alloc(2_000_001, 0x61))
  await assert.rejects(readDocFile(root, 'big.txt', 'p1'), /文件太大，换个小一点的/)

  // A binary over the ceiling is not a large text file: "shrink it" would be
  // advice that cannot work. A .png name now opens as an image instead.
  const png = Buffer.alloc(2_000_001)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  await writeFile(join(root, 'big.dat'), png)
  await assert.rejects(readDocFile(root, 'big.dat', 'p1'), /这不是文本文件：big\.dat/)

  // A character cut by the 8 KB sniff is still text: the chunk ends there, the
  // file does not.
  const crossing = Buffer.alloc(2_000_001, 0x61)
  Buffer.from('中').copy(crossing, 8 * 1024 - 1)
  await writeFile(join(root, 'crossing.txt'), crossing)
  await assert.rejects(readDocFile(root, 'crossing.txt', 'p1'), /文件太大，换个小一点的/)

  // Small files keep their old answers; a .png name is now an image.
  await writeFile(join(root, 'small.dat'), png.subarray(0, 64))
  await assert.rejects(readDocFile(root, 'small.dat', 'p1'), /这不是文本文件：small\.dat/)
  await writeFile(join(root, 'small.png'), png.subarray(0, 64))
  assert.equal((await readDocFile(root, 'small.png', 'p1')).kind, 'image')
  await writeFile(join(root, 'small.txt'), '一行\n')
  assert.equal((await readDocFile(root, 'small.txt', 'p1')).text, '一行\n')
})

test('listProjectDir：目录在前，隐藏项、依赖目录和符号链接不列', async (t) => {
  const { root, outside } = await workspace(t)
  await mkdir(join(root, 'alpha'))
  await writeFile(join(root, 'alpha', 'inner.md'), '# 一')
  await mkdir(join(root, 'beta'))
  await mkdir(join(root, 'node_modules'))
  await mkdir(join(root, 'build'))
  await mkdir(join(root, '.hidden'))
  await writeFile(join(root, '.env'), 'A=1')
  await writeFile(join(root, 'a.txt'), 'a')
  await writeFile(join(root, 'b.txt'), 'b')
  await writeFile(join(outside, 'out.txt'), 'x')
  await symlink(join(outside, 'out.txt'), join(root, 'link.txt'))

  const listing = await listProjectDir(root, '')
  assert.equal(listing.path, '')
  assert.deepEqual(listing.entries, [
    { name: 'alpha', kind: 'dir' },
    { name: 'beta', kind: 'dir' },
    { name: 'a.txt', kind: 'file' },
    { name: 'b.txt', kind: 'file' }
  ])
  // `total` counts what survived the filter, not the raw readdir.
  assert.equal(listing.total, 4)

  const inner = await listProjectDir(root, './alpha/')
  assert.equal(inner.path, 'alpha')
  assert.deepEqual(inner.entries, [{ name: 'inner.md', kind: 'file' }])
  assert.equal(inner.total, 1)

  await assert.rejects(listProjectDir(root, 'a.txt'), /这不是文件夹：a\.txt/)
})

test('listProjectDir：一次最多 300 项，总数仍是过滤后的数目', async (t) => {
  const { root } = await workspace(t)
  // Sequential on purpose: 305 concurrent opens can hit the file-descriptor cap.
  for (let index = 0; index < 305; index += 1)
    await writeFile(join(root, `f${String(index).padStart(3, '0')}.txt`), 'x')
  const listing = await listProjectDir(root, '')
  assert.equal(listing.entries.length, 300)
  assert.equal(listing.total, 305)
  assert.equal(listing.entries[0].name, 'f000.txt')
  assert.equal(listing.entries.at(-1).name, 'f299.txt')
})

test('indexProjectFiles：同 find 的忽略规则，相对路径用 /，顺序可预测', async (t) => {
  const { root, outside } = await workspace(t)
  await mkdir(join(root, 'src', 'nested'), { recursive: true })
  await mkdir(join(root, 'node_modules'))
  await mkdir(join(root, '.hidden'))
  await mkdir(join(root, 'build'))
  await writeFile(join(root, 'README.md'), 'x')
  await writeFile(join(root, 'src', 'main.ts'), 'x')
  await writeFile(join(root, 'src', 'nested', 'turn.ts'), 'x')
  await writeFile(join(root, 'src', '.draft.md'), 'x')
  await writeFile(join(root, 'node_modules', 'dep.js'), 'x')
  await writeFile(join(root, 'build', 'out.js'), 'x')
  await writeFile(join(root, '.env'), 'x')
  await writeFile(join(root, '.hidden', 'secret.txt'), 'x')
  await writeFile(join(outside, 'out.txt'), 'x')
  await symlink(join(outside, 'out.txt'), join(root, 'link.txt'))

  const index = await indexProjectFiles(root)
  // Depth first, names sorted per directory; dot names, SKIP_DIRS and symlinks
  // are gone before the list is built.
  assert.deepEqual(index.files, ['README.md', 'src/main.ts', 'src/nested/turn.ts'])
  assert.equal(index.capped, false)
})

test('indexProjectFiles：到 MAX_FILES 就停，capped 说还有', async (t) => {
  const { root } = await workspace(t)
  // Batched on purpose: 4001 concurrent opens can hit the file-descriptor cap.
  let batch = []
  for (let index = 0; index < 4001; index += 1) {
    batch.push(writeFile(join(root, `f${String(index).padStart(4, '0')}.txt`), 'x'))
    if (batch.length === 200) {
      await Promise.all(batch)
      batch = []
    }
  }
  await Promise.all(batch)

  const index = await indexProjectFiles(root)
  assert.equal(index.files.length, 4000)
  assert.equal(index.capped, true)
  assert.equal(index.files[0], 'f0000.txt')
  assert.equal(index.files.at(-1), 'f3999.txt')
})

test('probeProjectPaths：按入参顺序回答，越界和不存在的都算 missing', async (t) => {
  const { root, outside } = await workspace(t)
  await mkdir(join(root, 'sub'))
  await writeFile(join(root, 'a.txt'), 'a')
  await symlink(join(outside), join(root, 'outside-link'))

  assert.deepEqual(
    await probeProjectPaths(root, [
      'a.txt',
      'sub',
      'nope',
      '../outside',
      '/etc/hosts',
      'outside-link'
    ]),
    [
      { path: 'a.txt', kind: 'file' },
      { path: 'sub', kind: 'dir' },
      { path: 'nope', kind: 'missing' },
      { path: '../outside', kind: 'missing' },
      { path: '/etc/hosts', kind: 'missing' },
      { path: 'outside-link', kind: 'missing' }
    ]
  )
})

test('projectRootOf：从项目列表取根，未知项目或不在的文件夹都拒绝', async (t) => {
  const { base, root } = await workspace(t)
  const projects = [{ id: 'p1', name: '项目', root, createdAt: 1 }]
  assert.equal(await projectRootOf(projects, 'p1'), await realpath(root))
  await assert.rejects(projectRootOf(projects, 'p2'), /不在项目列表里/)

  const gone = join(base, 'gone')
  await mkdir(gone)
  const missing = [{ id: 'p2', name: '旧项目', root: gone, createdAt: 1 }]
  await rm(gone, { recursive: true, force: true })
  await assert.rejects(projectRootOf(missing, 'p2'), /项目文件夹不在了/)
})

test('readDocFile：文本与 PDF 各自返回 DocFile 联合的一支', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'a.txt'), '一\n')
  const text = await readDocFile(root, 'a.txt', 'p1')
  assert.equal(text.kind, 'text')
  assert.equal(text.text, '一\n')

  const bytes = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n')
  await writeFile(join(root, 'a.pdf'), bytes)
  const pdf = await readDocFile(root, 'a.pdf', 'p1')
  assert.equal(pdf.kind, 'pdf')
  assert.equal(pdf.mime, 'application/pdf')
  assert.equal(pdf.bytes, bytes.length)
  assert.equal(pdf.hash, createHash('sha256').update(bytes).digest('hex'))
  // Bytes never ride on this return; only a token and the content address do.
  assert.match(pdf.url, /^aside:\/\/doc\/[a-f0-9]{32}\?v=[a-f0-9]{64}$/)
  assert.equal('text' in pdf, false)
})
