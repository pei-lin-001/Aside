// Which renderer a project file gets, from its extension alone: markdown only
// when the name says so, and a shiki language only when one exists.

import assert from 'node:assert/strict'
import test from 'node:test'

import { codeLang, extensionOf, markdownFile } from '../src/renderer/src/projectFiles.ts'

test('只有 .md / .markdown / .mdx 走 Markdown 管道', () => {
  for (const path of ['README.md', 'docs/a.markdown', 'src/page.mdx', 'notes/x.MD']) {
    assert.equal(markdownFile(path), true, path)
  }
  // Plain text keeps its own characters: markdown would turn `#` and `|` into
  // headings and tables.
  for (const path of ['a.txt', 'build.log', '.env', 'data.csv', 'store.ts', 'docs/', 'md']) {
    assert.equal(markdownFile(path), false, path)
  }
})

test('扩展名取最后一段路径，不看目录里的点', () => {
  assert.equal(extensionOf('src/a.ts'), 'ts')
  assert.equal(extensionOf('src/a.TSX'), 'tsx')
  assert.equal(extensionOf('C:\\proj\\a.py'), 'py')
  assert.equal(extensionOf('dir.with.dots/a'), '')
  assert.equal(extensionOf('a'), '')
  assert.equal(extensionOf(''), '')
  // A dotfile has a name, not an extension.
  assert.equal(extensionOf('.env'), '')
  assert.equal(extensionOf('src/.gitignore'), '')
})

test('代码按扩展名换 shiki 语言，查不到是 text', () => {
  assert.equal(codeLang('src/a.ts'), 'ts')
  assert.equal(codeLang('src/a.tsx'), 'tsx')
  assert.equal(codeLang('src/a.py'), 'python')
  assert.equal(codeLang('src/a.rs'), 'rust')
  assert.equal(codeLang('src/a.cs'), 'csharp')
  assert.equal(codeLang('src/a.kt'), 'kotlin')
  assert.equal(codeLang('src/a.yml'), 'yaml')
  assert.equal(codeLang('src/a.sh'), 'bash')
  assert.equal(codeLang('src/a.cc'), 'cpp')
  assert.equal(codeLang('src/a.patch'), 'diff')
  assert.equal(codeLang('src/a.log'), 'log')
  assert.equal(codeLang('a.txt'), 'text')
  assert.equal(codeLang('LICENSE'), 'text')
  assert.equal(codeLang('.env'), 'text')
  assert.equal(codeLang('data.unknown'), 'text')
})
