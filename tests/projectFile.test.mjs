import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fileAfterSwitch,
  forgetLastFile,
  lastFileOf,
  rememberLastFile
} from '../src/renderer/src/projectFile.ts'

const file = (projectId, path) => ({ kind: 'file', projectId, path })
const open = (projectId, path) => ({ kind: 'file', doc: file(projectId, path) })
const conversation = { kind: 'conversation' }

function memory(initial) {
  const values = new Map(Object.entries(initial ?? {}))
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  }
}

// (a) The header's + creates a conversation in the same project; the file is
// already that project's file, so nothing about it moves.
test('同项目里新建对话：打开的文件保持原样', () => {
  const view = open('P', 'docs/a.md')
  assert.deepEqual(
    fileAfterSwitch({
      view,
      projectId: 'P',
      lastFile: file('P', 'docs/b.md'),
      browser: null
    }).file,
    'keep'
  )
})

// (b) P2 → P1 inside one project is the same rule: the file belongs to the
// project, not to the conversation that opened it.
test('同项目内切换对话：不关闭也不再打开另一份文件', () => {
  const view = open('P', 'docs/a.md')
  assert.equal(
    fileAfterSwitch({
      view,
      projectId: 'P',
      lastFile: file('P', 'docs/a.md'),
      browser: null
    }).file,
    'keep'
  )
})

// (c) A plain conversation has no project, so the file closes there. Coming
// back restores the project's remembered file (scroll and zoom are keyed by
// docKey and are therefore the same file's memory).
test('离开项目关闭文件，回到项目恢复记住的文件', () => {
  const view = open('P', 'docs/a.md')
  assert.equal(
    fileAfterSwitch({
      view,
      projectId: undefined,
      lastFile: undefined,
      browser: null
    }).file,
    'close'
  )
  assert.deepEqual(
    fileAfterSwitch({
      view: conversation,
      projectId: 'P',
      lastFile: file('P', 'docs/a.md'),
      browser: null
    }).file,
    { restore: file('P', 'docs/a.md') }
  )
})

// (d) Another project closes P's file and brings back Q's last one; a project
// with no remembered file leaves the conversation in the middle column.
test('换到另一个项目：关闭原文件，恢复该项目的文件', () => {
  const view = open('P', 'docs/a.md')
  assert.deepEqual(
    fileAfterSwitch({
      view,
      projectId: 'Q',
      lastFile: file('Q', 'src/q.ts'),
      browser: null
    }).file,
    { restore: file('Q', 'src/q.ts') }
  )
  assert.equal(
    fileAfterSwitch({
      view,
      projectId: 'Q',
      lastFile: undefined,
      browser: null
    }).file,
    'close'
  )
})

// (e) A removed project is no longer the target of any conversation, and a
// missing file never became (or stopped being) the remembered one.
test('项目或文件没了：什么都不恢复', () => {
  assert.equal(
    fileAfterSwitch({
      view: open('P', 'docs/a.md'),
      projectId: undefined,
      lastFile: file('P', 'docs/a.md'),
      browser: null
    }).file,
    'close'
  )
  assert.equal(
    fileAfterSwitch({
      view: conversation,
      projectId: 'P',
      lastFile: undefined,
      browser: null
    }).file,
    'close'
  )
  // A remembered file of another project is not a candidate either.
  assert.equal(
    fileAfterSwitch({
      view: conversation,
      projectId: 'P',
      lastFile: file('Q', 'src/q.ts'),
      browser: null
    }).file,
    'close'
  )
})

// (f) The rail popover is project-scoped too: it stays inside one project and
// closes when the conversation moves to another or to no project.
test('弹出层跟随项目：同项目留着，离开就关', () => {
  assert.equal(
    fileAfterSwitch({
      view: conversation,
      projectId: 'P',
      lastFile: undefined,
      browser: { projectId: 'P' }
    }).browser,
    'keep'
  )
  assert.equal(
    fileAfterSwitch({
      view: conversation,
      projectId: 'Q',
      lastFile: undefined,
      browser: { projectId: 'P' }
    }).browser,
    'close'
  )
  assert.equal(
    fileAfterSwitch({
      view: conversation,
      projectId: undefined,
      lastFile: undefined,
      browser: { projectId: 'P' }
    }).browser,
    'close'
  )
})

test('每个项目记住最后打开的文件，去重、规范化、可忘记', () => {
  const store = memory()
  rememberLastFile(store, 'P', './docs//a.md')
  rememberLastFile(store, 'Q', 'src/q.ts')
  assert.equal(lastFileOf(store, 'P'), 'docs/a.md')
  assert.equal(lastFileOf(store, 'Q'), 'src/q.ts')
  rememberLastFile(store, 'P', 'docs/b.md')
  assert.equal(lastFileOf(store, 'P'), 'docs/b.md')
  forgetLastFile(store, 'P')
  assert.equal(lastFileOf(store, 'P'), undefined)
  assert.equal(lastFileOf(store, 'Q'), 'src/q.ts')
})

test('坏掉的记录不恢复任何文件', () => {
  const store = memory({ 'study:last-files': '{not json' })
  assert.equal(lastFileOf(store, 'P'), undefined)
  const wrongShape = memory({ 'study:last-files': JSON.stringify({ P: 42, Q: '' }) })
  assert.equal(lastFileOf(wrongShape, 'P'), undefined)
  assert.equal(lastFileOf(wrongShape, 'Q'), undefined)
})
