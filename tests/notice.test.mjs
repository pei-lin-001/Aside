import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EMPTY_NOTICE_CLOCK,
  clearNoticeClock,
  expireNotice,
  noticeLifetime,
  noticeProviderId,
  pauseNotice,
  shortNoticeText,
  resumeNotice,
  showNotice
} from '../src/shared/notice.ts'

const state = (text) => ({ kind: 'state', text })
const error = (text) => ({ kind: 'error', text })
const withAction = (text) => ({
  kind: 'error',
  text,
  action: { label: '去设置', target: { kind: 'settings' } }
})

test('寿命：状态短、带动作的删除提示 8 秒、错误中、错误带动作最长', () => {
  assert.equal(noticeLifetime(state('已清除')), 2500)
  assert.equal(noticeLifetime(error('出错了')), 6000)
  assert.equal(noticeLifetime(withAction('Key 被拒')), 12000)
  // A state with an action is the 删除 → 撤销 line: long enough to reach it.
  assert.equal(
    noticeLifetime({ kind: 'state', text: '已删除', action: { label: '撤销', target: { kind: 'undo' } } }),
    8000
  )
})

test('新提示替换旧提示，并重置期限', () => {
  const first = showNotice(EMPTY_NOTICE_CLOCK, error('第一个'), 1000)
  assert.equal(first.id, 1)
  assert.equal(first.deadline, 7000)
  const second = showNotice(first, error('第二个'), 2000)
  assert.equal(second.id, 2)
  assert.equal(second.entry.text, '第二个')
  assert.equal(second.deadline, 8000)
})

test('同一句话再来一次只重启计时，不叠加也不闪烁', () => {
  const first = showNotice(EMPTY_NOTICE_CLOCK, error('限流了'), 1000)
  const again = showNotice(first, error('限流了'), 4000)
  assert.equal(again.id, first.id)
  assert.equal(again.deadline, 10000)
  // A different detail is a different notice: it replaces the line.
  const detailed = showNotice(again, { ...error('限流了'), detail: 'raw body' }, 5000)
  assert.notEqual(detailed.id, again.id)
})

test('悬停暂停时清掉期限，离开后按剩余时间重排', () => {
  const shown = showNotice(EMPTY_NOTICE_CLOCK, withAction('Key 被拒'), 0)
  assert.equal(shown.deadline, 12000)

  const paused = pauseNotice(shown, 5000)
  assert.equal(paused.paused, true)
  assert.equal(paused.deadline, null)
  assert.equal(paused.remaining, 7000)

  // Hovering again is not a second pause.
  assert.equal(pauseNotice(paused, 9000), paused)
  // The clock cannot run out while paused.
  assert.equal(expireNotice(paused, 60000), paused)

  const resumed = resumeNotice(paused, 20000)
  assert.equal(resumed.paused, false)
  assert.equal(resumed.deadline, 27000)
  assert.equal(expireNotice(resumed, 26000), resumed)
})

test('暂停中点同一句话：仍然暂停，但剩余时间重新计满', () => {
  const shown = showNotice(EMPTY_NOTICE_CLOCK, error('断网了'), 0)
  const paused = pauseNotice(shown, 6000)
  assert.equal(paused.remaining, 0)
  const repeat = showNotice(paused, error('断网了'), 7000)
  assert.equal(repeat.paused, true)
  assert.equal(repeat.deadline, null)
  assert.equal(repeat.remaining, 6000)
  assert.equal(repeat.id, paused.id)
})

test('到期清空、手动清空都换一个 id，旧计时器作废', () => {
  const shown = showNotice(EMPTY_NOTICE_CLOCK, state('已保存'), 100)
  assert.equal(expireNotice(shown, shown.deadline - 1), shown)
  const expired = expireNotice(shown, shown.deadline)
  assert.equal(expired.entry, null)
  assert.equal(expired.id, shown.id + 1)

  const cleared = clearNoticeClock(shown)
  assert.equal(cleared.entry, null)
  assert.equal(cleared.deadline, null)
  assert.equal(cleared.id, shown.id + 1)
})

test('动作指向的供应商被删掉后退回设置页', () => {
  const action = {
    label: '去设置',
    target: { kind: 'provider-settings', providerId: 'p-relay' }
  }
  assert.equal(noticeProviderId(action, ['p-relay', 'p-other']), 'p-relay')
  assert.equal(noticeProviderId(action, ['p-other']), undefined)
  assert.equal(
    noticeProviderId({ label: '去设置', target: { kind: 'settings' } }, ['p-relay']),
    undefined
  )
})

test('提示里的长标题截成一行，完整标题留给 title', () => {
  const long = 'How does rotary position embedding interact with long context, and what breaks first?'
  const shown = shortNoticeText(`已删除「${long}」`)
  assert.ok(shown.startsWith('已删除「How does rotary'))
  assert.ok(shown.endsWith('…」'), shown)
  assert.ok([...shown].length < [...long].length)
  // Half-widths: 48 Latin letters, or 24 Han characters.
  assert.ok([...shown].length <= 48 + '已删除「」'.length + 1, shown)
  const han = '很长的标题'.repeat(12)
  assert.equal(
    shortNoticeText(`已删除「${han}」`),
    `已删除「${[...han].slice(0, 24).join('')}…」`
  )
  assert.equal(shortNoticeText('已删除「短标题」'), '已删除「短标题」')
  assert.equal(shortNoticeText('无法写入「导出」：没有权限'), '无法写入「导出」：没有权限')
  assert.equal(shortNoticeText('没有引号的错误'), '没有引号的错误')
})
