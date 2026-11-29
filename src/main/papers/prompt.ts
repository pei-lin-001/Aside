/**
 * The prompts, and the two functions that decide what of a paper goes into
 * them. Kept pure so the prompt text and the glossary filtering can be checked
 * without a model.
 */

import { clean } from './parse.ts'
import type { GlossaryEntry } from './normalize.ts'
import type { PaperDoc, PaperUnitKind } from '../../shared/paper.ts'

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

/**
 * What the glossary pass reads: the title, every heading, the abstract and the
 * opening paragraph of each section — not the whole paper.
 */
export function glossarySource(doc: PaperDoc): string {
  const headings: string[] = []
  const openings: string[] = []
  const seen = new Set<string>()
  for (const block of doc.blocks) {
    if (block.kind === 'heading' && block.source && !block.references) headings.push(block.source)
    if (block.kind === 'paragraph') {
      const key = block.sectionPath.join(' / ')
      if (!seen.has(key)) {
        seen.add(key)
        openings.push(block.source)
      }
    }
  }
  return [
    ['TITLE', doc.front.title],
    ['HEADINGS', headings.join('\n')],
    ['ABSTRACT', doc.front.abstract],
    ['SECTION OPENINGS', openings.join('\n\n')]
  ]
    .filter(([, value]) => clean(value))
    .map(([label, value]) => `${label}:\n${value}`)
    .join('\n\n')
}

export interface PromptMessage {
  role: 'system' | 'user'
  content: string
}

export function buildGlossaryMessages(doc: PaperDoc): PromptMessage[] {
  const source = glossarySource(doc)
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

export function formatGlossary(terms: GlossaryEntry[]): string {
  if (!terms?.length) return '(no glossary)'
  return terms
    .map((entry) => {
      const abbr = entry.abbr ? `, ${entry.abbr}` : ''
      return `${entry.term} → ${entry.zh}${abbr}`
    })
    .join('\n')
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function appearsIn(source: string, needle: string, allowPlural = false): boolean {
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
export function relevantGlossary(
  terms: GlossaryEntry[],
  source: string,
  limit = MAX_GLOSSARY_TERMS
): GlossaryEntry[] {
  const text = String(source ?? '')
  const selected: (GlossaryEntry & { position: number })[] = []
  for (const entry of terms ?? []) {
    const term = clean(entry?.term)
    const abbr = clean(entry?.abbr)
    const hitTerm = term ? appearsIn(text, term) : false
    const hitAbbr = abbr ? appearsIn(text, abbr, true) : false
    if (!hitTerm && !hitAbbr) continue
    const position =
      [term, abbr]
        .filter(Boolean)
        .map((needle) => text.toLowerCase().indexOf(needle.toLowerCase()))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)[0] ?? Number.MAX_SAFE_INTEGER
    selected.push({ term, zh: clean(entry.zh), abbr, position })
  }
  selected.sort((a, b) => a.position - b.position || b.term.length - a.term.length)
  return selected.slice(0, limit).map(({ position: _position, ...entry }) => entry)
}

export function buildTranslationMessages({
  source,
  glossary = [],
  sectionPath = [],
  previous = '',
  strict = false,
  kind = 'paragraph'
}: {
  source: string
  glossary?: GlossaryEntry[]
  sectionPath?: string[]
  previous?: string
  strict?: boolean
  kind?: PaperUnitKind | string
}): PromptMessage[] {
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

/** The source a model call was about, read back out of the prompt (mock translator). */
export function sourceFromMessages(messages: PromptMessage[]): string {
  const user = messages.findLast?.((message) => message.role === 'user')?.content ?? messages.at(-1)?.content ?? ''
  return user.match(/<<<SOURCE>>>\n([\s\S]*?)\n<<<END>>>/)?.[1] ?? user
}

/**
 * A glossary answer in whatever shape the model chose: a JSON array, a JSON
 * object with `terms`, or a pipe/arrow table.
 */
export function parseGlossary(text: string): GlossaryEntry[] {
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
          .map((entry: any) => ({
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
  const terms: GlossaryEntry[] = []
  for (const line of raw.split('\n')) {
    if (!line.includes('|') && !line.includes('→')) continue
    const parts = line.split(/\s*\|\s*|\s*→\s*/).map(clean).filter(Boolean)
    if (parts.length >= 2 && !/^[-: ]+$/.test(parts[0]))
      terms.push({ term: parts[0], zh: parts[1], abbr: parts[2] ?? '' })
  }
  return terms
}
