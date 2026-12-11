/**
 * Fixtures for the development page.
 *
 * The manuscripts the editor is tried on are the shared ones under
 * `tests/fixtures/writing`, because those are what the exporters and the other
 * workers' tests use: looking at the editor on a document nobody else has is how
 * an editor quietly stops agreeing with its exporters.
 *
 * The dev server maps `/fixtures/*` onto that folder (see `vite.config.mts`), so
 * this module only has to fetch. Asset URLs go through `assetUrl()`, the same
 * call the shell makes for a draft's own images.
 */
import type { ManuscriptFile, Reference } from '../../../../../shared/writing/schema/json.ts'

export interface Fixture {
  file: ManuscriptFile
  references: Reference[]
}

const BASE = '/fixtures'

export async function readFixture(name: string): Promise<Fixture> {
  const [file, references] = await Promise.all([
    fetch(`${BASE}/${name}.json`).then((response) => json<ManuscriptFile>(response, name)),
    fetch(`${BASE}/${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`).then((response) =>
      json<Reference[]>(response, 'references')
    )
  ])
  return { file, references }
}

/** A fixture's `assets/<file>` as a URL the page can load. */
export function assetUrl(src: string): string {
  return `${BASE}/${src}`
}

async function json<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) throw new Error(`${what}: ${response.status}`)
  return (await response.json()) as T
}
