import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../shared/types'
import { askConfirm } from '../Confirm'
import { useChat } from '../store'

/**
 * What lives on disk, and the three ways to get rid of it. Every destructive
 * action goes through the app's own dialog; nothing here deletes without one.
 */
export function DataPage() {
  const sessions = useChat((s) => s.sessions)
  const providers = useChat((s) => s.settings?.providers ?? [])
  const invalidateProvider = useChat((s) => s.invalidateProvider)
  const newSession = useChat((s) => s.newSession)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const notify = (notice: string) => useChat.setState({ notice })

  useEffect(() => {
    void window.api.appInfo().then(setInfo).catch(() => setInfo(null))
  }, [sessions.length])

  const exportAll = async () => {
    const result = await window.api.exportSessions()
    if (result.canceled) return
    notify(`已导出 ${result.count ?? 0} 场对话`)
  }

  const clearCache = async () => {
    await window.api.clearCapabilityCache()
    // The renderer keeps its own answers; drop them so the next question probes.
    for (const provider of providers) invalidateProvider(provider.id)
    notify('能力缓存已清除，下次用到模型时会重新探测')
  }

  const clearAll = async () => {
    const yes = await askConfirm({
      title: `清空全部 ${sessions.length} 场对话？`,
      detail: '磁盘上的会话文件会删除，项目文件夹不受影响。这一步不能撤销。',
      confirmLabel: '全部删除'
    })
    if (!yes) return
    await window.api.clearSessions()
    // newSession also re-reads the list, which now holds only this new one.
    await newSession()
    notify('对话已清空')
  }

  return (
    <>
      <section className="sheet-section">
        <h3>位置</h3>
        <div className="group">
          <div className="data-row">
            <code className="data-path">{info?.dataDir ?? '…'}</code>
            <button className="btn btn-secondary" onClick={() => void window.api.revealData()}>
              在 Finder 中显示
            </button>
          </div>
          <p className="data-note">
            {sessions.length} 场对话 · 每场一个 JSON 文件 · API key 在系统钥匙串里
          </p>
        </div>
      </section>

      <section className="sheet-section">
        <h3>导出</h3>
        <div className="group">
          <div className="data-row">
            <button className="btn btn-secondary" onClick={() => void exportAll()}>
              导出全部对话
            </button>
            <span className="data-note">一个 JSON 文件，不依赖这个应用也能读。</span>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>清理</h3>
        <div className="group">
          <div className="data-row">
            <button className="btn btn-secondary" onClick={() => void clearCache()}>
              清除模型能力缓存
            </button>
            <span className="data-note">探到的上下文长度与思考档位。删掉后重新探测。</span>
          </div>
          <div className="data-row data-danger">
            <button className="btn btn-danger-quiet" onClick={() => void clearAll()}>
              清空全部对话
            </button>
            <span className="data-note">所有会话文件。项目文件夹不动。</span>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>关于</h3>
        <div className="group">
          <p className="data-note">
            对位 {info?.version ?? '…'} · Electron {info?.electron ?? '…'}
          </p>
        </div>
      </section>
    </>
  )
}
