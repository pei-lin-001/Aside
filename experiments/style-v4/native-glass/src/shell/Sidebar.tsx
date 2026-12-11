import {
  ChevronDownIcon,
  ChevronRightIcon,
  File01Icon,
  Folder01Icon,
  Settings01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { conversations, projects } from '@/content'

type SidebarProps = {
  selectedConversation: string
  selectedFile?: string
  /** A conversation title temporarily highlighted for its context menu (right-click). */
  contextRow?: string
}

function Row({
  label,
  selected,
  nested,
  context,
  icon,
}: {
  label: string
  selected?: boolean
  nested?: boolean
  context?: boolean
  icon?: React.ReactNode
}) {
  return (
    <button
      type="button"
      className={`side-row${nested ? ' side-row--nested' : ''}`}
      data-selected={selected ? 'true' : 'false'}
      data-context={context ? 'true' : 'false'}
    >
      {icon && <span className="side-icon flex size-4 items-center justify-center">{icon}</span>}
      <span className="truncate">{label}</span>
    </button>
  )
}

export function Sidebar({ selectedConversation, selectedFile, contextRow }: SidebarProps) {
  return (
    <aside className="plate plate--side plate--sidebar">
      <div className="sidebar-scroll">
        <div className="group-label">对话</div>
        {conversations.map((c) => (
          <Row
            key={c.id}
            label={c.title}
            selected={c.id === selectedConversation}
            context={c.title === contextRow}
          />
        ))}

        <div className="group-label">项目</div>
        {projects.map((p) => (
          <div key={p.id}>
            <button type="button" className="side-row">
              <span className="side-leading">
                <HugeiconsIcon icon={p.expanded ? ChevronDownIcon : ChevronRightIcon} className="size-3.5" />
                <HugeiconsIcon icon={Folder01Icon} className="size-4" />
              </span>
              <span className="truncate">{p.title}</span>
            </button>
            {p.expanded && (
              <>
                {p.conversations.map((c) => (
                  <Row key={c.id} label={c.title} nested context={c.title === contextRow} />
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
