import type { Exporter } from '../types.ts'

/** Markdown exporter. Placeholder until its worker ports it from experiments/editor-spike. */
export const exportMarkdown: Exporter = async () => {
  throw new Error('Markdown export is not implemented yet')
}
