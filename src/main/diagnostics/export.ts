/**
 * 导出诊断: the log folder as one zip (`docs/plan/debug-harness.md` §D), so a
 * reader can send us what happened.
 *
 * Kept out of `install.ts` and free of Electron so this half — which file, what
 * is inside it — can be driven against a temp folder in a unit test. The
 * Electron half is the save dialog and the folder's own path, and it is the
 * only thing a test has to stand in for.
 */
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The writer's own day files; anything else in the folder is not the log. */
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/

/**
 * The name the save dialog offers first: ASCII, dated, and clearly ours, so the
 * reader's Downloads folder stays readable whatever language they use.
 */
export function exportName(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `aside-diagnostics-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.zip`
}

/** The day files in `dir`, oldest first; a folder that is not there holds none. */
export async function dayFiles(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  return names.filter((name) => DAY_FILE.test(name)).sort()
}

/**
 * Writes every day file into `target` as one zip and returns how many went in.
 * Each file keeps its own name, so the reader who unzips it gets the same folder
 * the app writes, and a day can be pointed at directly.
 */
export async function writeDiagZip(dir: string, target: string): Promise<number> {
  const names = await dayFiles(dir)
  if (!names.length) throw new Error('没有诊断日志')
  const files: Record<string, Uint8Array> = {}
  for (const name of names) files[name] = new Uint8Array(await readFile(join(dir, name)))
  // Loaded here rather than at the top: the exporter runs once, for a reader who
  // asked for it, and the log measures startup.
  const { zipSync } = await import('fflate')
  await writeFile(target, zipSync(files))
  return names.length
}

export interface DiagStats {
  /** Day files in the folder: how many days of history there is. */
  days: number
  bytes: number
}

/**
 * How much log there is, without reading a byte of it: one `stat` per day file.
 * The 数据 page shows it beside the export button, and a reader deciding
 * whether there is anything worth sending should not wait for a summary.
 */
export async function diagStats(dir: string): Promise<DiagStats> {
  const names = await dayFiles(dir)
  let bytes = 0
  for (const name of names) {
    const info = await stat(join(dir, name)).catch(() => null)
    if (info?.isFile()) bytes += info.size
  }
  return { days: names.length, bytes }
}
