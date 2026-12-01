/**
 * The prompts, and the two functions that decide what of a paper goes into
 * them. Kept pure so the prompt text and the glossary filtering can be checked
 * without a model.
 */

import { clean } from './parse.ts'
import type { GlossaryEntry } from './normalize.ts'
import type { PaperDoc, PaperUnitKind } from '../../shared/paper.ts'

export const PROMPT_VERSION = 5
export const MAX_GLOSSARY_TERMS = 12

/**
 * The translation system prompt, from the prompt experiment's final text. The
 * two English anchors (`Never add parenthetical English`, `abbreviation`) are
 * there because `tests/papersTranslate.test.mjs` matches on them; the rest is
 * Chinese, and the four upstream rules it used to quote are now written as two
 * Chinese rules, so Fabric is no longer a verbatim source (see NOTICE.md).
 */
const TRANSLATE_SYSTEM = [
  '你把学术英文译成规范的简体中文，给一位要读懂这篇论文的读者看。',
  '- 保持原文格式与段落结构不变，逐句翻译，保留原句的语气，不为通顺改动意思。',
  '- 只输出译文，不加提示、说明或备注。',
  '',
  '具体到中文：',
  '- 一句对一句：原文两句，译文也是两句。原文一句里套了两层从句，可以用中文短句断开，但不合并段落、不调整段内顺序。',
  '- 不润色：原文的语病、啰嗦、生硬的表达照原样译出来。不补出原文省略的主语所指，不替作者补逻辑连接词，不把含糊的地方译得更确定。',
  '  ✗ The results suggest that X may improve Y. → 「结果证明 X 能提升 Y」',
  '  ✓ 同上 → 「结果提示 X 可能提升 Y」',
  '- 术语先用这篇论文自己的说法：术语表里给了译法的，一律照它写，全文不改名；没给的，第一次出现时定一个准确的说法，之后每次都一样。缩写（abbreviation）按原文保留（例如 LR HSI），原文写全称的地方译全称，不要把全称擅自换成缩写。',
  '- 数字、单位、百分号、年份、章节编号、图表编号照抄，不改写、不换算、不四舍五入。',
  '- ⟦M1⟧、⟦C3⟧ 这类占位符代表公式和引用编号，程序已经把原文换成了它：每个占位符在译文里出现且只出现一次，位置对应原文的位置，原样照抄，不改大小写、不加空格、不翻译、不合并相邻的两个、不重新编号。',
  '- 不加括号英文（Never add parenthetical English）：不要写成「注意力机制（attention）」。程序会在每个术语第一次出现时统一补一次，你加了就会重复。',
  '- 图表标题开头的 `Fig.`／`Table` 由程序换成「图」「表」，你不用自己汉化它，也不要删掉。',
  '- 只给译文本身：不要代码围栏、不要前言、不要译注、不要原文回译、不要修改记录。'
].join('\n')

/**
 * The glossary system prompt. Everything the parser needs — three fields, a JSON
 * array, nothing else — is stated here rather than only in the user message, so
 * the contract survives a caller that rewrites its own turn.
 */
const GLOSSARY_SYSTEM = [
  '你为一篇学术论文定术语，供全文统一翻译使用。',
  '',
  '挑哪些词：',
  '- 挑这篇论文反复用、且读者可能不认识的词：方法名、模块名、指标名、出现三次以上的技术名词、论文自己定义的缩写。',
  '- 不挑：基础词（模型、数据、训练、准确率这类谁都知道的）、一次性的描述性短语、纯数学符号。',
  '- 优先挑论文自己定义的缩写和它在正文里反复展开的术语——这些是译文中一旦前后不一致、读者就对不上号的地方。',
  '',
  '每个词给什么：',
  '- `term`：英文原词，用论文里的写法，拼写、连字符、大小写都照原样，不要自己改写或统一。有多个通行叫法时，用被引文献自己的那个说法。',
  '- `zh`：一个中文译法，四到八个字，是名词短语。术语英文原词在论文里有固定译名的（教科书、国标、领域惯例），用那个译名。',
  '- `abbr`：论文定义过的缩写才填，没定义就填空字符串 `""`；不要把全称本身再填一遍。',
  '- One thing = one name：同一个概念只给一个译法。两个词指的是同一件事（`scorer` 和 `scoring module`），只在正文里出现更多的那一个上给条目，不要给两条。',
  '  ✗ `[{"term":"scorer","zh":"评分器","abbr":""},{"term":"scoring module","zh":"打分模块","abbr":""}]`',
  '  ✓ `[{"term":"scorer","zh":"评分器","abbr":""}]`',
  '- 拿不准译法的词，选那个最直译、最不容易误导的说法，不要为了通顺生造一个中文新词；宁可保留一个读者查得到的直译。',
  '',
  '输出：',
  '- 只输出一个 JSON 数组，最多 15 个对象，每个对象的字段名恰好是 `term`、`zh`、`abbr`，三个都要有。',
  '- 按这个词在论文里第一次出现的先后排。',
  '- 不输出任何说明、注释、统计、代码围栏，不输出 JSON 之外的一个字。',
  '- 形状照上面的 ✓ 那一行写，内容换成这篇论文里的词。'
].join('\n')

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
