/**
 * The plugin chain `MarkdownView` runs, kept apart from the component so a test
 * can parse an answer without a browser: the same order, the same options, and
 * no React in the way. A document runs the same chain plus the passes that turn
 * paths into links and carry source offsets into the DOM
 * (`documentRehypePlugins`).
 */

import type { Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { AsideRange } from './docSource.ts'
import { displayMath } from './displayMath.ts'
import { figureFence } from './figureFence.ts'
import { scopeCss } from './figureCss.ts'
import { asideMarks, docPaths, sourceSpans } from './markdownSource.ts'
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

/** The chain both an answer and a document share; documents append three passes. */
function answerChain({
  figures,
  scope,
  allowRelativeLinks
}: PluginOptions & { allowRelativeLinks: boolean }): PluginList {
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

export interface AnswerPluginOptions extends PluginOptions {
  /**
   * The conversation lives in a project, so `src/a.ts` has somewhere to point:
   * relative links survive the filter and paths in the text become links. A
   * conversation without one renders exactly as it did before this existed.
   */
  project?: boolean
}

export function rehypePlugins({ figures, scope, project = false }: AnswerPluginOptions): PluginList {
  const chain = answerChain({ figures, scope, allowRelativeLinks: project })
  return project ? [...chain, docPaths] : chain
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
 * A document's chain: the answer chain, then the paths and the offsets.
 *
 * `docPaths` must run after the sanitizer and after the fences and formulas
 * exist, and before the spans are measured (a link's label is still an exact
 * range of the file). `sourceSpans` must run after math and the figure fences
 * exist; `asideMarks` must see the `data-src` attributes `sourceSpans` wrote.
 */
export function documentRehypePlugins(options: DocumentPluginOptions): PluginList {
  return [
    // A document lives in a project, so a relative link is a path in that project.
    ...answerChain({ figures: options.figures, scope: options.scope, allowRelativeLinks: true }),
    // Before the spans are measured: the link is what the reader clicks, and its
    // label still has to be an exact range of the file.
    docPaths,
    [sourceSpans, { source: options.source, edits: options.edits }],
    [asideMarks, { ranges: options.ranges }]
  ]
}
