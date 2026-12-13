import assert from 'node:assert/strict'
import test from 'node:test'

import { continuationMessages, stripRepeatedStart } from '../src/shared/continuation.ts'
import { CONTINUE_PROMPT } from '../src/shared/prompts.ts'

/**
 * 继续：请求体的形状与重复开头的去除。协议不支持「末尾 assistant 当前缀」，
 * 所以请求以 assistant(已写) + user(续写指令) 结尾。
 */

test('继续的请求：历史之后是已写的回答，再一条读者看不见的续写指令', () => {
  const kept = [
    { role: 'system', content: '你是助手。' },
    { role: 'user', content: '写一段长的' }
  ]
  const messages = continuationMessages(kept, '第一段已经写出来。')

  assert.equal(messages.length, 4)
  assert.equal(messages[0].role, 'system')
  assert.equal(messages[2].role, 'assistant')
  assert.equal(messages[2].content, '第一段已经写出来。')
  assert.equal(messages.at(-1).role, 'user', '最后一条必须是 user：OpenAI Responses、Gemini、Ollama 都重答，DeepSeek 类要求 user 收尾')
  assert.equal(messages.at(-1).content, CONTINUE_PROMPT)
  assert.match(CONTINUE_PROMPT, /接着写/)
  // The reader's own messages are untouched: nothing is inserted before them.
  assert.deepEqual(messages.slice(0, 2), kept)
})

test('续写指令不留在会话里：它只是这一次请求的最后一条', () => {
  const kept = [{ role: 'user', content: '问题' }]
  const first = continuationMessages(kept, '已写')
  const second = continuationMessages(kept, '已写更多')
  assert.equal(first.at(-1).content, second.at(-1).content)
  assert.equal(kept.length, 1, '输入数组不被改写')
})

test('去重：模型从头重写时，去掉与已写末尾重合的开头', () => {
  const written = '注意力的缩放因子是根号 d。这里有两步推导。'
  // The model restarted at the tail: the last 12 characters come back first.
  assert.equal(
    stripRepeatedStart(written, '这里有两步推导。第二步用到方差。'),
    '第二步用到方差。'
  )
  // A shorter tail that is still eight characters clears too.
  assert.equal(
    stripRepeatedStart(written, '这里有两步推导。第三步给出实验。'),
    '第三步给出实验。'
  )
  // Five characters is a coincidence, not a repeat: left alone.
  assert.equal(stripRepeatedStart(written, '两步推导。第三步给出实验。'), '两步推导。第三步给出实验。')
  // Longest wins: the whole repeated run goes, not just its first eight.
  assert.equal(
    stripRepeatedStart('abcdefghijkl', 'defghijkl more'),
    ' more'
  )
})

test('去重：不足八字、没有重合、空串都原样放过', () => {
  // 七个字以下的重合更像固定说法，不当成重复。
  assert.equal(stripRepeatedStart('这一段到此为止', '为止，下面讲'), '为止，下面讲')
  assert.equal(stripRepeatedStart('这一段到此为止', '完全是新的一句'), '完全是新的一句')
  assert.equal(stripRepeatedStart('', '新的'), '新的')
  assert.equal(stripRepeatedStart('已有的', ''), '')
  // 整段被重复：只剩空串，不再补开场白。
  assert.equal(stripRepeatedStart('一二三四五六七八', '一二三四五六七八'), '')
})
