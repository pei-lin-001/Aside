import assert from 'node:assert/strict'
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  TOOL_SPECS,
  mutates,
  previewMutation,
  resolveInside,
  runTool
} from '../src/main/tools.ts'
import { encodeText } from '../src/main/textEncoding.ts'

async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'study-chat-tools-'))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  await mkdir(root)
  await mkdir(outside)
  t.after(async () => {
    await rm(base, { recursive: true, force: true })
  })
  return { base, root, outside }
}

async function expectMissing(path) {
  await assert.rejects(access(path), (error) => error?.code === 'ENOENT')
}

test('工具清单与写操作标记一致', () => {
  assert.deepEqual(TOOL_SPECS.map((spec) => spec.name), ['ls', 'read', 'grep', 'find', 'write', 'edit'])
  assert.equal(mutates('write'), true)
  assert.equal(mutates('edit'), true)
  assert.equal(mutates('read'), false)
  assert.equal(mutates('find'), false)
  assert.equal(mutates('unknown'), false)
})

test('正文旁问的 schema 只留读工具', async () => {
  const { toolSchemas } = await import('../src/shared/toolSchemas.ts')
  assert.deepEqual(
    toolSchemas().map((tool) => tool.name),
    ['ls', 'read', 'grep', 'find', 'write', 'edit']
  )
  // A reading desk may look things up and changes nothing.
  assert.deepEqual(toolSchemas({ readOnly: true }).map((tool) => tool.name), [
    'ls',
    'read',
    'grep',
    'find'
  ])
  assert.deepEqual(toolSchemas({ readOnly: false }).map((tool) => tool.name), [
    'ls',
    'read',
    'grep',
    'find',
    'write',
    'edit'
  ])
})

test('词法路径解析允许项目内规范路径并拒绝越界和绝对路径', async (t) => {
  const { root } = await workspace(t)

  assert.equal(resolveInside(root, ''), root)
  assert.equal(resolveInside(root, './notes/../guide.md'), join(root, 'guide.md'))
  assert.throws(() => resolveInside(root, '../outside.txt'), /路径跑到项目外面了/)
  assert.throws(() => resolveInside(root, join(root, 'absolute.txt')), /只接受项目内的相对路径/)
  assert.throws(() => resolveInside(root, 'C:\\outside.txt'), /只接受项目内的相对路径/)
})

test('ls、read 和 grep 在项目内返回可读结果', async (t) => {
  const { root, outside } = await workspace(t)
  await mkdir(join(root, 'docs', 'sub'), { recursive: true })
  await writeFile(join(root, 'docs', 'a.md'), 'alpha one\nbeta two\n')
  await writeFile(join(root, 'docs', 'sub', 'b.md'), 'ALPHA nested\n')
  await writeFile(join(outside, 'secret.txt'), 'alpha outside\n')
  await symlink(join(outside, 'secret.txt'), join(root, 'docs', 'leak.md'))

  const listing = await runTool(root, 'ls', { path: '.' })
  assert.equal(listing.ok, true)
  assert.match(listing.text, /^\$ ls \.\ndocs\/$/m)

  const read = await runTool(root, 'read', { path: 'docs/a.md', offset: 2, limit: 1 })
  assert.equal(read.ok, true)
  assert.match(read.text, /^\$ read docs\/a\.md\n2│beta two$/m)

  const grep = await runTool(root, 'grep', { pattern: 'alpha', path: 'docs', glob: '.md' })
  assert.equal(grep.ok, true)
  assert.match(grep.text, /docs\/a\.md:1:alpha one/)
  assert.match(grep.text, /docs\/sub\/b\.md:1:ALPHA nested/)
  assert.doesNotMatch(grep.text, /outside/)
  assert.doesNotMatch(grep.text, /leak\.md/)
})

