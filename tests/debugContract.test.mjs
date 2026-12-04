import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { LANDMARKS, PLACE_TABLE } from '../src/shared/debug.ts'

/**
 * The model's table and the bridge's table cannot drift apart.
 *
 * `docs/model.md` §四 is the product's skeleton: 地方 × 中栏 × 右栏 × 左栏选中.
 * `PLACE_TABLE` in `src/shared/debug.ts` is the same table as data, and every
 * scenario in the debug harness asserts a snapshot against it. If a row is added
 * to the document and not to the table — or the other way round — the harness
 * would quietly cover one place fewer, and the gap would only show up as a bug
 * that "the tests did not catch". So the document is parsed here, and a
 * disagreement fails this test instead.
 */

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')

/** The rows of the 地方 table in docs/model.md §四, as written there. */
export function parsePlaceTable(markdown) {
  const section = markdown.split('## 四、')[1]
  assert.ok(section, 'docs/model.md 里没有第四节')
  const block = section.split('### 地方')[1]
  assert.ok(block, '第四节里没有「地方」表')
  const rows = []
  for (const line of block.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('|')) continue
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim())
    // The header and the rule under it are not rows.
    if (cells[0] === '地方' || cells.every((cell) => /^-+$/.test(cell))) continue
    rows.push({ place: cells[0], from: cells[1], middle: cells[2], right: cells[3], rail: cells[4] })
  }
  return rows
}

const DOC = parsePlaceTable(readFileSync(`${ROOT}/docs/model.md`, 'utf8'))

/** The document's row name → the kind the bridge calls it. */
const KIND_OF_LABEL = {
  对话: 'conversation',
  项目文件: 'projectFile',
  论文库: 'library',
  论文: 'paper',
  文稿列表: 'manuscripts',
  文稿: 'manuscript',
  笔记: 'notes',
  设置: 'settings'
}

/** 左栏选中 as the table's word for it. */
function railOf(cell) {
  if (cell === '不变') return 'unchanged'
  if (cell === '论文库') return '论文库'
  if (cell === '文稿') return '文稿'
  // 这段对话 / 那段对话 are both "the conversation the middle column shows",
  // which is what the rail's own selection is called in a snapshot.
  if (cell === '这段对话' || cell === '那段对话') return 'session'
  return `?${cell}`
}

/** 右栏 as the owner it names, or the state it is in. */
function rightOf(cell) {
  const text = cell.replace(/\*\*/g, '')
  if (text.startsWith('它的分支')) return 'branches-or-closed'
  if (text.startsWith('打开文件时的那段普通对话')) return 'plain'
  if (text === '关闭') return 'closed'
  if (text === '论文的对话') return 'paper'
  if (text === '文稿的对话') return 'manuscript'
  if (text === '不变') return 'unchanged'
  if (text === '—' || text === '-') return 'none'
  return `?${text}`
}

test('docs/model.md §四 的每一行都在 PLACE_TABLE 里，并且逐列一致', () => {
  assert.ok(DOC.length >= 8, `第四节的地方表只有 ${DOC.length} 行`)
  for (const row of DOC) {
    const kind = KIND_OF_LABEL[row.place]
    assert.ok(kind, `docs/model.md 里的地方「${row.place}」没有对应的 PlaceKind`)
    const entry = PLACE_TABLE[kind]
    assert.ok(entry, `PLACE_TABLE 里没有 ${kind}`)
    assert.equal(entry.label, row.place, `${kind} 的 label 和文档不一致`)
    assert.equal(entry.middle, row.middle, `${kind} 的中栏和文档不一致`)
    assert.equal(entry.right, rightOf(row.right), `${kind} 的右栏和文档不一致`)
    assert.equal(entry.railSelected, railOf(row.rail), `${kind} 的左栏选中和文档不一致`)
  }
})

test('PLACE_TABLE 里的每一项都在 docs/model.md §四 里有一行', () => {
  const kinds = Object.keys(PLACE_TABLE)
  const documented = new Set(DOC.map((row) => KIND_OF_LABEL[row.place]))
  for (const kind of kinds) {
    assert.ok(documented.has(kind), `PLACE_TABLE 有 ${kind}，docs/model.md 却没有这一行`)
  }
  assert.equal(documented.size, DOC.length, 'docs/model.md 有两行指向同一个地方')
  assert.deepEqual(new Set(kinds), documented)
})

