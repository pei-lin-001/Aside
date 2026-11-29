import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

import { cacheKey } from './cache.mjs'
import { parseGlossary, buildGlossaryMessages, buildTranslationMessages, formatGlossary, glossarySource, relevantGlossary, PROMPT_VERSION } from './prompt.mjs'
import { protectText, validatePlaceholders } from './protect.mjs'
import { renderRich } from './rich.mjs'
import { normalizeTranslatedUnits } from './normalize.mjs'
import { attachFigureLabels } from './parse.mjs'
import { headerTranslation, shouldTranslateHeader } from './tables.mjs'

const FIGURE_CAPTION = /^(Fig(?:ure)?\.?\s*\d+[.:]?)\s*(.*)$/i
const TABLE_CAPTION = /^((?:TABLE|Table)\s+[IVXLCDM]+(?:\s*:)?|Table\s+\d+[.:]?)\s*(.*)$/i

export function captionParts(caption, kind = 'figure') {
  const value = String(caption ?? '').trim()
  const match = value.match(kind === 'table' ? TABLE_CAPTION : FIGURE_CAPTION)
  if (!match) return { label: '', body: value }
  return { label: match[1], body: match[2].trim() }
}

function headingParts(source) {
  const match = String(source ?? '').trim().match(/^((?:[IVXLCDM]+\.)|(?:[A-Z]\.)|(?:\d+\))|(?:[a-z]\)))\s+(.+)$/)
  if (!match) return { label: '', body: String(source ?? '').trim() }
  return { label: match[1], body: match[2].trim() }
}

function joinCaption(label, body) {
  return [label, body].filter(Boolean).join(' ')
}

export function localizedCaptionLabel(label) {
  return String(label ?? '')
    .replace(/^Fig(?:ure)?\.?\s*/i, '图 ')
    .replace(/^TABLE\s+/i, '表 ')
}

function id(prefix, index) {
  return `${prefix}:${index}`
}

/**
 * One unit per thing the model should see. References, author lines,
 * footnotes, equations and code are intentionally not units.
 */
export function buildTranslationUnits(paper) {
  const units = []
  let previous = ''
  let sectionPath = []
  const add = (unit) => {
    units.push({ ...unit, context: previous })
    return unit
  }

  add({ id: 'title', kind: 'title', source: paper.title, label: '', body: paper.title, target: { kind: 'title' } })
  add({ id: 'abstract', kind: 'abstract', source: paper.abstract, label: '', body: paper.abstract, target: { kind: 'abstract' }, sectionPath: ['Abstract'] })
  if (paper.indexTerms) {
    add({ id: 'index', kind: 'index terms', source: paper.indexTerms, label: '', body: paper.indexTerms, target: { kind: 'index' }, sectionPath: ['Index Terms'] })
  }

  const headerSeen = new Set()
  paper.body.forEach((block, index) => {
    if (block.type === 'heading') {
      if (block.references || block.translate === false) return
      sectionPath = block.sectionPath ?? []
      const parts = headingParts(block.source)
      if (!parts.body) return
      add({
        id: id('heading', index),
        kind: 'heading',
        source: parts.body,
        label: parts.label,
        body: parts.body,
        sectionPath,
        target: { kind: 'heading', block }
      })
      return
    }
    if (block.type === 'text') {
      sectionPath = block.sectionPath ?? []
      add({
        id: id('text', index),
        kind: 'paragraph',
        source: block.source,
        label: '',
        body: block.source,
        sectionPath,
        target: { kind: 'paragraph', block }
      })
      previous = block.source
      return
    }
    if (block.type === 'figure' && block.caption) {
      const parts = captionParts(block.caption, 'figure')
      if (parts.body) {
        add({
          id: id('figure-caption', index),
          kind: 'figure caption',
          source: parts.body,
          label: parts.label,
          body: parts.body,
          sectionPath,
          target: { kind: 'figure caption', block }
        })
      }
      return
    }
    if (block.type === 'table') {
      if (block.caption) {
        const parts = captionParts(block.caption, 'table')
        if (parts.body) {
          add({
            id: id('table-caption', index),
            kind: 'table caption',
            source: parts.body,
            label: parts.label,
            body: parts.body,
            sectionPath,
            target: { kind: 'table caption', block }
          })
        }
      }
      for (const text of tableHeaderTextsFor(block.html)) {
        if (!shouldTranslateHeader(text) || headerTranslation(text)) continue
        const key = `header:${text}`
        if (headerSeen.has(key)) continue
        headerSeen.add(key)
        add({
          id: key,
          kind: 'table header',
          source: text,
          label: '',
          body: text,
          sectionPath,
          target: { kind: 'table header', text }
        })
      }
      return
    }
    if (block.type === 'code' && block.caption) {
      const parts = captionParts(block.caption, 'figure')
      if (parts.body) {
        add({
          id: id('code-caption', index),
          kind: 'code caption',
          source: parts.body,
          label: parts.label,
          body: parts.body,
          sectionPath,
          target: { kind: 'code caption', block }
        })
      }
    }
  })
  return units
}

