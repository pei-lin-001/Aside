import { HugeiconsIcon } from '@hugeicons/react'
import { GitBranchIcon, Search01Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import './styles.css'

function Smoke() {
  const [v, setV] = useState('a')
  return (
    <div className="flex h-dvh items-center justify-center gap-3 bg-[linear-gradient(135deg,#c9d6ff,#e2e2e2)]">
      <GlassButton aria-label="搜索" icon={<HugeiconsIcon icon={Search01Icon} />} className="w-10 !px-0" />
      <GlassButton icon={<HugeiconsIcon icon={GitBranchIcon} />}>分支</GlassButton>
      <GlassTabs aria-label="视图" value={v} onValueChange={setV} options={[{ value: 'a', label: '分支' }, { value: 'b', label: '笔记' }]} />
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Smoke />)
