/**
 * Finding a DOI in a parsed paper's own text.
 *
 * A paper's first page almost always prints its DOI, and the parsed text keeps
 * it. The regexp is the DOI handbook's: `10.` then a four-to-nine digit
 * registrant code, then a slash and a suffix with no whitespace, `"` or `<`.
 * What follows a DOI in running text is punctuation — a full stop ending the
 * sentence, a comma, a closing bracket that is not part of the suffix — and
 * that punctuation is not part of the identifier.
 *
 * Pure: no network, no DOM.
 */
const DOI = /10\.\d{4,9}\/[^\s"<>]+/

export function findDoi(text: string): string | null {
  const match = DOI.exec(text)
  if (!match) return null
  const doi = trimTrailing(match[0])
  return doi.length > '10.'.length ? doi : null
}

const TRAILING = /[.,;:!?'"`。，；：！？、"'」』）】》]+$/

function trimTrailing(value: string): string {
  let doi = value.replace(TRAILING, '')
  // A closing bracket belongs to the DOI only when the suffix opened one: a
  // DOI may legitimately contain `10.1002/(SICI)…`, while a citation ending
  // `…doi:10.1/abc)` has an unmatched bracket that is sentence punctuation.
  for (;;) {
    const last = doi.at(-1)
    if (last !== ')' && last !== ']' && last !== '}') break
    const open = last === ')' ? '(' : last === ']' ? '[' : '{'
    if (count(doi, last) <= count(doi, open)) break
    doi = trimTrailing(doi.slice(0, -1))
  }
  return doi
}

function count(value: string, char: string): number {
  let total = 0
  for (const item of value) if (item === char) total += 1
  return total
}
