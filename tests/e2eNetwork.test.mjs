import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { blockedLine, guardFetch, guardSession, isLocalURL } from '../src/main/e2eNetwork.ts'

/**
 * The rule that keeps an e2e run off the internet (docs/plan/debug-harness.md,
 * the harness's rule about third-party services).
 *
 * Two things are checked: the decision itself, on the URL forms that actually
 * turn up (a seed's provider address, a loopback fake server, an IPv6 loopback,
 * a hostname that lies about being localhost, credentials, upper case), and the
 * wiring's loudness — a block has to say what it blocked, or a reader of the
 * output cannot tell a guard from a bug.
 *
 * The grep is part of the test on purpose: "no other client exists" is a claim
 * about the source, and a claim about the source that nothing checks is the
 * kind of thing that stops being true two commits later.
 */

const MAIN = new URL('../src/main/', import.meta.url).pathname

test('放行：本机回环的三种写法、file、应用自己的 aside 与页面内的 data/blob', () => {
  for (const url of [
    'http://localhost:11434/api/tags',
    'http://127.0.0.1:8642/v1/models',
    'http://[::1]:9000/x',
    'https://localhost:443/x',
    'http://LOCALHOST:1/x',
    'file:///tmp/aside-e2e/x.json',
    'aside://asset/projects/a/b.pdf',
    'data:text/plain,hi',
    'blob:null/1234'
  ]) {
    assert.deepEqual(isLocalURL(url), { allowed: true, host: new URL(url).hostname }, url)
  }
})

test('拦住：真的外网地址、带端口的、ws 的', () => {
  for (const url of [
    'https://api.anthropic.com/v1/models',
    'https://api.deepseek.com/models',
    'https://mineru.net/api/v4/file-urls/batch',
    'https://api.crossref.org/works?query=deep+learning',
    'https://doi.org/api/handles/10.1000%2Fxyz',
    'http://example.com:8080/x',
    'ws://api.anthropic.com/socket',
    'wss://example.com/x',
    'ftp://example.com/file'
  ]) {
    const verdict = isLocalURL(url)
    assert.equal(verdict.allowed, false, url)
    assert.equal(verdict.host, new URL(url).hostname, url)
  }
})

test('localhost.evil.com 不是本机：整串比较，不是后缀包含', () => {
  for (const url of [
    'https://localhost.evil.com/x',
    'https://notlocalhost/x',
    'https://127.0.0.1.evil.com/x',
    'https://localhost-/x',
    'https://evil.com/localhost'
  ]) {
    assert.equal(isLocalURL(url).allowed, false, url)
  }
  // 反向：本机地址里带别的词也仍然是本机。
  assert.equal(isLocalURL('http://localhost:3000/x').allowed, true)
})

test('大小写：主机名不区分大小写，协议也一样', () => {
  assert.equal(isLocalURL('HTTP://LOCALHOST:8080/x').allowed, true)
  assert.equal(isLocalURL('HtTpS://API.ANTHROPIC.COM/models').allowed, false)
  assert.equal(isLocalURL('HtTpS://API.ANTHROPIC.COM/models').host, 'api.anthropic.com')
})

test('带凭据的地址：按真正的主机判断，不按字符串前缀', () => {
  const sneaky = 'https://localhost@evil.com/x'
  assert.equal(isLocalURL(sneaky).allowed, false)
  assert.equal(isLocalURL(sneaky).host, 'evil.com')
  const withPassword = 'https://user:pass@api.anthropic.com/v1/models'
  assert.equal(isLocalURL(withPassword).allowed, false)
  assert.equal(isLocalURL(withPassword).host, 'api.anthropic.com')
  // 凭据里的回环地址不能把外网主机洗白。
  assert.equal(isLocalURL('https://127.0.0.1@evil.com/x').allowed, false)
})

test('读不懂的地址一律拦住，并且报出来的是一个名字', () => {
  const verdict = isLocalURL('not a url')
  assert.equal(verdict.allowed, false)
  assert.ok(verdict.host.length > 0)
  assert.equal(isLocalURL('').allowed, false)
})

