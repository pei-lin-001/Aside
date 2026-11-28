/**
 * The path arithmetic and matching behind browsing: the rail popover, ⌘P, and
 * the directory a path click lands in. Everything here is pure, so the rules
 * (what a search keeps, what a fuzzy match ranks) can be tested without a
 * window or a project on disk.
 */

/** The last segment of a project-relative path. '' is the root, not a name. */
export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** A child of a project-relative directory; '' is the project root. */
export function joinPath(dir: string, name: string): string {
  const base = dir.replace(/\/+$/, '')
  return base ? `${base}/${name}` : name
}

/** The directory holding a path; '' is the project root (and the root's parent). */
export function parentOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

export interface Crumb {
  name: string
  /** Project-relative and cumulative: `a`, then `a/b`. */
  path: string
}

/** Each directory from the root down to `path`, for a breadcrumb or a back row. */
export function crumbsOf(path: string): Crumb[] {
  const crumbs: Crumb[] = []
  let at = ''
  for (const name of path.split('/')) {
    if (!name) continue
    at = at ? `${at}/${name}` : name
    crumbs.push({ name, path: at })
  }
  return crumbs
}

/**
 * The entries of one directory a search keeps: a case-insensitive substring of
 * the name, and nothing else. The listing already comes with directories first
 * and names sorted; filtering preserves that, because a search should not
 * reshuffle what the reader is looking at. An empty word keeps everything.
 */
export function filterEntries<T extends { name: string }>(
  entries: readonly T[],
  query: string
): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...entries]
  return entries.filter((entry) => entry.name.toLowerCase().includes(needle))
}

/** A match at the start of the path beats one after a slash, which beats one inside a name. */
const START_BONUS = 16
const SEPARATOR_BONUS = 8
/** A run of matched characters is what makes a fuzzy query feel like typing the name. */
const CONSECUTIVE_BONUS = 12

/** A subsequence score, or null when the query is not a subsequence of the path. */
function scorePath(path: string, needle: string): number | null {
  const haystack = path.toLowerCase()
  let at = 0
  let score = 0
  let previous = -2
  for (let index = 0; index < needle.length; index += 1) {
    const found = haystack.indexOf(needle[index], at)
    if (found < 0) return null
    score += 1
    if (found === previous + 1) score += CONSECUTIVE_BONUS
    else if (found === 0) score += START_BONUS
    else if (haystack[found - 1] === '/') score += SEPARATOR_BONUS
    previous = found
    at = found + 1
  }
  return score
}

/**
 * The files a fuzzy query matches, best first, at most `limit`.
 *
 * The query's letters must appear in order somewhere in the whole path, so
 * `smt` finds `src/main/turn.ts`; consecutive letters and letters that start a
 * segment score higher. Ties keep the index order (the walk's sorted depth-first
 * order), so the same query always lists the same files in the same way. An
 * empty query matches nothing here: ⌘P shows recents instead.
 */
export function rankFiles(files: readonly string[], query: string, limit = 50): string[] {
  const needle = query.trim().toLowerCase()
  const max = Math.max(0, Math.floor(limit))
  if (!needle || max === 0) return []
  const scored: { path: string; score: number; index: number }[] = []
  files.forEach((path, index) => {
    const score = scorePath(path, needle)
    if (score !== null) scored.push({ path, score, index })
  })
  scored.sort((a, b) => b.score - a.score || a.index - b.index)
  return scored.slice(0, max).map((row) => row.path)
}
