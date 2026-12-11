import type { ReactNode } from 'react'
import { branches } from '@/content'

export function Message({ role, children }: { role: 'user' | 'assistant'; children: ReactNode }) {
  if (role === 'user') {
    return <p className="message message-question">{children}</p>
  }
  return <div className="message message-reading">{children}</div>
}

/** Data about the current answer only: earlier rounds show none. */
export function MessageMeta({ parts }: { parts: readonly string[] }) {
  return (
    <div className="meta-row">
      {parts.map((part, index) => (
        <span key={part} className="flex items-center gap-2">
          {index > 0 && <span className="dot">·</span>}
          {part}
        </span>
      ))}
    </div>
  )
}

type BranchEntryProps = {
  count: number
  active?: boolean
  onClick?: () => void
}

export function BranchEntry({ onClick }: BranchEntryProps) {
  return (
    <div className="branch-row" aria-label="分支">
      {branches.map((branch) => {
        const content = (
          <>
            <span className="branch-chip-source">{branch.source}</span>
            <span className="branch-chip-rounds">{branch.empty ? '空' : `${branch.rounds} 轮`}</span>
          </>
        )
        return branch.empty ? (
          <span key={branch.id} className="branch-chip" data-empty="true">
            {content}
          </span>
        ) : (
          <button key={branch.id} type="button" className="branch-chip" onClick={onClick}>
            {content}
          </button>
        )
      })}
    </div>
  )
}

export function StreamingCursor() {
  return <span aria-hidden className="stream-cursor" />
}
