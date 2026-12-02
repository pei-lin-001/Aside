import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  cellKey,
  matrixCells,
  parseAct,
  parseArgs,
  parseLandmark,
  parsePlace,
  parseSize,
  parseThemes,
  parseUiState,
  parseWidths
} from '../scripts/debug/args.mjs'
import { resolvePlace } from '../scripts/debug/places.mjs'

/**
 * `pnpm dbg`'s command line, as data.
 *
 * These shapes are the CLI's promise to a person typing: a place shorthand
 * either names something in the seed or says what it could have named, a matrix
 * flag set becomes cells in a fixed order, and a bad flag is an error before any
 * session is touched. The socket and the app are not involved here.
 */

test('parseArgs：位置参数、取值、布尔与 --k=v', () => {
  const { positionals, flags } = parseArgs([
    'goto',
    'paper:Spectral Unmixing',
    '--widths',
    '900,1280',
    '--themes=light,dark',
    '--md',
    '--state',
    'hover:library-row[2]'
  ])
  assert.deepEqual(positionals, ['goto', 'paper:Spectral Unmixing'])
  assert.equal(flags.widths, '900,1280')
  assert.equal(flags.themes, 'light,dark')
  assert.equal(flags.md, true)
  assert.equal(flags.state, 'hover:library-row[2]')
})

test('parseArgs：取值型 flag 缺值时报错，而不是把下一个 flag 当成值', () => {
  assert.throws(() => parseArgs(['start', '--seed']), /--seed 缺少值/)
  assert.throws(() => parseArgs(['snapshot', '--widths', '--md']), /--widths 缺少值/)
})

test('parsePlace：八种地方', () => {
  assert.deepEqual(parsePlace('library'), { kind: 'library' })
  assert.deepEqual(parsePlace('manuscripts'), { kind: 'manuscripts' })
  assert.deepEqual(parsePlace('conversation:HSISR 这周的计划'), { kind: 'conversation', ref: 'HSISR 这周的计划' })
  assert.deepEqual(parsePlace('paper:abc'), { kind: 'paper', ref: 'abc' })
  assert.deepEqual(parsePlace('manuscript:HSISR-方法'), { kind: 'manuscript', ref: 'HSISR-方法' })
  assert.deepEqual(parsePlace('file:/tmp/p/folder/notes.md'), { kind: 'projectFile', path: '/tmp/p/folder/notes.md' })
  assert.deepEqual(parsePlace('notes'), { kind: 'notes', scope: 'session' })
  assert.deepEqual(parsePlace('notes:all'), { kind: 'notes', scope: 'all' })
  assert.deepEqual(parsePlace('settings'), { kind: 'settings', tab: '模型预设' })
  assert.deepEqual(parsePlace('settings:数据'), { kind: 'settings', tab: '数据' })
})

test('parsePlace：写错的地方与页签都说出可用的是什么', () => {
  assert.throws(() => parsePlace('papers:abc'), /不认识的地方 papers:abc/)
  assert.throws(() => parsePlace('paper:'), /缺少值/)
  assert.throws(() => parsePlace('notes:everywhere'), /只能是 session 或 all/)
  assert.throws(() => parsePlace('settings:帮助'), /页签只能是/)
  assert.throws(() => parsePlace(''), /缺少地方/)
})

test('parseLandmark：可带下标', () => {
  assert.deepEqual(parseLandmark('library-row'), { landmark: 'library-row' })
  assert.deepEqual(parseLandmark('library-row[12]'), { landmark: 'library-row', index: 12 })
  assert.throws(() => parseLandmark('Library-Row'), /地标写法/)
  assert.throws(() => parseLandmark(''), /地标写法/)
})

test('parseAct：五种动作', () => {
  assert.deepEqual(parseAct('hover:msg-row[3]'), { kind: 'hover', landmark: 'msg-row', index: 3 })
  assert.deepEqual(parseAct('click:note-button'), { kind: 'click', landmark: 'note-button' })
  assert.deepEqual(parseAct('select:text-col'), { kind: 'selectText', landmark: 'text-col' })
  assert.deepEqual(parseAct('drag:library-row[1]:40,-12'), {
    kind: 'drag',
    landmark: 'library-row',
    index: 1,
    dx: 40,
    dy: -12
  })
  assert.deepEqual(parseAct('key:Meta+Enter'), { kind: 'key', keys: 'Meta+Enter' })
  assert.throws(() => parseAct('hover'), /act 的写法/)
  assert.throws(() => parseAct('drag:library-row'), /dx,dy/)
  assert.throws(() => parseAct('drag:library-row:left,right'), /两个数/)
  assert.throws(() => parseAct('key:'), /缺少按键/)
  assert.throws(() => parseAct('swipe:library-row'), /不认识的 act 类型/)
})

