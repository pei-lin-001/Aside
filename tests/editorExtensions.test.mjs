import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeExtensions } from '../src/renderer/src/writing/editor/extensions.ts'

/**
 * Folding the feature groups into the editor's hooks.
 *
 * The five groups (image, table, text, nav, pagination) never edit the editor's
 * assembly; they hand back an `EditorExtension` and `index.ts` merges them. The
 * merge is the contract between them, so it is checked here on its own: what
 * order the plugins land in, which node view wins, that one toolbar item is
 * answered by exactly one group, that the menu rows keep their group order, and
 * that every group is torn down.
 */

const plugin = (key) => ({ key })

test('plugins keep the order of the groups, and late plugins come last', () => {
  const merged = mergeExtensions([
    { plugins: [plugin('image-a'), plugin('image-b')], latePlugins: [plugin('image-late')] },
    {},
    { plugins: [plugin('text-a')], latePlugins: [plugin('text-late'), plugin('text-late-b')] },
    { latePlugins: [plugin('pagination-late')] }
  ])

  assert.deepEqual(
    merged.plugins.map((item) => item.key),
    ['image-a', 'image-b', 'text-a']
  )
  assert.deepEqual(
    merged.latePlugins.map((item) => item.key),
    ['image-late', 'text-late', 'text-late-b', 'pagination-late']
  )
})

test('plugins are copies: merging does not hand out the extension array itself', () => {
  const plugins = [plugin('one')]
  const merged = mergeExtensions([{ plugins }])
  merged.plugins.push(plugin('two'))
  assert.equal(plugins.length, 1)
  assert.deepEqual(merged.plugins.map((item) => item.key), ['one', 'two'])
})

test('a node view from a later group replaces the earlier one of the same name', () => {
  const first = { name: 'image-first' }
  const second = { name: 'image-second' }
  const footnote = { name: 'footnote' }
  const merged = mergeExtensions([
    { nodeViews: { image: first, footnote } },
    { nodeViews: { image: second } },
    {}
  ])

  assert.equal(merged.nodeViews.image, second)
  assert.equal(merged.nodeViews.footnote, footnote)
  assert.deepEqual(Object.keys(merged.nodeViews).sort(), ['footnote', 'image'])
})

test('a toolbar item stops at the first group that handles it', () => {
  const calls = []
  const merged = mergeExtensions([
    { barActions: { bold: () => { calls.push('first'); return false } } },
    {
      barActions: {
        bold: () => {
          calls.push('second')
          return true
        }
      }
    },
    { barActions: { bold: () => { calls.push('third'); return true } } }
  ])

  assert.equal(merged.barAction('bold', {}), true)
  assert.deepEqual(calls, ['first', 'second'])
})

test('a group that does not handle the item lets the default run', () => {
  const calls = []
  const merged = mergeExtensions([
    // A handler that forgets to return `true` must not be read as having done
    // the work: the bar would stop responding to the button.
    { barActions: { italic: () => { calls.push('forgetful') } } },
    { barActions: { bold: () => { calls.push('bold-only'); return true } } }
  ])

  assert.equal(merged.barAction('italic', {}), false)
  assert.equal(merged.barAction('bold', {}), true)
  assert.deepEqual(calls, ['forgetful', 'bold-only'])
  // No group offers 表格 at all.
  assert.equal(merged.barAction('table', {}), false)
  assert.deepEqual(calls, ['forgetful', 'bold-only'])
})

test('the menu rows of every group are concatenated in group order', () => {
  const merged = mergeExtensions([
    { contextMenu: (_view, pos) => [{ id: 'image', items: [{ id: `image-${pos}`, label: '图片', run() {} }] }] },
    {},
    {
      contextMenu: () => [
        { id: 'table', items: [{ id: 'table-add-row', label: '加一行', run() {} }] },
        { id: 'edit', items: [{ id: 'copy', label: '复制', shortcut: '⌘C', disabled: true, run() {} }] }
      ]
    }
  ])

  const groups = merged.contextMenu({}, 7, {})
  assert.deepEqual(
    groups.map((group) => group.id),
    ['image', 'table', 'edit']
  )
  assert.deepEqual(
    groups.flatMap((group) => group.items.map((item) => item.id)),
    ['image-7', 'table-add-row', 'copy']
  )
})

test('every group is torn down once, in order', () => {
  const calls = []
  const merged = mergeExtensions([
    { destroy: () => calls.push('image') },
    {},
    { destroy: () => calls.push('text') },
    { destroy: () => calls.push('nav') }
  ])

  merged.destroy()
  merged.destroy()
  assert.deepEqual(calls, ['image', 'text', 'nav', 'image', 'text', 'nav'])
})

test('groups that add nothing change nothing', () => {
  // The shape every group returns today: the editor must behave exactly as it
  // did before the hook existed.
  const merged = mergeExtensions([{}, {}, {}, {}, {}])
  assert.deepEqual(merged.plugins, [])
  assert.deepEqual(merged.latePlugins, [])
  assert.deepEqual(merged.nodeViews, {})
  assert.equal(merged.barAction('bold', {}), false)
  assert.deepEqual(merged.contextMenu({}, 0, {}), [])
  assert.doesNotThrow(() => merged.destroy())
})
