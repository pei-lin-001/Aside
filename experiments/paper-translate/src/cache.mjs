import { createHash } from 'node:crypto'

/**
 * The key is content-addressed: model, prompt version, glossary, section and
 * previous paragraph all matter. Re-running the same paper with the same
 * translator therefore reads files, not the network.
 */
export function cacheKey({
  source,
  context = '',
  sectionPath = [],
  glossary = '',
  model = 'mock',
  kind = 'paragraph',
  promptVersion = 4
}) {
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
