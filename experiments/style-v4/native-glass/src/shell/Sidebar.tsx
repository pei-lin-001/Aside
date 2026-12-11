import {
  ChevronDownIcon,
  File01Icon,
  Folder01Icon,
  Settings01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { conversations, projects } from '@/content'

type SidebarProps = {
  selectedConversation: string
  selectedFile?: string
}

function Row({
  label,
  selected,
  nested,
  icon,
}: {
  label: string
  selected?: boolean
  nested?: boolean
  icon?: React.ReactNode
}) {
  return (
    <button type="button" className={`side-row${nested ? ' side-row--nested' : ''}`} data-selected={selected ? 'true' : 'false'}>
      {icon && <span className="side-icon flex size-4 items-center justify-center">{icon}</span>}
      <span className="truncate">{label}</span>
    </button>
  )
}

export function Sidebar({ selectedConversation, selectedFile }: SidebarProps) {
  return (
    <aside className="plate plate--side plate--sidebar">
      <div className="sidebar-scroll">
        <div className="group-label">对话</div>
        {conversations.map((c) => (
          <Row key={c.id} label={c.title} selected={c.id === selectedConversation} />
        ))}

        <div className="group-label">项目</div>
        {projects.map((p) => (
          <div key={p.id}>
            <Row
              label={p.title}
              icon={<HugeiconsIcon icon={p.expanded ? ChevronDownIcon : Folder01Icon} className="size-4" />}
            />
            {p.expanded && (
              <>
                {p.conversations.map((c) => (
                  <Row key={c.id} label={c.title} nested />
                ))}
                {p.files.map((f) => (
                  <Row
                    key={f.id}
                    label={f.title}
                    nested
                    selected={f.id === selectedFile}
                    icon={<HugeiconsIcon icon={File01Icon} className="size-4" />}
                  />
                ))}
              </>
            )}
          </div>
        ))}
      </div>
      <div className="sidebar-footer">
        <Row label="设置" icon={<HugeiconsIcon icon={Settings01Icon} className="size-4" />} />
      </div>
    </aside>
  )
}

export default Sidebar
