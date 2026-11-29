import { createHash } from 'node:crypto'

/**
 * The key is content-addressed: version, model, kind, section, previous
 * paragraph, glossary and source all matter. Re-translating the same paper with
 * the same model therefore reads files, not the network — and a resumed
 * translation picks up exactly where it stopped.
 */
export function cacheKey({
  source,
  context = '',
  sectionPath = [],
  glossary = '',
  model = 'mock',
  kind = 'paragraph',
  promptVersion = 4
}: {
  source: string
  context?: string
  sectionPath?: string[]
  glossary?: string
  model?: string
  kind?: string
  promptVersion?: number
}): string {
  const payload = JSON.stringify({
    promptVersion,
    model,
    kind,
    sectionPath,
    context,
    glossary,
    source
  })
  return createHash('sha256').update(payload).digest('hex')
}
