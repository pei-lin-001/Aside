import { useEffect, useState, type ReactNode } from 'react'
import {
  ChevronDownIcon,
  Copy01Icon,
  GitBranchIcon,
  Message01Icon,
  NoteEditIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassTabs,
} from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSearch } from '@/components/liquid-glass/glass-search'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { ControlBar } from '@/shell/ControlBar'
import { Plate } from '@/shell/Plate'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import './settings/settings.css'

export const meta = { id: '11', name: '控件', title: '11 控件总表' }

const ACCENT = { light: '#007AFF', dark: '#0A84FF' } as const

const searchLayers = [
  {
    value: 'conversations',
    label: '对话',
    icon: <HugeiconsIcon icon={Message01Icon} />,
    items: [
      { value: 'temperature', label: '温度与缩放', description: '命中标题' },
      { value: 'sqrt', label: '为什么除以 √d_k', description: '命中正文' },
    ],
  },
]

const selectOptions = [
  { value: 'claude-opus', label: 'claude-opus' },
  { value: 'deepseek-chat', label: 'deepseek-chat' },
  { value: 'claude-sonnet', label: 'claude-sonnet' },
]

function Item({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="controls-item">
      {children}
      <span className="controls-name">{name}</span>
    </div>
  )
}

export default function ControlsScreen({
  native,
  theme,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  const [tab, setTab] = useState<'light' | 'dark' | 'system'>('light')
  const [checked, setChecked] = useState(true)
  const [box, setBox] = useState(true)
  const accent = ACCENT[theme]

  useEffect(() => {
    registerMotion({
      slideTab: () => setTab((current) => (current === 'light' ? 'dark' : 'light')),
    })
  }, [registerMotion])

  return (
    <Window native={native}>
      <header className="title-row">
        {!native && (
          <div className="traffic-lights" aria-hidden>
            <span className="traffic-light" style={{ background: 'var(--traffic-close)' }} />
            <span className="traffic-light" style={{ background: 'var(--traffic-minimize)' }} />
            <span className="traffic-light" style={{ background: 'var(--traffic-zoom)' }} />
          </div>
        )}
        <span className="title-name">控件总表</span>
        <span className="title-meta">Liquid Glass · Hugeicons</span>
        <div className="flex-1" />
      </header>

      <div className="plates">
        <Plate weight="main" className="plate--main-body controls-plate">
          <div className="controls-scroll">
            <div className="controls-grid">
              <div className="controls-col">
                <section className="controls-section">
                  <h2 className="controls-heading">玻璃按钮</h2>
                  <div className="controls-stack">
                    <div className="controls-line">
                      <Item name="GlassButton · clear">
                        <GlassButton>继续</GlassButton>
                      </Item>
                      <Item name="GlassButton · tinted">
                        <GlassButton material="tinted" className="bg-accent text-[var(--on-accent)]">继续</GlassButton>
                      </Item>
                      <Item name="GlassButton · disabled">
                        <GlassButton disabled>继续</GlassButton>
                      </Item>
                    </div>
                    <Item name="GlassButtonGroup">
                      <GlassButtonGroup aria-label="选区操作">
                        <GlassButtonGroupItem aria-label="复制"><HugeiconsIcon icon={Copy01Icon} /></GlassButtonGroupItem>
                        <GlassButtonGroupItem aria-label="分支"><HugeiconsIcon icon={GitBranchIcon} /></GlassButtonGroupItem>
                        <GlassButtonGroupSeparator />
                        <GlassButtonGroupItem aria-label="笔记" disabled><HugeiconsIcon icon={NoteEditIcon} /></GlassButtonGroupItem>
                      </GlassButtonGroup>
                    </Item>
                  </div>
                </section>

                <section className="controls-section">
                  <h2 className="controls-heading">开关与滑块</h2>
                  <div className="controls-stack">
                    <div className="controls-line">
                      <Item name="Switch · 开">
                        <Switch checked={checked} onChange={setChecked} label="" theme={theme} color={accent} />
                      </Item>
                      <Item name="Switch · 关">
                        <Switch checked={false} label="" theme={theme} color={accent} />
                      </Item>
                      <Item name="Switch · disabled">
                        <Switch checked disabled label="" theme={theme} color={accent} />
                      </Item>
                    </div>
                    <div className="controls-line">
                      <Item name="Checkbox · 选中">
                        <Checkbox checked={box} onChange={setBox} label="" theme={theme} color={accent} />
                      </Item>
                      <Item name="Checkbox · 未选">
                        <Checkbox checked={false} label="" theme={theme} color={accent} />
                      </Item>
                      <Item name="Checkbox · disabled">
                        <Checkbox checked disabled label="" theme={theme} color={accent} />
                      </Item>
                    </div>
                    <Item name="RangeSlider">
                      <div className="w-72 max-w-full">
                        <RangeSlider label="温度" value={1} min={0} max={2} step={0.1} color={accent} />
                      </div>
                    </Item>
                  </div>
                </section>

                <section className="controls-section">
                  <h2 className="controls-heading">危险与状态</h2>
                  <div className="controls-stack">
                    <div className="controls-line">
                      <Item name="普通文字按钮 · 危险">
                        <div className="controls-pair">
                          <button type="button" className="controls-static-button is-danger">删除全部数据</button>
                          <button type="button" className="controls-static-button is-danger is-hover">悬停</button>
                        </div>
                      </Item>
                    </div>
                    <div className="controls-line">
                      <Item name="状态 · 已连接">
                        <span className="settings-provider-state">
                          <span className="settings-status-dot is-success" aria-hidden="true" />
                          已连接
                          <span className="settings-meta">3 个模型</span>
                        </span>
                      </Item>
                      <Item name="状态 · Key 不可用">
                        <span className="settings-provider-state">
                          <span className="settings-status-dot is-danger" aria-hidden="true" />
                          <span className="settings-status is-danger">Key 不可用</span>
                        </span>
                      </Item>
                    </div>
                    <div className="controls-line">
                      <Item name="状态 · 已修改">
                        <span className="settings-status" data-tone="modified">已修改</span>
                      </Item>
                      <Item name="状态 · 有新的内置版本">
                        <span className="settings-status" data-tone="newer">有新的内置版本</span>
                      </Item>
                    </div>
                  </div>
                </section>
              </div>

              <div className="controls-col">
                <section className="controls-section">
                  <h2 className="controls-heading">分段与选择</h2>
                  <div className="controls-stack">
                    <Item name="GlassTabs">
                      <GlassTabs
                        aria-label="外观"
                        value={tab}
                        onValueChange={setTab}
                        options={[
                          { value: 'system', label: '跟随系统' },
                          { value: 'light', label: '浅色' },
                          { value: 'dark', label: '深色' },
                        ]}
                      />
                    </Item>
                    <div className="controls-line">
                      <Item name="GlassSelect">
                        <GlassSelect label="模型" options={selectOptions} defaultValue="claude-opus" className="w-56" />
                      </Item>
                      <Item name="GlassSelect · disabled">
                        <GlassSelect label="模型" options={selectOptions} defaultValue="deepseek-chat" disabled className="w-56" />
                      </Item>
                    </div>
                  </div>
                </section>

                <section className="controls-section">
                  <h2 className="controls-heading">输入</h2>
                  <div className="controls-stack">
                    <div className="controls-line">
                      <Item name="GlassInput">
                        <GlassInput defaultValue="claude-opus" aria-label="模型" className="w-56" />
                      </Item>
                      <Item name="GlassInput · disabled">
                        <GlassInput defaultValue="claude-opus" aria-label="模型" disabled className="w-56" />
                      </Item>
                    </div>
                    <Item name="GlassSearch">
                      <GlassSearch
                        layers={searchLayers}
                        label="搜索"
                        placeholder="搜索"
                        empty="无结果"
                        className="w-full"
                      />
                    </Item>
                  </div>
                </section>

                <section className="controls-section">
                  <h2 className="controls-heading">菜单与列表</h2>
                  <div className="controls-stack">
                    <div className="controls-line">
                      <Item name="GlassButton · 菜单触发">
                        <GlassButton icon={<HugeiconsIcon icon={ChevronDownIcon} />} iconPosition="end">模型</GlassButton>
                      </Item>
                      <Item name="普通文字按钮">
                        <div className="controls-pair">
                          <button type="button" className="controls-static-button">恢复内置</button>
                          <button type="button" className="controls-static-button is-hover">悬停</button>
                        </div>
                      </Item>
                    </div>
                    <Item name="列表行">
                      <div className="controls-stack">
                        <div className="controls-list-row">温度与缩放</div>
                        <div className="controls-list-row is-hover">温度与缩放</div>
                        <div className="controls-list-row is-selected">温度与缩放</div>
                      </div>
                    </Item>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </Plate>
      </div>

      <ControlBar
        screens={screens}
        currentId={meta.id}
        onSelectScreen={onSelectScreen}
        theme={theme}
        onThemeChange={onThemeChange}
        visible={barVisible}
      />
    </Window>
  )
}
