import { createServer } from 'node:http'

import { writeZip } from '../src/main/papers/zip.ts'

/**
 * A stand-in for MinerU, for the e2e scenarios.
 *
 * It speaks the three endpoints the parse step uses — create an upload batch,
 * PUT the PDF to the returned URL, poll the batch — and answers the poll with a
 * small, self-made paper. The content is invented English: no real paper's text
 * is in this repository, and the fixture is written out here rather than read
 * from the experiment's local data folder.
 *
 * The zip it serves has exactly the shape the installer looks for, so the
 * scenario exercises the same unzip, the same parse and the same translation as
 * a real MinerU answer would; only the network is local.
 */

const CONTENT_LIST = [
  {
    type: 'text',
    text: 'A Small Fixture Paper',
    text_level: 1,
    page_idx: 0,
    bbox: [100, 40, 900, 90]
  },
  { type: 'text', text: 'Ada Lovelace, Alan Turing', page_idx: 0, bbox: [100, 100, 900, 120] },
  {
    type: 'text',
    text: 'Abstract— This paper studies a synthetic model of a tiny task.',
    text_level: 2,
    page_idx: 0,
    bbox: [100, 140, 900, 210]
  },
  {
    type: 'text',
    text: 'Index Terms— Synthetic model, tiny task.',
    page_idx: 0,
    bbox: [100, 215, 900, 235]
  },
  {
    type: 'text',
    text: 'I. INTRODUCTION',
    text_level: 2,
    page_idx: 0,
    bbox: [100, 260, 900, 285]
  },
  {
    type: 'text',
    text: 'A fixture paragraph about the synthetic model and how it behaves.',
    page_idx: 0,
    bbox: [100, 290, 500, 360]
  },
  {
    type: 'text',
    text: 'A second paragraph that names Table I directly.',
    page_idx: 0,
    bbox: [100, 370, 500, 430]
  },
  {
    type: 'text',
    text: 'II. METHOD',
    text_level: 2,
    page_idx: 0,
    bbox: [100, 450, 900, 475]
  },
  {
    type: 'text',
    text: 'The method is written down as a formula.',
    page_idx: 0,
    bbox: [100, 480, 500, 540]
  },
  {
    type: 'equation',
    text: '$$ y = x + 1 \\tag{1} $$',
    page_idx: 0,
    bbox: [300, 550, 600, 590]
  },
  {
    type: 'table',
    table_body:
      '<table><tr><th>Dataset</th><th>Score</th></tr><tr><td>Fixture</td><td>1.0</td></tr></table>',
    table_caption: ['TABLE I RESULTS'],
    page_idx: 0,
    bbox: [100, 600, 500, 700]
  },
  {
    type: 'text',
    text: 'III. CONCLUSION',
    text_level: 2,
    page_idx: 0,
    bbox: [100, 710, 900, 735]
  },
  { type: 'text', text: 'The fixture ends here.', page_idx: 0, bbox: [100, 740, 500, 770] },
  { type: 'text', text: 'REFERENCES', text_level: 2, page_idx: 0, bbox: [100, 780, 900, 800] },
  {
    type: 'list',
    sub_type: 'ref_text',
    list_items: [
      '[1] A. Fixture, "A made-up reference," in Proc. Nowhere, 2026.',
      '[2] B. Fixture, "Another made-up reference," in Proc. Nowhere, 2025.'
    ],
    page_idx: 0,
    bbox: [100, 805, 900, 850]
  }
]

const LAYOUT = {
  pdf_info: [
    {
      page_idx: 0,
      page_size: [612, 792],
      para_blocks: CONTENT_LIST.filter((block) => block.type === 'text').map((block) => ({
        type: 'text',
        bbox: [
          (block.bbox[0] / 1000) * 612,
          (block.bbox[1] / 1000) * 792,
          (block.bbox[2] / 1000) * 612,
          (block.bbox[3] / 1000) * 792
        ],
        lines: [{ bbox: [0, 0, 0, 10] }]
      }))
    }
  ]
}

