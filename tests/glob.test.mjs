import assert from 'node:assert/strict'
import test from 'node:test'

import { compileGlob } from '../src/main/glob.ts'

const matches = (pattern, path) => compileGlob(pattern).test(path)

test('star stays inside one folder, globstar crosses folders', () => {
  assert.equal(matches('src/*.ts', 'src/a.ts'), true)
  assert.equal(matches('src/*.ts', 'src/deep/a.ts'), false)
  assert.equal(matches('src/**/*.ts', 'src/a.ts'), true)
  assert.equal(matches('src/**/*.ts', 'src/deep/a.ts'), true)
  assert.equal(matches('src/**/*.ts', 'src/deep/er/a.ts'), true)
  assert.equal(matches('src/**', 'src/deep/a.ts'), true)
})

test('a pattern without a slash matches the file name anywhere', () => {
  assert.equal(matches('*.ts', 'a.ts'), true)
  assert.equal(matches('*.ts', 'src/deep/a.ts'), true)
  assert.equal(matches('*.ts', 'src/a.tsx'), false)
  // With a slash it is the project-relative path that must match.
  assert.equal(matches('src/*.ts', 'a.ts'), false)
})

test('globstar can stand for no folder at all', () => {
  assert.equal(matches('**/*.ts', 'a.ts'), true)
  assert.equal(matches('**/a.md', 'a.md'), true)
  assert.equal(matches('**/a.md', 'x/y/a.md'), true)
})

test('question mark is one character, both are case-insensitive', () => {
  assert.equal(matches('a?.md', 'ab.md'), true)
  assert.equal(matches('a?.md', 'a.md'), false)
  assert.equal(matches('a?.md', 'a/b.md'), false)
  assert.equal(matches('*.MD', 'readme.md'), true)
  assert.equal(matches('README.md', 'readme.MD'), true)
})

test('everything else is literal, including regex metacharacters', () => {
  assert.equal(matches('a.b', 'a.b'), true)
  assert.equal(matches('a.b', 'axb'), false)
  assert.equal(matches('a(1).md', 'a(1).md'), true)
  assert.equal(matches('a[1].md', 'a[1].md'), true)
  assert.equal(matches('a+$', 'a+$'), true)
  assert.equal(matches('a\\b', 'a\\b'), true)
})

test('leading ./, trailing slashes and blank spaces are tolerated', () => {
  assert.equal(matches('./src/*.ts', 'src/a.ts'), true)
  assert.equal(matches('src/*.ts/', 'src/a.ts'), true)
  assert.equal(matches('  *.ts  ', 'a.ts'), true)
  assert.equal(matches('*.ts', 'src/a.ts/'), false)
})
