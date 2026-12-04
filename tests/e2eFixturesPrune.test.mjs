/**
 * The sweep that keeps e2e runs from piling up on the disk.
 *
 * `/tmp/aside-e2e` reached 33GB and 34k folders (16k of them `folder-*`) because
 * every launch made a folder and nothing ever removed one; the repository root
 * held 18 `out-e2e-*` builds at 31MB each. `pruneStale` is the rule that ends
 * that, and these tests pin the rule down on a throwaway tree rather than on the
 * real folder — the point is which entries survive, by name and by age.
 *
 * Age is the axis because a scenario may restart the app and come back to the
 * folder its first launch made: deleting a run when its file finishes would break
 * those, while a folder another worker is using right now is by definition fresh.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { PRUNE_MAX_AGE_MS, PRUNE_OUT_MAX_AGE_MS, pruneStale } from '../e2e/fixtures.mjs'

const HOUR = 3600_000

/** Writes a file (or makes a directory when `content` is null), parents and all. */
async function make(path, content = null) {
  if (content === null) {
    await mkdir(path, { recursive: true })
    return path
  }
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, content)
  return path
}

/** Backdates an entry by `hours`, which is the only thing the rule reads. */
async function backdate(path, hours) {
  const when = new Date(Date.now() - hours * HOUR)
  await utimes(path, when, when)
  return path
}

/** A tree with one of everything, aged so both sides of every threshold exist. */
async function tree() {
  const base = await mkdtemp(join(tmpdir(), 'aside-prune-'))
  const dir = join(base, 'aside-e2e')
  const repoRoot = join(base, 'repo')
  const oldRun = join(dir, 'run-old')
  const newRun = await make(join(dir, 'run-new'))
  const oldShot = await backdate(await make(join(dir, 'shots', 'old.png'), 'png'), 25)
  const newShot = await make(join(dir, 'shots', 'new.png'), 'png')
  const oldBuild = join(repoRoot, 'out-e2e-old')
  const newBuild = await make(join(repoRoot, 'out-e2e-new'))
  const fit = await make(join(repoRoot, 'out-e2e'))
  const other = await backdate(await make(join(repoRoot, 'out-x')), 25)

  await make(join(oldRun, 'chromium'))
  await backdate(join(oldRun, 'chromium'), 4)
  await backdate(oldRun, 4)
  await make(join(oldBuild, 'main'))
  await backdate(oldBuild, 25)

  return {
    base,
    dir,
    repoRoot,
    oldRun,
    oldRunNested: join(oldRun, 'chromium'),
    newRun,
    shots: join(dir, 'shots'),
    oldShot,
    newShot,
    oldBuild,
    newBuild,
    fit,
    other
  }
}

const clean = (base) => rm(base, { recursive: true, force: true })

test('按年龄清理：四小时前的运行目录走了，刚建的留着', async () => {
  const t = await tree()
  try {
    const result = await pruneStale({ dir: t.dir, repoRoot: t.repoRoot })
    assert.equal(existsSync(t.oldRun), false, '四小时前的运行目录没有删')
    assert.equal(existsSync(t.oldRunNested), false, '外层没了，里面还在')
    assert.equal(existsSync(t.newRun), true, '刚建的运行目录被删了')
    assert.ok(
      result.removed.some((path) => path.endsWith('run-old')),
      `removed 里没有 run-old：${result.removed.join('、')}`
    )
  } finally {
    await clean(t.base)
  }
})

test('按年龄清理：shots 本身留着，里面超过一天的走了', async () => {
  const t = await tree()
  try {
    await pruneStale({ dir: t.dir, repoRoot: t.repoRoot })
    assert.equal(existsSync(t.shots), true, 'shots 目录被删了')
    assert.equal(existsSync(t.oldShot), false, 'shots 里 25 小时前的文件没有删')
    assert.equal(existsSync(t.newShot), true, 'shots 里的新文件被删了')
  } finally {
    await clean(t.base)
  }
})

test('按年龄清理：仓库下旧的 out-e2e-* 走了，新的和不匹配名字的留着', async () => {
  const t = await tree()
  try {
    await pruneStale({ dir: t.dir, repoRoot: t.repoRoot })
    assert.equal(existsSync(t.oldBuild), false, '25 小时前的 out-e2e-old 没有删')
    assert.equal(existsSync(t.newBuild), true, '新的 out-e2e-new 被删了')
    assert.equal(existsSync(t.fit), true, '名字正好是 out-e2e 的目录被删了')
    assert.equal(existsSync(t.other), true, '名字不匹配的 out-x 被删了')
  } finally {
    await clean(t.base)
  }
})

test('按年龄清理：阈值由参数决定，线以内的不动', async () => {
  const inside = await tree()
  try {
    const fresh = await backdate(await make(join(inside.dir, 'run-fresh')), 2)
    await pruneStale({ dir: inside.dir, repoRoot: inside.repoRoot })
    assert.equal(existsSync(fresh), true, '两小时前的运行目录被删了')
  } finally {
    await clean(inside.base)
  }

  // The same tree with both thresholds doubled: nothing here is old enough.
  const wide = await tree()
  try {
    await pruneStale({
      dir: wide.dir,
      repoRoot: wide.repoRoot,
      maxAgeMs: PRUNE_MAX_AGE_MS * 2,
      outMaxAgeMs: PRUNE_OUT_MAX_AGE_MS * 2
    })
    assert.equal(existsSync(wide.oldRun), true, '阈值放宽后仍然删了四小时前的目录')
    assert.equal(existsSync(wide.oldBuild), true, '阈值放宽后仍然删了旧的构建')
    // `shots` has its own day, not the builds' threshold: doubling the builds'
    // `outMaxAgeMs` does not keep a 25-hour-old screenshot.
    assert.equal(existsSync(wide.oldShot), false, 'shots 的旧文件没有按自己的一天清掉')
  } finally {
    await clean(wide.base)
  }
})

test('按年龄清理：不存在的目录不抛错，也没什么可返回', async () => {
  const base = await mkdtemp(join(tmpdir(), 'aside-prune-'))
  try {
    const missing = join(base, 'never')
    assert.deepEqual((await pruneStale({ dir: missing, repoRoot: missing })).removed, [])
    await mkdir(missing, { recursive: true })
    assert.deepEqual((await pruneStale({ dir: missing, repoRoot: missing })).removed, [])
    assert.deepEqual(await readdir(missing), [])
  } finally {
    await clean(base)
  }
})

test('按年龄清理：删不掉的条目跳过，不抛错，也不挡住别的条目', async () => {
  const t = await tree()
  try {
    // A folder that cannot be written to cannot be emptied, so removing it fails
    // with EACCES — what happens to a folder another worker still owns.
    const locked = join(t.dir, 'run-locked')
    await make(join(locked, 'inner'))
    await backdate(locked, 4)
    await chmod(locked, 0o500)
    try {
      const result = await pruneStale({ dir: t.dir, repoRoot: t.repoRoot })
      assert.equal(existsSync(locked), true, '删不掉的目录消失了？')
      assert.equal(existsSync(t.oldRun), false, '一个删不掉的条目挡住了别的条目')
      assert.ok(
        !result.removed.some((path) => path.endsWith('run-locked')),
        '没删掉的条目被记进了 removed'
      )
    } finally {
      await chmod(locked, 0o700)
    }
  } finally {
    await clean(t.base)
  }
})
