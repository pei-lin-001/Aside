import assert from 'node:assert/strict'
import test from 'node:test'

import { presetFor, resolvePreset, resolveThinking } from '../src/renderer/src/presets.ts'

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
