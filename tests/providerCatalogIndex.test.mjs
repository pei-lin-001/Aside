import assert from 'node:assert/strict'
import test from 'node:test'

import { PROVIDER_CATALOG } from '../src/shared/providerCatalogData.ts'
import {
  catalogAuthStyle,
  catalogEntryFacts,
  catalogModelOverrides
} from '../src/shared/providerCatalogIndex.ts'
import { catalogBorrowsLevels } from '../src/shared/providerCatalogBorrow.ts'
import {
  ENTRY_TABLE,
  FORMAT_OVERRIDES,
  KIND_OVERRIDES
} from '../src/shared/providerCatalogIndexData.ts'
import { MODEL_ROWS } from '../src/shared/providerCatalogModelData.ts'
import {
  catalogAuthStyle as fullAuthStyle,
  catalogEntry,
  catalogModel,
  catalogModelMetaById
} from '../src/shared/providerCatalog.ts'
import {
  defaultThinkingFormat,
  requestKind,
  requestThinkingFormat,
  thinkingFormatOf
} from '../src/shared/providerConfig.ts'
import { thinkingLevelsEditable } from '../src/renderer/src/settings/providerView.ts'

const KINDS = ['openai', 'openai-responses', 'anthropic', 'google', 'ollama']
const asProvider = (entry) => ({ kind: entry.kind, catalogId: entry.id })

/** The projection `scripts/gen-catalog-index.mjs` writes. */
function projectEntries() {
  return PROVIDER_CATALOG.map((entry) => [
    entry.id,
    entry.kind,
    entry.group,
    entry.format,
    entry.auth ?? null,
    entry.freeModel === true,
    entry.kindByPrefix?.length
      ? entry.kindByPrefix.map((rule) => [rule.prefix, rule.kind])
      : null
  ])
}

function projectOverrides(field) {
  const rows = []
  for (const entry of PROVIDER_CATALOG)
    for (const model of entry.models)
      if (model[field]) rows.push([entry.id, model.id, model[field]])
  return rows
}

function projectModels() {
  return PROVIDER_CATALOG.map((entry) => {
    const levels = []
    const noLevels = []
    for (const model of entry.models) {
      if (model.levels === undefined) noLevels.push(model.id)
      else levels.push(model.id)
    }
    return [entry.id, levels, noLevels]
  })
}

/** The entry projection the index exposes, from the full data. */
function expectedFacts(entry) {
  return {
    id: entry.id,
    kind: entry.kind,
    group: entry.group,
    format: entry.format,
    ...(entry.auth ? { auth: entry.auth } : {}),
    ...(entry.freeModel ? { freeModel: true } : {}),
    ...(entry.kindByPrefix
      ? { kindByPrefix: entry.kindByPrefix.map((rule) => ({ ...rule })) }
      : {})
  }
}

/** The old providerConfig formulas, on the full data. */
function referenceRequestKind(provider, model) {
  const entry = catalogEntry(provider)
  if (!entry || !model) return provider.kind
  const known = catalogModel(entry, model)?.kind
  if (known) return known
  return entry.kindByPrefix?.find((rule) => model.startsWith(rule.prefix))?.kind ?? provider.kind
}

function referenceThinkingFormat(provider, model) {
  const kind = referenceRequestKind(provider, model)
  if (kind === 'anthropic') return 'none'
  const entry = catalogEntry(provider)
  if (!entry) return thinkingFormatOf(provider)
  const known = model ? catalogModel(entry, model)?.format : undefined
  if (known) return known
  return kind === entry.kind ? entry.format : defaultThinkingFormat(kind)
}

test('投影与目录一致：改了目录就要重新生成', () => {
  assert.deepEqual(ENTRY_TABLE, projectEntries())
  assert.deepEqual(KIND_OVERRIDES, projectOverrides('kind'))
  assert.deepEqual(FORMAT_OVERRIDES, projectOverrides('format'))
  assert.deepEqual(MODEL_ROWS, projectModels())
})

test('每个条目的决策事实与完整目录一致，协议变了就不再命中', () => {
  for (const entry of PROVIDER_CATALOG) {
    assert.deepEqual(catalogEntryFacts(asProvider(entry)), expectedFacts(entry), entry.id)
    // A reader who switched the protocol no longer speaks the entry's dialect.
    for (const kind of KINDS) {
      if (kind === entry.kind) continue
      assert.equal(catalogEntryFacts({ kind, catalogId: entry.id }), undefined, `${entry.id}/${kind}`)
    }
  }
  assert.equal(catalogEntryFacts({ kind: 'openai' }), undefined)
  assert.equal(catalogEntryFacts({ kind: 'openai', catalogId: 'nope' }), undefined)
  assert.equal(catalogEntryFacts(undefined), undefined)
})

