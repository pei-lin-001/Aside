import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'

import {
  checkDraftPath,
  draftBaseName,
  draftFolderBase,
  draftFolderName,
  importManuscript
} from '../../src/main/writing/importDocx.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import {
  AUTO_SNAPSHOT_INTERVAL,
  listSnapshots,
  shouldSnapshot,
  takeAutoSnapshot
} from '../../src/main/writing/history/index.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aside-import-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

/**
 * A real .docx with one title and one body paragraph, made by the Word exporter
 * and saved the way an export would: a file a reader could have written.
 */
async function draftFile(dir, name, title, text) {
  const document = {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: title }] },
        { type: 'paragraph', content: [{ type: 'text', text }] }
      ]
    }
  }
  const manuscript = parseManuscript(document, [])
  const built = await buildDocx({
    doc: manuscript.doc,
    references: [],
    assetsDir: join(dir, 'assets'),
    baseName: name
  })
  const path = join(dir, `${name}.docx`)
  await writeFile(path, built.data)
  return path
}

// ---------------------------------------------------------------------------
// Which files are drafts
// ---------------------------------------------------------------------------

test('a .docx is a draft, in any case; .doc is refused by name', () => {
  assert.deepEqual(checkDraftPath('/tmp/开题报告.docx'), { kind: 'ok' })
  assert.deepEqual(checkDraftPath('/tmp/REPORT.DOCX'), { kind: 'ok' })
  const doc = checkDraftPath('/tmp/旧稿.doc')
  assert.equal(doc.kind, 'refused')
  assert.match(doc.reason, /\.docx/)
  for (const path of ['/tmp/notes.md', '/tmp/draft', '/tmp/a.docx.txt', '']) {
    assert.equal(checkDraftPath(path).kind, 'refused', path)
  }
})

test('the base name drops folders and extension, and survives dots in the name', () => {
  assert.equal(draftBaseName('/tmp/开题报告.docx'), '开题报告')
  assert.equal(draftBaseName('C:\\Users\\me\\v1.2 开题.docx'), 'v1.2 开题')
  assert.equal(draftBaseName('/tmp/no-extension'), 'no-extension')
  assert.equal(draftBaseName('/tmp/.hidden.docx'), '.hidden')
})

test('a folder name never holds a separator, a control character or a leading dot', () => {
  assert.equal(draftFolderBase('a/b'), 'a b')
  assert.equal(draftFolderBase('  ..开题  '), '开题')
  assert.equal(draftFolderBase('a\u0000b'), 'a b')
  assert.equal(draftFolderBase('   '), '')
  assert.equal(draftFolderBase('x'.repeat(100)).length, 64)
})

test('the folder is the title, else the file name, and a taken name gets a number', () => {
  assert.equal(
    draftFolderName({ title: '面向长文档的增量排版', fileName: 'draft.docx', taken: [] }),
    '面向长文档的增量排版'
  )
  assert.equal(
    draftFolderName({ title: '   ', fileName: '开题报告.docx', taken: [] }),
    '开题报告'
  )
  assert.equal(
    draftFolderName({ title: '开题报告', fileName: 'x.docx', taken: ['开题报告'] }),
    '开题报告 2'
  )
  assert.equal(
    draftFolderName({ title: '开题报告', fileName: 'x.docx', taken: ['开题报告', '开题报告 2'] }),
    '开题报告 3'
  )
})

// ---------------------------------------------------------------------------
// Writing the draft into a project
// ---------------------------------------------------------------------------

/** The `<root>/文稿` folder the importer writes into. */
function manuscripts(root) {
  return join(root, '文稿')
}

async function project(t) {
  const root = await workspace(t)
  return root
}

test('an imported draft becomes a manuscript folder with its document, refs and assets', async (t) => {
  const root = await project(t)
  const path = await draftFile(root, 'draft', '开题报告', '正文一句。')

  const imported = await importManuscript(root, 'p1', path)
  assert.equal(imported.projectId, 'p1')
  assert.equal(imported.folder, '开题报告')
  assert.equal(imported.title, '开题报告')

  const dir = join(manuscripts(root), '开题报告')
  const stored = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  assert.equal(stored.schemaVersion, 1)
  const text = stored.doc.content.map((node) => node.content?.[0]?.text ?? '').join('|')
  assert.match(text, /开题报告/)
  assert.match(text, /正文一句/)
  // The folder the list reads is complete: refs and an assets folder, even with
  // no pictures in this draft.
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'references.json'), 'utf8')), [])
  assert.deepEqual(await readdir(join(dir, 'assets')), [])
})