test('read 和 edit 拒绝指向项目外的符号链接', async (t) => {
  const { root, outside } = await workspace(t)
  const secret = join(outside, 'secret.txt')
  await writeFile(secret, 'outside secret\n')
  await symlink(secret, join(root, 'leak.txt'))

  const read = await runTool(root, 'read', { path: 'leak.txt' })
  assert.equal(read.ok, false)
  assert.match(read.text, /路径链接到了项目外面/)

  const edit = await runTool(root, 'edit', {
    path: 'leak.txt',
    old: 'outside',
    new: 'changed'
  })
  assert.equal(edit.ok, false)
  assert.match(edit.text, /路径链接到了项目外面/)
  assert.equal(await readFile(secret, 'utf8'), 'outside secret\n')
})

test('write 可创建嵌套文件，但不会沿符号链接写出项目根目录', async (t) => {
  const { root, outside } = await workspace(t)
  const created = await runTool(root, 'write', {
    path: 'notes/deep/entry.txt',
    content: 'inside\n'
  })
  assert.equal(created.ok, true)
  assert.equal(await readFile(join(root, 'notes', 'deep', 'entry.txt'), 'utf8'), 'inside\n')

  await symlink(outside, join(root, 'escape'))
  const escaped = await runTool(root, 'write', {
    path: 'escape/created.txt',
    content: 'must not exist\n'
  })
  assert.equal(escaped.ok, false)
  assert.match(escaped.text, /路径链接到了项目外面/)
  await expectMissing(join(outside, 'created.txt'))
})

test('edit 只替换唯一原文，缺失或重复时文件保持不变', async (t) => {
  const { root } = await workspace(t)
  const path = join(root, 'notes.txt')
  await writeFile(path, 'first\nunique\nlast\n')

  const edited = await runTool(root, 'edit', {
    path: 'notes.txt',
    old: 'unique',
    new: 'changed'
  })
  assert.equal(edited.ok, true)
  assert.equal(await readFile(path, 'utf8'), 'first\nchanged\nlast\n')

  const missing = await runTool(root, 'edit', {
    path: 'notes.txt',
    old: 'absent',
    new: 'x'
  })
  assert.equal(missing.ok, false)
  assert.match(missing.text, /找不到这段原文/)
  assert.equal(await readFile(path, 'utf8'), 'first\nchanged\nlast\n')

  await writeFile(path, 'repeat\nrepeat\n')
  const duplicate = await runTool(root, 'edit', {
    path: 'notes.txt',
    old: 'repeat',
    new: 'once'
  })
  assert.equal(duplicate.ok, false)
  assert.match(duplicate.text, /不止一次/)
  assert.equal(await readFile(path, 'utf8'), 'repeat\nrepeat\n')
})

test('必需参数缺失或类型错误时报错，写入不会被截断或写成 undefined', async (t) => {
  const { root } = await workspace(t)
  const writePath = join(root, 'kept.txt')
  const editPath = join(root, 'edit.txt')
  await writeFile(writePath, 'keep\n')
  await writeFile(editPath, 'old\n')

  const missingContent = await runTool(root, 'write', { path: 'kept.txt' })
  assert.deepEqual(missingContent, { ok: false, text: 'content 必须是字符串' })
  assert.equal(await readFile(writePath, 'utf8'), 'keep\n')

  const missingNew = await runTool(root, 'edit', {
    path: 'edit.txt',
    old: 'old'
  })
  assert.deepEqual(missingNew, { ok: false, text: 'new 必须是字符串' })
  assert.equal(await readFile(editPath, 'utf8'), 'old\n')

  const wrongReadPath = await runTool(root, 'read', { path: 42 })
  assert.deepEqual(wrongReadPath, { ok: false, text: 'path 必须是字符串' })

  const missingPattern = await runTool(root, 'grep', {})
  assert.deepEqual(missingPattern, { ok: false, text: 'pattern 必须是字符串' })

  const wrongGlob = await runTool(root, 'grep', { pattern: 'old', glob: false })
  assert.deepEqual(wrongGlob, { ok: false, text: 'glob 必须是字符串' })

  const wrongLsPath = await runTool(root, 'ls', { path: 1 })
  assert.deepEqual(wrongLsPath, { ok: false, text: 'path 必须是字符串' })
})

