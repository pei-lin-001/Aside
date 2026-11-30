/**
 * Entry point for `node --test experiments/docx-spike/`.
 *
 * Node's directory mode resolves a directory to one file (package.json `main`),
 * so this file imports every suite.  Importing a node:test file registers its
 * tests in this process, which is why one entry point runs them all.
 *
 * It also fails when the committed fixtures are missing, so a fresh checkout
 * knows to run `python3 fixtures/make_fixtures.py` instead of seeing
 * confusing "file not found" errors from every other suite.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const HERE = import.meta.dirname
const FIXTURES = join(HERE, 'fixtures')
const REQUIRED = [
  'thesis.docx',
  'tracked.docx',
  'fields.docx',
  'controls.docx',
  'comments.docx',
  'textbox.docx',
  'sections.docx',
  'nested.docx',
  'protected.docx'
]

test('every fixture used by the suites is committed', () => {
  const missing = REQUIRED.filter((name) => !existsSync(join(FIXTURES, name)))
  assert.deepEqual(missing, [], `run: python3 ${join('fixtures', 'make_fixtures.py')}`)
})

test('the fixture builder that produced them is committed too', () => {
  assert.ok(existsSync(join(FIXTURES, 'make_fixtures.py')))
})

const suites = readdirSync(join(HERE, 'tests')).filter((name) => name.endsWith('.test.mjs')).sort()

test('the suites are all reachable from this directory', () => {
  assert.ok(suites.length >= 7, `found ${suites.length} suites`)
  for (const name of suites) assert.match(name, /^[a-zA-Z]+\.test\.mjs$/)
})

// Register the suites in the same process, so `node --test <dir>` runs them.
for (const name of suites) await import(join(HERE, 'tests', name))
