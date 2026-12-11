import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * `openManuscript` used to follow the manuscript's project — the conversation
 * already there, the project's latest one, or a new one — and the defect this
 * file was written for was a silent project guard that made every row
 * unclickable. Neither is left: the right column is the manuscript's own
 * conversation, which is found by its address and never by following a
 * project. Those branches are `ownedConversation.ts`'s, tested next door.
 */

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')

test('openManuscript 打开文稿自己的对话，不再跟随项目、不再被项目守卫挡住', async () => {
  const source = await readFile(join(src, 'store', 'manuscripts.ts'), 'utf8')
  assert.match(source, /sessionOfManuscript\(/, 'openManuscript 没有找文稿自己的对话')
  assert.doesNotMatch(source, /followProject/, 'openManuscript 又在跟随项目')
  assert.doesNotMatch(source, /canOpenProjectFile/, 'openManuscript 又用项目守卫挡住了自己')
})
