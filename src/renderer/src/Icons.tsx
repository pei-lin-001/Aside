/** Sidebar glyph: a frame with its left column called out — filled while open. */
export function PanelIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect
        x="2.9"
        y="4.9"
        width="18.2"
        height="14.2"
        rx="2.6"
        stroke="currentColor"
        strokeWidth="1.45"
      />
      <path d="M9.6 4.9v14.2" stroke="currentColor" strokeWidth="1.45" />
      <rect
        x="4.5"
        y="6.5"
        width="3.7"
        height="11"
        rx="1"
        fill="currentColor"
        opacity={open ? 0.55 : 0}
      />
    </svg>
  )
}


/**
 * A fork in a tree: the thread carries on downward, and one branch leaves to the
 * right with an arrow (the branch panel lives on the right). Read as one shape
 * at 13px, unlike the `⑂` character it replaces, and not confusable with ⏎.
 */
export function ForkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M7 3.8v16.4"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M7 11.7h6.2"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M10.3 8.2 14.1 11.7 10.3 15.2"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Two sheets: what "copy" looks like everywhere else on this desktop. */
export function CopyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect x="9.2" y="9.2" width="11.3" height="11.3" rx="2.4" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M15.1 6.2a2.4 2.4 0 0 0-2.5-2.5H6a2.4 2.4 0 0 0-2.5 2.5v6.6a2.4 2.4 0 0 0 2.5 2.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M4.5 12.5 9.5 17.5 19.5 6.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** An arrow going back around: regenerate the answer. */
export function RetryIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M20.8 3.6v5.2h-5.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}


/** Settings: a cog, the one glyph every desktop agrees on. */
export function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M12 2.9l1.5 2.2 2.6-.6 1 2.5 2.6.8-.4 2.6 1.9 1.9-1.9 1.9.4 2.6-2.6.8-1 2.5-2.6-.6L12 21.1l-1.5-2.2-2.6.6-1-2.5-2.6-.8.4-2.6L2.8 12l1.9-1.9-.4-2.6 2.6-.8 1-2.5 2.6.6L12 2.9z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  )
}


/** A folder, closed: the project's own mark in the rail. */
export function FolderIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M3.2 7.4a2 2 0 0 1 2-2h3.6l1.8 2.2h8.2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}


/** A speedometer: the gauge behind the answer's tok/s figure. */
export function GaugeIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M3.6 16.2a8.4 8.4 0 1 1 16.8 0"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M12 13 16.2 8.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="13" r="1.25" fill="currentColor" />
    </svg>
  )
}

/** A stack of disks: the conversation's stored tokens and cache hits. */
export function DatabaseIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <ellipse cx="12" cy="5.9" rx="7.1" ry="2.9" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M4.9 5.9v5.7c0 1.6 3.18 2.9 7.1 2.9s7.1-1.3 7.1-2.9V5.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M4.9 11.6v6.1c0 1.6 3.18 2.9 7.1 2.9s7.1-1.3 7.1-2.9v-6.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Send: a plain upward arrow, the shape every composer uses now. */
export function SendIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 19.5V5M5.8 11.2 12 5l6.2 6.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function StopIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" />
    </svg>
  )
}

/** Thinking: a bulb, small enough to stand in for the word beside a level. */
export function ThinkIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5a6 6 0 0 0-12 0c0 1.3.5 2.6 1.5 3.5.8.8 1.3 1.5 1.5 2.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 18h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M10 21.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** A small chevron that points down when closed and turns up when open. */
export function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform var(--fast) var(--ease)' }}
    >
      <path d="M6 9.5l6 6 6-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A paperclip: attach a file to the question, quietly. */
export function PaperclipIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M19.1 11.2 11 19.3a4.2 4.2 0 0 1-5.9-5.9l8.1-8.1a2.8 2.8 0 0 1 4 4l-8.1 8.1a1.4 1.4 0 0 1-2-2l7.4-7.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A page with a folded corner: the mark beside a file name. */
export function FileIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M6.2 3.4h7.1l4.5 4.5v12.7H6.2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13.2 3.6v4.5h4.4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

/** A thin cross: take one attachment back off the tray. */
export function CloseIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

/** Two strokes: start a note of one's own. */
export function PlusIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M12 5.4v13.2M5.4 12h13.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

/** Back out of one note to the notebook's list. */
export function ArrowLeftIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M19 12H5.4M11.2 5.8 5 12l6.2 6.2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A pencil: change this note's own words. */
export function EditIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M4.6 19.4l.7-3.6L15.5 5.6a1.9 1.9 0 0 1 2.7 2.7L8.2 18.7l-3.6.7z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M14.1 7l2.8 2.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** A bin with a lid: delete this note. */
export function TrashIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M4.8 6.7h14.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M9.4 6.7V5a1.2 1.2 0 0 1 1.2-1.2h2.8A1.2 1.2 0 0 1 14.6 5v1.7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M6.7 6.7l.8 11.9a1.6 1.6 0 0 0 1.6 1.5h5.8a1.6 1.6 0 0 0 1.6-1.5l.8-11.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M10.5 10.4v6.1M13.5 10.4v6.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
