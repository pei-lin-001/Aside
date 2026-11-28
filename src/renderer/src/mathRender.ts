/**
 * Math, from markdown to final HTML.
 *
 * The rendering used to happen inside `rehype-katex`, which writes a string and
 * then parses it back into a tree on every frame of a stream — about half the
 * cost of a frame. Here the rehype step only marks the node with its source, and
 * a memoised component does the KaTeX call once per distinct formula. The output
 * markup is exactly what `rehype-katex` produced, so the CSS, the `data-link`
 * twins and the selection copy keep working.
 */

import katex from 'katex'

interface HNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HNode[]
  value?: string
}

/**
 * Lets a formula carry `\htmlData{link=x}{…}` and `\htmlClass{t1}{…}`, which is
 * how a term in an equation joins a `data-link` or takes a tone. Nothing else
 * KaTeX marks as untrusted (`\href`, `\url`, `\includegraphics`) is allowed.
 */
export const katexTrust = (context: { command: string }) =>
  context.command === '\\htmlData' || context.command === '\\htmlClass'

/**
 * Models write math as `\[...\]` / `\(...\)` as often as `$$`; remark-math only
 * knows the dollar forms. Code spans keep their backslashes.
 */
const SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/

export function normalizeMath(source: string) {
  return source
    .split(SEGMENT)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/\\\[([\s\S]*?)\\\]/g, (_, body: string) => `\n$$\n${body.trim()}\n$$\n`)
            .replace(/\\\(([\s\S]*?)\\\)/g, (_, body: string) => `$${body.trim()}$`)
    )
    .join('')
}

/** Strips the `$$`/`$` a model may add around an already-fenced expression. */
export function mathSource(code: string) {
  return code
    .replace(/^\s*\$\$?/, '')
    .replace(/\$\$?\s*$/, '')
    .trim()
}

/** KaTeX calls are pure for these inputs, so the HTML can be kept. */
const CACHE_LIMIT = 400
const cache = new Map<string, string>()

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * `strict: 'ignore'` silences the `\htmlData` "HTML extension is disabled on
 * strict mode" warning the default mode logs; it changes no markup. `trust` is
 * what decides whether the command runs, and that is unchanged.
 */
export function renderMath(tex: string, display: boolean): string {
  const key = `${display ? 'd' : 'i'}${tex}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit

  let html: string
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: katexTrust
    })
  } catch (error) {
    // KaTeX writes its own error span for a parse error (`throwOnError: false`);
    // this mirrors the markup rehype-katex used when something else went wrong.
    html = `<span class="katex-error" style="color:#cc0000" title="${escapeHtml(
      String(error)
    )}">${escapeHtml(tex)}</span>`
  }

  // The old path parsed KaTeX's HTML into hast, which drops a trailing `;` of an
  // inline style; the same attribute text keeps the DOM identical to before.
  html = html.replace(/(style="[^"]*);"/g, '$1"')

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  cache.set(key, html)
  return html
}

/** Only tests need this: the cache is keyed by formula text and never stale. */
export function clearMathCache() {
  cache.clear()
}

const classesOf = (node: HNode): string[] => {
  const value = node.properties?.className
  return Array.isArray(value) ? (value as string[]) : []
}

function textOf(node: HNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

function mathNode(tex: string, display: boolean): HNode {
  return {
    type: 'element',
    tagName: 'math-node',
    properties: display ? { dataTex: tex, dataDisplay: 'true' } : { dataTex: tex },
    children: []
  }
}

/**
 * Replaces the nodes remark-math emits with a `math-node` element carrying the
 * source; `MathNode` in `Markdown.tsx` renders it. Mirrors what rehype-katex
 * visited: `code.language-math` (display when it sits in a `pre` or carries
 * `math-display`, which `displayMath` adds) and any element with a math class.
 */
export function rehypeMath() {
  return (tree: HNode): void => {
    const visit = (parent: HNode) => {
      const children = parent.children
      if (!children) return
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        if (node.type !== 'element') continue
        // A fenced formula is a `pre` holding a math `code`: the block goes away.
        const code = node.tagName === 'pre' ? (node.children ?? []).find((c) => c.type === 'element') : undefined
        if (code && classesOf(code).includes('language-math')) {
          children[i] = mathNode(textOf(node), true)
          continue
        }
        const classes = classesOf(node)
        if (
          classes.includes('language-math') ||
          classes.includes('math-display') ||
          classes.includes('math-inline')
        ) {
          children[i] = mathNode(textOf(node), classes.includes('math-display'))
          continue
        }
        visit(node)
      }
    }
    visit(tree)
  }
}
