import assert from 'node:assert/strict'
import test from 'node:test'

import { backStep, popView, pushView, viewFor, VIEW_STACK_MAX } from '../src/renderer/src/view.ts'

test('没有正文的会话打开的是对话', () => {
  assert.deepEqual(viewFor({ id: 's1' }), { kind: 'conversation' })
})

test('挂了正文的会话打开的是那份正文', () => {
  const doc = { kind: 'file', projectId: 'p1', path: 'notes/一章.md' }
  assert.deepEqual(viewFor({ id: 's1', doc }), { kind: 'document', doc })
})

test('viewStack：压栈保留最近 20 条，弹栈给出上一步', () => {
  const step = (path) => ({ view: { kind: 'project', projectId: 'p1', path } })
  let stack = []
  for (let index = 0; index < VIEW_STACK_MAX + 5; index += 1) stack = pushView(stack, step(`d${index}`))
  assert.equal(stack.length, VIEW_STACK_MAX)
  // The oldest steps fall off the bottom; the newest is still last.
  assert.equal(stack[0].view.path, 'd5')
  assert.equal(stack.at(-1).view.path, `d${VIEW_STACK_MAX + 4}`)

  const popped = popView(stack)
  assert.deepEqual(popped.entry, step(`d${VIEW_STACK_MAX + 4}`))
  assert.equal(popped.stack.length, VIEW_STACK_MAX - 1)
  // Neither call rewrites the array it was given.
  assert.equal(stack.length, VIEW_STACK_MAX)

  // A conversation step carries the session back(); a project step does not.
  const conversation = { view: { kind: 'conversation' }, sessionId: 's1' }
  assert.deepEqual(pushView([], conversation), [conversation])
  assert.deepEqual(popView([conversation]).entry, conversation)

  assert.deepEqual(popView([]), { entry: undefined, stack: [] })
})

test('backStep：有历史就回到上一步，并把它从栈里取出', () => {
  const conversation = { view: { kind: 'conversation' }, sessionId: 's1' }
  const page = { view: { kind: 'project', projectId: 'p1', path: 'src' } }
  const doc = { view: { kind: 'document', doc: { kind: 'file', projectId: 'p1', path: 'src/a.ts' } } }
  assert.deepEqual(backStep(doc.view, [conversation, page]), {
    view: page.view,
    stack: [conversation]
  })
  // The conversation step carries the session it has to load again.
  assert.deepEqual(backStep(page.view, [conversation]), {
    view: conversation.view,
    sessionId: 's1',
    stack: []
  })
})

test('backStep：栈空时文件回到它所在的文件夹页面', () => {
  const file = (path) => ({ kind: 'file', projectId: 'p1', path })
  assert.deepEqual(backStep({ kind: 'document', doc: file('src/main/store.ts') }, []), {
    view: { kind: 'project', projectId: 'p1', path: 'src/main' },
    stack: []
  })
  // A file at the project root steps up to the root page itself.
  assert.deepEqual(backStep({ kind: 'document', doc: file('README.md') }, []), {
    view: { kind: 'project', projectId: 'p1', path: '' },
    stack: []
  })
  // The path is read the way every other key reads it.
  assert.deepEqual(backStep({ kind: 'document', doc: file('./docs//guide.md') }, []), {
    view: { kind: 'project', projectId: 'p1', path: 'docs' },
    stack: []
  })
})

test('backStep：项目页与对话没有上一步，不画返回也就不会是死按钮', () => {
  assert.equal(backStep({ kind: 'conversation' }, []), undefined)
  assert.equal(backStep({ kind: 'project', projectId: 'p1', path: '' }, []), undefined)
  // A paper or draft is not a project file, so it has no folder page either.
  const paper = { kind: 'document', doc: { kind: 'paper', paperId: 'x' } }
  assert.equal(backStep(paper, []), undefined)
})