test('写前预览同样拒绝缺失 content/new，且不改动目标文件', async (t) => {
  const { root } = await workspace(t)
  const writePath = join(root, 'preview.txt')
  await writeFile(writePath, 'before\n')

  await assert.rejects(
    previewMutation(root, 'write', { path: 'preview.txt' }),
    /content 必须是字符串/
  )
  await assert.rejects(
    previewMutation(root, 'edit', { path: 'preview.txt', old: 'before' }),
    /new 必须是字符串/
  )
  assert.equal(await readFile(writePath, 'utf8'), 'before\n')
})

test('写前预览展示差异但不修改文件，越界预览直接失败', async (t) => {
  const { root } = await workspace(t)
  const path = join(root, 'draft.txt')
  await writeFile(path, 'old\ncontext\n')

  const editPreview = await previewMutation(root, 'edit', {
    path: 'draft.txt',
    old: 'old',
    new: 'new'
  })
  assert.match(editPreview.text, /--- a\/draft\.txt/)
  assert.match(editPreview.text, /-old/)
  assert.match(editPreview.text, /\+new/)
  assert.match(editPreview.fingerprint, /^[a-f0-9]{64}$/)
  assert.equal(await readFile(path, 'utf8'), 'old\ncontext\n')

  const writePreview = await previewMutation(root, 'write', {
    path: 'nested/new.txt',
    content: 'hello\n'
  })
  assert.match(writePreview.text, /--- \/dev\/null/)
  assert.match(writePreview.text, /\+hello/)
  assert.match(writePreview.fingerprint, /^[a-f0-9]{64}$/)
  await expectMissing(join(root, 'nested', 'new.txt'))

  const created = await runTool(
    root,
    'write',
    { path: 'nested/new.txt', content: 'hello\n' },
    { fingerprint: writePreview.fingerprint }
  )
  assert.equal(created.ok, true)
  assert.equal(await readFile(join(root, 'nested', 'new.txt'), 'utf8'), 'hello\n')

  await assert.rejects(
    previewMutation(root, 'write', { path: '../outside.txt', content: 'x' }),
    /路径跑到项目外面了/
  )
  await assert.rejects(
    previewMutation(root, 'ls', { path: '.' }),
    /没有可审批的变更/
  )
})

test('审批后目标被修改、创建或删除时取消写入并保留审批后的磁盘状态', async (t) => {
  const { root } = await workspace(t)
  const modifiedPath = join(root, 'modified.txt')
  const createdPath = join(root, 'created.txt')
  const deletedPath = join(root, 'deleted.txt')
  await writeFile(modifiedPath, 'before\n')
  await writeFile(deletedPath, 'before\n')

  const modified = await previewMutation(root, 'write', {
    path: 'modified.txt',
    content: 'agent\n'
  })
  await writeFile(modifiedPath, 'concurrent edit\n')
  const modifiedResult = await runTool(
    root,
    'write',
    { path: 'modified.txt', content: 'agent\n' },
    { fingerprint: modified.fingerprint }
  )
  assert.deepEqual(modifiedResult, {
    ok: false,
    text: '文件在审批后发生变化，已取消写入；重新读取后再改'
  })
  assert.equal(await readFile(modifiedPath, 'utf8'), 'concurrent edit\n')

  const created = await previewMutation(root, 'write', {
    path: 'created.txt',
    content: 'agent\n'
  })
  await writeFile(createdPath, 'created concurrently\n')
  const createdResult = await runTool(
    root,
    'write',
    { path: 'created.txt', content: 'agent\n' },
    { fingerprint: created.fingerprint }
  )
  assert.deepEqual(createdResult, {
    ok: false,
    text: '文件在审批后发生变化，已取消写入；重新读取后再改'
  })
  assert.equal(await readFile(createdPath, 'utf8'), 'created concurrently\n')

  const deleted = await previewMutation(root, 'write', {
    path: 'deleted.txt',
    content: 'agent\n'
  })
  await rm(deletedPath)
  const deletedResult = await runTool(
    root,
    'write',
    { path: 'deleted.txt', content: 'agent\n' },
    { fingerprint: deleted.fingerprint }
  )
  assert.deepEqual(deletedResult, {
    ok: false,
    text: '文件在审批后发生变化，已取消写入；重新读取后再改'
  })
  await expectMissing(deletedPath)
})

