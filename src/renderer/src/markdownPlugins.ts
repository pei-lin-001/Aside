/**
 * The plugin chain `MarkdownView` runs, kept apart from the component so a test
 * can parse an answer without a browser: the same order, the same options, and
 * no React in the way. A document runs the same chain plus the two passes that
 * carry source offsets into the DOM (`documentRehypePlugins`).
 */

import type { Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { AsideRange } from './docSource.ts'
import { displayMath } from './displayMath.ts'
import { figureFence } from './figureFence.ts'
import { scopeCss } from './figureCss.ts'
import { asideMarks, sourceSpans } from './markdownSource.ts'
import { rehypeMath, type SourceEdits } from './mathRender.ts'
import { sanitizeFigures } from './richText.ts'

type PluginList = NonNullable<Options['rehypePlugins']>

export const REMARK_PLUGINS: NonNullable<Options['remarkPlugins']> = [remarkGfm, remarkMath]

export interface PluginOptions {
  /** False only for the block still arriving: a half-parsed figure flickers. */
  figures: boolean
  /** Unique per rendered text block, so its figures cannot meet another's id. */
  scope: string
}

/** The chain both an answer and a document share; documents append two passes. */
function chain({ figures, scope, allowRelativeLinks }: PluginOptions & { allowRelativeLinks: boolean }): PluginList {
  return [
    rehypeRaw,
    // Order matters: raw first so model markup exists as nodes, then the filter,
    // then the figure fences, then math. The fence step must follow the filter
    // (which strips `style`, `class` and `data-*`) and precede math (which has to
    // see the math nodes the fence step creates). Cleaning after math would mean
    // whitelisting the hundreds of classes KaTeX emits.
    [sanitizeFigures, { figures, idPrefix: scope, allowRelativeLinks }],
    [figureFence, { scope, scopeCss }],
    // A formula standing alone, or written with `$$` mid-sentence, is centred.
    displayMath,
    rehypeMath
  ]
}

export function rehypePlugins({ figures, scope }: PluginOptions): PluginList {
  // An answer has no project root, so `src/a.ts` is nowhere to go: it is dropped.
  return chain({ figures, scope, allowRelativeLinks: false })
}

export interface DocumentPluginOptions extends PluginOptions {
  /** The markdown text that was parsed — `normalizeMathMapped(source).text`. */
  source: string
  /** That text's offsets mapped back into the file. */
  edits: SourceEdits
  /** Merged aside ranges to draw into the text. */
  ranges: readonly AsideRange[]
}

/**
 * A document's chain: the answer chain, then the offsets.
 *
 * `sourceSpans` must run after math and the figure fences exist (they are the
 * constructs it marks as whole ranges) and after `docPaths` will have replaced
 * paths with links; `asideMarks` must see the `data-src` attributes
 * `sourceSpans` wrote.
 */
export function documentRehypePlugins(options: DocumentPluginOptions): PluginList {
  return [
    // A document lives in a project, so a relative link is a path in that project.
    ...chain({ figures: options.figures, scope: options.scope, allowRelativeLinks: true }),
    // docPaths belongs here, before spans are measured (step 7 of the plan).
    [sourceSpans, { source: options.source, edits: options.edits }],
    [asideMarks, { ranges: options.ranges }]
  ]
}
