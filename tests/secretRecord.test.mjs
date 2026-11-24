import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'

import { probeReasoningEffort } from '../src/main/openaiCapability.ts'
import { openSecretRecord } from '../src/main/secretRecord.ts'
import { joinProviderURL, providerAuthHeaders } from '../src/shared/providerConfig.ts'

async function localService(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}/v1`
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

test('旧版 safeStorage 字符串在首次读取时添加地址绑定且不改写密文', () => {
  const key = openSecretRecord('legacy-ciphertext', 'openai:https://relay.example/v1', {
    decrypt: (encrypted) => {
      assert.equal(encrypted, 'legacy-ciphertext')
      return 'sk-legacy'
    },
    encrypt: () => {
      throw new Error('raw ciphertext 不应重复加密')
    }
  })

  assert.deepEqual(key, {
    key: 'sk-legacy',
    migrated: {
      version: 1,
      binding: 'openai:https://relay.example/v1',
      encrypted: 'legacy-ciphertext'
    }
  })
})

test('旧版 plain 回退格式会重新加密，迁移记录不再保留明文', () => {
  const key = openSecretRecord(
    `plain:${Buffer.from('sk-plain').toString('base64')}`,
    'anthropic:https://api.anthropic.com/v1',
    {
      decrypt: () => {
        throw new Error('plain 格式不应调用 safeStorage 解密')
      },
      encrypt: (plaintext) => {
        assert.equal(plaintext, 'sk-plain')
        return 'new-ciphertext'
      }
    }
  )

  assert.deepEqual(key, {
    key: 'sk-plain',
    migrated: {
      version: 1,
      binding: 'anthropic:https://api.anthropic.com/v1',
      encrypted: 'new-ciphertext'
    }
  })
  assert.doesNotMatch(JSON.stringify(key.migrated), /plain:|sk-plain/)
})

test('已绑定记录正常解密，不再重复迁移', () => {
  const key = openSecretRecord(
    {
      version: 1,
      binding: 'openai:https://relay.example/v1',
      encrypted: 'ciphertext'
    },
    'openai:https://relay.example/v1',
    {
      decrypt: () => 'sk-bound',
      encrypt: () => {
        throw new Error('已绑定记录不应重新加密')
      }
    }
  )

  assert.deepEqual(key, { key: 'sk-bound', migrated: null })
})

test('格式异常记录被拒绝，不会被误当作 Key 发送', () => {
  assert.throws(() => openSecretRecord({ version: 2 }, 'openai:https://relay.example/v1', {
    decrypt: () => '',
    encrypt: () => ''
  }), /旧版或格式异常/)
})

test('旧版 Key 经迁移解析后可用本地兼容服务探测思考档位', async (t) => {
  let authorization = ''
  let requestBody = null
  const baseURL = await localService(t, async (request, response) => {
    authorization = request.headers.authorization ?? ''
    requestBody = JSON.parse(await readBody(request))
    response.writeHead(400, { 'content-type': 'application/json' })
    response.end(
      'Invalid reasoning_effort. Allowed values are: none, low, medium, high.'
    )
  })

  const opened = openSecretRecord('legacy-ciphertext', `openai:${baseURL}`, {
    decrypt: () => 'sk-local',
    encrypt: () => 'unused'
  })
  const provider = {
    id: 'relay',
    name: 'Relay',
    kind: 'openai',
    baseURL
  }
  const meta = await probeReasoningEffort({
    endpoint: joinProviderURL(baseURL, 'chat/completions'),
    headers: {
      'content-type': 'application/json',
      ...providerAuthHeaders(provider, opened.key)
    },
    providerName: provider.name,
    model: 'relay-model'
  })

  assert.deepEqual(meta, {
    values: ['none', 'low', 'medium', 'high'],
    default: 'medium'
  })
  assert.equal(authorization, 'Bearer sk-local')
  assert.equal(requestBody.reasoning_effort, '__probe__')
})
