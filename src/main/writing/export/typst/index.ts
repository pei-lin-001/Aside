/**
 * The PDF exporter: plan → Typst source → PDF bytes, in this process.
 *
 * `@myriaddreamin/typst-node-compiler` is a native Typst engine, so there is no
 * CLI to shell out to and no TeX installation on the reader's machine. The
 * compiler is created per export rather than cached at module level: a fresh
 * compiler has no fonts from a previous call (a font added later must not be
 * needed by an earlier document), and an export takes a few hundred
 * milliseconds.
 *
 * Three things this file is responsible for, all of which are quiet when wrong:
 *
 * 1. **The bundled fonts.** Not the reader's system fonts — a PDF that renders
 *    in Songti here and in tofu elsewhere is worse than a slow one. The folder
 *    is resolved for both a dev run and a packaged app (`fonts.ts`), and a
 *    missing folder is an error, not a silent fallback.
 * 2. **Images, through the compiler's virtual filesystem.** The user's
 *    manuscript folder is not written to, and a `../` in an image's `src`
 *    cannot escape anything.
 * 3. **Warnings.** A formula whose LaTeX has no Typst translation is printed as
 *    its source and reported as "N 条公式未能转换"; anything else unexpected is
 *    a compile error with Typst's own diagnostics, which the reader can act on.
 */
import { join } from 'node:path'
import { NodeCompiler, type CompileArgs } from '@myriaddreamin/typst-ts-node-compiler'
import { FONT_MISSING_MESSAGE, environmentWithoutElectron, resolveFontDir, type FontPathsInput } from '../fonts.ts'
import type { ExportInput, ExportOutput, Exporter } from '../types.ts'
import { generateTypst, type TypstOptions } from './source.ts'

/**
 * The facts the font lookup needs, without importing Electron. `index.ts` in
 * the main process fills them from `app`; a test (or a headless harness) passes
 * them in directly.
 */
export interface PdfEnvironment extends FontPathsInput {
  /** Working directory for the compiler: shadowed images are resolved against it. */
  workspace?: string
  /** Extra folders to search for fonts, appended to the bundled one. */
  extraFontDirs?: string[]
}

export interface PdfExportOptions extends TypstOptions {
  env: PdfEnvironment
}

/**
 * Compiles the manuscript and answers the PDF plus its companion files.
 *
 * `files` carries the `.bib` next to the PDF: a reader who wants to submit the
 * paper through LaTeX has the bibliography already, and it is the same file the
 * LaTeX export writes.
 */
export async function exportPdfWith(input: ExportInput, options: PdfExportOptions): Promise<ExportOutput> {
  const { env } = options
  const fontDir = resolveFontDir(env)
  if (!fontDir) throw new Error(FONT_MISSING_MESSAGE)

  const generated = generateTypst(input, options)
  const warnings: string[] = []
  if (generated.failedMath.length) {
    warnings.push(`${generated.failedMath.length} 条公式未能转换，已按原文排入 PDF`)
  }

  const workspace = env.workspace ?? process.cwd()
  const fontArgs = [{ fontPaths: [fontDir, ...(env.extraFontDirs ?? [])] }]
  const compileArgs: CompileArgs = { workspace, fontArgs }
  const compiler = NodeCompiler.create(compileArgs)
  try {
    for (const [name, data] of generated.shadows) compiler.mapShadow(join(workspace, name), Buffer.from(data))
    const result = compiler.compile({ mainFileContent: generated.source })
    if (result.hasError()) {
      const error = result.takeError()
      throw new Error(`PDF 排版失败：${diagnostics(error)}`)
    }
    // Typst reports an unknown font as a warning and falls back to whatever it
    // has. For a shipped app that is exactly the silent failure the bundled
    // fonts exist to prevent, so a font warning fails the export instead.
    const fontWarning = fontWarnings(result.takeWarnings())
    if (fontWarning) throw new Error(`PDF 字体缺失：${fontWarning}。${FONT_MISSING_MESSAGE}`)

    const pdf = Buffer.from(compiler.pdf({ mainFileContent: generated.source }))
    if (!pdf.length) throw new Error('PDF 排版失败：编译没有输出')
    const files = [{ path: `${input.baseName}.pdf`, data: new Uint8Array(pdf) }]
    const bib = new TextEncoder().encode(generated.bib)
    files.push({ path: `${input.baseName}.bib`, data: bib })
    return { files, warnings }
  } finally {
    // Shadowed images are per export; the compiler holds them until reset.
    compiler.resetShadow()
  }
}

/**
 * The exporter the app calls.
 *
 * `Exporter` takes one argument, so the environment is worked out here rather
 * than passed in: `process.resourcesPath` is the same fact in the main process
 * as in this module, and `fonts.ts` owns the dev/packaged search order. No
 * startup wiring means no way for the app to forget it.
 */
export function pdfEnvironment(): PdfEnvironment {
  return environmentWithoutElectron()
}

export const exportPdf: Exporter = async (input) => {
  return exportPdfWith(input, { env: pdfEnvironment() })
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

/** Typst's own message, which names the source line and the problem. */
function diagnostics(error: { shortDiagnostics?: unknown[] } | null): string {
  if (!error) return '未知错误'
  const list = (error.shortDiagnostics ?? []) as Array<{ message?: string }>
  const messages = list.map((entry) => entry.message).filter((message): message is string => Boolean(message))
  return messages.length ? messages.join('；') : '未知错误'
}

/*
 * The first "unknown font family" warning, or null. Exported for the test that
 * pins this behaviour: a warning is the one thing Typst reports about fonts, so
 * the choice to fail on it is the only thing standing between a bundled font
 * and a fallback to the reader's machine.
 */
export function fontWarnings(warnings: { shortDiagnostics?: unknown[] } | null): string | null {
  if (!warnings) return null
  const list = (warnings.shortDiagnostics ?? []) as Array<{ message?: string }>
  for (const entry of list) {
    const match = /unknown font family[:\s]+(.+)/i.exec(entry.message ?? '')
    if (match) return match[1].trim()
  }
  return null
}
