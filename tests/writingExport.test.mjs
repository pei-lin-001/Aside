import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  EXPORT_EXTENSION,
  baseNameOf,
  exporterFor,
  targetWithExtension,
  writeExportFiles
} from '../src/main/writing/export/index.ts'

/**
 * The export command's own rules, without an exporter: which name a chosen path
 * gets, who is asked for a format, and what happens to the files when one write
 * fails halfway.
 */

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-export-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

const bytes = (text) => new Uint8Array(Buffer.from(text, 'utf8'))

test('每个格式都有扩展名，四种格式都在', () => {
  assert.deepEqual(Object.keys(EXPORT_EXTENSION).sort(), ['docx', 'md', 'pdf', 'tex'])
  assert.equal(EXPORT_EXTENSION.docx, 'docx')
  assert.equal(EXPORT_EXTENSION.pdf, 'pdf')
  assert.equal(EXPORT_EXTENSION.tex, 'tex')
  assert.equal(EXPORT_EXTENSION.md, 'md')
})

test('保存对话框的名字：补上本格式的扩展名，别的扩展名换掉而不是追加', () => {
  assert.equal(targetWithExtension('/tmp/开题报告', 'docx'), '/tmp/开题报告.docx')
  assert.equal(targetWithExtension('/tmp/开题报告.docx', 'docx'), '/tmp/开题报告.docx')
  // The reader typed a name with another format's extension: the format wins,
  // because the file would not open otherwise.
  assert.equal(targetWithExtension('/tmp/开题报告.md', 'pdf'), '/tmp/开题报告.pdf')
  // A dot inside the name is not an extension.
  assert.equal(targetWithExtension('/tmp/开题报告.v2', 'md'), '/tmp/开题报告.v2.md')
  assert.equal(baseNameOf('/tmp/开题报告.docx'), '开题报告')
})

test('每个格式都有一张导出器；一张表，不按字符串找模块', () => {
  for (const format of ['docx', 'pdf', 'tex', 'md'])
    assert.equal(typeof exporterFor(format), 'function')
})

test('写入：主文件与伴随文件按顺序落地，目录自动建出来', async (t) => {
  const folder = await workspace(t)
  const written = await writeExportFiles(folder, [
    { path: '开题报告.docx', data: bytes('main') },
    { path: 'refs.bib', data: bytes('bib') },
    { path: 'figures/a.png', data: bytes('png') }
  ])
  assert.deepEqual(written, [
    join(folder, '开题报告.docx'),
    join(folder, 'refs.bib'),
    join(folder, 'figures', 'a.png')
  ])
  assert.equal(await readFile(join(folder, '开题报告.docx'), 'utf8'), 'main')
  assert.equal(await readFile(join(folder, 'figures', 'a.png'), 'utf8'), 'png')
})

test('写入失败：已经写下的文件被清掉，不留半截导出', async (t) => {
  const folder = await workspace(t)
  await assert.rejects(
    writeExportFiles(folder, [
      { path: 'main.tex', data: bytes('main') },
      { path: '../outside/bad.tex', data: bytes('x') }
    ]),
    /外面/
  )
  assert.deepEqual(await readdir(folder), [])
})

test('导出器给的路径不能跑到目标文件夹外面', async (t) => {
  const folder = await workspace(t)
  await assert.rejects(
    writeExportFiles(folder, [{ path: '/etc/passwd', data: bytes('x') }]),
    /外面/
  )
})