test('审批指纹覆盖完整内容，不受 16k 预览截断影响', async (t) => {
  const { root } = await workspace(t)
  const content = `${'x'.repeat(20_000)}\n`
  const preview = await previewMutation(root, 'write', {
    path: 'large.txt',
    content
  })

  assert.match(preview.text, /审批预览已截断/)
  assert.match(preview.fingerprint, /^[a-f0-9]{64}$/)

  const result = await runTool(root, 'write', { path: 'large.txt', content }, { fingerprint: preview.fingerprint })
  assert.equal(result.ok, true)
  assert.equal(await readFile(join(root, 'large.txt'), 'utf8'), content)
})

test('未知工具返回明确错误而不抛出', async (t) => {
  const { root } = await workspace(t)
  const result = await runTool(root, 'shell', { command: 'pwd' })

  assert.deepEqual(result, { ok: false, text: '没有这个工具：shell' })
})

test('UTF-16 文件按原编码读写，BOM 和其余字节不变', async (t) => {
  const { root } = await workspace(t)
  const original = Buffer.from('\ufeff标题\r\n正文\r\n', 'utf16le')
  await writeFile(join(root, 'utf16.txt'), original)

  const read = await runTool(root, 'read', { path: 'utf16.txt' })
  assert.equal(read.ok, true)
  assert.match(read.text, /UTF-16 LE/)
  assert.match(read.text, /正文/)

  const preview = await previewMutation(root, 'edit', {
    path: 'utf16.txt',
    old: '正文',
    new: '改好'
  })
  assert.match(preview.text, /\+改好/)
  const result = await runTool(
    root,
    'edit',
    { path: 'utf16.txt', old: '正文', new: '改好' },
    { fingerprint: preview.fingerprint }
  )
  assert.equal(result.ok, true)
  assert.match(result.text, /UTF-16 LE/)
  assert.deepEqual(await readFile(join(root, 'utf16.txt')), Buffer.from('\ufeff标题\r\n改好\r\n', 'utf16le'))
})

test('GB18030 文件读出解码后的文字，改回同样的编码，未动的字节不变', async (t) => {
  const { root } = await workspace(t)
  const original = encodeText('第一行\r\n第二行\r\n第三行\r\n', 'gb18030')
  await writeFile(join(root, 'notes.txt'), original)

  const read = await runTool(root, 'read', { path: 'notes.txt' })
  assert.equal(read.ok, true)
  assert.match(read.text, /· GB18030/)
  assert.match(read.text, /2│第二行/)

  const preview = await previewMutation(root, 'edit', {
    path: 'notes.txt',
    old: '第二行',
    new: '新的一行\n再一行'
  })
  assert.match(preview.text, /\+新的一行/)
  const result = await runTool(
    root,
    'edit',
    { path: 'notes.txt', old: '第二行', new: '新的一行\n再一行' },
    { fingerprint: preview.fingerprint }
  )
  assert.equal(result.ok, true)
  assert.match(result.text, /GB18030/)
  const expected = encodeText('第一行\r\n新的一行\r\n再一行\r\n第三行\r\n', 'gb18030')
  assert.deepEqual(await readFile(join(root, 'notes.txt')), expected)
  // The unchanged head keeps its exact bytes, including CRLF.
  assert.deepEqual(expected.subarray(0, 8), original.subarray(0, 8))
})

test('write 覆盖 GB18030 文件保持编码；新文件总是 UTF-8', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'legacy.txt'), encodeText('旧内容\n', 'gb18030'))

  const preview = await previewMutation(root, 'write', {
    path: 'legacy.txt',
    content: '新的内容\n'
  })
  assert.match(preview.text, /-旧内容/)
  const result = await runTool(
    root,
    'write',
    { path: 'legacy.txt', content: '新的内容\n' },
    { fingerprint: preview.fingerprint }
  )
  assert.equal(result.ok, true)
  assert.match(result.text, /GB18030/)
  assert.deepEqual(await readFile(join(root, 'legacy.txt')), encodeText('新的内容\n', 'gb18030'))

  const fresh = await runTool(root, 'write', { path: 'fresh.txt', content: '新的内容\n' })
  assert.equal(fresh.ok, true)
  assert.doesNotMatch(fresh.text, /GB18030|UTF-16/)
  assert.deepEqual(await readFile(join(root, 'fresh.txt')), Buffer.from('新的内容\n', 'utf8'))
})

