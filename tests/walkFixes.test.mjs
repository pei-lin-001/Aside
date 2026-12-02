import assert from 'node:assert/strict'
import test from 'node:test'

import { describeError } from '../src/shared/errors.ts'
import { noteSummary } from '../src/shared/notes.ts'
import { defaultModelId, presetGap } from '../src/renderer/src/presets.ts'

const relay = { id: 'p-relay', name: '中转' }

test('网络错误带 EPERM/EACCES 仍是连不上，不是文件权限', () => {
  const denied = new Error('fetch failed')
  denied.cause = Object.assign(new Error('connect EACCES 10.0.0.7:443'), { code: 'EACCES' })
  const described = describeError(denied, { provider: relay })
  assert.equal(described.text, '连不上 中转，检查网络或地址')
  assert.match(described.detail ?? '', /fetch failed/)
  assert.match(described.detail ?? '', /EACCES/)

  const sandboxed = new Error('fetch failed')
  sandboxed.cause = Object.assign(new Error('open EPERM'), { code: 'EPERM' })
  assert.equal(describeError(sandboxed, { provider: relay }).text, '连不上 中转，检查网络或地址')

  assert.equal(
    describeError('TypeError: fetch failed (cause: Error: getaddrinfo ENOTFOUND relay.invalid)', {
      provider: relay
    }).text,
    '连不上 中转，检查网络或地址'
  )

  // A real file failure keeps its own sentence.
  assert.equal(describeError('EACCES: permission denied, open /x').text, '没有权限读取')
  assert.equal(describeError('EPERM: operation not permitted, open /x').text, '没有权限读取')
})

test('笔记摘要只留链接文字：Markdown 与 URL 不进列表行', () => {
  const note = {
    id: 'n1',
    title: '',
    text: '**特征值**就是 [拉伸的倍数](aside://answer/s1/n1)。\n\n— [什么是特征向量？](aside://answer/s1/n2)',
    createdAt: 1,
    updatedAt: 1
  }
  const summary = noteSummary(note)
  assert.equal(summary.heading, '特征值就是 拉伸的倍数。')
  assert.equal(summary.preview, '— 什么是特征向量？')
  assert.ok(!summary.preview.includes('aside://'), summary.preview)
  assert.ok(!summary.heading.includes('**'), summary.heading)

  // A bare target outside a link is not words either; inline marks come off.
  const bare = noteSummary({
    ...note,
    text: '看这段 `code` 和 ~~旧结论~~，见 aside://answer/s1/n3'
  })
  assert.equal(bare.heading, '看这段 code 和 旧结论，见')
})

test('模型字段：已知列表的第一个就是保存的值，没有列表时留空', () => {
  assert.equal(defaultModelId([], ''), null)
  assert.equal(defaultModelId([{ id: 'e2e-model' }], ''), 'e2e-model')
  assert.equal(defaultModelId([{ id: 'a' }, { id: 'b' }], ''), 'a')
  // The reader's own id is never replaced, and whitespace is not an id.
  assert.equal(defaultModelId([{ id: 'a' }], 'mine'), null)
  assert.equal(defaultModelId([{ id: 'a' }], '   '), 'a')
})

const preset = (extra = {}) => ({
  id: 'main',
  name: '主思考',
  providerId: 'p',
  model: 'gpt-5',
  temperature: 0,
  contextLimit: 0,
  thinking: '',
  ...extra
})
const cloud = { id: 'p', name: 'OpenAI', kind: 'openai', baseURL: 'https://api.openai.com/v1' }
const local = { id: 'p', name: 'Ollama', kind: 'ollama', baseURL: 'http://localhost:11434' }

test('未配置：缺 Key 与缺模型各有各的页，本机端点不算缺 Key', () => {
  assert.deepEqual(presetGap(preset(), cloud, { saved: true, usable: true }), null)
  assert.deepEqual(presetGap(preset(), cloud, { saved: false, usable: false }), {
    kind: 'key',
    providerId: 'p'
  })
  assert.deepEqual(presetGap(preset(), cloud, { saved: true, usable: false }), {
    kind: 'key',
    providerId: 'p'
  })
  // The model id is empty: nothing was ever picked, whatever the key says.
  assert.deepEqual(presetGap(preset({ model: '' }), cloud, { saved: true, usable: true }), {
    kind: 'model'
  })
  // A local daemon takes no key; a loopback HTTP endpoint is usable without one.
  assert.deepEqual(presetGap(preset(), local, undefined), null)
  assert.deepEqual(
    presetGap(preset(), { ...cloud, baseURL: 'http://127.0.0.1:1234/v1' }, {
      saved: false,
      usable: true
    }),
    null
  )
  // A provider just added has no stored status yet; a loopback address still
  // takes no key.
  assert.deepEqual(presetGap(preset(), { ...cloud, baseURL: 'http://127.0.0.1:1234/v1' }, undefined), null)
  // A preset whose provider was deleted is still not sendable.
  assert.deepEqual(presetGap(preset(), undefined, undefined), { kind: 'model' })
  // No preset at all is the composer's other empty state, not this one.
  assert.equal(presetGap(undefined, undefined, undefined), null)
})
