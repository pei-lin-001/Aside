import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * Every page the middle column can show is a 地方 the debug tool can visit.
 *
 * The tour, the audit and `goto` address the window by place, and a place comes
 * from `docs/model.md` §四 through `src/shared/debug.ts` → `PLACE_TABLE` and
 * `scripts/debug/places.mjs` → `resolvePlace`. None of those is derived from the
 * app: a new page in the middle column simply lands outside the monitor, and
 * every test stays green while nothing photographs or audits it.
 *
 * So the app's own union of middle-column pages is read here (`View` in
 * `src/renderer/src/store/types.ts`, the type `App.tsx:126` switches on) and
 * compared with the place kinds `resolvePlace` answers for. The map below says
 * which places a page is; a page the map does not name fails this test, and the
 * message is the instruction for closing the gap.
 *
 * Nothing here starts the app or imports TypeScript: both sides are read from
 * the source text, which is what makes this a guard rather than another
 * scenario.
 */

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')

/** `src/renderer/src/store/types.ts:45` — the one place a page kind is declared. */
const VIEW_SOURCE = `${ROOT}/src/renderer/src/store/types.ts`
/** `scripts/debug/places.mjs:161` — the debug tool's own place registry. */
const PLACES_SOURCE = `${ROOT}/scripts/debug/places.mjs`

/**
 * A page kind → the place kinds it is one of.
 *
 * One line per kind, because the point is to be read and extended by a person
 * adding a page:
 *
 * - `conversation` is 对话: the thread, the composer and the jump rail.
 * - `file` is the paper/file sheet, and which place it is depends on what it
 *   opened: a project file is 项目文件, a paper's PDF is 论文
 *   (`src/renderer/src/debug/snapshot.ts:57` →
 *   `view.doc.kind === 'paper' ? 'paper' : 'projectFile'`). One page, two places,
 *   which is why the entry is a list.
 * - `library` is 论文库, the list of papers.
 * - `manuscripts` is 文稿列表, the list of manuscripts.
 * - `manuscript` is 文稿, one manuscript in the editor.
 */
export const PAGE_PLACES = {
  conversation: ['conversation'],
  file: ['projectFile', 'paper'],
  library: ['library'],
  manuscripts: ['manuscripts'],
  manuscript: ['manuscript']
}

/**
 * The places that are not pages of the middle column: they cover it.
 *
 * 笔记 sits over whatever the middle column shows, and 设置 is a whole-window
 * sheet (`docs/model.md` §四: 盖在中栏上的浮层 / 整窗浮层). Neither is a `View`,
 * so neither can be the answer to 「中栏能显示什么」 — and a place kind that is
 * neither mapped above nor named here is a place no page draws, which is the
 * same bug from the other side.
 */
export const NOT_A_MIDDLE_PAGE = ['notes', 'settings']

