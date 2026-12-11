/**
 * The two reference lookups and the paper scan, against a local fake.
 *
 * No network: the server here speaks the handful of answers the real services
 * give (JSON, 404, 500, silence), and every request is inspected before it is
 * answered. The Electron IPC layer is not imported; this is the part that can
 * be driven without an app.
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import {
  crossrefBaseUrl,
  doiBaseUrl,
  doiOfDoc,
  lookupDoi,
  paperScanText,
  searchCrossref
} from '../../src/main/writing/references/lookup.ts'
import { fromCsl } from '../../src/shared/writing/citations/fromCsl.ts'
import { rankCandidates, scoreCandidate, titleKey } from '../../src/shared/writing/citations/rank.ts'

async function start(handler) {
  const requests = []
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push({
      path: url.pathname,
      query: url.searchParams.get('query.bibliographic'),
      select: url.searchParams.get('select'),
      rows: url.searchParams.get('rows'),
      accept: String(request.headers.accept ?? ''),
      userAgent: String(request.headers['user-agent'] ?? '')
    })
    handler(url, request, response)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(resolve)
      })
  }
}

const json = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
}

const CSL = {
  type: 'journal-article',
  title: ['A Fixture'],
  author: [{ family: 'Lovelace', given: 'Ada' }],
  'container-title': ['Journal of Fixtures'],
  issued: { 'date-parts': [[2024]] },
  volume: '12',
  page: '23-31'
}

test('lookupDoi：带 CSL Accept 与自己的 User-Agent 请求 doi.org', async () => {
  const server = await start((_url, _request, response) => json(response, 200, CSL))
  try {
    const reference = await lookupDoi('https://doi.org/10.1234/ABC', {
      baseUrl: server.baseUrl,
      userAgent: 'Aside/0.0.1',
      timeoutMs: 1000
    })
    assert.equal(reference.title, 'A Fixture')
    // The reader's own spelling comes back; only comparison folds the case.
    assert.equal(reference.DOI, '10.1234/ABC')
    assert.deepEqual(server.requests[0], {
      path: '/10.1234/ABC',
      query: null,
      select: null,
      rows: null,
      accept: 'application/vnd.citationstyles.csl+json',
      userAgent: 'Aside/0.0.1'
    })
    assert.doesNotMatch(server.requests[0].userAgent, /@/)
  } finally {
    await server.close()
  }
})

test('lookupDoi：404 是「没找到这个 DOI」，500 带状态码', async () => {
  const server = await start((url, _request, response) => {
    if (url.pathname.endsWith('/missing')) return json(response, 404, { message: 'no' })
    return json(response, 500, { message: 'down' })
  })
  try {
    await assert.rejects(
      lookupDoi('10.1000/missing', { baseUrl: server.baseUrl, userAgent: 'Aside/0.0.1', timeoutMs: 1000 }),
      /没找到这个 DOI/
    )
    await assert.rejects(
      lookupDoi('10.1000/broken', { baseUrl: server.baseUrl, userAgent: 'Aside/0.0.1', timeoutMs: 1000 }),
      /DOI 服务 HTTP 500/
    )
  } finally {
    await server.close()
  }
})

test('lookupDoi：超时与取消是两件事', async () => {
  const silent = await start(() => {
    // Never answers: the only way out is the caller's own budget.
  })
  try {
    await assert.rejects(
      lookupDoi('10.1000/silent', {
        baseUrl: silent.baseUrl,
        userAgent: 'Aside/0.0.1',
        timeoutMs: 60
      }),
      /响应超时/
    )
  } finally {
    await silent.close()
  }

  const slow = await start((_url, _request, response) => setTimeout(() => json(response, 200, CSL), 2000))
  try {
    const controller = new AbortController()
    const pending = lookupDoi('10.1000/slow', {
      baseUrl: slow.baseUrl,
      userAgent: 'Aside/0.0.1',
      signal: controller.signal
    })
    setTimeout(() => controller.abort(), 30)
    await assert.rejects(pending, (error) => {
      assert.equal(controller.signal.aborted, true)
      assert.equal(error.name, 'AbortError')
      return true
    })
  } finally {
    await slow.close()
  }
})

test('searchCrossref：五个上限、空结果不是错误、请求参数齐全', async () => {
  const items = Array.from({ length: 8 }, (_value, index) => ({
    ...CSL,
    title: [`Item ${index}`],
    DOI: `10.1000/item-${index}`
  }))
  const server = await start((url, _request, response) => {
    if ((url.searchParams.get('query.bibliographic') ?? '').includes('nothing'))
      return json(response, 200, { message: { items: [] } })
    json(response, 200, { message: { items } })
  })
  try {
    const found = await searchCrossref(
      { title: 'Incremental Typesetting', author: 'Lovelace', year: 2024 },
      { baseUrl: server.baseUrl, userAgent: 'Aside/0.0.1', timeoutMs: 1000 }
    )
    assert.equal(found.length, 5)
    assert.equal(found[0].title, 'Item 0')
    const request = server.requests[0]
    assert.equal(request.query, 'Incremental Typesetting Lovelace 2024')
    assert.equal(request.rows, '20')
    assert.match(request.select, /DOI,title,container-title,issued,author,type,volume,issue,page/)
    assert.equal(request.accept, 'application/json')

    const empty = await searchCrossref(
      { title: 'nothing' },
      { baseUrl: server.baseUrl, userAgent: 'Aside/0.0.1', timeoutMs: 1000 }
    )
    assert.deepEqual(empty, [])
    const titled = await searchCrossref(
      { title: '   ' },
      { baseUrl: server.baseUrl, userAgent: 'Aside/0.0.1', timeoutMs: 1000 }
    )
    assert.deepEqual(titled, [])
  } finally {
    await server.close()
  }
})

test('地址覆盖只在 ASIDE_E2E=1 时生效', () => {
  assert.equal(doiBaseUrl({ ASIDE_E2E: '1', ASIDE_DOI_BASE: 'http://127.0.0.1:1/' }), 'http://127.0.0.1:1')
  assert.equal(doiBaseUrl({ ASIDE_DOI_BASE: 'http://127.0.0.1:1/' }), 'https://doi.org')
  assert.equal(
    crossrefBaseUrl({ ASIDE_E2E: '1', ASIDE_CROSSREF_BASE: 'http://127.0.0.1:2/' }),
    'http://127.0.0.1:2'
  )
  assert.equal(crossrefBaseUrl({}), 'https://api.crossref.org')
})

test('paperScanText：先看题名与摘要，跳过参考文献表，按上限截断', () => {
  const doc = {
    paperId: 'p',
    front: { title: 'A Paper', authors: ['Ada'], abstract: 'Abstract with doi 10.1000/early.', indexTerms: '', meta: [] },
    pageSize: [612, 792],
    columns: 1,
    blocks: [
      { kind: 'heading', id: 'h', order: 0, level: 1, label: 'I.', source: 'INTRODUCTION' },
      { kind: 'paragraph', id: 'p1', order: 1, source: 'Body text. '.repeat(600) },
      { kind: 'references', id: 'r', order: 2, entries: ['Someone. 10.9999/wrong'] },
      { kind: 'paragraph', id: 'p2', order: 3, source: 'After the list 10.8888/late.' }
    ]
  }
  const text = paperScanText(doc)
  assert.match(text, /10\.1000\/early/)
  assert.doesNotMatch(text, /10\.9999\/wrong/)
  assert.ok(text.length <= 5000)
  assert.equal(doiOfDoc(doc), '10.1000/early')

  const noDoi = { ...doc, front: { ...doc.front, abstract: 'Nothing here.' }, blocks: [] }
  assert.equal(doiOfDoc(noDoi), null)
})

// ---------------------------------------------------------------------------
// 候选排序 (2026-12-02 真实 Crossref 的形状)
// ---------------------------------------------------------------------------

/** One Crossref row as the search reads it: only the fields it selects. */
function row(fields) {
  return {
    type: 'journal-article',
    issued: { 'date-parts': [[2025]] },
    ...fields
  }
}