test('parseUiState：静止 / 悬停 / 浮层 / 选字', () => {
  assert.deepEqual(parseUiState(undefined), { kind: 'rest' })
  assert.deepEqual(parseUiState('rest'), { kind: 'rest' })
  assert.deepEqual(parseUiState('hover:rail-row[0]'), { kind: 'hover', landmark: 'rail-row', index: 0 })
  assert.deepEqual(parseUiState('overlay:exportMenu'), { kind: 'overlay', overlay: 'exportMenu' })
  assert.deepEqual(parseUiState('select:sheet-text'), { kind: 'selectText', landmark: 'sheet-text' })
  assert.throws(() => parseUiState('popover:exportMenu'), /不认识的 --state 类型/)
})

test('parseSize / parseWidths / parseThemes', () => {
  assert.deepEqual(parseSize('900x800'), { w: 900, h: 800 })
  assert.deepEqual(parseSize('1600 × 1000'), { w: 1600, h: 1000 })
  assert.throws(() => parseSize('900'), /<宽>x<高>/)
  assert.throws(() => parseSize('10x10'), /尺寸太小/)
  assert.deepEqual(parseWidths('900,1280,1600'), [900, 1280, 1600])
  assert.throws(() => parseWidths('900,wide'), /不是宽度/)
  assert.deepEqual(parseThemes('light,dark'), ['light', 'dark'])
  assert.throws(() => parseThemes('light,sepia'), /不是主题/)
})

test('matrixCells：主题在外、宽度在内，缺的一轴用会话自己的', () => {
  const cells = matrixCells({ widths: [900, 1600], themes: ['light', 'dark'], defaults: { width: 1280, height: 800, theme: 'light' } })
  assert.deepEqual(
    cells.map(cellKey),
    ['900x800/light', '1600x800/light', '900x800/dark', '1600x800/dark']
  )
  const onlyWidths = matrixCells({ widths: [900], defaults: { width: 1280, height: 900, theme: 'dark' } })
  assert.deepEqual(onlyWidths.map(cellKey), ['900x900/dark'])
  const onlyThemes = matrixCells({ themes: ['light', 'dark'], defaults: { width: 1280, height: 800, theme: 'light' } })
  assert.deepEqual(onlyThemes.map(cellKey), ['1280x800/light', '1280x800/dark'])
})

// --- place shorthands against a seed's own data ---------------------------

/** The shape `readSeedData` returns, with the tour's ids and one of each kind. */
const DATA = {
  userData: '/tmp/aside-e2e/tour-abc/data',
  projects: [
    { id: 'p-hsisr', name: 'HSISR', root: '/tmp/aside-e2e/folder-abc' },
    { id: 'p-review', name: '综述', root: '/tmp/aside-e2e/review-abc' }
  ],
  sessions: [
    {
      id: 'tour-long',
      title: '为什么不能直接双三次',
      projectId: 'p-hsisr',
      manuscript: null,
      updatedAt: 30
    },
    { id: 'tour-project', title: 'HSISR 这周的计划', projectId: 'p-hsisr', manuscript: null, updatedAt: 20 },
    {
      id: 'tour-manuscript',
      title: '方法一节的修改',
      projectId: 'p-hsisr',
      manuscript: { projectId: 'p-hsisr', folder: 'HSISR-方法' },
      updatedAt: 10
    }
  ],
  papers: [
    { id: 'a1b2c3d4e5f60718', title: 'Hyperspectral Image Super-Resolution via Coupled NMF' },
    { id: 'b2c3d4e5f6071829', title: '基于低秩张量分解的高光谱与多光谱图像融合方法' },
    { id: 'c3d4e5f60718293a', title: 'Spectral Unmixing: A Review' }
  ],
  manuscripts: [
    { folder: 'HSISR-方法', title: '结合光谱先验的高光谱图像超分辨率方法', projectId: 'p-hsisr', projectName: 'HSISR' },
    { folder: '实验记录', title: '实验记录：三次消融', projectId: 'p-hsisr', projectName: 'HSISR' }
  ]
}

