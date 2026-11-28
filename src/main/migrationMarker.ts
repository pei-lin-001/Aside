import { join } from 'node:path'
import { readJSONFile, writeJSONFile } from './atomicJson.ts'

/**
 * One-time migrations finish once per install, not once per launch. The session
 * notes sweep reads every conversation file, so a marker written only after a
 * complete pass spares every later boot that parse; a pass that was interrupted
 * leaves no marker and simply resumes.
 */
const MARKER_FILE = 'migrations.json'

/** Bump when the sweep has to look at old files again. */
const NOTES_SWEEP = 1

export interface MigrationMarker {
  /** 1 once a sweep read every session file and moved what it found. */
  notesSwept?: number
}

const markerPath = (dir: string) => join(dir, MARKER_FILE)

/** Present and current: the sweep has nothing left to find. */
export function notesSweepDone(stored: unknown): boolean {
  const marker = stored as MigrationMarker | null
  return !!marker && typeof marker === 'object' && marker.notesSwept === NOTES_SWEEP
}

/** A missing or damaged marker only means the sweep runs again. */
export async function readNotesSweepDone(dir: string): Promise<boolean> {
  const stored = await readJSONFile<MigrationMarker | null>(markerPath(dir), null).catch(() => null)
  return notesSweepDone(stored)
}

/** Written after the sweep, never before, so an interrupted migration resumes. */
export async function markNotesSweepDone(dir: string): Promise<void> {
  const stored = await readJSONFile<MigrationMarker | null>(markerPath(dir), null).catch(() => null)
  const marker: MigrationMarker = {
    ...(stored && typeof stored === 'object' ? stored : {}),
    notesSwept: NOTES_SWEEP
  }
  await writeJSONFile(markerPath(dir), marker)
}

/**
 * Called with the sweep's own verdict: a pass that could not read some file
 * writes nothing, so the next launch tries again; only a complete pass settles
 * the migration for good.
 */
export async function finishNotesSweep(dir: string, complete: boolean): Promise<void> {
  if (!complete) return
  await markNotesSweepDone(dir)
}