/** The zip a finished MinerU batch hands back. */
export function fixtureZip() {
  return writeZip([
    {
      name: 'fixture/fixture_content_list.json',
      data: Buffer.from(JSON.stringify(CONTENT_LIST, null, 2))
    },
    { name: 'fixture/layout.json', data: Buffer.from(JSON.stringify(LAYOUT, null, 2)) },
    { name: 'fixture/full.md', data: Buffer.from('# A Small Fixture Paper\n') },
    // A one-pixel PNG: the figure path only has to exist and be served.
    {
      name: 'fixture/images/figure.png',
      data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
    }
  ])
}

/** How long the batch pretends to take: polls before this answer `running`. */
const DEFAULT_POLLS = 2

/**
 * Start the fake service. `state` is per run and reset by `reset()`:
 *
 * - `polls` — how many GETs of the batch answer `running` before `done`.
 * - `failWith` — an `err_msg` that makes the batch fail instead.
 */
export async function startFakeMineru() {
  /** Polls are counted per batch, so a restart continues the same fake batch. */
  const state = {
    polls: DEFAULT_POLLS,
    failWith: '',
    failNextBatch: false,
    failReason: '',
    batchPolls: new Map(),
    uploads: [],
    batches: []
  }

  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => resolve(Buffer.concat(chunks)))
    })

  const json = (res, status, body) => {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
    res.end(text)
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method === 'POST' && url.pathname === '/api/v4/file-urls/batch') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}')
        const name = body?.files?.[0]?.name ?? 'paper.pdf'
        const batchId = `batch-${state.batches.length + 1}`
        state.batches.push({
          batchId,
          name,
          fail: state.failNextBatch,
          reason: state.failReason
        })
        state.failNextBatch = false
        json(res, 200, {
          code: 0,
          data: { batch_id: batchId, file_urls: [`${baseUrl}/upload/${batchId}`] }
        })
        return
      }
      if (req.method === 'PUT' && url.pathname.startsWith('/upload/')) {
        const bytes = await readBody(req)
        state.uploads.push({ size: bytes.length, type: req.headers['content-type'] ?? '' })
        res.writeHead(200, { 'content-length': '0' })
        res.end()
        return
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/v4/extract-results/batch/')) {
        const batchId = decodeURIComponent(url.pathname.split('/').pop() ?? '')
        // A batch this fake never handed out is a caller bug, not a slow batch:
        // answering "running" for it would hide a wrong id behind a timeout.
        if (!state.batches.some((batch) => batch.batchId === batchId)) {
          json(res, 404, { code: -1, msg: `unknown batch ${batchId}` })
          return
        }
        const polls = (state.batchPolls.get(batchId) ?? 0) + 1
        state.batchPolls.set(batchId, polls)
        const batch = state.batches.find((item) => item.batchId === batchId)
        if (batch?.fail)
          json(res, 200, {
            code: 0,
            data: { extract_result: [{ state: 'failed', err_msg: batch.reason }] }
          })
        else if (polls <= state.polls)
          json(res, 200, {
            code: 0,
            data: {
              extract_result: [
                {
                  state: 'running',
                  extract_progress: { extracted_pages: 0, total_pages: 1 }
                }
              ]
            }
          })
        else
          json(res, 200, {
            code: 0,
            data: {
              extract_result: [
                {
                  state: 'done',
                  extract_progress: { extracted_pages: 1, total_pages: 1 },
                  full_zip_url: `${baseUrl}/result.zip`
                }
              ]
            }
          })
        return
      }
      if (req.method === 'GET' && url.pathname === '/result.zip') {
        const zip = fixtureZip()
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length })
        res.end(zip)
        return
      }
      json(res, 404, { code: -1, msg: `no route ${req.method} ${url.pathname}` })
    })().catch((error) => {
      if (!res.writableEnded) json(res, 500, { code: -1, msg: String(error) })
    })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`

  return {
    baseUrl,
    port,
    state,
    /** Polls answered `running` before the next batch finishes. */
    setPolls(count) {
      state.polls = count
    },
    /**
     * The next batch that is created fails with this reason. Only the next one:
     * a retry has to be able to succeed, or the scenario could not tell a
     * working retry from a stuck paper.
     */
    failWith(reason) {
      state.failNextBatch = Boolean(reason)
      state.failReason = reason
    },
    reset() {
      state.polls = DEFAULT_POLLS
      state.failNextBatch = false
      state.batchPolls.clear()
      state.uploads.length = 0
      state.batches.length = 0
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    }
  }
}
