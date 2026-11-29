/**
 * Small models are good at translating a paragraph and bad at document-level
 * bookkeeping. These helpers make the bookkeeping deterministic: one term
 * annotation per paper, one heading number, one abstract label.
 */

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasEnglishTerm(content, glossary) {
  for (const entry of glossary ?? []) {
    for (const candidate of [entry.term, entry.abbr]) {
      if (!candidate) continue
      const tail = candidate === entry.abbr ? '(?:s|es)?' : ''
      const pattern = new RegExp(`(^|[^A-Za-z0-9])${escapeRegex(candidate)}${tail}(?=$|[^A-Za-z0-9])`, 'i')
      if (pattern.test(content)) return true
    }
  }
  return false
}

/** Remove every parenthetical English gloss that names a glossary term. */
export function stripTermAnnotations(text, glossary) {
  if (!text || !glossary?.length) return String(text ?? '')
  return String(text)
    .replace(/[ \t]*[（(]([^（）()]{0,180})[）)]/g, (whole, content) => (
      hasEnglishTerm(content, glossary) ? '' : whole
    ))
    .replace(/[ \t]{2,}/g, ' ')
}

/** Titles and headings must not carry any English gloss, glossary or not. */
export function stripEnglishParentheticals(text) {
  return String(text ?? '').replace(/[ \t]*[（(]([^（）()]{0,180})[）)]/g, (whole, content) => (
    /[A-Za-z]/.test(content) && !/[\u4e00-\u9fff]/.test(content) ? '' : whole
  ))
}

export function stripLeadingLabel(text, label) {
  const value = String(text ?? '').trimStart()
  if (!label) return value
  const pattern = new RegExp(`^\\s*${escapeRegex(label)}\\s*(?:[—–:：\\-]+\\s*)?`, 'i')
  return value.replace(pattern, '').trimStart()
}

/** Remove a model-repeated section number before the renderer adds its own. */
export function normalizeHeadingTranslation(text, label) {
  let value = String(text ?? '').trimStart()
  if (!label) return value
  const base = label.replace(/[.．]\s*$/, '')
  if (!base) return value
  const pattern = new RegExp(`^\\s*${escapeRegex(base)}\\s*[.．]?\\s*`, 'i')
  value = value.replace(pattern, '')
  return value.trimStart()
}

export function stripLeadingSectionHeading(text, heading, body = '') {
  let value = String(text ?? '').trimStart()
  const forms = [heading, body]
    .map((form) => String(form ?? '').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
  let changed = true
  while (changed) {
    changed = false
    for (const form of forms) {
      if (!value.startsWith(form)) continue
      const rest = value.slice(form.length)
      if (!rest || /^[\s:：—–\-]/.test(rest)) {
        value = rest.replace(/^[\s:：—–\-]+/, '')
        changed = true
        break
      }
    }
  }
  return value
}

const NEGATIVE_PREFIXES = new Set(['非', '无', '伪', '不'])

function overlaps(start, end, spans) {
  return spans.some(([from, to]) => start < to && end > from)
}

/**
 * Walk the translation in reading order, strip every model gloss, then add one
 * annotation at the first occurrence of each glossary Chinese term. Headings,
 * title, captions and index terms are deliberately not annotation targets.
 */
export function annotateGlossary(items, glossary) {
  const cleaned = items.map((item) => ({
    ...item,
    text: stripTermAnnotations(item.text, glossary)
  }))
  const targets = new Set(['abstract', 'paragraph'])
  const ordered = [...(glossary ?? [])]
    .filter((entry) => entry?.zh)
    .sort((a, b) => b.zh.length - a.zh.length)
  const occupied = new Map(cleaned.map((item) => [item.id, []]))
  const insertions = new Map(cleaned.map((item) => [item.id, []]))

  for (const entry of ordered) {
    for (const item of cleaned) {
      if (!targets.has(item.kind)) continue
      const positions = occupied.get(item.id)
      let from = 0
      let found = -1
      while (from <= item.text.length) {
        const at = item.text.indexOf(entry.zh, from)
        if (at < 0) break
        const prefix = at > 0 ? item.text[at - 1] : ''
        if (!NEGATIVE_PREFIXES.has(prefix) && !overlaps(at, at + entry.zh.length, positions)) {
          found = at
          break
        }
        from = at + 1
      }
      if (found < 0) continue
      const end = found + entry.zh.length
      positions.push([found, end])
      const annotation = entry.abbr
        ? `（${entry.term}, ${entry.abbr}）`
        : `（${entry.term}）`
      insertions.get(item.id).push({ at: end, text: annotation })
      break
    }
  }

  return cleaned.map((item) => {
    let text = item.text
    for (const insertion of [...insertions.get(item.id)].sort((a, b) => b.at - a.at)) {
      text = `${text.slice(0, insertion.at)}${insertion.text}${text.slice(insertion.at)}`
    }
    return { ...item, text }
  })
}

/**
 * Apply document-level cleanup to translated units in reading order. `unit.raw`
 * is the protected translation (placeholders intact); returned units carry
 * `normalized`.
 */
export function normalizeTranslatedUnits(units, glossary) {
  const prepared = units.map((unit) => {
    let text = stripTermAnnotations(unit.raw ?? unit.body ?? '', glossary)
    if (unit.kind === 'title' || unit.kind === 'heading') text = stripEnglishParentheticals(text)
    if (unit.kind === 'abstract') text = stripLeadingLabel(text, '摘要')
    if (unit.kind === 'index terms') text = stripLeadingLabel(text, '关键词')
    if (unit.kind === 'heading') text = normalizeHeadingTranslation(text, unit.label)
    return { ...unit, normalized: text }
  })

  let currentHeading = ''
  let currentBody = ''
  for (const unit of prepared) {
    if (unit.kind === 'heading') {
      currentBody = unit.normalized
      currentHeading = [unit.label, currentBody].filter(Boolean).join(' ')
      continue
    }
    if (unit.kind === 'paragraph') {
      unit.normalized = stripLeadingSectionHeading(unit.normalized, currentHeading, currentBody)
    }
  }

  const annotated = annotateGlossary(
    prepared.map((unit) => ({ id: unit.id, kind: unit.kind, text: unit.normalized })),
    glossary
  )
  const byId = new Map(annotated.map((item) => [item.id, item.text]))
  return prepared.map((unit) => ({ ...unit, normalized: byId.get(unit.id) ?? unit.normalized }))
}
