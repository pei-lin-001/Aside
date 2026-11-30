import { docKey, normalizeDocPath } from '../../shared/docRef.ts'
import type { DocRef } from '../../shared/types.ts'

/**
 * The files the reader has looked at, and the way back to them.
 *
 * Like a browser's history, one trail per owner: the middle column belongs to
 * a project (interaction.md §4.2), so a project's files share one trail and a
 * conversation outside any project keeps its own. The scroll position is not
 * duplicated here — `scrollMemory` already records where each file was left
 * under its key and the view restores it when the file comes back, so a step
 * back lands on the paragraph the reader was reading.
 *
 * Pure and injectable: the store keeps one map in memory, tests drive the
 * rules with plain arrays.
 */

/** One visited file. Only the reference: its place lives in `scrollMemory`. */
export interface TrailEntry {
  doc: DocRef
  key: string
}

export interface Trail {
  /** Files behind the one on screen, nearest at the end. */
  back: TrailEntry[]
  /** Files the reader went back from, so forward can return to them. */
  forward: TrailEntry[]
}

/** A trail per owner: one project, or one conversation without a project. */
export type TrailMap = Record<string, Trail>

export const EMPTY_TRAIL: Trail = { back: [], forward: [] }

/** Above this a trail is a session log rather than a way back. */
export const TRAIL_MAX = 40

/** The trail a document belongs to: its project, or the conversation it is in. */
export function trailOwner(doc: DocRef, sessionId?: string | null): string {
  return doc.kind === 'file' ? `project:${doc.projectId}` : `session:${sessionId ?? ''}`
}

export function trailOf(trails: TrailMap, owner: string): Trail {
  return trails[owner] ?? EMPTY_TRAIL
}

export const canGoBack = (trail: Trail | undefined): boolean =>
  Boolean(trail && trail.back.length > 0)

export const canGoForward = (trail: Trail | undefined): boolean =>
  Boolean(trail && trail.forward.length > 0)

/** A file's entry, with its path normalised the way the key is. */
export function entryFor(doc: DocRef): TrailEntry {
  const target = doc.kind === 'file' ? { ...doc, path: normalizeDocPath(doc.path) } : doc
  return { doc: target, key: docKey(target) }
}

/**
 * A visit: the file on screen is pushed onto the back stack and the forward
 * stack is dropped, which is what a new destination means in a browser. The
 * same file opened twice in a row is not a new destination and changes nothing.
 */
export function visit(
  trail: Trail | undefined,
  next: TrailEntry,
  current: TrailEntry | null
): Trail {
  const source = trail ?? EMPTY_TRAIL
  if (current && current.key === next.key) return source
  const back = current ? [...source.back, current].slice(-TRAIL_MAX) : [...source.back]
  return { back, forward: [] }
}

/** One step back: the file left behind, and the trail that step leaves. */
export function stepBack(
  trail: Trail | undefined,
  current: TrailEntry | null
): { trail: Trail; target: TrailEntry } | null {
  const source = trail ?? EMPTY_TRAIL
  const target = source.back[source.back.length - 1]
  if (!target) return null
  const forward = current ? [current, ...source.forward].slice(0, TRAIL_MAX) : source.forward
  return { trail: { back: source.back.slice(0, -1), forward }, target }
}

/** One step forward, mirroring `stepBack`. */
export function stepForward(
  trail: Trail | undefined,
  current: TrailEntry | null
): { trail: Trail; target: TrailEntry } | null {
  const source = trail ?? EMPTY_TRAIL
  const [target, ...rest] = source.forward
  if (!target) return null
  const back = current ? [...source.back, current].slice(-TRAIL_MAX) : source.back
  return { trail: { back, forward: rest }, target }
}

/** Puts one owner's trail back into the map, dropping an empty one. */
export function withTrail(trails: TrailMap, owner: string, trail: Trail): TrailMap {
  if (!trail.back.length && !trail.forward.length) {
    const { [owner]: _gone, ...rest } = trails
    return rest
  }
  return { ...trails, [owner]: trail }
}