test('two drafts with the same title land in two folders; the second gets the number', async (t) => {
  const root = await project(t)
  const first = await draftFile(root, 'a', '开题报告', '第一份')
  const second = await draftFile(root, 'b', '开题报告', '第二份')

  assert.equal((await importManuscript(root, 'p1', first)).folder, '开题报告')
  assert.equal((await importManuscript(root, 'p1', second)).folder, '开题报告 2')
  const folders = (await readdir(manuscripts(root))).filter((name) => !name.startsWith('.'))
  assert.deepEqual(folders.sort(), ['开题报告', '开题报告 2'].sort())
})

test('a corrupt .docx throws a Chinese message and leaves no folder behind', async (t) => {
  const root = await project(t)
  const broken = join(root, 'broken.docx')
  await writeFile(broken, strToU8('this is not a zip'))
  await assert.rejects(() => importManuscript(root, 'p1', broken), /无法读取这个 \.docx|不是有效的 Word/)
  // Nothing was written: not the folder, not its staging directory.
  const names = await readdir(manuscripts(root)).catch(() => [])
  assert.deepEqual(names, [])
})

test('a package without a body throws and leaves no folder behind', async (t) => {
  const root = await project(t)
  const empty = join(root, 'empty.docx')
  await writeFile(
    empty,
    zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/settings.xml': strToU8('<settings/>') })
  )
  await assert.rejects(() => importManuscript(root, 'p1', empty), /没有正文/)
  assert.deepEqual(await readdir(manuscripts(root)).catch(() => []), [])
})

test('a .doc is refused before anything is read', async (t) => {
  const root = await project(t)
  const legacy = join(root, '旧稿.doc')
  await writeFile(legacy, strToU8('legacy'))
  await assert.rejects(() => importManuscript(root, 'p1', legacy), /旧格式/)
  assert.deepEqual(await readdir(manuscripts(root)).catch(() => []), [])
})

test('a missing file says the file could not be read, not that the draft is broken', async (t) => {
  const root = await project(t)
  await assert.rejects(
    () => importManuscript(root, 'p1', join(root, 'gone.docx')),
    /读不了/
  )
})

test('the imported document passes the same validation a save runs', async (t) => {
  const root = await project(t)
  const path = await draftFile(root, 'valid', '验证', '正文')
  const imported = await importManuscript(root, 'p1', path)
  const stored = JSON.parse(
    await readFile(join(manuscripts(root), imported.folder, 'document.json'), 'utf8')
  )
  // Round-tripping through the schema is what every reader does first; if this
  // throws, the folder is one the editor cannot open.
  const parsed = parseManuscript(stored, [])
  assert.equal(parsed.doc.type.name, 'doc')
  assert.ok(manuscriptSchema.nodeFromJSON(stored.doc))
})

// ---------------------------------------------------------------------------
// The autosave throttle
// ---------------------------------------------------------------------------

function sentences(count) {
  return parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: Array.from({ length: count }, (_, i) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: `第 ${i} 段` }]
        }))
      }
    },
    []
  )
}

test('an autosave inside the interval writes nothing; past it, one version', async (t) => {
  const dir = await project(t)
  const first = await takeAutoSnapshot(dir, { manuscript: sentences(1), references: [] })
  assert.ok(first)

  // Typing every couple of seconds: the first autosave is the version, the rest
  // are the same minute of writing.
  const second = await takeAutoSnapshot(dir, { manuscript: sentences(2), references: [] })
  assert.equal(second, null)
  const third = await takeAutoSnapshot(dir, { manuscript: sentences(3), references: [] })
  assert.equal(third, null)
  assert.equal((await listSnapshots(dir)).length, 1)
})

test('the throttle reads the newest version of any reason, and the clock it is given', async (t) => {
  const dir = await project(t)
  await takeAutoSnapshot(dir, { manuscript: sentences(1), references: [] }, Date.now())
  // Five minutes later — past the interval — a new version is allowed.
  const later = Date.now() + 5 * 60 * 1000
  const written = await takeAutoSnapshot(
    dir,
    { manuscript: sentences(2), references: [] },
    later
  )
  assert.ok(written)
  assert.equal((await listSnapshots(dir)).length, 2)
})

test('a version that says the same thing is not written twice, even long after the interval', async (t) => {
  const dir = await project(t)
  const manuscript = sentences(1)
  await takeAutoSnapshot(dir, { manuscript, references: [] }, Date.now())
  const later = Date.now() + 24 * 60 * 60 * 1000
  const again = await takeAutoSnapshot(dir, { manuscript, references: [] }, later)
  assert.equal(again, null)
  assert.equal((await listSnapshots(dir)).length, 1)
})
