import { useState, type ComponentType, type ReactNode } from 'react'
import { Add01Icon, Delete02Icon, Download01Icon, FolderOpenIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { app, currentRound, notesFile, settings } from '@/content'
import { RichText } from '@/shell/RichText'
import type { Theme } from '@/shell/types'
import { UsageChart, UsageModelTable } from './UsageChart'
import { SettingsRow, SettingsSection, SettingsSelectRow, TextButton } from './ui'
import type { SettingsPageId } from './data'

const ACCENT = { light: '#007AFF', dark: '#0A84FF' } as const
const accent = (theme: Theme) => ACCENT[theme]

const presetOptions = settings.presets.map((preset) => ({
  value: preset.model,
  label: `${preset.name} · ${preset.model}`,
}))

const permissionOptions = [
  { value: 'read', label: '只读' },
  { value: 'ask', label: '询问' },
  { value: 'workspace', label: '工作区可改' },
  { value: 'full', label: '完全权限' },
]

function PageTitle({ children, aside }: { children: string; aside?: ReactNode }) {
  return (
    <div className="settings-page-head">
      <h2 className="settings-page-title">{children}</h2>
      {aside}
    </div>
  )
}

function PresetsPage({ theme }: { theme: Theme }) {
  const [thinking, setThinking] = useState<'off' | 'medium' | 'high'>('high')
  return (
    <>
      <PageTitle>模型预设</PageTitle>

      <SettingsSection title="默认">
        <SettingsSelectRow label="主对话" options={presetOptions} defaultValue="claude-opus" />
        <SettingsSelectRow label="分支与命名" options={presetOptions} defaultValue="deepseek-chat" />
        <SettingsSelectRow label="权限模式" options={permissionOptions} defaultValue="workspace" />
      </SettingsSection>

      <SettingsSection title="预设">
        {settings.presets.map((preset, index) => (
          <SettingsRow
            key={preset.name}
            label={<span className="settings-preset-name" data-selected={index === 0 ? 'true' : 'false'}>{preset.name}</span>}
            value={
              <span className="settings-preset-summary">
                {preset.provider} · {preset.model} · 温度 {preset.temperature} · 思考 {preset.thinking} · 上下文 {preset.context}
              </span>
            }
          />
        ))}
        <div className="settings-add-row">
          <TextButton tone="accent">
            <HugeiconsIcon icon={Add01Icon} className="size-3.5" />
            添加预设
          </TextButton>
        </div>
      </SettingsSection>

      <SettingsSection title="参数">
        <div className="settings-slider">
          <RangeSlider label="温度" value={1} min={0} max={2} step={0.1} color={accent(theme)} />
        </div>
        <div className="settings-row">
          <div className="settings-row-label">思考</div>
          <GlassTabs
            aria-label="思考档位"
            value={thinking}
            onValueChange={setThinking}
            options={[
              { value: 'off', label: '关' },
              { value: 'medium', label: '中' },
              { value: 'high', label: '高' },
            ]}
          />
        </div>
        <SettingsRow label="上下文" value="按模型" />
      </SettingsSection>
    </>
  )
}

function ProvidersPage({ theme }: { theme: Theme }) {
  const [zdr, setZdr] = useState(true)
  return (
    <>
      <PageTitle>供应商</PageTitle>

      <div className="settings-rows settings-provider-list">
        {settings.providers.map((provider) => (
          <SettingsRow
            key={provider.name}
            label={provider.name}
            value={
              provider.state === 'connected' ? (
                <span className="settings-provider-state">
                  <span className="settings-status-dot is-success" aria-hidden="true" />
                  已连接
                  <span className="settings-meta">{provider.models} 个模型</span>
                </span>
              ) : (
                <span className="settings-provider-state">
                  <span className="settings-status-dot is-danger" aria-hidden="true" />
                  <span className="settings-status is-danger">Key 不可用</span>
                </span>
              )
            }
          />
        ))}
      </div>

      <SettingsSection title="OpenRouter">
        <div className="settings-row">
          <div className="settings-row-label">零数据保留</div>
          <Switch checked={zdr} onChange={setZdr} label="" size="md" theme={theme} color={accent(theme)} />
        </div>
      </SettingsSection>

      <div className="settings-add-row">
        <TextButton tone="accent">
          <HugeiconsIcon icon={Add01Icon} className="size-3.5" />
          添加供应商
        </TextButton>
      </div>
    </>
  )
}

function InstructionsPage() {
  const state = (value: string) => {
    if (value.startsWith('已修改')) return 'modified'
    if (value.startsWith('有新的内置版本')) return 'newer'
    return 'builtin'
  }
  return (
    <>
      <PageTitle>指令</PageTitle>
      <SettingsSection title="提示词">
        {settings.instructions.map((instruction) => (
          <SettingsRow
            key={instruction.name}
            label={instruction.name}
            value={
              <span className="settings-instruction-state">
                <span className="settings-status" data-tone={state(instruction.state)}>
                  {state(instruction.state) === 'modified'
                    ? '已修改'
                    : state(instruction.state) === 'newer'
                      ? '有新的内置版本'
                      : '内置'}
                </span>
                {instruction.state.includes('约') && (
                  <span className="settings-meta">{instruction.state.split('，')[1]}</span>
                )}
              </span>
            }
          />
        ))}
      </SettingsSection>
    </>
  )
}

function ReadingPage() {
  const [appearance, setAppearance] = useState<'system' | 'light' | 'dark'>('system')
  return (
    <>
      <PageTitle>阅读</PageTitle>

      <SettingsSection title="正文">
        <div className="settings-row">
          <div className="settings-row-label">外观</div>
          <GlassTabs
            aria-label="外观"
            value={appearance}
            onValueChange={setAppearance}
            options={settings.reading.appearanceOptions.map((label, index) => ({
              value: (['system', 'light', 'dark'] as const)[index],
              label,
            }))}
          />
        </div>
        <SettingsSelectRow
          label="字体"
          defaultValue="system"
          options={settings.reading.fontOptions.map((label, index) => ({
            value: (['system', 'wenkai', 'serif', 'sans'] as const)[index],
            label,
          }))}
        />
        <SettingsRow label="字号" value={settings.reading.size} />
        <SettingsRow label="行距" value={settings.reading.lineHeight} />
        <SettingsRow label="栏宽" value={settings.reading.column} />
      </SettingsSection>

      <SettingsSection title="预览">
        <div className="settings-specimen">
          <p><RichText text={currentRound.answer.variance} /></p>
          <p><RichText text={notesFile.sections[0].items[0].text} /></p>
        </div>
      </SettingsSection>

      <SettingsSection title="论文">
        <div className="settings-row">
          <div className="settings-row-label">MinerU key</div>
          <div className="settings-row-value settings-row-value--inline">
            <GlassInput
              size="md"
              type="password"
              defaultValue="mineru-key"
              aria-label="MinerU key"
              clearable={false}
              className="w-52"
            />
            <span className="settings-status is-success">{settings.reading.mineruKey}</span>
          </div>
        </div>
        <SettingsSelectRow
          label="供应商"
          defaultValue="deepseek"
          options={settings.providers.map((provider) => ({ value: provider.name.toLowerCase(), label: provider.name }))}
        />
        <SettingsSelectRow
          label="翻译模型"
          defaultValue="deepseek-chat"
          options={[
            { value: 'deepseek-chat', label: settings.reading.translationModel },
            { value: 'claude-opus', label: 'claude-opus' },
            { value: 'claude-sonnet', label: 'claude-sonnet' },
          ]}
        />
      </SettingsSection>
    </>
  )
}

function UsagePage() {
  const [range, setRange] = useState<'7d' | '30d' | 'all'>('30d')
  return (
    <>
      <PageTitle
        aside={
          <GlassTabs
            aria-label="统计范围"
            value={range}
            onValueChange={setRange}
            options={settings.usage.ranges.map((label, index) => ({
              value: (['7d', '30d', 'all'] as const)[index],
              label,
            }))}
          />
        }
      >
        用量
      </PageTitle>

      <dl className="usage-stats" aria-label="汇总">
        <div><dt>总输入</dt><dd>{settings.usage.input}<span>token</span></dd></div>
        <div><dt>总输出</dt><dd>{settings.usage.output}<span>token</span></dd></div>
        <div><dt>缓存命中率</dt><dd>{settings.usage.cacheHit}</dd></div>
        <div><dt>回答次数</dt><dd>{settings.usage.answers}</dd></div>
      </dl>

      <SettingsSection title="每日输入 token">
        <UsageChart />
      </SettingsSection>

      <SettingsSection title="按模型">
        <UsageModelTable />
      </SettingsSection>
    </>
  )
}

function DataPage() {
  return (
    <>
      <PageTitle>数据</PageTitle>

      <SettingsSection title="存储">
        <SettingsRow label="数据位置" value={<span className="settings-path">{settings.data.location}</span>} />
        <SettingsRow label="会话文件" value={settings.data.sessions} />
        <SettingsRow label="附件" value={settings.data.attachments} />
        <SettingsRow label="模型能力缓存" value={settings.data.modelCache} />
      </SettingsSection>

      <SettingsSection title="操作">
        <div className="settings-row settings-row--actions">
          <div className="settings-row-label" />
          <div className="settings-row-value settings-row-value--inline">
            <TextButton>
              <HugeiconsIcon icon={FolderOpenIcon} className="size-3.5" />
              {settings.data.actions[0]}
            </TextButton>
            <TextButton>
              <HugeiconsIcon icon={Download01Icon} className="size-3.5" />
              {settings.data.actions[1]}
            </TextButton>
            <TextButton>
              <HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
              {settings.data.actions[2]}
            </TextButton>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="危险">
        <SettingsRow
          label="全部数据"
          value={
            <TextButton tone="danger">
              <HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
              {settings.data.deleteAll}
            </TextButton>
          }
        />
      </SettingsSection>

      <SettingsSection title="关于">
        <SettingsRow label="版本" value={app.version} />
      </SettingsSection>
    </>
  )
}

const PAGES: Record<SettingsPageId, ComponentType<{ theme: Theme }>> = {
  presets: PresetsPage,
  providers: ProvidersPage,
  instructions: InstructionsPage,
  reading: ReadingPage,
  usage: UsagePage,
  data: DataPage,
}

export function SettingsPage({ page, theme }: { page: SettingsPageId; theme: Theme }) {
  const Component = PAGES[page]
  return (
    <div className="settings-page" key={page}>
      <Component theme={theme} />
    </div>
  )
}
