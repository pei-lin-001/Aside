import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDismiss } from './dismiss'
import { Icon } from './icons/Icon'
import { MOTION } from './motion'
import { useSwap } from './pop'
import { Presence } from './Presence'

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
  /**
   * Put a filter field at the top of the popup. Worth it only for long lists
   * (a catalog with hundreds of models); typing picks, arrows still walk.
   */
  searchable?: boolean
  /**
   * A glyph before the label. The composer passes one so a narrow column can
   * keep the button and drop only the word; a control with no icon never
   * collapses (a bare chevron would say nothing).
   */
  icon?: ReactNode
  /**
   * One character for the narrowest composer, where the word does not fit and
   * the glyph no longer says which control it is: 主 for 主思考, 默 for 默认.
   * Shown in place of the icon, never beside it.
   */
  initial?: string
  /** The hover name; the aria-label stays the control's own name. */
  title?: string
  /** The same name through the app's own hover tips, instead of the system's. */
  name?: string
}

interface Anchor {
  left: number
  top: number
  bottom: number
  width: number
}

/**
 * The chosen word, crossing over to the new one.
 *
 * Picking a row used to replace the label between two frames, which reads as a
 * blink on a control the reader is still looking at. Both words are in the box
 * for one quick beat — the old one fading out, the new one fading in — so the
 * trigger never goes empty and never changes width mid-fade (it is a grid cell,
 * so the box is the wider of the two).
 */
function SelectValue({ label }: { label: string }) {
  const { now, before } = useSwap(label, MOTION.quick * 1000)
  return (
    <span className="select-value swap-text">
      {before !== null && (
        <span className="swap-text-out" aria-hidden="true">
          {before}
        </span>
      )}
      <span key={now} className="swap-text-in">
        {now}
      </span>
    </span>
  )
}

/**
 * A select whose chevron, padding and corner radius are ours, so every control
 * on a row shares one baseline. The popup is drawn ourselves too — the native
 * one cannot match the page. Focus moves to the listbox while it is open, so
 * arrow keys, Home/End, Enter and Escape all work from the keyboard.
 *
 * Opening is not a one-way door: the button toggles its popup (the shared
 * dismiss hook treats the button as inside, so its own click is what closes it),
 * and the popup takes part in the one-popover-at-a-time registry.
 *
 * The popup is `Presence`: it grows out of the button — its scale origin is the
 * button's own corner — and on the way out it goes back there. Closing while it
 * is still arriving reverses from where it had got to, because Motion animates
 * from the live value rather than from the start.
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  variant = 'field',
  searchable = false,
  icon,
  initial,
  title,
  name
}: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const [anchor, setAnchor] = useState<Anchor>({ left: 0, top: 0, bottom: 0, width: 0 })
  const [flip, setFlip] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)

  // The popup only ever shows what the filter allows; a commit takes the row
  // the reader sees, not its index in the full list.
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return options
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        option.value.toLowerCase().includes(needle)
    )
  }, [options, query])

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
    // Reopening starts from the full list, with the chosen row highlighted.
    setQuery('')
    setActive(selectedIndex)
    setOpen(true)
  }

  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }

  const commit = (index: number) => {
    const option = visible[index]
    if (option && option.value !== value) onChange(option.value)
    close(true)
  }

  // A popup over a scrolled page no longer points at its button, and a pointer
  // press elsewhere belongs to whatever it landed on.
  useDismiss({
    open,
    // The hook closes by setting the state; it gives the button the keyboard back.
    setOpen: () => close(false),
    trigger: button,
    panel: pop,
    closeOnScrollOutside: true
  })

  // The popup's own list is focused, not the page: the keyboard belongs to the
  // menu as soon as it opens.
  useEffect(() => {
    if (!open) return
    const target = searchable ? pop.current?.querySelector<HTMLInputElement>('input') : null
    ;(target ?? pop.current?.querySelector<HTMLElement>('.select-list'))?.focus()
  }, [open, searchable])

  useEffect(() => {
    if (!open) return
    const row = pop.current?.querySelector<HTMLElement>('[data-active="true"]')
    row?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKeyDown = (event: React.KeyboardEvent) => {
    // Escape is the shared hook's: it closes the popup once and returns the
    // keyboard to the button, which this handler deliberately does not repeat.
    if (event.key === 'Escape') return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(index + 1, visible.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActive(visible.length - 1)
    } else if (event.key === 'Enter' || (event.key === ' ' && !searchable)) {
      event.preventDefault()
      commit(active)
    } else if (event.key === 'Tab') {
      close(false)
    }
  }

  // The menu's two values, with its scale origin on the button's own edge: a
  // menu that opens downwards grows from its top, a flipped one from its
  // bottom. Custom properties are not in React's CSS types, hence the cast.
  const placeStyle = {
    left: anchor.left,
    minWidth: anchor.width,
    '--origin-x': '12px',
    '--origin-y': flip ? '100%' : '0px',
    ...(flip
      ? { bottom: window.innerHeight - anchor.bottom + 4 }
      : { top: anchor.top + 4 })
  } as unknown as React.CSSProperties

  return (
    <div className={`select select-${variant}`}>
      <button
        ref={button}
        type="button"
        className="select-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        {...(title ? { title } : {})}
        {...(name ? { 'data-name': name } : {})}
        // One click, both halves: an open popup closes, a closed one opens. The
        // press that preceded it was inside the trigger, so nothing closed it
        // first and this click is the only thing that changes the state.
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={(event) => {
          if (open || event.key !== 'ArrowDown') return
          event.preventDefault()
          openMenu()
        }}
      >
        {icon && (
          <span className="select-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        {initial ? (
          /* Drawn by CSS from the attribute: the button's own text stays empty,
             so a character here cannot be mistaken for the control's label by a
             screen reader or by the page's text. */
          <span className="select-initial" aria-hidden="true" data-initial={initial} />
        ) : null}
        <SelectValue label={selected?.label ?? '—'} />
        <Icon name="chevron" size="sm" className="select-chevron" />
      </button>

      {/* The origin is the button's own edge, so a menu that opens downwards
          grows from its top and one that flipped grows from its bottom. Both
          axes are on the button, which is where the reader pressed. */}
      <Presence
        open={open}
        kind="pop"
        ref={pop}
        className="select-pop"
        style={placeStyle}
        onKeyDown={onKeyDown}
      >
        {searchable && (
          <div className="select-search">
            <input
              className="in select-search-in"
              value={query}
              placeholder="搜索"
              aria-label={`${ariaLabel}：搜索`}
              aria-activedescendant={`${id}-${active}`}
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.target.value)
                setActive(0)
              }}
            />
          </div>
        )}
        <div
          className="select-list"
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={`${id}-${active}`}
        >
          {visible.map((option, index) => (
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
                <Icon name="check" size="sm" />
              </span>
            </button>
          ))}
        </div>
      </Presence>
    </div>
  )
}
