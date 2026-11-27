import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../shared/types'
import { askConfirm } from '../Confirm'
import { useChat } from '../store'

/**
 * What lives on disk, and the ways to get rid of it. One row per fact: the name
 * on the left, the one action that touches it on the right.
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
        <h3>存储</h3>
        <div className="set-rows">
          <div className="set-row">
            <div className="set-label">
              数据文件夹
              <code className="data-path">{info?.dataDir ?? '…'}</code>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void window.api.revealData()}>
                在 Finder 中显示
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              对话
              <span className="set-desc">
                {sessions.length} 场，每场一个 JSON 文件；key 在系统钥匙串里
              </span>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void exportAll()}>
                导出全部
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              模型能力缓存
              <span className="set-desc">探到的上下文长度与思考档位，删掉后重新探测</span>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void clearCache()}>
                清除
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>危险</h3>
        <div className="set-rows">
          <div className="set-row is-danger">
            <div className="set-label">
              清空全部对话
              <span className="set-desc">所有会话文件；项目文件夹不动，不能撤销</span>
            </div>
            <div className="set-control">
              <button className="btn btn-danger-quiet" onClick={() => void clearAll()}>
                清空
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>关于</h3>
        <p className="set-desc">
          对位 {info?.version ?? '…'} · Electron {info?.electron ?? '…'}
        </p>
      </section>
    </>
  )
}
