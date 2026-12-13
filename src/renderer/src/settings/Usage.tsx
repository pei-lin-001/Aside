import { useEffect, useMemo, useState } from 'react'
import type { AppInfo, UsageRecord } from '../../../shared/types'
import { collectUsageRecords } from '../../../shared/usageRecords'
import { anyRunning } from '../streamRuns'
import { useChat } from '../store'
import { Icon } from '../icons/Icon'
import { Segmented } from './Segmented'
import {
  RANGES,
  answerPoints,
  byModel,
  dailyBuckets,
  hitRate,
  inRange,
  modelOf,
  totals,
  type RangeId
} from '../usageStats'
import { ChartTable } from './charts/ChartTable'
import { DotLine, type LinePoint } from './charts/DotLine'
import { HBar } from './charts/HBar'
import { Legend } from './charts/Legend'
import { StackedBars } from './charts/StackedBars'
import { fmtExact, fmtPct, fmtTokens } from './charts/scale'

/**
 * What the app actually spent, drawn. Every number comes from the provider's
 * own report, never an estimate, so a provider that stays silent leaves a gap
 * or a dash rather than a plausible lie.
 *
 * Nothing here explains itself: a section is a title, a chart and its legend,
 * and a stat is a name and a number. The meaning of a figure belongs in the
 * README, not on the page.
 *
 * Colors are the chart-only series inks in styles.css, chosen so neighbours in
 * the stack stay apart under color-vision deficiency.
 * They never carry meaning alone: the legend, tooltip and table all name them.
 */
const SERIES = [
  { key: 'cached', label: '缓存命中', color: 'var(--series-cached)' },
  { key: 'cacheWrite', label: '写入缓存', color: 'var(--series-write)' },
  { key: 'uncached', label: '未缓存', color: 'var(--series-fresh)' }
] as const

