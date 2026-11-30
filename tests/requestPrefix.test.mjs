import assert from 'node:assert/strict'
import test from 'node:test'

import { buildProtocolBody } from '../src/main/protocol.ts'
import { roundCalls, storedWire } from '../src/main/turn.ts'
import { toolSchemas } from '../src/shared/toolSchemas.ts'
import {
  appendNode,
  contextMessages,
  createSession,
  forkThread
} from '../src/renderer/src/session.ts'

/**
 * A provider's prompt cache compares each request with the one before it, byte
 * by byte, from the first token. So every request of a conversation must be a
 * strict prefix of the next one up to its last block: the moment a byte in the
 * middle changes, the hit stops there and everything after it is billed again.
 *
 * An image is the most expensive thing a first question can carry, and a tool
 * loop replays the same history several times in one answer, so the test walks
 * a conversation exactly as the app does: rounds inside one answer, whole
 * answers, and a branch that inherits the main column's history.
 */

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const IMAGE = {
  id: 'a'.repeat(64),
  kind: 'image',
  name: 'shot.png',
  mime: 'image/png',
  size: 70,
  width: 1,
  height: 1
}
const TEXT_FILE = {
  id: 'b'.repeat(64),
  kind: 'text',
  name: 'notes.md',
  mime: 'text/plain',
  size: 20,
  tokens: 6
}
const DATA = {
  [IMAGE.id]: { base64: PNG },
  [TEXT_FILE.id]: { text: '# 笔记\n一行正文\n' }
}

/** Every protocol a conversation can speak, including the local one. */
const PROTOCOLS = [
  { kind: 'openai', extra: {} },
  { kind: 'anthropic', extra: {} },
  { kind: 'openai-responses', extra: {} },
  { kind: 'google', extra: {} },
  { kind: 'ollama', extra: {} }
]

const TOOLS = toolSchemas()
const SYSTEM = '你是桌边的一位导师。\n系统提示词的其余部分逐字节固定。'

let counter = 0
const nextId = (prefix) => `${prefix}${++counter}`

function node(role, content, extra = {}) {
  return { id: nextId(role), role, content, createdAt: 1, ...extra }
}

/** One request as `providers.ts` builds it, with the attachment bytes when any. */
function request(protocol, messages) {
  const attached = messages.some(
    (message) => message.role === 'user' && message.attachments?.length
  )
  return buildProtocolBody({
    kind: protocol.kind,
    providerKind: protocol.kind,
    model: 'gemini-3-pro',
    temperature: 0.4,
    messages,
    tools: TOOLS,
    ...protocol.extra,
    ...(attached ? { attachmentData: DATA } : {})
  })
}

/**
 * What the provider hashes: the system head and the message blocks. Anthropic's
 * `cache_control` marker says where to look the cache up, not what is cached,
 * so it is dropped from the comparison; everything else is kept verbatim.
 */
function promptOf(kind, body) {
  const head =
    kind === 'openai-responses'
      ? (body.instructions ?? '')
      : kind === 'google'
        ? JSON.stringify(body.systemInstruction ?? null)
        : JSON.stringify(body.system ?? null)
  const blocks =
    kind === 'openai-responses'
      ? body.input
      : kind === 'google'
        ? body.contents
        : body.messages
  return { head, blocks: stripMarkers(blocks) }
}

function stripMarkers(value) {
  if (Array.isArray(value)) return value.map(stripMarkers)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (key === 'cache_control') continue
      out[key] = stripMarkers(item)
    }
    return out
  }
  return value
}

const serialise = (prompt) => `${prompt.head}\u0000${JSON.stringify(prompt.blocks)}`

/** Asserts that each request extends the one before it, byte for byte. */
function assertGrowingPrefix(protocol, bodies, label) {
  const texts = bodies.map((body) => serialise(promptOf(protocol.kind, body)))
  for (let at = 1; at < texts.length; at += 1) {
    // The previous request's whole array must be a prefix: drop only the
    // closing bracket, so its last block is still compared in full.
    const previous = texts[at - 1].slice(0, -1)
    const next = texts[at]
    let same = 0
    while (same < previous.length && previous[same] === next[same]) same += 1
    assert.ok(
      next.startsWith(previous),
      `${protocol.kind} ${label}：第 ${at + 1} 个请求不是第 ${at} 个请求的逐字节前缀（第 ${same} 个字符处断开）\n` +
        `之前：…${previous.slice(Math.max(0, same - 160), same + 80)}\n` +
        `之后：…${next.slice(Math.max(0, same - 160), same + 80)}`
    )
    // The tool block sits before the messages: it is part of the prefix, and no
    // thread or permission mode may change it between two requests.
    assert.deepEqual(bodies[at].tools, bodies[at - 1].tools, `${protocol.kind} 工具列表变了`)
  }
}