test('每个模型的 kind / format 覆盖与完整目录一致', () => {
  for (const entry of PROVIDER_CATALOG) {
    const facts = catalogEntryFacts(asProvider(entry))
    for (const model of entry.models) {
      const known = catalogModel(catalogEntry(asProvider(entry)), model.id)
      assert.ok(known, `${entry.id}/${model.id}`)
      const overrides = {
        ...(model.kind ? { kind: model.kind } : {}),
        ...(model.format ? { format: model.format } : {})
      }
      const actual = catalogModelOverrides(facts, model.id)
      if (Object.keys(overrides).length === 0) assert.equal(actual, undefined, `${entry.id}/${model.id}`)
      else assert.deepEqual(actual, overrides, `${entry.id}/${model.id}`)
    }
    assert.equal(catalogModelOverrides(facts, 'not-in-catalog'), undefined, entry.id)
  }
  assert.equal(catalogModelOverrides(undefined, 'gpt-5'), undefined)
})

test('借来的档位：与 catalogModelMetaById 对每一个 id 和协议同真同假', () => {
  const ids = new Set()
  for (const entry of PROVIDER_CATALOG)
    for (const model of entry.models) {
      ids.add(model.id)
      ids.add(`vendor/${model.id}`)
    }
  ids.add('not-in-catalog')
  ids.add('openai/')
  ids.add('')
  for (const id of ids)
    for (const kind of KINDS)
      assert.equal(
        catalogBorrowsLevels(id, kind),
        !!catalogModelMetaById(id, kind),
        `${JSON.stringify(id)} / ${kind}`
      )
})

test('requestKind 与 requestThinkingFormat：每个条目、每个模型都与旧公式一致', () => {
  for (const entry of PROVIDER_CATALOG) {
    const provider = { ...asProvider(entry), thinking: { format: entry.format } }
    for (const model of entry.models) {
      assert.equal(
        requestKind(provider, model.id),
        referenceRequestKind(provider, model.id),
        `${entry.id}/${model.id}`
      )
      assert.equal(
        requestThinkingFormat(provider, model.id),
        referenceThinkingFormat(provider, model.id),
        `${entry.id}/${model.id}`
      )
    }
    assert.equal(requestKind(provider), entry.kind)
    assert.equal(
      requestThinkingFormat(provider, 'not-in-catalog'),
      referenceThinkingFormat(provider, 'not-in-catalog'),
      entry.id
    )
    // The entry speaks only while the provider still declares its protocol.
    for (const kind of KINDS) {
      if (kind === entry.kind) continue
      const switched = { kind, catalogId: entry.id }
      assert.equal(requestKind(switched, 'some-model'), kind, `${entry.id}/${kind}`)
      assert.equal(
        requestThinkingFormat(switched, 'some-model'),
        referenceThinkingFormat(switched, 'some-model')
      )
    }
  }

  // Custom providers keep their declaration and their fallbacks.
  const custom = [
    { kind: 'openai' },
    { kind: 'openai', thinking: { format: 'qwen' } },
    { kind: 'anthropic' },
    { kind: 'google' },
    { kind: 'ollama' },
    { kind: 'openai-responses' }
  ]
  for (const provider of custom) {
    for (const model of ['gpt-6.1-terra', 'not-in-catalog', '']) {
      assert.equal(requestKind(provider, model), referenceRequestKind(provider, model))
      assert.equal(
        requestThinkingFormat(provider, model),
        referenceThinkingFormat(provider, model)
      )
    }
  }
})

test('catalogAuthStyle 与完整目录一致', () => {
  for (const entry of PROVIDER_CATALOG)
    for (const kind of KINDS) {
      const provider = { kind, catalogId: entry.id }
      assert.equal(catalogAuthStyle(provider), fullAuthStyle(provider), `${entry.id}/${kind}`)
    }
  for (const kind of KINDS)
    assert.equal(catalogAuthStyle({ kind }), fullAuthStyle({ kind }), kind)
})

test('thinkingLevelsEditable：目录条目不可手填，自定义供应商按协议', () => {
  for (const entry of PROVIDER_CATALOG) {
    const provider = asProvider(entry)
    const expected =
      !catalogEntry(provider) && provider.kind !== 'anthropic' && provider.kind !== 'ollama'
    assert.equal(thinkingLevelsEditable(provider), expected, entry.id)
    for (const kind of KINDS) {
      const switched = { kind, catalogId: entry.id }
      const legacy =
        !catalogEntry(switched) && switched.kind !== 'anthropic' && switched.kind !== 'ollama'
      assert.equal(thinkingLevelsEditable(switched), legacy, `${entry.id}/${kind}`)
    }
  }
  assert.equal(thinkingLevelsEditable(undefined), false)
  assert.equal(thinkingLevelsEditable({ kind: 'openai' }), true)
  assert.equal(thinkingLevelsEditable({ kind: 'anthropic' }), false)
  assert.equal(thinkingLevelsEditable({ kind: 'ollama' }), false)
})
