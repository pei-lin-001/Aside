type BranchItem = {
  id: string
  source: string
  inherited: number
  rounds: number
  empty: boolean
}

/** The branch list shared by 02 and the back state of 03. No selected row until one is open. */
export function BranchList({
  branches,
  onOpen,
}: {
  branches: readonly BranchItem[]
  onOpen?: (id: string) => void
}) {
  return (
    <div className="branch-list">
      {branches.map((branch) =>
        branch.empty ? (
          <div key={branch.id} className="branch-item" data-empty="true">
            <div className="branch-source">{branch.source}</div>
            <div className="branch-item-meta">空分支</div>
          </div>
        ) : (
          <button key={branch.id} type="button" className="branch-item" onClick={() => onOpen?.(branch.id)}>
            <div className="branch-source">{branch.source}</div>
            <div className="branch-item-meta">
              继承 {branch.inherited} 条消息 · {branch.rounds} 轮
            </div>
          </button>
        ),
      )}
    </div>
  )
}

export default BranchList