/**
 * Three turns of one conversation, collecting every request that goes out.
 * Turn 1 carries the files and runs one tool round; turn 2 is a plain question;
 * turn 3 asks once more.
 */
function conversation(protocol, attachments) {
  let session = createSession()
  const main = session.mainThreadId
  const sent = []
  const system = () => ({ role: 'system', content: SYSTEM })

  // --- turn 1: files in the question, one tool round in the answer ----------
  session = appendNode(
    session,
    main,
    node('user', '这张图里是什么', attachments ? { attachments } : {})
  )
  const asked = contextMessages(session, main)
  sent.push(request(protocol, [system(), ...asked]))

  const calls = roundCalls('req1', 0, [{ id: 'call_0_ls', name: 'ls', args: '{"path":"."}' }])
  const callMessage = { role: 'assistant', content: '先看看。', toolCalls: calls }
  sent.push(request(protocol, [system(), ...asked, callMessage]))
  const result = { role: 'tool', toolCallId: calls[0].id, name: 'ls', content: '$ ls .\nnotes.md' }
  sent.push(request(protocol, [system(), ...asked, callMessage, result]))
  // What the answer stores is exactly what the loop put on the wire.
  session = appendNode(session, main, {
    id: nextId('assistant'),
    role: 'assistant',
    content: '先看看。\n\n图里是一个红点。',
    wire: storedWire([callMessage, result, { role: 'assistant', content: '图里是一个红点。' }])
  })

  // --- turn 2 and turn 3: plain questions ----------------------------------
  for (const [question, answer] of [
    ['再讲一遍', '好的，再说一次。'],
    ['继续', '还有这一句。']
  ]) {
    session = appendNode(session, main, node('user', question))
    sent.push(request(protocol, [system(), ...contextMessages(session, main)]))
    session = appendNode(session, main, node('assistant', answer))
  }

  return { session, main, sent }
}

for (const protocol of PROTOCOLS) {
  for (const [label, attachments] of [
    ['带图片', [IMAGE]],
    ['不带图片', undefined],
    ['图片与文本文件', [IMAGE, TEXT_FILE]]
  ]) {
    test(`${protocol.kind}：${label}的三轮对话，每个请求都是下一个的逐字节前缀`, () => {
      const { sent } = conversation(protocol, attachments)
      assert.equal(sent.length, 5, '三轮对话加一轮工具，共五个请求')
      assertGrowingPrefix(protocol, sent, label)
    })
  }

  test(`${protocol.kind}：分支继承主对话请求的整段前缀`, () => {
    const { session, main, sent } = conversation(protocol, [IMAGE])
    const fork = forkThread(
      session,
      main,
      session.threads[main].nodeIds.at(-1),
      'quick',
      '图里是什么'
    )
    const branched = appendNode(fork.session, fork.threadId, node('user', '这一句为什么这么说'))
    const branch = request(protocol, [
      { role: 'system', content: SYSTEM },
      ...contextMessages(branched, fork.threadId)
    ])

    const mainPrompt = promptOf(protocol.kind, sent.at(-1))
    const branchPrompt = promptOf(protocol.kind, branch)
    assert.equal(branchPrompt.head, mainPrompt.head, '系统提示词必须逐字节相同')
    assert.deepEqual(branch.tools, sent.at(-1).tools, '工具列表必须完全一样')
    // Everything the main column sent is the branch's prefix; its own note and
    // question come after it.
    const mainBlocks = JSON.stringify(mainPrompt.blocks).slice(0, -1)
    assert.ok(
      JSON.stringify(branchPrompt.blocks).startsWith(mainBlocks),
      `${protocol.kind}：分支的开头不是主对话请求的逐字节前缀`
    )
  })
}

test('工具列表只有一份，与权限模式无关', () => {
  // Two lists would make one history mean two different prefixes, and a branch
  // inherits the main column's history verbatim. The permission mode decides
  // whether a call runs, never what the model is offered.
  assert.deepEqual(toolSchemas(), TOOLS)
  assert.deepEqual(
    TOOLS.map((tool) => tool.name),
    ['ls', 'read', 'grep', 'find', 'write', 'edit', 'branches']
  )
})
