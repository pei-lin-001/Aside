import assert from 'node:assert/strict'
import test from 'node:test'

import { canOpenProjectFile } from '../src/shared/docRef.ts'
import { moveSessionProject, moveTargets } from '../src/shared/sessionRows.ts'

const session = (projectId) => ({
  id: 'conv',
  title: '一条对话',
  createdAt: 10,
  updatedAt: 20,
  ...(projectId === undefined ? {} : { projectId }),
  pinnedAt: 5,
  nodes: {},
  threads: { 'th-main': { id: 'th-main', parentThreadId: null, nodeIds: [], createdAt: 10 } },
  mainThreadId: 'th-main'
})

test('移到项目只改 projectId：时间、置顶、内容都不动', () => {
  const before = session()
  const moved = moveSessionProject(before, 'p1')
  assert.equal(moved.projectId, 'p1')
  assert.equal(moved.updatedAt, before.updatedAt, 'updatedAt 不变')
  assert.equal(moved.pinnedAt, before.pinnedAt, 'pinnedAt 不变')
  assert.equal(moved.title, before.title)
  assert.equal(moved.nodes, before.nodes)
  assert.equal(before.projectId, undefined, '原对象没有被改写')

  const back = moveSessionProject(moved, null)
  assert.equal(back.projectId, undefined)
  assert.equal(back.updatedAt, moved.updatedAt)
  assert.equal(back.pinnedAt, 5)
})

test('移动的边界：同一项目不动、空字符串等于移出', () => {
  const inP1 = session('p1')
  assert.equal(moveSessionProject(inP1, 'p1'), inP1, '同一项目是 no-op')
  assert.equal(moveSessionProject(inP1, '').projectId, undefined, '空字符串是移出')
  assert.equal(moveSessionProject(inP1, undefined).projectId, undefined)
  assert.equal(moveSessionProject(session(), '').projectId, undefined)
})

test('子菜单列出其他项目、最后是移出项目', () => {
  const projects = [
    { id: 'p1', name: '甲' },
    { id: 'p2', name: '乙' },
    { id: 'p3', name: '丙' }
  ]
  assert.deepEqual(moveTargets(projects, undefined), [
    { kind: 'project', id: 'p1', name: '甲' },
    { kind: 'project', id: 'p2', name: '乙' },
    { kind: 'project', id: 'p3', name: '丙' }
  ])
  assert.deepEqual(moveTargets(projects, 'p2'), [
    { kind: 'project', id: 'p1', name: '甲' },
    { kind: 'project', id: 'p3', name: '丙' },
    { kind: 'out' }
  ])
  assert.deepEqual(moveTargets(projects, 'gone'), [
    { kind: 'project', id: 'p1', name: '甲' },
    { kind: 'project', id: 'p2', name: '乙' },
    { kind: 'project', id: 'p3', name: '丙' }
  ])
})

test('没有项目时：松散对话没有子菜单，项目里的对话只有移出', () => {
  assert.deepEqual(moveTargets([], undefined), [])
  assert.deepEqual(moveTargets([], 'p1'), [])
  assert.deepEqual(moveTargets([{ id: 'p1', name: '甲' }], 'p1'), [{ kind: 'out' }])
})

test('移动后指向旧项目的文件链接不再可打开，新项目的可以', () => {
  const moved = moveSessionProject(session(), 'pB')
  assert.equal(canOpenProjectFile(moved, 'pA'), false, '旧项目链接只留文字')
  assert.equal(canOpenProjectFile(moved, 'pB'), true)
  const back = moveSessionProject(moved, null)
  assert.equal(canOpenProjectFile(back, 'pB'), false, '移出后旧项目的链接也不开')
})
