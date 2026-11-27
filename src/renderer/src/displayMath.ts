/**
 * Promotes formulas the model meant as display math but wrote inline.
 *
 * remark-math only treats `$$` as a display block when the fences sit on their
 * own lines. Models routinely write `$$E=mc^2$$` on one line, or a lone `$…$` as
 * its own paragraph, and both arrive as inline math: a formula that stands alone
 * yet hugs the left edge. Two rules put them back in the middle:
 *
 *   1. A paragraph whose only content is one formula is a display formula.
 *   2. A formula written with `$$` inside running text is a display formula,
 *      rendered in place (KaTeX's display box is a block, so it breaks the line).
 *
 * Runs after remark-math and before rehype-katex, on the shapes remark-math
 * emits: `code.language-math.math-inline` and `pre > code.language-math.math-display`.
 */

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
  position?: { start?: { offset?: number }; end?: { offset?: number } }
}

const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  return Array.isArray(value) ? (value as string[]) : []
}

const isInlineMath = (node: HNode) =>
  node.type === 'element' && node.tagName === 'code' && classesOf(node).includes('math-inline')

const isBlank = (node: HNode) => node.type === 'text' && !(node.value ?? '').trim()

function displayBlock(math: HNode): HNode {
  return {
    type: 'element',
    tagName: 'pre',
    properties: {},
    children: [
      {
        ...math,
        properties: { ...math.properties, className: ['language-math', 'math-display'] }
      }
    ]
  }
}

/** True when the source of this node opens with `$$`, i.e. the author asked for display. */
function writtenAsDisplay(node: HNode, source: string): boolean {
  const start = node.position?.start?.offset
  return typeof start === 'number' && source.startsWith('$$', start)
}

export function displayMath() {
  return (tree: HNode, file?: { value?: unknown }): void => {
    const source = typeof file?.value === 'string' ? file.value : ''

    const visit = (parent: HNode) => {
      const children = parent.children
      if (!children) return
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        if (node.type !== 'element') continue

        if (node.tagName === 'p' && node.children) {
          const meaningful = node.children.filter((child) => !isBlank(child))
          if (meaningful.length === 1 && isInlineMath(meaningful[0])) {
            children[i] = displayBlock(meaningful[0])
            continue
          }
          for (const child of node.children) {
            if (isInlineMath(child) && writtenAsDisplay(child, source)) {
              child.properties = { ...child.properties, className: ['language-math', 'math-display'] }
            }
          }
        }
        visit(node)
      }
    }
    visit(tree)
  }
}
