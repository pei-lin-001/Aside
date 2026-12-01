/**
 * Entry point for `node --test experiments/editor-spike/`.
 *
 * Node's directory mode resolves a directory to a single file (package.json
 * `main`), so this file imports every suite. Importing a node:test file
 * registers its tests in this process, which is why one entry point runs them
 * all.
 *
 * It also fails with a helpful message when the generated samples are missing,
 * instead of letting every other suite report a confusing ENOENT.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const HERE = import.meta.dirname
const SAMPLES = join(HERE, 'samples')
const REQUIRED = ['zh-proposal.json', 'en-paper.json', 'stress.json', 'long.json', 'references-zh.json', 'references-en.json']

test('every sample used by the suites is committed', () => {
  const missing = REQUIRED.filter((name) => !existsSync(join(SAMPLES, name)))
  assert.deepEqual(missing, [], 'run: node --experimental-strip-types samples/build.ts')
})

test('the sample builder that produced them is committed too', () => {
  assert.ok(existsSync(join(SAMPLES, 'build.ts')))
})

test('the vendored CSL style and locales are committed', () => {
  for (const name of ['gb-t-7714-2015-numeric.csl', 'locales-zh-CN.xml', 'locales-en-US.xml']) {
    assert.ok(existsSync(join(HERE, 'vendor', name)), `vendor/${name}`)
  }
})

const suites = readdirSync(join(HERE, 'tests'))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()

test('there is at least one suite to run', () => {
  assert.ok(suites.length > 0)
})

for (const suite of suites) {
  await import(join(HERE, 'tests', suite))
}