/** The `kind` of every member of `type View = …` in the store's types. */
export function pageKindsOf(source) {
  const start = source.search(/^type View =/m)
  assert.notEqual(start, -1, 'store/types.ts 里找不到 `type View =`：中栏页面的来源变了，这条守卫要跟着改')
  // The union ends at the first blank line: every member is one `| { kind: … }`.
  const end = source.indexOf('\n\n', start)
  const block = source.slice(start, end === -1 ? undefined : end)
  const kinds = [...block.matchAll(/\{\s*kind:\s*'([A-Za-z]+)'/g)].map((match) => match[1])
  assert.ok(kinds.length > 0, '`type View` 里一个页面种类都没有取到')
  return [...new Set(kinds)]
}

/** The place kinds `resolvePlace` answers for: the `case` labels of its switch. */
export function placeKindsOf(source) {
  const start = source.search(/^export function resolvePlace\(/m)
  assert.notEqual(start, -1, 'places.mjs 里找不到 resolvePlace：这条守卫要跟着改')
  const body = source.slice(start)
  const kinds = [...body.matchAll(/^\s*case '([A-Za-z]+)':/gm)].map((match) => match[1])
  assert.ok(kinds.length > 0, 'resolvePlace 里一个 case 都没有取到')
  return [...new Set(kinds)]
}

/**
 * The pages with no place, as the sentences this test fails with.
 *
 * A page that is missing from the map and a page that maps to a place the debug
 * tool does not answer for are the same gap — the page is outside the monitor —
 * so both come back as the same instruction.
 */
export function missingPages(pages, places, map = PAGE_PLACES) {
  const known = new Set(places)
  return pages
    .filter((page) => !map[page]?.some((place) => known.has(place)))
    .map(
      (page) =>
        `新页面 ${page} 没有登记为调试地方：在 docs/model.md 第四节加一行，并给 goto 加直达`
    )
}

/** Place kinds that no page maps to and that are not a covering layer. */
export function orphanPlaces(places, map = PAGE_PLACES, layers = NOT_A_MIDDLE_PAGE) {
  const mapped = new Set(Object.values(map).flat())
  const covering = new Set(layers)
  return places
    .filter((place) => !mapped.has(place) && !covering.has(place))
    .map(
      (place) =>
        `调试地方 ${place} 没有任何中栏页面：把它补进 PAGE_PLACES 的映射，或写进 NOT_A_MIDDLE_PAGE 并说明它是盖在中栏上的浮层`
    )
}

const PAGES = pageKindsOf(readFileSync(VIEW_SOURCE, 'utf8'))
const PLACES = placeKindsOf(readFileSync(PLACES_SOURCE, 'utf8'))

test('中栏的每一种页面都是调试工具认识的地方', () => {
  assert.deepEqual(PAGES.sort(), Object.keys(PAGE_PLACES).sort(), '中栏页面的种类和映射表对不上')
  assert.deepEqual(missingPages(PAGES, PLACES), [], `有页面落在监控之外：\n${missingPages(PAGES, PLACES).join('\n')}`)
  // The places the map names exist: a map entry pointing at a place `goto` does
  // not answer for would read as covered while the tour could never reach it.
  for (const [page, places] of Object.entries(PAGE_PLACES)) {
    assert.ok(places.length > 0, `${page} 没有对应的调试地方`)
    for (const place of places) assert.ok(PLACES.includes(place), `${page} 映射到的 ${place} 不在 resolvePlace 里`)
  }
})

test('没有哪个调试地方既没有页面画它、也没说明它是浮层', () => {
  assert.deepEqual(orphanPlaces(PLACES), [], `有地方没人管：\n${orphanPlaces(PLACES).join('\n')}`)
  // The layering list is a claim about this app, so it is checked against the
  // registry: a name that is not a place is a stale line, not a covering layer.
  for (const layer of NOT_A_MIDDLE_PAGE) assert.ok(PLACES.includes(layer), `${layer} 不是调试地方`)
})

/**
 * The guard's own proof: a page nobody registered is reported, in the words the
 * failure message promises.
 *
 * A check that cannot go red is not a check, and this one is easy to break by
 * accident — a union the regex no longer matches would answer an empty list and
 * pass every assertion above.
 */
test('自证：人为加一个假页面，同一条规则必须报红', () => {
  const source = readFileSync(VIEW_SOURCE, 'utf8')
  const fabricated = source.replace(/^type View =/m, "type View =\n  | { kind: 'timeline' }")
  const pages = pageKindsOf(fabricated)
  assert.ok(pages.includes('timeline'), '自证没有造出假页面：注入的成员没被取到')

  const missing = missingPages(pages, PLACES)
  assert.deepEqual(missing, [
    '新页面 timeline 没有登记为调试地方：在 docs/model.md 第四节加一行，并给 goto 加直达'
  ])
  // And adding the line the message asks for is what makes it green again — the
  // instruction is the fix, not a hint.
  assert.deepEqual(missingPages(pages, PLACES, { ...PAGE_PLACES, timeline: ['conversation'] }), [])
})

test('自证：地方没有人认领时也报红', () => {
  const orphans = orphanPlaces([...PLACES, 'timeline'])
  assert.equal(orphans.length, 1)
  assert.match(orphans[0], /^调试地方 timeline 没有任何中栏页面/)
})
