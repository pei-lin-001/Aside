import assert from 'node:assert/strict'
import test from 'node:test'

import {
  presetFor,
  resolvePreset,
  resolveThinking,
  sendBlocker,
  usesMainPreset
} from '../src/renderer/src/presets.ts'

const preset = (id, extra = {}) => ({
  id,
  name: id,
  providerId: 'p1',
  model: `model-${id}`,
  temperature: 0,
  contextLimit: 0,
  thinking: '',
  ...extra
})

const settings = {
  providers: [],
  presets: [
    preset('main'),
    preset('branch', { thinking: 'high' }),
    preset('custom', { thinking: 'low' })
  ],
  mainPresetId: 'main',
  branchPresetId: 'branch',
  activeSessionId: null
}

test('线程的预设：自己的优先，否则主线用主预设、分支用分支预设', () => {
  assert.equal(presetFor(undefined, true, settings).id, 'main')
  assert.equal(presetFor(undefined, false, settings).id, 'branch')
  assert.equal(presetFor({ presetId: 'custom' }, true, settings).id, 'custom')
  assert.equal(presetFor({ presetId: 'custom' }, false, settings).id, 'custom')
  // An empty override is not an override.
  assert.equal(presetFor({ presetId: undefined }, false, settings).id, 'branch')
})

test('预设不存在时退回第一个，而不是没有模型', () => {
  assert.equal(presetFor({ presetId: 'gone' }, true, settings).id, 'main')
  assert.equal(presetFor(undefined, true, { ...settings, mainPresetId: 'gone' }).id, 'main')
  assert.equal(presetFor(undefined, true, { ...settings, presets: [] }), undefined)
})

test('思考档位：线程覆盖优先，其次预设，最后交给模型', () => {
  const session = {
    mainThreadId: 'main',
    threads: {
      main: { id: 'main', presetId: undefined, thinking: undefined },
      branch: { id: 'branch', presetId: undefined, thinking: 'max' }
    }
  }
  assert.equal(resolveThinking(session, settings, 'main'), '')
  assert.equal(resolveThinking(session, settings, 'branch'), 'max')
  assert.equal(resolvePreset(session, settings, 'main').id, 'main')
  assert.equal(resolvePreset(session, settings, 'branch').id, 'branch')
  assert.equal(
    resolveThinking({ ...session, threads: { main: { id: 'main' } } }, settings, 'main'),
    ''
  )
})

test('resolvePreset 对未知线程按主线/分支的默认取值', () => {
  const session = { mainThreadId: 'main', threads: {} }
  assert.equal(resolvePreset(session, settings, 'main').id, 'main')
  assert.equal(resolvePreset(session, settings, 'other').id, 'branch')
})

test('usesMainPreset：只有普通对话的主线程用主预设', () => {
  // A plain conversation's main thread is the main conversation.
  assert.equal(usesMainPreset('main', 'main', false), true)
  // A document's root is the whole-file aside's stand-in: it takes the branch preset.
  assert.equal(usesMainPreset('main', 'main', true), false)
  // Any other thread is a branch, with or without a document.
  assert.equal(usesMainPreset('aside', 'main', true), false)
  assert.equal(usesMainPreset('branch', 'main', false), false)
})

test('resolvePreset：文档会话的根线程走分支预设，整篇旁问自己选', () => {
  const document = {
    mainThreadId: 'main',
    doc: { kind: 'file', projectId: 'p1', path: 'a.md' },
    threads: {
      main: { id: 'main' },
      whole: { id: 'whole', presetId: 'custom' },
      aside: { id: 'aside' }
    }
  }
  assert.equal(resolvePreset(document, settings, 'main').id, 'branch')
  assert.equal(resolvePreset(document, settings, 'whole').id, 'custom')
  assert.equal(resolvePreset(document, settings, 'aside').id, 'branch')
  // The same table without a document keeps its main thread on the main preset.
  const plain = { ...document, doc: undefined }
  assert.equal(resolvePreset(plain, settings, 'main').id, 'main')
})

const provider = { id: 'p1', name: 'P1', kind: 'openai', baseURL: 'http://localhost:11434/v1' }
const withProvider = { ...settings, providers: [provider] }
const threadSession = (presetId) => ({
  mainThreadId: 'main',
  threads: { main: { id: 'main', presetId } }
})
const goToSettings = { label: '去设置', target: { kind: 'settings' } }

test('sendBlocker：预设和供应商都还在时放行', () => {
  assert.equal(sendBlocker(threadSession(undefined), withProvider, 'main'), null)
  assert.equal(sendBlocker(threadSession('custom'), withProvider, 'main'), null)
})

test('sendBlocker：线程选过的预设被删除时拒绝，不退回第一个', () => {
  const blocked = sendBlocker(threadSession('gone'), withProvider, 'main')
  assert.equal(blocked.kind, 'error')
  assert.equal(blocked.text, '这条对话使用的预设已被删除，重新选一个再发')
  assert.deepEqual(blocked.action, goToSettings)
})

test('sendBlocker：预设的供应商被删除时拒绝', () => {
  const blocked = sendBlocker(threadSession(undefined), { ...settings, providers: [] }, 'main')
  assert.equal(blocked.kind, 'error')
  assert.equal(blocked.text, '预设「main」的供应商已被删除，重新选一个')
  assert.deepEqual(blocked.action, goToSettings)
})

test('sendBlocker：一个预设都没有时拒绝', () => {
  const blocked = sendBlocker(threadSession(undefined), { ...withProvider, presets: [] }, 'main')
  assert.equal(blocked.kind, 'error')
  assert.equal(blocked.text, '没有可用的模型预设')
  assert.deepEqual(blocked.action, goToSettings)
})
