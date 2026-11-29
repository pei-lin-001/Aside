import { clean } from './parse.mjs'

export const PROMPT_VERSION = 4
export const MAX_GLOSSARY_TERMS = 12

const TRANSLATE_SYSTEM = `Translate academic English into formal Simplified Chinese.
Be faithful and complete; never omit, add, shorten or paraphrase.
Keep every placeholder such as ⟦M1⟧ or ⟦C3⟧ exactly once. Never translate equation contents.
Keep numbers and section numbering.
Never add parenthetical English or abbreviations; the program adds them once.
Where the source uses an abbreviation (e.g. LR HSI), keep it; where it spells out the full term, translate the full term.`

const GLOSSARY_SYSTEM = `You extract terminology for consistent academic translation.
Return only the requested JSON; no prose.`

export function glossarySource(paper) {
  const headings = []
  const openings = []
  const seen = new Set()
  for (const block of paper.body) {
    if (block.type === 'heading' && block.source && !block.references) headings.push(block.source)
    if (block.type === 'text') {
      const key = block.sectionPath?.join(' / ') ?? ''
      if (!seen.has(key)) {
        seen.add(key)
        openings.push(block.source)
      }
    }
  }
  return [
    ['TITLE', paper.title],
    ['HEADINGS', headings.join('\n')],
    ['ABSTRACT', paper.abstract],
    ['SECTION OPENINGS', openings.join('\n\n')]
  ].filter(([, value]) => clean(value)).map(([label, value]) => `${label}:\n${value}`).join('\n\n')
}

export function buildGlossaryMessages(paper) {
  const source = glossarySource(paper)
  return [
    { role: 'system', content: GLOSSARY_SYSTEM },
    {
      role: 'user',
      content: `TASK: GLOSSARY

Read the headings, abstract and section openings. List the recurring technical terms and the abbreviations the paper defines. Use the paper's own wording.

<<<SOURCE>>>
${source}
<<<END>>>

Return only a JSON array of at most 15 objects: {"term":"English term","zh":"中文","abbr":"optional abbreviation"}. No prose, notes or code fences.`
    }
  ]
}

export function formatGlossary(terms) {
  if (!terms?.length) return '(no glossary)'
  return terms.map((entry) => {
    const abbr = entry.abbr ? `, ${entry.abbr}` : ''
    return `${entry.term} → ${entry.zh}${abbr}`
  }).join('\n')
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function appearsIn(source, needle, allowPlural = false) {
  if (!needle) return false
  const escaped = escapeRegex(needle)
  const tail = allowPlural ? '(?:s|es)?' : ''
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}${tail}(?=$|[^A-Za-z0-9])`, 'i').test(source)
}

/**
 * A small model should not receive the whole paper's glossary. Keep only the
 * terms that occur in this paragraph, longest/most specific first, and cap the
 * list so the actual paragraph stays dominant in the window.
 */
export function relevantGlossary(terms, source, limit = MAX_GLOSSARY_TERMS) {
  const text = String(source ?? '')
  const selected = []
  for (const entry of terms ?? []) {
    const term = clean(entry?.term)
    const abbr = clean(entry?.abbr)
    const hitTerm = term ? appearsIn(text, term) : false
    const hitAbbr = abbr ? appearsIn(text, abbr, true) : false
    if (!hitTerm && !hitAbbr) continue
    const position = [term, abbr].filter(Boolean)
      .map((needle) => text.toLowerCase().indexOf(needle.toLowerCase()))
      .filter((index) => index >= 0)
      .sort((a, b) => a - b)[0] ?? Number.MAX_SAFE_INTEGER
    selected.push({ ...entry, term, abbr, position })
  }
  selected.sort((a, b) => a.position - b.position || b.term.length - a.term.length)
  return selected.slice(0, limit).map(({ position, ...entry }) => entry)
}

export function buildTranslationMessages({
  source,
  glossary = [],
  sectionPath = [],
  previous = '',
  strict = false,
  kind = 'paragraph'
}) {
  const selected = relevantGlossary(glossary, source)
  const retry = strict
    ? 'The previous attempt lost or duplicated a placeholder. Fix that: every ⟦…⟧ token must occur exactly once.'
    : ''
  return [
    { role: 'system', content: TRANSLATE_SYSTEM },
    {
      role: 'user',
      content: `GLOSSARY (terms in this source):
${formatGlossary(selected)}

SECTION:
${sectionPath.length ? sectionPath.join(' › ') : '(front matter)'}

PREVIOUS SOURCE PARAGRAPH:
${previous || '(none)'}

SOURCE:
<<<SOURCE>>>
${source}
<<<END>>>

${retry ? `${retry}\n` : ''}Translate SOURCE into Simplified Chinese. Copy each placeholder exactly once. Return only the translation; no preamble, notes, quotes or code fences.`
    }
  ]
}

export function parseGlossary(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return []
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? raw
  const candidates = [fenced]
  const bracket = fenced.match(/\[[\s\S]*\]/)
  if (bracket) candidates.push(bracket[0])
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate)
      const list = Array.isArray(value) ? value : value?.terms
      if (Array.isArray(list)) {
        return list
          .map((entry) => ({
            term: clean(entry?.term ?? entry?.english ?? entry?.en),
            zh: clean(entry?.zh ?? entry?.chinese ?? entry?.translation),
            abbr: clean(entry?.abbr ?? entry?.abbreviation ?? '')
          }))
          .filter((entry) => entry.term && entry.zh)
      }
    } catch {
      // Some models answer with a pipe table instead of JSON.
    }
  }
  const terms = []
  for (const line of raw.split('\n')) {
    if (!line.includes('|') && !line.includes('→')) continue
    const parts = line.split(/\s*\|\s*|\s*→\s*/).map(clean).filter(Boolean)
    if (parts.length >= 2 && !/^[-: ]+$/.test(parts[0])) {
      terms.push({ term: parts[0], zh: parts[1], abbr: parts[2] ?? '' })
    }
  }
  return terms
}
