import type { AnswerVersion, MessageNode } from './types.ts'

/**
 * Versions of one answer. `versions` holds every attempt, oldest first, and
 * `activeVersion` names the one whose fields the node itself carries. The active
 * slot is refreshed from the node whenever it is left, so a streaming attempt
 * does not have to write its snapshot on every delta; an inactive slot always
 * holds the answer it stood for.
 */

/**
 * The answer fields one attempt owns. A retry replaces all of them and a stored
 * version keeps all of them; `snapshotAnswer` copies this list, `answerPatch`
 * puts it back and `emptyAnswer` clears it, so the three cannot drift apart.
 *
 * `streaming` is deliberately absent: it marks a write on disk that was cut off,
 * not something an attempt said, and no stored version may bring it back.
 */
export function snapshotAnswer(node: MessageNode): AnswerVersion {
  return {
    content: node.content,
    reasoning: node.reasoning,
    parts: node.parts,
    wire: node.wire,
    tools: node.tools,
    error: node.error,
    usage: node.usage,
    processMs: node.processMs,
    timing: node.timing,
    model: node.model,
    providerId: node.providerId,
    presetId: node.presetId,
    stopped: node.stopped,
    createdAt: node.createdAt
  }
}

/** The patch that restores one stored attempt onto a node. */
export function answerPatch(version: AnswerVersion): Partial<MessageNode> {
  return {
    content: version.content,
    reasoning: version.reasoning,
    parts: version.parts,
    wire: version.wire,
    tools: version.tools,
    error: version.error,
    usage: version.usage,
    processMs: version.processMs,
    timing: version.timing,
    model: version.model,
    providerId: version.providerId,
    presetId: version.presetId,
    stopped: version.stopped,
    createdAt: version.createdAt
  }
}

/** A cleared attempt, at `now`: the fields a retry starts over from. */
export function emptyAnswer(now: number): Partial<MessageNode> {
  return {
    content: '',
    reasoning: '',
    parts: [],
    tools: [],
    wire: undefined,
    usage: undefined,
    timing: undefined,
    processMs: undefined,
    error: undefined,
    stopped: undefined,
    streaming: undefined,
    createdAt: now
  }
}

/** The stored attempts; a damaged field reads as "no versions" rather than a crash. */
function storedVersions(node: MessageNode): AnswerVersion[] {
  return Array.isArray(node.versions) ? node.versions : []
}

/** Which attempt the node shows; a missing or damaged index reads as the first. */
export function activeVersionOf(node: MessageNode): number {
  const count = storedVersions(node).length
  if (count === 0) return 0
  const index = node.activeVersion ?? 0
  return Math.min(Math.max(0, index), count - 1)
}

/**
 * The versions after the attempt on screen becomes version n and `next` (the
 * cleared attempt that is about to run) becomes the active version n+1.
 *
 * The attempt being kept records the question it answered, because the bubble
 * is about to show the new attempt's question and nothing else would remember
 * the old one. The active attempt needs no copy of its question: the bubble
 * shows it, and `switchVersion` records it on the way out.
 */
export function pushVersion(
  node: MessageNode,
  next: AnswerVersion,
  question: string
): { versions: AnswerVersion[]; activeVersion: number } {
  const kept = snapshotAnswer(node)
  if (question) kept.question = question
  const versions = [...storedVersions(node)]
  if (versions.length) versions[activeVersionOf(node)] = kept
  else versions.push(kept)
  versions.push(next)
  return { versions, activeVersion: versions.length - 1 }
}

/**
 * Makes `index` the active attempt. The attempt being left records the question
 * it answered before the bubble is rewritten: once another attempt's question
 * is on screen, nothing else remembers this one's.
 *
 * Returns the node to write and the question text the user bubble must show.
 * An index out of range, or the active one, changes nothing.
 */
export function switchVersion(
  node: MessageNode,
  index: number,
  currentQuestion: string
): { node: MessageNode; question: string } {
  const versions = storedVersions(node)
  const active = activeVersionOf(node)
  if (index === active || index < 0 || index >= versions.length)
    return { node, question: currentQuestion }
  const next = [...versions]
  const leaving = snapshotAnswer(node)
  if (currentQuestion) leaving.question = currentQuestion
  next[active] = leaving
  const target = next[index]
  return {
    node: {
      ...node,
      ...answerPatch(target),
      streaming: undefined,
      versions: next,
      activeVersion: index
    },
    question: target.question ?? currentQuestion
  }
}

/** `‹ n/m ›` position, or null while there is nothing to switch to. */
export function versionPosition(node: MessageNode): { index: number; total: number } | null {
  const total = storedVersions(node).length
  if (total < 2) return null
  return { index: activeVersionOf(node) + 1, total }
}
