import type { MessageNode } from '../../shared/types'

/**
 * Nodes below which a thread keeps every message rendered.
 *
 * `content-visibility: auto` is what makes opening a long conversation cheap;
 * a thread of a few rounds has nothing to skip, and leaving it fully rendered
 * keeps its scrollbar and its first layout exactly as they were before.
 */
export const SKIP_MIN_NODES = 11

/**
 * How tall a message the browser has not laid out yet stands in.
 *
 * Only a scrollbar, a jump tick and a scroll target read this: the first real
 * layout replaces it and `contain-intrinsic-size: auto` remembers that height
 * from then on. Text length is the one measure available before layout, and
 * about one pixel per character is what prose costs at the reading size; a
 * question is a short bubble of its own, while an answer carries figures,
 * tables and code that make it taller than its text.
 */
export function estimateMessageHeight(node: Pick<MessageNode, 'role' | 'content'>): number {
  const chars = node.content.length
  if (node.role === 'user') return Math.round(48 + chars * 0.9)
  return Math.round(160 + chars * 1.1)
}
