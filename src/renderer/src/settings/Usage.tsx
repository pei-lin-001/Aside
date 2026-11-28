import { useEffect, useMemo, useState } from 'react'
import type { AppInfo, UsageRecord } from '../../../shared/types'
import { collectUsageRecords } from '../../../shared/usageRecords'
import { useChat } from '../store'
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

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <p>{note}</p>}
    </div>
  )
}

function ChartSection({
  title,
  note,
  children
}: {
  title: string
  note?: string
  children: React.ReactNode
}) {
  return (
    <section className="sheet-section">
      <h3>{title}</h3>
      {note && <p className="chart-note">{note}</p>}
      {children}
    </section>
  )
}

export function UsagePage() {
  const session = useChat((s) => s.session)
  const sessions = useChat((s) => s.sessions)
  // A boolean, not the stream object, so a delta does not re-render this page.
  const idle = useChat((s) => s.stream === null)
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
  const merged = useMemo(() => {
    if (!session) return history ?? []
    const others = (history ?? []).filter((record) => record.sessionId !== session.id)
    return [...others, ...collectUsageRecords(session)].sort((a, b) => a.at - b.at)
  }, [history, session])
  const records = useMemo(() => inRange(merged, range, now), [merged, range, now])
  const sum = useMemo(() => totals(records), [records])
  const days = useMemo(() => dailyBuckets(records, range, now), [records, range, now])
  const models = useMemo(() => byModel(records, presets), [records, presets])

  // The open conversation is read from memory, not from disk: its newest answer
  // may still be waiting on the debounced save.
  const mine = useMemo(
    () => inRange(session ? collectUsageRecords(session) : [], range, now),
    [session, range, now]
  )
  // An answer saved before nodes carried their model is named by its preset.
  const points = useMemo(
    () => answerPoints(mine.map((record) => ({ ...record, model: modelOf(record, presets) }))),
    [mine, presets]
  )

  const clearCache = async () => {
    await window.api.clearCapabilityCache()
    // The renderer keeps its own answers; drop them so the next question probes.
    for (const provider of providers) invalidateProvider(provider.id)
    setInfo(await window.api.appInfo().catch(() => null))
    useChat.setState({ notice: '能力缓存已清除，下次用到模型时会重新探测' })
  }

  const loading = history === null
  const empty = !loading && (history?.length ?? 0) === 0
  const noneInRange = !loading && !empty && records.length === 0

  const linePoints: LinePoint[] = points.map((point) => ({
    key: String(point.n),
    n: point.n,
    value: point.rate ?? null,
    tip: {
      title: `第 ${point.n} 次回答`,
      rows:
        point.rate === undefined
          ? [{ label: '供应商没有报告输入 token，算不出命中率', value: '—' }]
          : [
              { label: '命中率', value: fmtPct(point.rate), color: SERIES[0].color },
              { label: '缓存读取 / 输入', value: `${fmtExact(point.cached ?? 0)} / ${fmtExact(point.input ?? 0)}` },
              ...(point.model ? [{ label: '模型', value: point.model }] : [])
            ]
    }
  }))

  return (
    <>
      <div className="range-row" role="group" aria-label="统计范围">
        {RANGES.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`range-btn${item.id === range ? ' is-current' : ''}`}
            aria-pressed={item.id === range}
            onClick={() => setRange(item.id)}
          >
            {item.label}
          </button>
        ))}
        <span className="range-note">下面的图表都按这个范围统计</span>
      </div>

      <dl className="stats" aria-label="汇总">
        <Stat label="总输入" value={records.length ? fmtTokens(sum.input) : '—'} note="token" />
        <Stat label="总输出" value={records.length ? fmtTokens(sum.output) : '—'} note="token" />
        <Stat
          label="缓存命中率"
          value={sum.hitRate === undefined ? '—' : fmtPct(sum.hitRate)}
          note="输入里有多少是供应商从缓存读的，越高越省"
        />
        <Stat label="回答次数" value={records.length ? fmtExact(sum.answers) : '—'} note="带用量的回答" />
      </dl>

      {(empty || noneInRange) && (
        <p className="chart-empty">
          {empty
            ? '还没有带用量的回答。发一条消息后，这里会出现图表；供应商不报告 token 时则一直为空。'
            : '这个范围内没有带用量的回答，换个范围看看。'}
        </p>
      )}

      {!empty && (
        <>
          <ChartSection
            title="每日输入 token"
            note="一天里发出去的输入，按供应商怎么处理它分成三段。缓存命中的部分更便宜。"
          >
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

          <ChartSection
            title="本对话每次回答的缓存命中率"
            note="看缓存优化有没有生效就看这条线：同一段对话里，越往后命中率应该越高。"
          >
            {points.length === 0 ? (
              <p className="chart-empty is-inline">
                {mine.length === 0 && (session ? collectUsageRecords(session).length : 0) > 0
                  ? '本对话在这个范围内没有回答，换个范围看看。'
                  : '本对话还没有带用量的回答。多问几轮，这里会画出每次回答的命中率。'}
              </p>
            ) : (
              <>
                <DotLine
                  height={200}
                  color={SERIES[0].color}
                  ariaLabel={`本对话 ${points.length} 次回答的缓存命中率`}
                  points={linePoints}
                />
                <p className="chart-axis-note">横轴：本对话第几次回答</p>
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

          {!noneInRange && (
            <ChartSection title="按模型" note="输入加输出的总量，最多列 6 个，其余并入「其他」。">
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
          )}
        </>
      )}

      <section className="sheet-section">
        <h3>本地缓存</h3>
        <p className="chart-note">这是本机存的文件，和上面供应商那边的 prompt 缓存不是一回事。</p>
        <div className="set-rows">
          <div className="set-row">
            <div className="set-label">
              模型能力
              <span className="set-desc">
                {info
                  ? `${info.capabilityEntries} 条 · ${info.capabilityBytes ? bytes(info.capabilityBytes) : '0 KB'}；探到的上下文长度与思考档位`
                  : '…'}
              </span>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void clearCache()}>
                清除
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              模型列表
              <span className="set-desc">打开设置时按供应商取一次，改地址或 key 后作废</span>
            </div>
            <div className="set-control">
              <span className="usage-value">{providers.length} 个供应商</span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              会话文件
              <span className="set-desc">
                {info
                  ? `${info.sessionCount} 场 · ${bytes(info.sessionsBytes)}，启动时读一遍列表`
                  : '…'}
              </span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              附件
              <span className="set-desc">
                {info
                  ? `${info.attachmentCount} 个 · ${bytes(info.attachmentsBytes)}，图片、PDF 与文本文件`
                  : '…'}
              </span>
            </div>
          </div>
        </div>
        <p className="usage-note">上下文每轮整段重发；前缀不变时由供应商命中 prompt 缓存。</p>
      </section>
    </>
  )
}
