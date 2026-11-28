import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  finishNotesSweep,
  markNotesSweepDone,
  notesSweepDone,
  readNotesSweepDone
} from '../src/main/migrationMarker.ts'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-marker-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('没有标记时 sweep 还要跑：缺文件、坏文件、旧版本都算没有', () => {
  assert.equal(notesSweepDone(null), false)
  assert.equal(notesSweepDone(undefined), false)
  assert.equal(notesSweepDone({}), false)
  assert.equal(notesSweepDone({ notesSwept: 0 }), false)
  assert.equal(notesSweepDone({ notesSwept: 99 }), false)
  assert.equal(notesSweepDone('done'), false)
  // The current marker is the only thing that stops the sweep.
  assert.equal(notesSweepDone({ notesSwept: 1 }), true)
})

test('标记只在写完之后被读到，中断的 sweep 下次还会跑', async (t) => {
  const dir = await workspace(t)
  assert.equal(await readNotesSweepDone(dir), false)

  await markNotesSweepDone(dir)
  assert.equal(await readNotesSweepDone(dir), true)
  // Atomic JSON: the file is readable and holds the version, nothing else.
  const stored = JSON.parse(await readFile(join(dir, 'migrations.json'), 'utf8'))
  assert.equal(stored.notesSwept, 1)

  // A damaged marker only means the sweep runs again; it must not throw.
  await writeFile(join(dir, 'migrations.json'), '{"notesSwept":')
  assert.equal(await readNotesSweepDone(dir), false)
  // A later success repairs it.
  await markNotesSweepDone(dir)
  assert.equal(await readNotesSweepDone(dir), true)
})

test('只有一轮完整的 sweep 才写标记；没扫完的下次启动再来', async (t) => {
  const dir = await workspace(t)
  // An interrupted or partial pass writes nothing at all.
  await finishNotesSweep(dir, false)
  assert.equal(await readNotesSweepDone(dir), false)
  // The next complete one settles it.
  await finishNotesSweep(dir, true)
  assert.equal(await readNotesSweepDone(dir), true)
})