/**
 * A real search's shape, reproduced: "Attention is all you need / Vaswani /
 * 2017" answered with spam entries from the 10.65215 prefix, the real paper
 * down at position 12. The entries are invented, but their fields are the ones
 * the live answer carried: no container, a title the query words happen to
 * appear in, a 2025 year.
 */
const ATTENTION_SPAM = Array.from({ length: 12 }, (_value, index) =>
  row({
    DOI: `10.65215/spam.2025.${index}`,
    title: [
      index % 2 === 0
        ? `Attention is all you need: advances in ${index + 1} areas of study`
        : `A survey of attention mechanisms (part ${index + 1})`
    ],
    author: [{ family: `Author${index}` }],
    issued: { 'date-parts': [[2025]] }
  })
)

const ATTENTION_REAL = row({
  DOI: '10.48550/arXiv.1706.03762',
  type: 'posted-content',
  title: ['Attention is all you need'],
  author: [{ family: 'Vaswani', given: 'Ashish' }, { family: 'Shazeer', given: 'Noam' }],
  issued: { 'date-parts': [[2017, 6, 12]] },
  publisher: 'arXiv'
})

const QUERY = { title: 'Attention is all you need', author: 'Ashish Vaswani', year: 2017 }

test('rankCandidates：真论文从第 12 位排进前 2，垃圾条目不当场', () => {
  const items = [...ATTENTION_SPAM.slice(0, 11), ATTENTION_REAL, ...ATTENTION_SPAM.slice(11)]
  assert.equal(items.findIndex((item) => item.DOI === ATTENTION_REAL.DOI), 11)
  assert.equal(items.length, 13)
  const references = items.map((item) => fromCsl(item))
  const ranked = rankCandidates(references, QUERY, 5)
  const at = ranked.findIndex((reference) => reference.DOI === '10.48550/arXiv.1706.03762')
  assert.ok(at >= 0 && at < 2, `真论文排在第 ${at + 1} 位：${ranked.map((item) => item.title).join(' | ')}`)
  assert.equal(ranked.length, 5)
  // The entries above it are not the spam's exact-title-plus-more rows.
  assert.equal(titleKey(ranked[at].title), titleKey(QUERY.title))
})