test('GB18030 文件写不进四字节区的字符，审批之前就明确报错', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'legacy.txt'), encodeText('旧内容\n', 'gb18030'))

  await assert.rejects(
    previewMutation(root, 'write', { path: 'legacy.txt', content: '😀\n' }),
    /GB18030 两字节区里没有字符「😀」（U\+1F600）/
  )
  const preview = await previewMutation(root, 'edit', {
    path: 'legacy.txt',
    old: '旧内容',
    new: '新内容'
  })
  await assert.rejects(
    previewMutation(root, 'edit', { path: 'legacy.txt', old: '旧内容', new: '😀' }),
    /GB18030 两字节区里没有字符/
  )
  // The original bytes are untouched by either refusal.
  assert.deepEqual(await readFile(join(root, 'legacy.txt')), encodeText('旧内容\n', 'gb18030'))
  assert.ok(preview.fingerprint)
})

test('grep 在 GB18030 文件里按解码后的文字命中', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'gbk.txt'), encodeText('第一行\n第二行 关键词\n', 'gb18030'))

  const result = await runTool(root, 'grep', { pattern: '关键词' })
  assert.equal(result.ok, true)
  assert.match(result.text, /gbk\.txt:2:第二行 关键词/)
})

test('find 按 glob 找文件：文件名、路径、排序、忽略和上限说明', async (t) => {
  const { root, outside: outsideDir } = await workspace(t)
  await mkdir(join(root, 'src', 'deep'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
  await mkdir(join(root, '.hidden'), { recursive: true })
  await writeFile(join(root, 'a.ts'), '')
  await writeFile(join(root, 'src', 'b.ts'), '')
  await writeFile(join(root, 'src', 'deep', 'test-one.ts'), '')
  await writeFile(join(root, 'src', 'deep', 'c.js'), '')
  await writeFile(join(root, 'node_modules', 'pkg', 'index.ts'), '')
  await writeFile(join(root, '.hidden', 'secret.ts'), '')
  await writeFile(join(root, '.dot.ts'), '')
  await writeFile(join(root, 'README.MD'), '')

  const all = await runTool(root, 'find', { pattern: '*.ts' })
  assert.equal(all.ok, true)
  assert.deepEqual(all.text.split('\n').slice(1), ['a.ts', 'src/b.ts', 'src/deep/test-one.ts'])

  const nested = await runTool(root, 'find', { pattern: 'src/**/test*' })
  assert.deepEqual(nested.text.split('\n').slice(1), ['src/deep/test-one.ts'])

  const globstar = await runTool(root, 'find', { pattern: '**/*.ts' })
  assert.deepEqual(globstar.text.split('\n').slice(1), ['a.ts', 'src/b.ts', 'src/deep/test-one.ts'])

  // Case-insensitive, like grep.
  const upper = await runTool(root, 'find', { pattern: '*.md' })
  assert.deepEqual(upper.text.split('\n').slice(1), ['README.MD'])

  // Hidden files and folders need the flag; dependency folders are always skipped.
  assert.doesNotMatch(all.text, /\.dot\.ts|\.hidden/)
  const hidden = await runTool(root, 'find', { pattern: '*.ts', hidden: true })
  assert.match(hidden.text, /\.dot\.ts/)
  assert.match(hidden.text, /\.hidden\/secret\.ts/)
  assert.doesNotMatch(hidden.text, /node_modules/)

  const none = await runTool(root, 'find', { pattern: '*.rs' })
  assert.match(none.text, /没有命中/)
  const bad = await runTool(root, 'find', { pattern: 42 })
  assert.equal(bad.ok, false)
  assert.match(bad.text, /pattern 必须是字符串/)

  // Path confinement is the same as every other tool.
  const outside = await runTool(root, 'find', { pattern: '*', path: '../..' })
  assert.equal(outside.ok, false)
  assert.match(outside.text, /路径跑到项目外面了/)

  // A subpath narrows the walk and is still shown root-relative.
  const under = await runTool(root, 'find', { pattern: '*.ts', path: 'src' })
  assert.deepEqual(under.text.split('\n').slice(1), ['src/b.ts', 'src/deep/test-one.ts'])
  // Pointing straight at a hidden folder is explicit enough to look inside.
  const inside = await runTool(root, 'find', { pattern: '*.ts', path: '.hidden' })
  assert.deepEqual(inside.text.split('\n').slice(1), ['.hidden/secret.ts'])

  // A link to the outside is never followed, like every other tool.
  await writeFile(join(outsideDir, 'secret.ts'), '')
  await symlink(outsideDir, join(root, 'link'))
  const linked = await runTool(root, 'find', { pattern: '*.ts' })
  assert.doesNotMatch(linked.text, /secret/)
  assert.doesNotMatch(linked.text, /link/)
})

test('find 到结果上限时说明结果不完整', async (t) => {
  const { root } = await workspace(t)
  for (let index = 0; index < 301; index += 1)
    await writeFile(join(root, `f${String(index).padStart(3, '0')}.txt`), '')
  const result = await runTool(root, 'find', { pattern: '*.txt' })
  assert.equal(
    result.text.split('\n').filter((line) => /^f\d{3}\.txt$/.test(line)).length,
    300
  )
  assert.match(result.text, /到 300 条就停了/)
  assert.match(result.text, /缩小 path 或 pattern/)
})

test('read 的 offset/limit 必须是数字，越界会说明总行数', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'short.md'), 'a\nb\nc')

  const badLimit = await runTool(root, 'read', { path: 'short.md', limit: 'all' })
  assert.equal(badLimit.ok, false)
  assert.match(badLimit.text, /limit 必须是大于 0 的数字/)

  const badOffset = await runTool(root, 'read', { path: 'short.md', offset: -2 })
  assert.match(badOffset.text, /offset 必须是大于 0 的数字/)

  const past = await runTool(root, 'read', { path: 'short.md', offset: 99 })
  assert.match(past.text, /文件只有 3 行/)

  const ok = await runTool(root, 'read', { path: 'short.md', offset: 2, limit: 1 })
  assert.match(ok.text, /2│b/)
})

