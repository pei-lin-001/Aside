import { useEffect, useState } from 'react'
import type { AppInfo, Usage } from '../../../shared/types'
import { useChat } from '../store'

/**
 * What the app actually spent. The numbers come from the provider's own report,
 * not from an estimate, so a provider that stays silent shows a dash instead of
 * a plausible lie.
 */
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const bytes = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`

function Line({ label, usage }: { label: string; usage?: Usage }) {
  const parts = [
    usage?.input !== undefined ? `输入 ${k(usage.input)}` : null,
    usage?.output !== undefined ? `输出 ${k(usage.output)}` : null,
    usage?.cached ? `其中缓存命中 ${k(usage.cached)}` : null
  ].filter(Boolean)
  return (
    <div className="set-row">
      <div className="set-label">{label}</div>
      <div className="usage-value">{parts.length ? parts.join(' · ') : '—'}</div>
    </div>
  )
}

export function UsagePage() {
  const session = useChat((s) => s.session)
  const sessions = useChat((s) => s.sessions)
  const providers = useChat((s) => s.settings?.providers ?? [])
  const invalidateProvider = useChat((s) => s.invalidateProvider)
  const [info, setInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    void window.api.appInfo().then(setInfo).catch(() => setInfo(null))
  }, [sessions.length])

  // Sessions carry their own total, so the sum costs nothing to compute.
  const all: Usage = {}
  for (const meta of sessions)
    for (const key of ['input', 'output', 'cached'] as const)
      if (meta.usage?.[key]) all[key] = (all[key] ?? 0) + meta.usage[key]!

  const clearCache = async () => {
    await window.api.clearCapabilityCache()
    // The renderer keeps its own answers; drop them so the next question probes.
    for (const provider of providers) invalidateProvider(provider.id)
    setInfo(await window.api.appInfo().catch(() => null))
    useChat.setState({ notice: '能力缓存已清除，下次用到模型时会重新探测' })
  }

  return (
    <>
      <section className="sheet-section">
        <h3>用量</h3>
        <div className="set-rows">
          <Line label="本对话" usage={session?.usage} />
          <Line label={`全部 ${sessions.length} 场`} usage={all} />
        </div>
        <p className="usage-note">数字来自供应商返回的 token 计数，不估算。</p>
      </section>

      <section className="sheet-section">
        <h3>缓存</h3>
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
        </div>
        <p className="usage-note">上下文每轮整段重发；前缀不变时由供应商命中 prompt 缓存。</p>
      </section>
    </>
  )
}