test('每个地方都用到了地标清单里的 id（没有拼错的 data-landmark）', () => {
  const known = new Set(Object.keys(LANDMARKS))
  const files = [
    'App.tsx',
    'BranchBar.tsx',
    'Composer.tsx',
    'ConversationView.tsx',
    'DocMarkdown.tsx',
    'FileView.tsx',
    'JumpRail.tsx',
    'LibraryView.tsx',
    'ManuscriptView.tsx',
    'ManuscriptsView.tsx',
    'Margin.tsx',
    'Message.tsx',
    'Notebook.tsx',
    'PickChip.tsx',
    'PdfView.tsx',
    'Rail.tsx',
    'RailBrowser.tsx',
    'Select.tsx',
    'SourceCode.tsx',
    'Thread.tsx',
    'settings/Sheet.tsx',
    'writing/HistoryPanel.tsx',
    'writing/ManuscriptActions.tsx',
    'writing/ReferencePicker.tsx',
    'writing/references/CitationSheet.tsx',
    'writing/references/ReferenceSheet.tsx'
  ]
  const used = new Set()
  for (const file of files) {
    const text = readFileSync(`${ROOT}/src/renderer/src/${file}`, 'utf8')
    for (const match of text.matchAll(/data-landmark="([^"]+)"/g)) {
      assert.ok(known.has(match[1]), `${file} 上的 data-landmark="${match[1]}" 不在 LANDMARKS 里`)
      used.add(match[1])
    }
  }
  // The editor builds its DOM by hand, outside JSX: every module under
  // writing/editor/ (the five feature groups each have their own directory).
  const editorDir = `${ROOT}/src/renderer/src/writing/editor`
  const editorFiles = readdirSync(editorDir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.ts') && !f.startsWith('dev'))
  for (const file of editorFiles) {
    const text = readFileSync(`${editorDir}/${file}`, 'utf8')
    for (const match of text.matchAll(/(?:setAttribute\('data-landmark', |dataset\.landmark = )'([^']+)'/g)) {
      assert.ok(known.has(match[1]), `writing/editor/${file} 上的 data-landmark="${match[1]}" 不在 LANDMARKS 里`)
      used.add(match[1])
    }
  }
  // Registered ahead of the 12-04 editor groups so no two workers edit
  // src/shared/debug.ts at once; each id leaves this list when its UI lands.
  const pending = new Set([
    'we-image', 'we-image-handle', 'we-table', 'we-table-col-grip', 'we-table-add', 'we-find',
    'we-word-count', 'we-outline', 'we-outline-row', 'we-context-menu', 'we-zoom', 'we-page'
  ])
  const missing = [...known].filter((id) => !used.has(id) && !pending.has(id))
  assert.deepEqual(missing, [], `这些地标没有任何界面挂上：${missing.join('、')}`)
})

/**
 * Every IPC channel goes through the preload's one wrapper.
 *
 * The bridge's event ring is only complete if nothing can call `ipcRenderer`
 * behind its back: a channel written against it directly would run unrecorded,
 * and a failing scenario would say "no request was in flight" while one was.
 * This is the mechanism that keeps 全 a fact rather than a habit — a new channel
 * that skips the wrapper turns this test red.
 */
test('preload 只在包装器里碰 ipcRenderer', () => {
  const source = readFileSync(`${ROOT}/src/preload/index.ts`, 'utf8')
  const lines = source.split('\n')
  const start = lines.findIndex((line) => line.includes('// --- the one ipc wrapper ---'))
  const end = lines.findIndex((line) => line.includes('// --- end ipc wrapper ---'))
  assert.ok(start > 0 && end > start, 'preload 里找不到 ipc 包装器的起止标记')

  const outside = []
  lines.forEach((line, index) => {
    if (index > start && index < end) return
    for (const match of line.matchAll(/ipcRenderer\.\w+/g)) outside.push(`${index + 1}: ${match[0]}`)
  })
  assert.deepEqual(
    outside,
    [],
    `这些行没有经过包装器：\n${outside.join('\n')}`
  )

  // And the wrapper is the bridge's door: without this the ring has no source.
  assert.match(source, /ipc: debugIpc/, 'api.debug 没有把调试用的 ipc 包装器交出去')
  for (const method of ['invoke', 'send', 'on', 'off', 'removeAll']) {
    assert.match(
      source.slice(source.indexOf('const ipc = {'), source.indexOf('// --- end ipc wrapper ---')),
      new RegExp(`\\b${method}\\(`),
      `包装器没有 ${method}`
    )
  }
})
