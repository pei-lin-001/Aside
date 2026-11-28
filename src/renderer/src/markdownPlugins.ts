/**
 * The plugin chain `MarkdownView` runs, kept apart from the component so a test
 * can parse an answer without a browser: the same order, the same options, and
 * no React in the way.
 */

import type { Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { displayMath } from './displayMath.ts'
import { figureFence } from './figureFence.ts'
import { scopeCss } from './figureCss.ts'
import { rehypeMath } from './mathRender.ts'
import { sanitizeFigures } from './richText.ts'

type PluginList = NonNullable<Options['rehypePlugins']>

export const REMARK_PLUGINS: NonNullable<Options['remarkPlugins']> = [remarkGfm, remarkMath]

export interface PluginOptions {
  /** False only for the block still arriving: a half-parsed figure flickers. */
  figures: boolean
  /** Unique per rendered text block, so its figures cannot meet another's id. */
  scope: string
}

export function rehypePlugins({ figures, scope }: PluginOptions): PluginList {
  return [
    rehypeRaw,
    // Order matters: raw first so model markup exists as nodes, then the filter,
    // then the figure fences, then math. The fence step must follow the filter
    // (which strips `style`, `class` and `data-*`) and precede math (which has to
    // see the math nodes the fence step creates). Cleaning after math would mean
    // whitelisting the hundreds of classes KaTeX emits.
    [sanitizeFigures, { figures, idPrefix: scope }],
    [figureFence, { scope, scopeCss }],
    // A formula standing alone, or written with `$$` mid-sentence, is centred.
    displayMath,
    rehypeMath
  ]
}