// Avoid importing the whole table parser into the model layer for one helper.
import { tableHeaderTexts } from './tables.mjs'
function tableHeaderTextsFor(html) {
  return tableHeaderTexts(html)
}

function cacheFile(cacheDir, paperId, key) {
  return join(cacheDir, paperId, `${key}.json`)
}

async function readCache(cacheDir, paperId, key) {
  try {
    const raw = JSON.parse(await readFile(cacheFile(cacheDir, paperId, key), 'utf8'))
    return typeof raw?.text === 'string' ? raw : null
  } catch {
    return null
  }
}

async function writeCache(cacheDir, paperId, key, text) {
  const file = cacheFile(cacheDir, paperId, key)
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify({ key, text, at: new Date().toISOString() }, null, 2))
  await rename(temporary, file)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function withRetry(fn, attempts = 3) {
  let last
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fn()
    } catch (error) {
      last = error
      if (attempt < attempts - 1) await sleep(500 * 2 ** attempt)
    }
  }
  throw last
}

export async function mapPool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

export function createMockTranslator() {
  const usage = { calls: 0, promptTokens: 0, completionTokens: 0 }
  return {
    name: 'mock',
    cacheModel: 'mock',
    usage,
    async translate(messages) {
      usage.calls += 1
      const user = messages.findLast?.((message) => message.role === 'user')?.content ?? messages.at(-1)?.content ?? ''
      usage.promptTokens += Math.ceil(String(user).length / 4)
      const source = user.match(/<<<SOURCE>>>\n([\s\S]*?)\n<<<END>>>/)?.[1] ?? ''
      const text = `【译】${source.trim()}`
      usage.completionTokens += Math.ceil(text.length / 4)
      return text
    }
  }
}

export function maxOutputTokens(source) {
  const estimate = Math.ceil(String(source ?? '').length / 4)
  return Math.min(8192, Math.max(256, estimate * 3))
}

export function cleanTranslation(text) {
  let value = String(text ?? '').trim()
  const fenced = value.match(/^```(?:[A-Za-z0-9_-]+)?\s*\n([\s\S]*?)\n?```$/i)
  if (fenced) value = fenced[1].trim()
  value = value.replace(/^\*\*(?:译文|翻译|中译|Translation|Chinese translation)\s*[：:]?\s*\*\*\s*/i, '')
  value = value.replace(/^(?:译文|翻译|中译|Translation|Chinese translation)\s*[：:]\s*/i, '')
  return value.trim()
}

function sourceFromMessages(messages) {
  const user = messages.findLast?.((message) => message.role === 'user')?.content ?? messages.at(-1)?.content ?? ''
  return user.match(/<<<SOURCE>>>\n([\s\S]*?)\n<<<END>>>/)?.[1] ?? user
}