test('写入不留下临时文件，原文件被替换而不是被截断', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'notes.md'), 'old\n')

  const first = await previewMutation(root, 'write', { path: 'notes.md', content: 'new\n' })
  const result = await runTool(root, 'write', { path: 'notes.md', content: 'new\n' }, { fingerprint: first.fingerprint })
  assert.equal(result.ok, true)
  assert.equal(await readFile(join(root, 'notes.md'), 'utf8'), 'new\n')
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.endsWith('.tmp')),
    []
  )
})

test('write 的路径里有一段是文件时报清楚，而不是 Node 原文', async (t) => {
  const { root } = await workspace(t)
  await writeFile(join(root, 'notes.txt'), 'x\n')

  const result = await runTool(root, 'write', { path: 'notes.txt/deep.md', content: 'y\n' })
  assert.equal(result.ok, false)
  assert.match(result.text, /路径里有一段不是文件夹：notes\.txt\/deep\.md/)
  assert.doesNotMatch(result.text, /ENOTDIR|EEXIST|mkdir/)
  await assert.rejects(
    previewMutation(root, 'write', { path: 'notes.txt/deep.md', content: 'y\n' }),
    /路径里有一段不是文件夹/
  )
  assert.equal(await readFile(join(root, 'notes.txt'), 'utf8'), 'x\n')
})

test('覆盖已有文件保留权限位', async (t) => {
  const { root } = await workspace(t)
  const path = join(root, 'run.sh')
  await writeFile(path, '#!/bin/sh\necho old\n')
  await chmod(path, 0o755)

  const preview = await previewMutation(root, 'write', {
    path: 'run.sh',
    content: '#!/bin/sh\necho new\n'
  })
  const result = await runTool(
    root,
    'write',
    { path: 'run.sh', content: '#!/bin/sh\necho new\n' },
    { fingerprint: preview.fingerprint }
  )
  assert.equal(result.ok, true)
  assert.equal(await readFile(path, 'utf8'), '#!/bin/sh\necho new\n')
  assert.equal((await stat(path)).mode & 0o777, 0o755)
})

