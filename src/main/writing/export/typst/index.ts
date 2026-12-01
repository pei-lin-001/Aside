import type { Exporter } from '../types.ts'

/** PDF exporter. Placeholder until its worker ports it from experiments/editor-spike. */
export const exportPdf: Exporter = async () => {
  throw new Error('PDF export is not implemented yet')
}