const bytes = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`

const shortDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </dd>
    </div>
  )
}

function ChartSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="sheet-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export function UsagePage() {
  // What this page draws moves only when a billed figure does or another
  // conversation opens; a streamed delta replaces the session object every
  // frame, so the session itself is read at render time instead of subscribed.
  const sessionId = useChat((s) => s.session?.id)
  const sessionUsage = useChat((s) => s.session?.usage)
  const session = useChat.getState().session
  const sessions = useChat((s) => s.sessions)
  // A boolean, not the run map, so a delta does not re-render this page.
  const idle = useChat((s) => !anyRunning(s.runs))
  const presets = useChat((s) => s.settings?.presets ?? [])
  const providers = useChat((s) => s.settings?.providers ?? [])
  const invalidateProvider = useChat((s) => s.invalidateProvider)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [range, setRange] = useState<RangeId>('30d')
  const [history, setHistory] = useState<UsageRecord[] | null>(null)

  useEffect(() => {
    void window.api.appInfo().then(setInfo).catch(() => setInfo(null))
  }, [sessions.length])

  // An answer that finishes while this page is open arrives on disk only after
  // its save, and the conversation list does not change: re-read the history
  // when the stream ends (idle flips back to true).
  useEffect(() => {
    void window.api.usageHistory().then(setHistory).catch(() => setHistory([]))
  }, [sessions.length, idle])

  // Taken at mount, not per render: the charts must not shift under the pointer
  // when the clock ticks over while the page is open.
  const [now] = useState(() => Date.now())

  // The open conversation's records come from memory, not from disk: its newest
  // answer may still be waiting on the debounced save when the history is read.
  // Only `sessionId`/`sessionUsage` are dependencies: a delta that does not bill
  // anything must not re-price the charts.
  const merged = useMemo(() => {
    if (!session) return history ?? []
    const others = (history ?? []).filter((record) => record.sessionId !== session.id)
    return [...others, ...collectUsageRecords(session)].sort((a, b) => a.at - b.at)
  }, [history, sessionId, sessionUsage])
  const records = useMemo(() => inRange(merged, range, now), [merged, range, now])
  const sum = useMemo(() => totals(records), [records])
  const days = useMemo(() => dailyBuckets(records, range, now), [records, range, now])
  const models = useMemo(() => byModel(records, presets), [records, presets])

  // The open conversation is read from memory, not from disk: its newest answer
  // may still be waiting on the debounced save.
  const mine = useMemo(
    () => inRange(session ? collectUsageRecords(session) : [], range, now),
    [sessionId, sessionUsage, range, now]
  )
  // An answer saved before nodes carried their model is named by its preset.
  const points = useMemo(
    () => answerPoints(mine.map((record) => ({ ...record, model: modelOf(record, presets) }))),
    [mine, presets]
  )

  const clearCache = async () => {
    try {
      await window.api.clearCapabilityCache()
      // The renderer keeps its own answers; drop them so the next question probes.
      for (const provider of providers) invalidateProvider(provider.id)
      setInfo(await window.api.appInfo().catch(() => null))
      useChat.getState().notify('已清除')
    } catch (error) {
      useChat.getState().notifyError(error, { what: '清除能力缓存' })
    }
  }

  const loading = history === null
  // Nothing reported in this range: the figures below say so with a dash, which
  // is a truer empty state than a sentence about what will appear here later.
  const empty = !loading && records.length === 0

  const linePoints: LinePoint[] = points.map((point) => ({
    key: String(point.n),
    n: point.n,
    value: point.rate ?? null,
    tip: {
      title: `第 ${point.n} 次回答`,
      rows:
        point.rate === undefined
          ? [{ label: '命中率', value: '—' }]
          : [
              { label: '命中率', value: fmtPct(point.rate), color: SERIES[0].color },
              { label: '缓存读取 / 输入', value: `${fmtExact(point.cached ?? 0)} / ${fmtExact(point.input ?? 0)}` },
              ...(point.model ? [{ label: '模型', value: point.model }] : [])
            ]
    }
  }))

  return (
    <>
      <div className="set-rows usage-range">
        <div className="set-row">
          <div className="set-label">统计范围</div>
          <div className="set-control">
            <Segmented
              options={RANGES.map((item) => ({ value: item.id, label: item.label }))}
              value={range}
              onChange={setRange}
              ariaLabel="统计范围"
            />
          </div>
        </div>
      </div>

      <dl className="stats" aria-label="汇总">
        <Stat
          label="总输入"
          value={records.length ? fmtTokens(sum.input) : '暂无'}
          unit={records.length ? 'token' : undefined}
        />
        <Stat
          label="总输出"
          value={records.length ? fmtTokens(sum.output) : '暂无'}
          unit={records.length ? 'token' : undefined}
        />
        <Stat
          label="缓存命中率"
          value={sum.hitRate === undefined ? '暂无' : fmtPct(sum.hitRate)}
        />
        <Stat label="回答次数" value={records.length ? fmtExact(sum.answers) : '暂无'} />
      </dl>

      {empty && <p className="chart-empty">暂无</p>}

      {!empty && (
        <>
          <ChartSection title="每日输入 token">
            <Legend items={SERIES.map(({ label, color }) => ({ label, color }))} />
            <StackedBars
              ariaLabel="每日输入 token，按缓存命中、写入缓存、未缓存堆叠"
              series={SERIES.map(({ key, label, color }) => ({ key, label, color }))}
              columns={days.map((day) => ({
                key: day.day,
                label: day.day,
                tick: shortDay(day.start),
                values: [day.cached, day.cacheWrite, day.uncached]
              }))}
            />
            <ChartTable
              caption="每日输入 token"
              head={['日期', '缓存命中', '写入缓存', '未缓存', '合计', '回答']}
              rows={days.map((day) => [
                day.day,
                fmtExact(day.cached),
                fmtExact(day.cacheWrite),
                fmtExact(day.uncached),
                fmtExact(day.input),
                day.answers
              ])}
            />
          </ChartSection>

          <ChartSection title="每日输出 token">
            <StackedBars
              height={110}
              ariaLabel="每日输出 token"
              series={[{ key: 'output', label: '输出', color: 'var(--ink-3)' }]}
              columns={days.map((day) => ({
                key: day.day,
                label: day.day,
                tick: shortDay(day.start),
                values: [day.output]
              }))}
            />
            <ChartTable
              caption="每日输出 token"
              head={['日期', '输出']}
              rows={days.map((day) => [day.day, fmtExact(day.output)])}
            />
          </ChartSection>

          <ChartSection title="本对话每次回答的缓存命中率">
            {points.length === 0 ? (
              <p className="chart-empty">暂无</p>
            ) : (
              <>
                <DotLine
                  height={200}
                  color={SERIES[0].color}
                  ariaLabel={`本对话 ${points.length} 次回答的缓存命中率`}
                  points={linePoints}
                />
                <ChartTable
                  caption="本对话每次回答的缓存命中率"
                  head={['回答', '命中率', '缓存读取', '输入', '模型']}
                  rows={points.map((point) => [
                    point.n,
                    point.rate === undefined ? '—' : fmtPct(point.rate),
                    point.cached === undefined ? '—' : fmtExact(point.cached),
                    point.input === undefined ? '—' : fmtExact(point.input),
                    point.model ?? '—'
                  ])}
                />
              </>
            )}
          </ChartSection>

          <ChartSection title="按模型">
            <HBar
              ariaLabel="各模型 token 总量"
              color="var(--ink-3)"
              rows={models.map((row) => ({
                key: row.model,
                label: row.model,
                value: row.total,
                valueLabel: fmtTokens(row.total),
                tip: {
                  title: row.model,
                  rows: [
                    { label: '输入', value: fmtExact(row.input) },
                    { label: '输出', value: fmtExact(row.output) },
                    { label: '缓存命中率', value: fmtPct(hitRate(row.cached, row.input) ?? Number.NaN) },
                    { label: '回答', value: String(row.answers) }
                  ]
                }
              }))}
            />
            <ChartTable
              caption="各模型 token 总量"
              head={['模型', '输入', '输出', '合计', '回答']}
              rows={models.map((row) => [
                row.model,
                fmtExact(row.input),
                fmtExact(row.output),
                fmtExact(row.total),
                row.answers
              ])}
            />
          </ChartSection>
        </>
      )}

      <section className="sheet-section">
        <h3>本地缓存</h3>
        <div className="set-rows">
          <div className="set-row">
            <div className="set-label">
              模型能力
              <span className="set-data">
                {info
                  ? `${info.capabilityEntries} 条 · ${info.capabilityBytes ? bytes(info.capabilityBytes) : '0 KB'}`
                  : '…'}
              </span>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void clearCache()}>
                <Icon name="trash" size="sm" />
                清除
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              会话文件
              <span className="set-data">
                {info ? `${info.sessionCount} 场 · ${bytes(info.sessionsBytes)}` : '…'}
              </span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              附件
              <span className="set-data">
                {info
                  ? `${info.attachmentCount} 个 · ${bytes(info.attachmentsBytes)}`
                  : '…'}
              </span>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
