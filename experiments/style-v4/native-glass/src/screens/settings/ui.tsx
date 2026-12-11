import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { GlassSelect, type GlassSelectOption } from '@/components/liquid-glass/glass-select'

/** A labelled group of rows on a settings page. */
export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3 className="settings-section-title">{title}</h3>
      <div className="settings-rows">{children}</div>
    </section>
  )
}

/** One setting: the name on the leading edge, its value on the trailing one. */
export function SettingsRow({
  label,
  value,
  danger = false,
  children,
}: {
  label: ReactNode
  value?: ReactNode
  danger?: boolean
  children?: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-label">{label}</div>
      <div className="settings-row-value" data-danger={danger ? 'true' : undefined}>
        {children ?? value}
      </div>
    </div>
  )
}

/**
 * A select that lays itself out as a settings row: the kit's own label on the
 * left, the 48 px trigger on the right. GlassSelect is 16rem wide by default;
 * the row gives it the right width so both edges line up with every other row.
 */
export function SettingsSelectRow({
  label,
  options,
  defaultValue,
  disabled,
}: {
  label: string
  options: GlassSelectOption[]
  defaultValue?: string
  disabled?: boolean
}) {
  return (
    <GlassSelect
      label={label}
      options={options}
      defaultValue={defaultValue}
      disabled={disabled}
      className="settings-select"
    />
  )
}

/** A label-only action, the shape macOS settings uses beside a value. */
export function TextButton({
  tone = 'secondary',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'secondary' | 'accent' | 'danger' }) {
  return <button type={type} className={`settings-text-button is-${tone} ${className}`} {...rest} />
}
