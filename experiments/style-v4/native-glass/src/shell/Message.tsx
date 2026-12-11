import { ChevronDownIcon, GitBranchIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ReactNode } from 'react'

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

export function BranchEntry({ count, active, onClick }: BranchEntryProps) {
  return (
    <button type="button" className="branch-entry" data-active={active ? 'true' : 'false'} onClick={onClick}>
      <span className="flex size-4 items-center justify-center">
        <HugeiconsIcon icon={GitBranchIcon} />
      </span>
      <span>分支 · {count}</span>
      <span className="flex-1" />
      <span className="flex size-4 items-center justify-center">
        <HugeiconsIcon icon={ChevronDownIcon} />
      </span>
    </button>
  )
}

export function StreamingCursor() {
  return <span aria-hidden className="stream-cursor" />
}
