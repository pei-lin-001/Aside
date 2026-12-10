import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PROJECT_INSTRUCTIONS_MAX,
  systemPromptFor
} from '../src/shared/prompts.ts'
import { projectScope } from '../src/shared/docRef.ts'
import { requestPlan } from '../src/renderer/src/documentContext.ts'
import { promptReserve } from '../src/renderer/src/session.ts'

const main = '主对话的题目。'
const figure = '图示的契约。'
const sandbox = '你在项目文件夹里工作：根目录是 /tmp/alpha。'

test('项目指令在沙箱之后、图示契约之前，空值等于没有', () => {
  const prompts = { main, figure }
  const none = systemPromptFor({ root: '/tmp/alpha', prompts })
  assert.equal(systemPromptFor({ root: '/tmp/alpha', prompts, instructions: '' }), none)
  assert.equal(systemPromptFor({ root: '/tmp/alpha', prompts, instructions: '   \n ' }), none)

  const set = systemPromptFor({ root: '/tmp/alpha', prompts, instructions: '先跑测试再改代码。' })
  assert.ok(set.includes('先跑测试再改代码。'))
  assert.ok(set.indexOf(sandbox) < set.indexOf('先跑测试再改代码。'))
  // The figure contract stays last: it is the most task-specific block.
  assert.ok(set.indexOf('先跑测试再改代码。') < set.indexOf(figure))
  // The main layer is still the opening.
  assert.ok(set.startsWith(main))
})

test('项目指令进请求的固定成本，改项目就换一套指令', () => {
  const projects = [
    { id: 'p1', name: 'alpha', root: '/tmp/alpha', createdAt: 1, instructions: '甲项目的规矩。' },
    { id: 'p2', name: 'beta', root: '/tmp/beta', createdAt: 2, instructions: '乙项目的规矩。' }
  ]
  const before = projectScope(projects, { projectId: 'p1' })
  assert.deepEqual(before, { root: '/tmp/alpha', instructions: '甲项目的规矩。' })
  const after = projectScope(projects, { projectId: 'p2' })
  assert.deepEqual(after, { root: '/tmp/beta', instructions: '乙项目的规矩。' })
  assert.equal(systemPromptFor(after).includes('甲项目的规矩。'), false)

  const plan = requestPlan(after)
  assert.equal(plan.base, promptReserve(after))
  assert.ok(plan.base > requestPlan({ root: '/tmp/beta' }).base)

  // A project without instructions contributes nothing, and a blank one is the
  // same as absent.
  assert.deepEqual(projectScope([{ id: 'p3', name: 'gamma', root: '/tmp/gamma', createdAt: 3 }], { projectId: 'p3' }), {
    root: '/tmp/gamma'
  })
  assert.deepEqual(
    projectScope(
      [{ id: 'p3', name: 'gamma', root: '/tmp/gamma', createdAt: 3, instructions: '  ' }],
      { projectId: 'p3' }
    ),
    { root: '/tmp/gamma' }
  )
  assert.equal(PROJECT_INSTRUCTIONS_MAX, 8000)
})
