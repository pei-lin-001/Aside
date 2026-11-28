import { useEffect, useId, useRef, useState } from 'react'

export interface SelectOption {
  value: string
  label: string
  /** Secondary text, muted and right-aligned in the popup only. */
  hint?: string
}

interface Props {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  /** `field` matches the settings inputs; `quiet` is the inline model picker. */
  variant?: 'field' | 'quiet'
}

/**
 * A select whose chevron, padding and corner radius are ours, so every control
 * on a row shares one baseline. The popup is drawn ourselves too — the native
 * one cannot match the page. Focus moves to the listbox while it is open, so
 * arrow keys, Home/End, Enter and Escape all work from the keyboard.
 */
export function Select({ value, options, onChange, ariaLabel, variant = 'field' }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [anchor, setAnchor] = useState({ left: 0, top: 0, bottom: 0, width: 0 })
  const [flip, setFlip] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  )
  const selected = options[selectedIndex]

  const openMenu = () => {
    const rect = button.current?.getBoundingClientRect()
    if (!rect) return
    setAnchor({ left: rect.left, top: rect.bottom, bottom: rect.top, width: rect.width })
    // Rough popup height: 8px padding + 28px per row, capped at 260px.
    const height = Math.min(options.length * 28 + 8, 260)
    setFlip(rect.bottom + height + 8 > window.innerHeight)
    setActive(selectedIndex)
    setOpen(true)
  }

  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  const commit = (index: number) => {
    const option = options[index]
    if (option && option.value !== value) onChange(option.value)
    close(true)
  }

  useEffect(() => {
    if (!open) return
    list.current?.focus()
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node
      if (list.current?.contains(target) || button.current?.contains(target)) return
      close(false)
    }
    // The popup scrolls its own list to keep the active row visible; ignore that.
    const onScroll = (event: Event) => {
      if (list.current?.contains(event.target as Node)) return
      close(false)
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const row = list.current?.children[active] as HTMLElement | undefined
    row?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, options.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActive(options.length - 1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      commit(active)
    } else if (event.key === 'Tab') {
      close(false)
    }
  }

  return (
    <div className={`select select-${variant}`}>
      <button
        ref={button}
        type="button"
        className="select-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={(event) => {
          if (open || event.key !== 'ArrowDown') return
          event.preventDefault()
          openMenu()
        }}
      >
        <span className="select-value">{selected?.label ?? '—'}</span>
        <svg className="select-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M2.5 4 5 6.5 7.5 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div
          ref={list}
          className="select-pop"
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={`${id}-${active}`}
          style={{
            left: anchor.left,
            minWidth: anchor.width,
            ...(flip
              ? { bottom: window.innerHeight - anchor.bottom + 4 }
              : { top: anchor.top + 4 })
          }}
          onKeyDown={onKeyDown}
        >
          {options.map((option, index) => (
            <button
              key={option.value}
              id={`${id}-${index}`}
              type="button"
              role="option"
              aria-selected={option.value === value}
              data-active={index === active}
              className="select-option"
              onPointerEnter={() => setActive(index)}
              onClick={() => commit(index)}
            >
              <span className="select-option-label">{option.label}</span>
              {/* A hint right-aligns against the check, so the check reserves
                  its slot even when the row is not the chosen one. */}
              {option.hint && <span className="select-option-hint">{option.hint}</span>}
              <span className="select-check" data-on={option.value === value} aria-hidden="true">
                ✓
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