test('CRLF 文件用 read 看到的 LF 原文也能改，未动的行尾一个字节不变', async (t) => {
  const { root } = await workspace(t)
  const path = join(root, 'crlf.md')
  await writeFile(path, '第一行\r\n第二行\r\n第三行\r\n')
  assert.match((await runTool(root, 'read', { path: 'crlf.md' })).text, /2│第二行/)

  const preview = await previewMutation(root, 'edit', {
    path: 'crlf.md',
    old: '第二行',
    new: '新的一行\n再一行'
  })
  assert.match(preview.text, /\+新的一行/)
  const result = await runTool(
    root,
    'edit',
    { path: 'crlf.md', old: '第二行', new: '新的一行\n再一行' },
    { fingerprint: preview.fingerprint }
  )
  assert.equal(result.ok, true)
  assert.equal(await readFile(path, 'utf8'), '第一行\r\n新的一行\r\n再一行\r\n第三行\r\n')

  // A multi-line old text copied without the invisible \r matches too.
  const across = await runTool(root, 'edit', {
    path: 'crlf.md',
    old: '新的一行\n再一行',
    new: 'X\nY'
  })
  assert.equal(across.ok, true)
  assert.equal(await readFile(path, 'utf8'), '第一行\r\nX\r\nY\r\n第三行\r\n')
})

test('CRLF 文件里重复的原文仍然拒绝，不会猜一处', async (t) => {
  const { root } = await workspace(t)
  const path = join(root, 'twice.md')
  await writeFile(path, 'same\r\nsame\r\n')

  const result = await runTool(root, 'edit', { path: 'twice.md', old: 'same', new: 'once' })
  assert.equal(result.ok, false)
  assert.match(result.text, /不止一次/)
  assert.equal(await readFile(path, 'utf8'), 'same\r\nsame\r\n')
})

test('read 拒绝二进制文件，不把替换字符塞给模型', async (t) => {
  const { root } = await workspace(t)
  await writeFile(
    join(root, 'logo.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
  )
  const png = await runTool(root, 'read', { path: 'logo.png' })
  assert.equal(png.ok, false)
  assert.match(png.text, /不是文本文件/)

  // UTF-16 with a BOM is text now: decoded, labelled, and not shown as mojibake.
  await writeFile(join(root, 'utf16.txt'), Buffer.from('\ufefftitle\n', 'utf16le'))
  const utf16 = await runTool(root, 'read', { path: 'utf16.txt' })
  assert.equal(utf16.ok, true)
  assert.match(utf16.text, /UTF-16 LE/)
  assert.match(utf16.text, /title/)
  // A file with NULs and no telltale BOM is still binary.
  await writeFile(join(root, 'raw.bin'), Buffer.from([0x74, 0x00, 0x00, 0x01]))
  assert.match((await runTool(root, 'read', { path: 'raw.bin' })).text, /不是文本文件/)
})

test('grep 到命中上限时说明结果不完整，而不是假装搜完了', async (t) => {
  const { root } = await workspace(t)
  for (let index = 0; index < 81; index += 1)
    await writeFile(join(root, `f${String(index).padStart(3, '0')}.md`), 'needle\n')

  const result = await runTool(root, 'grep', { pattern: 'needle' })
  assert.equal(result.ok, true)
  assert.equal(result.text.split('\n').filter((line) => line.includes(':1:')).length, 80)
  assert.match(result.text, /到 80 条命中就停了/)
  assert.match(result.text, /缩小 path 或 glob/)
})

test('grep 的长行保留命中位置，并标出前后被截掉', async (t) => {
  const { root } = await workspace(t)
  await writeFile(
    join(root, 'long.md'),
    `${'x'.repeat(300)}needle${'y'.repeat(300)}\n`
  )

  const result = await runTool(root, 'grep', { pattern: 'needle', glob: 'long' })
  assert.equal(result.ok, true)
  const hit = result.text.split('\n').at(-1)
  assert.ok(hit.includes('needle'))
  assert.ok(hit.startsWith('long.md:1:…'))
  assert.ok(hit.endsWith('…'))
})