test('rankCandidates：同年、有刊名、期刊论文类型都加分；年份不符排后', () => {
  const good = fromCsl(
    row({
      DOI: '10.1000/good',
      title: ['Attention is all you need'],
      author: [{ family: 'Vaswani', given: 'Ashish' }],
      'container-title': ['Advances in Neural Information Processing Systems'],
      issued: { 'date-parts': [[2017]] },
      type: 'proceedings-article'
    })
  )
  const wrongYear = fromCsl(
    row({
      DOI: '10.1000/wrong',
      title: ['Attention is all you need'],
      // Same title, same author, no venue and the wrong year: the shape the
      // spam entries had.
      issued: { 'date-parts': [[2025]] }
    })
  )
  const partial = fromCsl(
    row({
      DOI: '10.1000/partial',
      title: ['A study of attention'],
      issued: { 'date-parts': [[2017]] }
    })
  )
  const ranked = rankCandidates([wrongYear, partial, good], QUERY, 5)
  assert.equal(ranked[0].DOI, '10.1000/good')
  // An exact title still beats a title that merely mentions the words, even
  // with the year wrong; what the wrong year loses is its place next to the
  // entry that matches on everything.
  assert.ok(scoreCandidate(good, QUERY) > scoreCandidate(wrongYear, QUERY))
  assert.ok(scoreCandidate(wrongYear, QUERY) > scoreCandidate(partial, QUERY))
  assert.equal(ranked[1].DOI, '10.1000/wrong')
  assert.equal(ranked[2].DOI, '10.1000/partial')
  // An erratum about the paper is not the paper.
  const erratum = fromCsl(
    row({
      DOI: '10.1000/erratum',
      title: ['Erratum: Attention is all you need'],
      'container-title': ['Journal'],
      issued: { 'date-parts': [[2017]] }
    })
  )
  assert.ok(scoreCandidate(erratum, QUERY) < scoreCandidate(good, QUERY))
  // No title at all never reaches the sheet.
  assert.equal(rankCandidates([fromCsl({ type: 'journal-article' })], QUERY).length, 0)
})

test('searchCrossref：读 20 条，按查询排序后给 5 条', async () => {
  const garbage = ATTENTION_SPAM.map((item) => ({
    ...item,
    title: item.title.map((title) => `${title} (2025)`)
  }))
  const items = [...garbage.slice(0, 4), ...garbage.slice(4, 10), ...garbage.slice(0, 11).map((item) => ({ ...item, DOI: `${item.DOI}.x` })), ATTENTION_REAL]
  const server = await start((_url, _request, response) =>
    json(response, 200, { message: { items } })
  )
  try {
    const found = await searchCrossref(QUERY, {
      baseUrl: server.baseUrl,
      userAgent: 'Aside/0.0.1',
      timeoutMs: 1000
    })
    assert.equal(server.requests[0].rows, '20')
    assert.equal(found.length, 5)
    const at = found.findIndex((reference) => reference.DOI === ATTENTION_REAL.DOI)
    assert.ok(at >= 0 && at < 2, `真论文排在第 ${at + 1} 位`)
  } finally {
    await server.close()
  }
})
