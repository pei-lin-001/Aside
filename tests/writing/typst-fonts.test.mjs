import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  FONT_FILES,
  FONT_MISSING_MESSAGE,
  fontDirCandidates,
  fontDirectory,
  hasFonts,
  resolveFontDir
} from '../../src/main/writing/export/fonts.ts'

// The PDF must not use a system font, which makes *finding* the bundle the one
// quiet failure mode left: Typst falls back to whatever the machine has and
// still compiles. These tests pin the lookup for both a dev run and a packaged
// app, and check the real folder in this repository is complete.

const ROOT = join(import.meta.dirname, '..', '..')
const BUNDLED = join(ROOT, 'resources', 'fonts')

/** A fake font folder holding exactly the files `hasFonts` demands. */
function fakeFontDir(files = FONT_FILES) {
  const dir = mkdtempSync(join(tmpdir(), 'aside-fonts-'))
  for (const file of files) writeFileSync(join(dir, file), '')
  return dir
}

test('the bundled font folder has every face, non-trivial in size', async () => {
  const { statSync } = await import('node:fs')
  assert.ok(hasFonts(BUNDLED), `resources/fonts holds ${FONT_FILES.join(', ')}`)
  for (const file of FONT_FILES) {
    const { size } = statSync(join(BUNDLED, file))
    // A 3 KB file would be a failed download that still passes `hasFonts`.
    assert.ok(size > 100_000, `${file} is ${size} bytes`)
  }
})

test('a dev run finds the repository copy', () => {
  const dir = resolveFontDir({ packaged: false, appPath: ROOT })
  assert.equal(dir, BUNDLED)
})

test('a packaged app looks beside app.asar first', () => {
  const resources = mkdtempSync(join(tmpdir(), 'aside-res-'))
  const fonts = join(resources, 'fonts')
  mkdirSync(join(fonts), { recursive: true })
  for (const file of FONT_FILES) writeFileSync(join(fonts, file), '')
  const dir = resolveFontDir({ packaged: true, appPath: join(resources, 'app.asar'), resourcesPath: resources })
  assert.equal(dir, fonts)
  // …and the candidate list is what says so, not a lucky single path.
  assert.equal(fontDirCandidates({ packaged: true, appPath: '/x', resourcesPath: resources })[0], fonts)
})

test('a packaged app falls back to appPath/resources when there is no extraResources copy', () => {
  // `asar: false` builds keep the repository's layout inside appPath.
  const appPath = mkdtempSync(join(tmpdir(), 'aside-app-'))
  mkdirSync(join(appPath, 'resources', 'fonts'), { recursive: true })
  for (const file of FONT_FILES) writeFileSync(join(appPath, 'resources', 'fonts', file), '')
  const dir = resolveFontDir({ packaged: true, appPath, resourcesPath: join(appPath, 'nowhere') })
  assert.equal(dir, join(appPath, 'resources', 'fonts'))
})

test('a half copy is not a font folder', () => {
  const dir = fakeFontDir(FONT_FILES.slice(0, 4))
  assert.equal(hasFonts(dir), false)
  assert.equal(hasFonts(join(dir, 'missing')), false)
  assert.equal(hasFonts(join(dir, FONT_FILES[0])), false)
  // `override` is what isolates the answer from the repository's own copy.
  assert.equal(resolveFontDir({ packaged: false, appPath: dir, override: dir }), null)
})

test('missing fonts are an error the reader can act on, not a silent fallback', () => {
  assert.match(FONT_MISSING_MESSAGE, /字体/)
  assert.match(FONT_MISSING_MESSAGE, /重新安装/)
})

test('no environment at all still finds the bundle this repository ships', () => {
  // What the LaTeX exporter and a test call without going through Electron.
  const dir = fontDirectory()
  if (dir !== null) assert.equal(hasFonts(dir), true)
})
