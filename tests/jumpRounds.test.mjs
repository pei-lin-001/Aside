import assert from 'node:assert/strict'
import test from 'node:test'

import { activeRound, landingTop, plainText, threadRounds } from '../src/renderer/src/jumpRounds.ts'
import { appendNode, createSession, forkThread } from '../src/renderer/src/session.ts'

function message(id, role, content, extra = {}) {
  return { id, role, content, createdAt: id.length, ...extra }
}

/** Main thread with two rounds, plus a branch forked after the first answer. */
function build() {
  let session = createSession()
  const main = session.mainThreadId
  session = appendNode(session, main, message('u1', 'user', '\n 第一问：什么是梯度？ \n补充'))
  session = appendNode(session, main, message('a1', 'assistant', '## 梯度\n\n**梯度**是方向。'))
  session = appendNode(session, main, message('u2', 'user', '第二问'))
  session = appendNode(session, main, message('a2', 'assistant', '第二答'))

  const fork = forkThread(session, main, 'a1', 'main')
  session = appendNode(fork.session, fork.threadId, message('b1', 'user', '分支追问'))
  session = appendNode(session, fork.threadId, message('b2', 'assistant', '分支回答'))
  return { session, main, branch: fork.threadId }
}

test('主对话：一问一答一轮，标题取问句首行，摘要取回答开头', () => {
  const { session, main } = build()
  const rounds = threadRounds(session, main)

  assert.deepEqual(
    rounds.map((round) => round.id),
    ['u1', 'u2']
  )
  assert.equal(rounds[0].title, '第一问：什么是梯度？')
  assert.equal(rounds[0].snippet, '梯度 梯度是方向。')
  assert.equal(rounds[1].title, '第二问')
  assert.equal(rounds[1].snippet, '第二答')
})

test('分支只算自己的问句，继承来的前缀不上导轨', () => {
  const { session, branch } = build()
  const rounds = threadRounds(session, branch)

  assert.deepEqual(
    rounds.map((round) => round.id),
    ['b1']
  )
  assert.ok(!rounds.some((round) => round.id === 'u1' || round.id === 'u2'))
})

test('还没回答、失败、以及回答为空的一轮，摘要都是空串', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = appendNode(session, main, message('u1', 'user', '刚发出的问题'))
  // The assistant node exists from the moment of sending, so this is the same
  // shape as a request that is still in flight.
  session = appendNode(session, main, message('a1', 'assistant', ''))
  assert.equal(threadRounds(session, main)[0].snippet, '')

  session = appendNode(session, main, message('u2', 'user', '会失败的问题'))
  session = appendNode(session, main, message('a2', 'assistant', '', { error: '已停止生成' }))
  assert.equal(threadRounds(session, main)[1].snippet, '')

  // A question with no answer node at all is still a round to jump to.
  session = appendNode(session, main, message('u3', 'user', '下一问'))
  const rounds = threadRounds(session, main)
  assert.equal(rounds.length, 3)
  assert.equal(rounds[2].snippet, '')
  assert.deepEqual(threadRounds(session, 'missing-thread'), [])
})

test('摘要剥离 markdown：标题、强调、链接、代码、公式、列表、引用、图表', () => {
  const source = [
    '# 标题',
    '',
    '这是**重点**，还有 `code` 与 [链接文字](https://example.com)。',
    '',
    '> 引用一句',
    '',
    '- 第一项',
    '1. 第二步',
    '',
    '```ts',
    'const x = 1',
    '```',
    '',
    '公式 $E=mc^2$ 与 \\[a^2+b^2=c^2\\]。',
    '',
    '<figure class="fig"><svg><text>图</text></svg></figure>',
    '收尾'
  ].join('\n')

  // A formula keeps its dollars so the card can typeset it again (`InlineText`);
  // everything else is the passage's words.
  assert.equal(
    plainText(source, 200).replace(/\s+([。，])/g, '$1'),
    '标题 这是重点，还有 code 与 链接文字。 引用一句 第一项 第二步 公式 $E=mc^2$ 与 $a^2+b^2=c^2$。 收尾'
  )
})

test('还没收尾的代码围栏不会被当成正文', () => {
  assert.equal(plainText('先说结论。\n\n```python\nprint(1)', 100), '先说结论。')
})

test('摘要在 maxChars 处截断，空白折叠，省略号是额外的', () => {
  assert.equal(plainText('a  b\n\n\n c', 100), 'a b c')
  assert.equal(plainText('一'.repeat(30), 10), `${'一'.repeat(10)}…`)
  assert.equal(plainText('短句', 10), '短句')
  assert.equal(plainText('', 10), '')
  assert.equal(plainText('还有', 0), '')
})

test('当前轮：问句顶到视口上沿的那一轮，视口在所有问句之上时取第一轮', () => {
  const tops = [0, 320, 780]
  assert.equal(activeRound(tops, 0), 0)
  assert.equal(activeRound(tops, 319), 0)
  assert.equal(activeRound(tops, 320), 1)
  assert.equal(activeRound(tops, 779), 1)
  assert.equal(activeRound(tops, 9000), 2)
  // The reader is at the very top, above the first question's own offset.
  assert.equal(activeRound([120, 640], 0), 0)
  assert.equal(activeRound([], 10), -1)
  // A round whose element could not be measured does not hide the others.
  assert.equal(activeRound([Number.POSITIVE_INFINITY, 500], 499), 0)
  assert.equal(activeRound([Number.POSITIVE_INFINITY, 500], 500), 1)
})

test('跳转落点：把视口里的节点顶换算回滚动位置，越过顶部时钳到 0', () => {
  // Node 240px below the pane's top, with the question to sit 20px down.
  assert.equal(landingTop(0, 240, 40, 20), 180)
  // The same node after the pane has already scrolled.
  assert.equal(landingTop(500, 240, 40, 20), 680)
  // The first message: the gap cannot pull the pane above its own start.
  assert.equal(landingTop(0, 10, 40, 20), 0)
  assert.equal(landingTop(500, 60, 40, 20), 500)
})