export function createOpenAITranslator({
  baseUrl = process.env.TRANSLATE_BASE_URL,
  model = process.env.TRANSLATE_MODEL,
  apiKey = process.env.TRANSLATE_API_KEY || 'local',
  fetchImpl = fetch
} = {}) {
  if (!baseUrl || !model) {
    throw new Error('openai translator needs TRANSLATE_BASE_URL and TRANSLATE_MODEL')
  }
  const endpoint = baseUrl.replace(/\/+$/, '').endsWith('/chat/completions')
    ? baseUrl.replace(/\/+$/, '')
    : `${baseUrl.replace(/\/+$/, '')}/chat/completions`
  const bearer = apiKey || 'local'
  const usage = { calls: 0, promptTokens: 0, completionTokens: 0 }
  return {
    name: 'openai',
    cacheModel: `openai:${model}`,
    usage,
    async translate(messages) {
      usage.calls += 1
      const source = sourceFromMessages(messages)
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${bearer}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.25,
          max_tokens: maxOutputTokens(source)
        })
      })
      if (!response.ok) {
        const body = await response.text().catch(() => '')
        throw new Error(`translation request failed: ${response.status} ${body.slice(0, 300)}`)
      }
      const data = await response.json()
      const text = data?.choices?.[0]?.message?.content
      if (typeof text !== 'string') throw new Error('translation response has no text')
      usage.promptTokens += Number(data?.usage?.prompt_tokens ?? 0)
      usage.completionTokens += Number(data?.usage?.completion_tokens ?? 0)
      return cleanTranslation(text)
    }
  }
}

async function collectGlossary(paper, translator, cacheDir, run) {
  const source = glossarySource(paper)
  const key = cacheKey({
    source,
    kind: 'glossary',
    model: translator.cacheModel,
    promptVersion: PROMPT_VERSION
  })
  const cached = await readCache(cacheDir, paper.paperId, key)
  if (cached) {
    run.cacheHits += 1
    return parseGlossary(cached.text)
  }
  try {
    const text = await withRetry(() => translator.translate(buildGlossaryMessages(paper)))
    await writeCache(cacheDir, paper.paperId, key, text)
    return parseGlossary(text)
  } catch (error) {
    run.glossaryError = error.message
    return []
  }
}

function applyUnit(paper, unit, translated, tokens) {
  unit.raw = translated
  const html = renderRich(translated, tokens)
  const sourceHtml = renderRich(unit.body, protectText(unit.body).tokens)
  const target = unit.target
  if (target.kind === 'title') paper.titleZh = html
  else if (target.kind === 'abstract') paper.abstractZh = html
  else if (target.kind === 'index') paper.indexTermsZh = html
  else if (target.kind === 'heading') {
    target.block.zh = [unit.label, html].filter(Boolean).join(' ')
    target.block.translationFailed = unit.failed
  } else if (target.kind === 'paragraph') {
    target.block.zh = html
    target.block.translationFailed = unit.failed
  } else if (target.kind === 'figure caption') {
    target.block.captionZh = [localizedCaptionLabel(unit.label), html].filter(Boolean).join(' ')
    target.block.translationFailed = unit.failed
  } else if (target.kind === 'table caption') {
    target.block.captionZh = [localizedCaptionLabel(unit.label), html].filter(Boolean).join(' ')
    target.block.translationFailed = unit.failed
  } else if (target.kind === 'code caption') {
    target.block.captionZh = [localizedCaptionLabel(unit.label), html].filter(Boolean).join(' ')
    target.block.translationFailed = unit.failed
  } else if (target.kind === 'table header') {
    paper.tableHeaders = paper.tableHeaders ?? new Map()
    paper.tableHeaders.set(unit.source, html)
  }
  unit.zh = html
  unit.sourceHtml = sourceHtml
}

/**
 * The document-level pass after every unit has a raw translation: normalized
 * units win over the raw ones, then the few things no model sees (a caption's
 * bare label, the known table headers).
 */