test('拦下时 fetch 立刻失败，并且打一行带主机的日志；不调用真的 fetch', async () => {
  const lines = []
  const calls = []
  const host = {
    fetch: async (input) => {
      calls.push(String(input))
      return { ok: true }
    }
  }
  const undo = guardFetch(host, { log: (line) => lines.push(line) })

  const started = performance.now()
  await assert.rejects(
    () => host.fetch('https://api.anthropic.com/v1/models'),
    (error) => {
      assert.ok(error instanceof TypeError, `不是一个 TypeError：${error}`)
      assert.equal(error.message, 'e2e: network blocked: api.anthropic.com')
      return true
    }
  )
  // 立刻：没有等超时，也没有走网络。
  assert.ok(performance.now() - started < 30, `拦住花了 ${performance.now() - started}ms`)
  assert.deepEqual(calls, [], '被拦的请求仍然调用了真的 fetch')
  assert.deepEqual(lines, [blockedLine('api.anthropic.com', 'fetch')])
  assert.equal(lines[0], '[e2e] network blocked: api.anthropic.com fetch')

  // 本机的照常放行，并且原样返回。
  const response = await host.fetch('http://127.0.0.1:9/models')
  assert.equal(response.ok, true)
  assert.deepEqual(calls, ['http://127.0.0.1:9/models'])
  assert.equal(lines.length, 1)

  // 卸下之后不再拦。
  undo()
  await host.fetch('https://api.anthropic.com/v1/models')
  assert.equal(calls.length, 2)
})

test('session 的 webRequest：取消外网，放行本机，并说出是谁发的', () => {
  const lines = []
  const registered = []
  const session = {
    webRequest: {
      onBeforeRequest(listener) {
        registered.push(listener)
      }
    }
  }
  guardSession(session, { log: (line) => lines.push(line) })
  assert.equal(registered.length, 1)
  const decide = (url) => {
    const seen = []
    registered[0]({ url }, (response) => seen.push(response))
    assert.equal(seen.length, 1, `${url} 没有回调`)
    return seen[0].cancel
  }

  assert.equal(decide('https://api.anthropic.com/v1/models'), true)
  assert.equal(decide('ws://example.com/socket'), true)
  assert.equal(decide('http://127.0.0.1:8642/v1/models'), false)
  assert.equal(decide('http://localhost:11434/api/tags'), false)
  // 自己的 scheme 不是外网流量，不经过这条判断。
  assert.equal(decide('aside://asset/x'), false)
  assert.equal(decide('file:///tmp/x'), false)
  assert.deepEqual(lines, [
    '[e2e] network blocked: api.anthropic.com renderer api.anthropic.com',
    '[e2e] network blocked: example.com renderer websocket'
  ])
})

/** The source with comments removed: a comment that mentions `https.request` is not a client. */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

async function mainSources(dir) {
  const found = []
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.name === 'e2eNetwork.ts') continue
    const path = join(dir, item.name)
    if (item.isDirectory()) {
      if (item.name === 'diagnostics') continue
      found.push(...(await mainSources(path)))
      continue
    }
    if (!item.name.endsWith('.ts')) continue
    found.push(path)
  }
  return found
}

test('主进程里只有一个网络客户端：globalThis.fetch', async () => {
  const clients = {
    'node:http': /\bfrom\s+['"]node:http['"]/,
    'node:https': /\bfrom\s+['"]node:https['"]/,
    'node:net': /\bfrom\s+['"]node:net['"]/,
    undici: /\bfrom\s+['"]undici['"]/,
    'node-fetch': /\bfrom\s+['"]node-fetch['"]/,
    WebSocket: /\bnew\s+WebSocket\b/,
    EventSource: /\bnew\s+EventSource\b/,
    'net.request': /\bnet\.request\s*\(/,
    'http.request': /\bhttps?\.request\s*\(/,
    'net.connect': /\bnet\.connect\s*\(/
  }
  const hits = []
  for (const file of await mainSources(MAIN)) {
    const text = stripComments(await readFile(file, 'utf8'))
    for (const [name, pattern] of Object.entries(clients))
      if (pattern.test(text)) hits.push(`${file.slice(MAIN.length)}: ${name}`)
  }
  assert.deepEqual(hits, [], `主进程里还有别的网络客户端，需要同样拦住：\n${hits.join('\n')}`)

  // `fetch(` 是唯一的出口，而且都在全局 fetch 上（没有自己的实例）。
  const fetchers = []
  for (const file of await mainSources(MAIN)) {
    const text = stripComments(await readFile(file, 'utf8'))
    if (/\bfetch\(/.test(text) || /\bfetchImpl\b/.test(text)) fetchers.push(file.slice(MAIN.length))
  }
  assert.ok(fetchers.length > 0, '一个 fetch 也没扫到，说明扫描本身坏了')
})
