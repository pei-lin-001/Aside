/**
 * What a figure may not do, in one place.
 *
 * A figure is model-written markup living in the prose DOM. Its CSS is fenced to
 * its own subtree by `figureCss`, but a selector boundary does not stop a value
 * from reaching the network or leaving the box, and the markup itself shares this
 * renderer, which can approve disk writes. These four predicates are the whole
 * policy; `figureFence` applies them to attributes, `figureCss` to rules. A
 * value rule is spelled once here so the two cannot disagree.
 */

/**
 * CSS that can reach the network, run code, or leave the figure's box.
 * shortcut: a plain regex over the stylesheet, so an obfuscated spelling
 * (escapes, comments inside a value) could slip through. The threat here is a
 * model writing something careless, not a hand-crafted evasion.
 */
const CSS_BANS: RegExp[] = [
  /@import\b/i,
  /expression\s*\(/i,
  /\bbehavior\s*:/i,
  /position\s*:\s*(fixed|sticky)\b/i
]

/** Every `url(…)` is checked on its own value: quoted and bare both occur. */
function urlsAreAllowed(css: string): boolean {
  const pattern = /url\s*\(\s*(['"]?)([^)]*?)\1\s*\)/gi
  for (const match of css.matchAll(pattern)) {
    if (!urlIsAllowed(match[2] ?? '')) return false
  }
  return true
}

/** True when the stylesheet does not try to run code, escape, or fetch. */
export function cssIsSafe(css: string): boolean {
  if (CSS_BANS.some((pattern) => pattern.test(css))) return false
  return urlsAreAllowed(css)
}

/** Only same-document and inline-image references are allowed to point anywhere. */
export const urlIsAllowed = (value: string) => {
  const trimmed = value.trim().toLowerCase()
  return (
    trimmed === '' ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  )
}

export const styleIsSafe = (value: string) => cssIsSafe(value)

/**
 * A link is navigation, not a load: clicking one goes through the app's own
 * `Link`, which hands http(s) to the system browser and never navigates this
 * window. Anything that could run or read (`javascript:`, `data:`, `file:`) is
 * still out, and `//host` is rejected because it inherits the page's protocol.
 *
 * `allowRelative` is for a document: with a project root, `src/a.ts` is a path
 * inside that project, and `Link` hands it to the same opener the tool rows use.
 * The main process still confirms the path is inside the project, so this only
 * decides whether the address survives the sanitizer.
 */
export const linkHrefIsAllowed = (value: string, allowRelative = false) => {
  const trimmed = value.trim().toLowerCase()
  if (trimmed === '') return true
  if (/^(#|https?:\/\/|mailto:|tel:)/.test(trimmed)) return true
  if (!allowRelative) return false
  // A scheme (`javascript:`, `data:`, `file:`) or a protocol-relative `//host`
  // are not project paths; neither is anything starting at the filesystem root.
  return !/^[a-z][a-z0-9+.-]*:/.test(trimmed) && !/^[/\\]/.test(trimmed)
}
