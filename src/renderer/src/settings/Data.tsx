import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../shared/types'
import { formatFileSize } from '../../../shared/attachments'
import { askConfirm } from '../Confirm'
import { Icon } from '../icons/Icon'
import { savesSettled } from '../store/persist'
import { useChat } from '../store'

/**
 * What lives on disk, and the ways to get rid of it. One row per fact: the name
 * on the left, the one action that touches it on the right.
 */
export function DataPage() {
  const sessions = useChat((s) => s.sessions)
  const newSession = useChat((s) => s.newSession)
  const refreshLibrary = useChat((s) => s.refreshLibrary)
  const abortAll = useChat((s) => s.abortAll)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const notify = useChat((s) => s.notify)
  const notifyError = useChat((s) => s.notifyError)

  useEffect(() => {
    void window.api.appInfo().then(setInfo).catch(() => setInfo(null))
  }, [sessions.length])

  const exportAll = async () => {
    try {
      const result = await window.api.exportSessions()
      if (result.canceled) return
      notify(`已导出 ${result.count ?? 0} 场对话`)
    } catch (error) {
      notifyError(error, { what: '导出对话' })
    }
  }

  const importBackup = async () => {
    try {
      const result = await window.api.importSessions()
      if (result.canceled) return
      // The rail and every project group read from disk; a restore wrote files
      // behind their back, so both lists are read again.
      await refreshLibrary()
      notify(`已导入 ${result.imported ?? 0} 个对话 · 跳过 ${result.skipped ?? 0} 个`)
    } catch (error) {
      notifyError(error, { what: '导入备份' })
    }
  }

  const clearAll = async () => {
    const yes = await askConfirm({
      title: `清空全部 ${sessions.length} 场对话？`,
      detail: '会话文件会删除，项目文件夹不动，不能撤销。',
      confirmLabel: '全部删除'
    })
    if (!yes) return
    try {
      // Clearing every conversation is an explicit stop for every run; a
      // stream left alive would write its conversation back to disk.
      abortAll()
      // A save already in flight must land before the delete, or it would write
      // a conversation back to disk after the files were removed.
      await savesSettled()
      await window.api.clearSessions()
      // newSession also re-reads the list, which now holds only this new one.
      await newSession()
      notify('对话已清空')
    } catch (error) {
      notifyError(error, { what: '清空对话' })
    }
  }

  return (
    <>
      <section className="sheet-section">
        <h3>存储</h3>
        <div className="set-rows">
          <div className="set-row set-row-path">
            <div className="set-label">
              数据文件夹
              <code className="data-path">{info?.dataDir ?? '…'}</code>
            </div>
            <div className="set-control">
              <button
                className="btn btn-secondary"
                onClick={() =>
                  window.api
                    .revealData()
                    .catch((error) => notifyError(error, { what: '打开数据文件夹' }))
                }
              >
                <Icon name="external" size="sm" />
                在 Finder 中显示
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              对话
              <span className="set-data">{sessions.length} 场</span>
            </div>
            <div className="set-control">
              <button className="btn btn-secondary" onClick={() => void exportAll()}>
                <Icon name="export" size="sm" />
                导出全部
              </button>
              <button className="btn btn-secondary" onClick={() => void importBackup()}>
                <Icon name="restore" size="sm" />
                导入备份
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">
              附件
              <span className="set-data">
                {info
                  ? `${info.attachmentCount} 个 · ${formatFileSize(info.attachmentsBytes)}`
                  : '…'}
              </span>
            </div>
          </div>
          <div className="set-row">
            <div className="set-label">日志</div>
            <div className="set-control">
              <button
                className="btn btn-secondary"
                onClick={() =>
                  window.api
                    .openLogs()
                    .catch((error) => notifyError(error, { what: '打开日志文件夹' }))
                }
              >
                <Icon name="folder" size="sm" />
                打开日志文件夹
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>危险</h3>
        <div className="set-rows">
          <div className="set-row is-danger">
            <div className="set-label">清空全部对话</div>
            <div className="set-control">
              <button className="btn btn-danger-quiet" onClick={() => void clearAll()}>
                <Icon name="trash" size="sm" />
                清空
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="sheet-section">
        <h3>关于</h3>
        <p className="set-data">
          旁问 {info?.version ?? '…'} · Electron {info?.electron ?? '…'}
        </p>
      </section>
    </>
  )
}
