import assert from 'node:assert/strict'
import test from 'node:test'

import { EXCERPT_TOKENS, requestPlan } from '../src/renderer/src/documentContext.ts'
import { promptReserve } from '../src/renderer/src/session.ts'
import { TOOL_SCHEMA_TOKENS, estimateTokens } from '../src/shared/tokens.ts'
import { branchNote, captureNote, docAsideNote, systemPromptFor } from '../src/shared/prompts.ts'

test('请求计划只由根目录和读者改写决定', () => {
  const root = '/tmp/project'
  const prompts = { branch: '我自己的旁问口径' }
  for (const input of [{}, { root }, { prompts }, { root, prompts }]) {
    const plan = requestPlan(input)
    const system = {
      ...(input.root ? { root: input.root } : {}),
      ...(input.prompts ? { prompts: input.prompts } : {})
    }
    assert.equal(plan.base, promptReserve(system))
    // Nothing else rides in the prompt now, so the reserve is the base.
    assert.equal(plan.reserve, plan.base)
    const expected =
      estimateTokens(systemPromptFor(system)) + (input.root ? TOOL_SCHEMA_TOKENS : 0)
    assert.equal(plan.reserve, expected)
    assert.deepEqual(plan.options, {
      note: branchNote(input.prompts),
      documentNote: docAsideNote(),
      captureNote: captureNote()
    })
    assert.equal('document' in plan, false)
  }
})

test('同一场对话里主对话与旁问的固定成本逐字节相同', () => {
  const root = '/tmp/project'
  // A file aside's text is charged to its own first question, never to the
  // shared prompt; the prompt itself cannot see which thread is asking.
  const main = requestPlan({ root })
  const aside = requestPlan({ root })
  assert.equal(main.base, aside.base)
  assert.equal(main.reserve, aside.reserve)
  assert.deepEqual(main.options, aside.options)
})

test('promptReserve 只算系统提示词与工具 schema', () => {
  assert.equal(promptReserve({}), estimateTokens(systemPromptFor({})))

  const root = '/tmp/project'
  assert.equal(
    promptReserve({ root }),
    estimateTokens(systemPromptFor({ root })) + TOOL_SCHEMA_TOKENS
  )

  // A reader's override reaches the prompt and therefore the reserve.
  const custom = promptReserve({ prompts: { main: '只说一句话。' } })
  assert.notEqual(custom, promptReserve({}))
  assert.equal(custom, estimateTokens(systemPromptFor({ prompts: { main: '只说一句话。' } })))
})

test('摘录预算只有一个上限', () => {
  assert.equal(EXCERPT_TOKENS, 2000)
})
