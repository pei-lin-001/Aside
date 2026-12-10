import assert from 'node:assert/strict'
import test from 'node:test'

import { markdownFileName, sessionMarkdown } from '../src/shared/sessionMarkdown.ts'

const node = (id, role, content, extra = {}) => ({ id, role, content, createdAt: 1, ...extra })

function chat() {
  return {
    id: 's1',
    title: '矩阵的迹',
    createdAt: 1,
    updatedAt: 2,
    nodes: {
      a: node('a', 'user', '迹是什么？'),
      b: node('b', 'assistant', '特征值之和。', { model: 'gpt-x' }),
      c: node('c', 'assistant', '', { reasoning: '想一想', parts: [{ kind: 'tool', call: {} }] })
    },
    threads: {
      main: { id: 'main', parentThreadId: null, nodeIds: ['a', 'b', 'c'], createdAt: 1 }
    },
    mainThreadId: 'main'
  }
}

test('Markdown：标题、你和助手（有模型名用模型名），推理和工具不出现', () => {
  const text = sessionMarkdown(chat())
  assert.match(text, /^# 矩阵的迹\n/)
  assert.match(text, /\*\*你\*\*\n\n迹是什么？/)
  assert.match(text, /\*\*gpt-x\*\*\n\n特征值之和。/)
  assert.doesNotMatch(text, /想一想/)
  assert.doesNotMatch(text, /\*\*助手\*\*\n\n$/)
})

test('Markdown：引文写成 > 块', () => {
  const session = chat()
  session.nodes.a = {
    ...session.nodes.a,
    quotes: [
      {
        doc: { kind: 'file', projectId: 'p1', path: 'notes.md' },
        locator: { kind: 'text', start: 0, end: 3, lineStart: 2, lineEnd: 2 },
        text: '第一行\n第二行'
      }
    ]
  }
  const text = sessionMarkdown(session)
  assert.match(text, /> notes\.md · L2/)
  assert.match(text, /> 第一行\n> 第二行/)
  assert.match(text, /第二行\n\n迹是什么？/)
})

test('Markdown：分支在主线程之后，标题用分支里第一个问题', () => {
  const session = chat()
  session.nodes.d = node('d', 'user', '那行列式呢？')
  session.nodes.e = node('e', 'assistant', '也是特征值之积。')
  session.threads.fork = {
    id: 'fork',
    parentThreadId: 'main',
    anchor: { kind: 'node', nodeId: 'b' },
    nodeIds: ['d', 'e'],
    createdAt: 50
  }
  const text = sessionMarkdown(session)
  const branch = text.indexOf('## 分支：那行列式呢？')
  assert.ok(branch > text.indexOf('特征值之和。'))
  assert.match(text.slice(branch), /\*\*你\*\*\n\n那行列式呢？/)
  assert.match(text.slice(branch), /\*\*助手\*\*\n\n也是特征值之积。/)
})

test('Markdown：空回答不写空标题，错误写错误文本', () => {
  const session = chat()
  session.nodes.c = node('c', 'assistant', '', { error: '请求失败' })
  const text = sessionMarkdown(session)
  assert.match(text, /\*\*助手\*\*\n\n错误：请求失败/)
  assert.doesNotMatch(text, /\*\*[^\n]+\*\*\n\n\n/)
})

test('Markdown：标题进文件名时去掉路径分隔符', () => {
  assert.equal(markdownFileName('a/b:c'), 'a b c.md')
  assert.equal(markdownFileName('   '), '对话.md')
  assert.equal(markdownFileName('.hidden.'), 'hidden.md')
})