function finalizePaper(paper, units, glossary) {
  const normalizedUnits = normalizeTranslatedUnits(units, glossary)
  for (const unit of normalizedUnits) {
    if (!unit.tokens) unit.tokens = protectText(unit.body).tokens
    applyUnit(paper, unit, unit.normalized, unit.tokens)
  }

  for (const block of paper.body) {
    if (block.type === 'figure' && block.caption && !block.captionZh) {
      block.captionZh = localizedCaptionLabel(captionParts(block.caption, 'figure').label)
    }
    if (block.type === 'table' && block.caption && !block.captionZh) {
      block.captionZh = localizedCaptionLabel(captionParts(block.caption, 'table').label)
    }
  }
  // A table header known in the local dictionary does not need a model call.
  paper.tableHeaders = paper.tableHeaders ?? new Map()
  for (const block of paper.body) {
    if (block.type !== 'table') continue
    for (const text of tableHeaderTextsFor(block.html)) {
      const known = headerTranslation(text)
      if (known) paper.tableHeaders.set(text, known)
    }
  }
  attachFigureLabels(paper)
  return normalizedUnits
}

export async function translatePaper(paper, { translator, cacheDir, log = console.log }) {
  const run = {
    calls: 0,
    cacheHits: 0,
    promptTokens: 0,
    completionTokens: 0,
    failures: [],
    glossaryError: null
  }
  const glossary = await collectGlossary(paper, translator, cacheDir, run)
  const units = buildTranslationUnits(paper)
  const results = await mapPool(units, 4, async (unit) => {
    const protectedSource = protectText(unit.body)
    const context = unit.context ?? ''
    const glossaryText = formatGlossary(relevantGlossary(glossary, unit.body))
    const key = cacheKey({
      source: unit.body,
      context,
      sectionPath: unit.sectionPath ?? [],
      glossary: glossaryText,
      model: translator.cacheModel,
      kind: unit.kind,
      promptVersion: PROMPT_VERSION
    })
    let translated = null
    let fromCache = false
    const cached = await readCache(cacheDir, paper.paperId, key)
    if (cached) {
      translated = cached.text
      fromCache = true
      run.cacheHits += 1
    } else {
      const messages = buildTranslationMessages({
        source: protectedSource.text,
        glossary,
        sectionPath: unit.sectionPath ?? [],
        previous: context,
        strict: false,
        kind: unit.kind
      })
      try {
        translated = await withRetry(() => translator.translate(messages))
      } catch (error) {
        run.failures.push({ id: unit.id, kind: unit.kind, reason: `request: ${error.message}` })
        unit.failed = true
        return null
      }
    }
    let validation = validatePlaceholders(protectedSource.text, translated, protectedSource.tokens)
    if (!validation.ok && !fromCache) {
      const strictMessages = buildTranslationMessages({
        source: protectedSource.text,
        glossary,
        sectionPath: unit.sectionPath ?? [],
        previous: context,
        strict: true,
        kind: unit.kind
      })
      try {
        const retried = await withRetry(() => translator.translate(strictMessages))
        const retryValidation = validatePlaceholders(protectedSource.text, retried, protectedSource.tokens)
        if (retryValidation.ok) {
          translated = retried
          validation = retryValidation
        } else {
          validation = retryValidation
        }
      } catch (error) {
        validation = { ...validation, requestError: error.message }
      }
    }
    if (!validation.ok) {
      run.failures.push({
        id: unit.id,
        kind: unit.kind,
        reason: 'placeholders',
        missing: validation.missing,
        duplicated: validation.duplicated,
        unexpected: validation.unexpected
      })
      unit.failed = true
      translated = protectedSource.text
    } else if (!fromCache) {
      await writeCache(cacheDir, paper.paperId, key, translated)
    }
    unit.tokens = protectedSource.tokens
    applyUnit(paper, unit, translated, protectedSource.tokens)
    if (!unit.failed) {
      log(`[translate] ${fromCache ? 'cache' : 'call '} ${unit.kind.padEnd(14)} ${unit.id}`)
    }
    return { ok: !unit.failed, fromCache }
  })

  // Units that hit a request error never reached applyUnit.
  for (const unit of units) {
    if (unit.tokens && unit.zh !== undefined) continue
    const protectedSource = protectText(unit.body)
    unit.tokens = protectedSource.tokens
    applyUnit(paper, unit, protectedSource.text, protectedSource.tokens)
  }

  finalizePaper(paper, units, glossary)

  run.calls += translator.usage.calls
  run.promptTokens += translator.usage.promptTokens
  run.completionTokens += translator.usage.completionTokens
  log(`[translate] calls=${run.calls} cache=${run.cacheHits} prompt_tokens=${run.promptTokens} completion_tokens=${run.completionTokens} glossary=${glossary.length}`)
  return {
    glossary,
    usage: run,
    failures: run.failures,
    unitCount: units.length,
    translatedCount: units.filter((unit) => !unit.failed).length,
    sourceUnits: units
  }
}