test('resolvePlace：id、完整标题、唯一的一部分标题都能到达', () => {
  assert.deepEqual(resolvePlace(parsePlace('conversation:tour-long'), DATA), {
    kind: 'conversation',
    sessionId: 'tour-long'
  })
  assert.deepEqual(resolvePlace(parsePlace('conversation:HSISR 这周的计划'), DATA), {
    kind: 'conversation',
    sessionId: 'tour-project'
  })
  assert.deepEqual(resolvePlace(parsePlace('conversation:双三次'), DATA), {
    kind: 'conversation',
    sessionId: 'tour-long'
  })
  assert.deepEqual(resolvePlace(parsePlace('paper: Spectral Unmixing'), DATA), {
    kind: 'paper',
    paperId: 'c3d4e5f60718293a'
  })
  assert.deepEqual(resolvePlace(parsePlace('paper:b2c3d4e5f6071829'), DATA), {
    kind: 'paper',
    paperId: 'b2c3d4e5f6071829'
  })
})

test('resolvePlace：文稿的文件夹和标题都指向同一个项目', () => {
  assert.deepEqual(resolvePlace(parsePlace('manuscript:HSISR-方法'), DATA), {
    kind: 'manuscript',
    projectId: 'p-hsisr',
    folder: 'HSISR-方法'
  })
  assert.deepEqual(resolvePlace(parsePlace('manuscript:三次消融'), DATA), {
    kind: 'manuscript',
    projectId: 'p-hsisr',
    folder: '实验记录'
  })
})

test('resolvePlace：文件落在它项目的对话上，路径相对项目根', async (t) => {
  // Real folders: the bare-name lookup asks the disk which project holds the
  // file, so a fabricated path would test the lookup's failure and not its job.
  const root = await mkdtemp(join(tmpdir(), 'aside-dbg-places-'))
  const folder = join(root, 'folder')
  const review = join(root, 'review')
  await mkdir(folder, { recursive: true })
  await mkdir(review, { recursive: true })
  await writeFile(join(folder, 'HSISR-阅读路线.md'), '# 阅读路线\n')
  await writeFile(join(review, 'reading-list.md'), '# 综述\n')
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = {
    ...DATA,
    projects: [
      { id: 'p-hsisr', name: 'HSISR', root: folder },
      { id: 'p-review', name: '综述', root: review }
    ]
  }
  assert.deepEqual(resolvePlace(parsePlace('file:HSISR-阅读路线.md'), data), {
    kind: 'projectFile',
    sessionId: 'tour-long',
    path: 'HSISR-阅读路线.md'
  })
  assert.deepEqual(resolvePlace(parsePlace(`file:${join(folder, 'notes.md')}`), data), {
    kind: 'projectFile',
    sessionId: 'tour-long',
    path: 'notes.md'
  })
})

test('resolvePlace：文稿的对话不列在左栏，conversation: 不会进到它', () => {
  assert.throws(() => resolvePlace(parsePlace('conversation:方法一节的修改'), DATA), /找不到/)
})

test('resolvePlace：找不到、或匹配到多个，都报出可选的是什么', () => {
  assert.throws(() => resolvePlace(parsePlace('paper:不存在的论文'), DATA), /找不到「不存在的论文」/)
  const ambiguous = {
    ...DATA,
    papers: [
      { id: 'p1', title: 'Spectral Unmixing: A Review' },
      { id: 'p2', title: 'Spectral Unmixing: A Replication' }
    ]
  }
  assert.throws(() => resolvePlace(parsePlace('paper:Spectral Unmixing'), ambiguous), /匹配到 2 个/)
  const twoManuscripts = {
    ...DATA,
    manuscripts: [
      { folder: '实验一', title: '实验记录：三次消融', projectId: 'p-hsisr' },
      { folder: '实验二', title: '实验记录：四次消融', projectId: 'p-hsisr' }
    ]
  }
  assert.deepEqual(resolvePlace(parsePlace('manuscript:三次消融'), twoManuscripts), {
    kind: 'manuscript',
    projectId: 'p-hsisr',
    folder: '实验一'
  })
  assert.throws(() => resolvePlace(parsePlace('manuscript:实验记录'), twoManuscripts), /匹配到 2 个/)
})

test('resolvePlace：没有对话的项目，文件会报错而不是挑一段别人的对话', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aside-dbg-lonely-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'empty'), { recursive: true })
  await writeFile(join(root, 'empty', 'a.md'), '# a\n')
  const lonely = {
    ...DATA,
    projects: [{ id: 'p-empty', name: '空项目', root: join(root, 'empty') }],
    sessions: []
  }
  assert.throws(() => resolvePlace(parsePlace('file:a.md'), lonely), /没有可以承载这份文件的对话/)
})
