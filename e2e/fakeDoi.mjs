import { createServer } from 'node:http'

/**
 * A stand-in for doi.org and api.crossref.org, for the e2e scenarios.
 *
 * It speaks exactly the two requests the reference sheet and the autofill make:
 * `GET /<doi>` with `Accept: application/vnd.citationstyles.csl+json`, and
 * `GET /works?query.bibliographic=…`. Every answer is invented JSON; no real
 * record is in this repository.
 *
 * The interesting part is that the failure modes are addresses: a DOI ending in
 * `missing` answers 404, `broken` answers 500, `slow` waits two seconds. A
 * scenario never has to break its own fake mid-request to exercise an error
 * line, and a cancel can be proven by watching which requests the server saw.
 */

const COMPLETE = {
  type: 'journal-article',
  title: ['A Complete Fixture'],
  author: [
    { family: 'Lovelace', given: 'Ada' },
    { family: 'Turing', given: 'Alan' }
  ],
  'container-title': ['Journal of Fixtures'],
  issued: { 'date-parts': [[2024, 5, 1]] },
  volume: '12',
  issue: '3',
  page: '23-31',
  DOI: '10.1000/complete',
  // The service really answers with the resolver address; the app must not
  // keep it (it is the DOI, and would make the entry [J/OL]).
  URL: 'https://doi.org/10.1000/complete'
}

const OTHER = {
  type: 'journal-article',
  title: ['Another Complete Fixture'],
  author: [{ family: 'Hopper', given: 'Grace' }],
  'container-title': ['Journal of Other Fixtures'],
  issued: { 'date-parts': [[2023]] },
  volume: '9',
  issue: '1',
  page: '7-9',
  DOI: '10.1000/other'
}

const PREPRINT = {
  type: 'posted-content',
  title: ['A Preprint Fixture'],
  author: [{ family: 'Hopper', given: 'Grace' }],
  issued: { 'date-parts': [[2022]] },
  DOI: '10.48550/arXiv.2201.00001',
  URL: 'https://doi.org/10.48550/arXiv.2201.00001'
}

const FOUND = {
  type: 'journal-article',
  title: ['A Found Fixture'],
  author: [{ family: 'Turing', given: 'Alan' }],
  'container-title': ['Found Journal'],
  issued: { 'date-parts': [[2022]] },
  volume: '5',
  issue: '2',
  page: '10-19',
  DOI: '10.1000/found'
}

/** A 2025 entry whose title happens to repeat the query's words: the spam shape. */
const NOISE = Array.from({ length: 9 }, (_value, index) => ({
  type: 'journal-article',
  title: [`Attention is all you need: advances in ${index + 1} areas of study`],
  author: [{ family: `Author${index}` }],
  issued: { 'date-parts': [[2025]] },
  DOI: `10.65215/noise.2025.${index}`
}))

const FOUND_SECOND = {
  type: 'journal-article',
  title: ['A Second Found Fixture'],
  author: [{ family: 'Turing', given: 'Alan' }],
  'container-title': ['Another Found Journal'],
  issued: { 'date-parts': [[2021]] },
  volume: '4',
  page: '1-8',
  DOI: '10.1000/found-second'
}

export async function startFakeDoi({ slowMs = 2000 } = {}) {
  const records = []
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    records.push({
      path: url.pathname,
      query: url.searchParams.get('query.bibliographic'),
      accept: String(request.headers.accept ?? ''),
      userAgent: String(request.headers['user-agent'] ?? '')
    })
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify(body))
    }

    if (url.pathname === '/works') {
      const query = (url.searchParams.get('query.bibliographic') ?? '').toLowerCase()
      if (query.includes('broken')) return send(500, { message: 'fixture is broken' })
      const answer = () => {
        if (query.includes('nothing')) return send(200, { message: { items: [] } })
        // "attention" is the scenario for ranking: Crossref's own order puts the
        // noise first and the real entry after it, and the app must reorder.
        if (query.includes('attention')) {
          const real = {
            type: 'posted-content',
            title: ['Attention Is All You Need'],
            author: [{ family: 'Vaswani', given: 'Ashish' }],
            issued: { 'date-parts': [[2017]] },
            DOI: '10.48550/arXiv.1706.03762',
            URL: 'https://doi.org/10.48550/arXiv.1706.03762'
          }
          return send(200, { message: { items: [...NOISE, real, FOUND] } })
        }
        send(200, { message: { items: [FOUND, FOUND_SECOND] } })
      }
      if (query.includes('slow')) return setTimeout(answer, slowMs)
      return answer()
    }

    const doi = decodeURIComponent(url.pathname.replace(/^\//, ''))
    const record = [COMPLETE, OTHER, PREPRINT].find(
      (item) => item.DOI.toLowerCase() === doi.toLowerCase()
    )
    if (doi === '10.1000/slow') {
      // A different item, so a scenario can tell which answer landed.
      return setTimeout(() => send(200, OTHER), slowMs)
    }
    if (doi === '10.1000/missing') return send(404, { message: 'not found' })
    if (doi === '10.1000/broken') return send(500, { message: 'fixture is broken' })
    if (record) return send(200, record)
    send(404, { message: 'not found' })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const baseUrl = `http://127.0.0.1:${address.port}`
  return {
    baseUrl,
    records,
    async close() {
      await new Promise((resolve) => server.close(resolve))
    }
  }
}