/**
 * Model ids the cache was written with, in preference order. The model is part
 * of the cache key and an old cache does not record it, so the ids this
 * experiment has been run with are listed here; --model or TRANSLATE_MODEL
 * names any other one.
 */
export const CACHE_MODELS = ['openai:ollama-cloud/gemma4:31b']

/** The cacheModel a translator would report for a bare model name. */
export function cacheModelId(name) {
  const value = String(name ?? '').trim()
  if (!value) return ''
  // `mock` is its own translator, and a cache model for a served model is
  // always `openai:<id>`; a model id may itself contain a colon (gemma4:31b).
  if (value === 'mock' || value.startsWith('openai:')) return value
  return `openai:${value}`
}

export class CacheMissError extends Error {
  constructor(paperId, attempts) {
    const tried = attempts.map((attempt) => `${attempt.model}: ${attempt.missing.length} missing`).join('; ')
    const best = [...attempts].sort((a, b) => a.missing.length - b.missing.length)[0]
    const sample = best?.missing.slice(0, 4).join(', ') ?? ''
    super(`no complete translation cache for ${paperId} (${tried}). ${sample ? `Missing e.g. ${sample}. ` : ''}Translate the paper once with the same model, or name it with --model; render never calls a model.`)
    this.name = 'CacheMissError'
    this.attempts = attempts
  }
}

/**
 * Rebuild the translated paper from `.cache/<paper>/` only: every unit has to
 * be there already. A miss throws instead of asking a translator, so a rebuild
 * can never change the text the page was laid out from.
 */
export async function loadCachedPaper(paper, { cacheDir, models = CACHE_MODELS } = {}) {
  const attempts = []
  for (const model of models) {
    const glossaryKey = cacheKey({
      source: glossarySource(paper),
      kind: 'glossary',
      model,
      promptVersion: PROMPT_VERSION
    })
    const glossaryEntry = await readCache(cacheDir, paper.paperId, glossaryKey)
    if (!glossaryEntry) {
      attempts.push({ model, missing: ['glossary'] })
      continue
    }
    const glossary = parseGlossary(glossaryEntry.text)
    const units = buildTranslationUnits(paper)
    const found = []
    const missing = []
    for (const unit of units) {
      const key = cacheKey({
        source: unit.body,
        context: unit.context ?? '',
        sectionPath: unit.sectionPath ?? [],
        glossary: formatGlossary(relevantGlossary(glossary, unit.body)),
        model,
        kind: unit.kind,
        promptVersion: PROMPT_VERSION
      })
      const cached = await readCache(cacheDir, paper.paperId, key)
      if (cached) found.push({ unit, text: cached.text })
      else missing.push(unit.id)
    }
    if (missing.length) {
      attempts.push({ model, missing })
      continue
    }
    // An entry is only written after its placeholders validated, so the cached
    // text is applied as it is.
    for (const { unit, text } of found) {
      const protectedSource = protectText(unit.body)
      unit.tokens = protectedSource.tokens
      applyUnit(paper, unit, text, protectedSource.tokens)
    }
    finalizePaper(paper, units, glossary)
    return { model, glossary, units: units.length, cacheHits: found.length + 1 }
  }
  throw new CacheMissError(paper.paperId, attempts.map(({ model, missing }) => ({ model, missing })))
}
