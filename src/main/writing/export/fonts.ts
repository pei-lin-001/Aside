/**
 * Where the bundled fonts are, in a dev run and in a packaged app.
 *
 * The PDF must not use a system font, so the fonts travel with the app:
 * `resources/fonts/` in the repository, and — for a packaged build — the
 * `extraResources` copy beside `app.asar`, i.e. `process.resourcesPath/fonts`.
 * Getting this wrong is quiet: Typst falls back to whatever the machine has,
 * the PDF compiles, and the Chinese comes out in Songti on the developer's Mac
 * and in tofu on a reader's Linux box.
 *
 * The lookup is a pure function of a few facts (`packaged`, the app path, the
 * resources path) rather than of `app` itself, so a test can pin every case
 * without starting Electron.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface FontPathsInput {
  /** `app.isPackaged`: true in an installed build, false under `electron-vite dev`. */
  packaged: boolean
  /** `app.getAppPath()`: the project root in dev, `…/Resources/app.asar` when packaged. */
  appPath: string
  /** `process.resourcesPath`: `…/Contents/Resources` when packaged. */
  resourcesPath?: string
  /** Overrides every search; used by tests and by `ASIDE_FONTS_DIR`. */
  override?: string
}

/** The bundled faces, exactly as `scripts/buildFonts.mjs` writes them. */
export const FONT_FILES = [
  'NotoSerifSC-Regular.ttf',
  'NotoSerifSC-Bold.ttf',
  'NotoSansSC-Regular.ttf',
  'NotoSansSC-Bold.ttf',
  'LibertinusSerif-Regular.otf',
  'LibertinusSerif-Bold.otf',
  'LibertinusSerif-Italic.otf',
  'LibertinusSerif-BoldItalic.otf'
] as const

/**
 * Candidate folders, best first.
 *
 * Packaged: `extraResources` puts `resources/fonts` at the top of
 * `process.resourcesPath`, *outside* the asar — which matters, because the
 * Typst native module reads with its own system calls and cannot see inside an
 * archive. `appPath/resources/fonts` stays as a fallback for an `asar: false`
 * build, where the repository's layout is preserved.
 *
 * Development: the repository's own `resources/fonts`. `appPath` is the project
 * root there, but an `ASIDE_PROJECT_ROOT` (the e2e harness sets one) moves the
 * bundle without moving the resources, so the module's own location is searched
 * too.
 */
export function fontDirCandidates(input: FontPathsInput): string[] {
  if (input.override) return [resolve(input.override)]
  const candidates = input.packaged
    ? [
        input.resourcesPath ? join(input.resourcesPath, 'fonts') : '',
        join(input.appPath, 'resources', 'fonts'),
        join(projectRoot(), 'resources', 'fonts')
      ]
    : [join(input.appPath, 'resources', 'fonts'), join(projectRoot(), 'resources', 'fonts')]
  return candidates.filter(Boolean)
}

/** The first candidate that actually holds every face; null when none does. */
export function resolveFontDir(input: FontPathsInput): string | null {
  for (const candidate of fontDirCandidates(input)) {
    if (hasFonts(candidate)) return candidate
  }
  return null
}

/** A folder counts only if every face is a real file: a half copy is worse than none. */
export function hasFonts(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false
    const present = new Set(readdirSync(dir))
    return FONT_FILES.every((file) => present.has(file))
  } catch {
    return false
  }
}

/**
 * The font folder as a module without Electron can find it: the PDF exporter
 * asks for the faces to compile with, the LaTeX exporter for the bytes to copy
 * beside the `.tex`. `process.resourcesPath` is set by Electron for both a dev
 * run (Electron's own Resources folder, which has no `fonts/`) and a packaged
 * app; the candidate list makes the first one simply miss and the dev tree
 * answer.
 */
export function fontDirectory(): string | null {
  return resolveFontDir(environmentWithoutElectron())
}

/**
 * The font facts as a module without Electron can still learn them.
 *
 * `packaged: true` is a *superset* of the development candidates — it adds
 * `process.resourcesPath/fonts` in front, and in a dev run that folder does not
 * exist, so the repository's copy answers as before. A packaged build needs no
 * `app.isPackaged` to find its fonts, which is what keeps this usable from the
 * LaTeX exporter (which has no access to `app`).
 */
export function environmentWithoutElectron(): FontPathsInput {
  return {
    packaged: true,
    appPath: projectRoot(),
    resourcesPath: process.resourcesPath,
    override: process.env.ASIDE_FONTS_DIR
  }
}

/**
 * The project root as this module sees it: `src/main/writing/export` in source,
 * `out/main` once bundled. Rather than counting `..` (which differs between the
 * two and breaks silently when either moves), walk up until a folder actually
 * holds `resources/fonts`, at most a handful of levels.
 */
function projectRoot(): string {
  // The bundle is CJS (electron-vite), so `__dirname` is always there;
  // `import.meta.dirname` covers a plain ESM run (tests, scripts).
  const here = typeof __dirname === 'string' ? __dirname : (import.meta.dirname ?? '.')
  let dir = resolve(here)
  for (let up = 0; up < 6; up += 1) {
    if (existsSync(join(dir, 'resources', 'fonts'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return resolve(here, '../../..')
}

/** What to say when the fonts are missing: the reader can act on this. */
export const FONT_MISSING_MESSAGE = '字体文件缺失，请重新安装旁问后再导出 PDF'
