/**
 * A small glob matcher, no dependency: `*` is any text within one path segment,
 * `**` is any folders (including none), `?` is one character. Everything else
 * is literal. Matching is case-insensitive, like grep.
 *
 * A pattern without "/" matches the file name anywhere in the tree, so `*.ts`
 * behaves the way a reader expects from a find; a pattern with "/" is matched
 * against the project-relative path.
 */
export function compileGlob(pattern: string): RegExp {
  const clean = pattern.trim().replace(/^\.\//, '').replace(/\/+$/, '')
  let out = ''
  for (let at = 0; at < clean.length; at += 1) {
    const char = clean[at]
    if (char === '*') {
      if (clean[at + 1] === '*') {
        at += 1
        if (clean[at + 1] === '/') {
          // `**/` also matches no folder at all: `**/*.ts` finds a root file.
          at += 1
          out += '(?:[^/]+/)*'
        } else out += '.*'
      } else out += '[^/]*'
      continue
    }
    if (char === '?') {
      out += '[^/]'
      continue
    }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  const pathPattern = clean.includes('/')
  return new RegExp(pathPattern ? `^${out}$` : `^(?:.*/)?${out}$`, 'i')
}
