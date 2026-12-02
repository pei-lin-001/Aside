/**
 * The icon set: every glyph is inner SVG markup for a 24×24 grid, drawn with
 * one pen — 1.6 stroke, round caps and joins, corners around r=2–2.5, 2px of
 * safe padding. No fills except the stop square and tiny dots.
 *
 * Universal shapes follow Lucide (ISC licence, https://lucide.dev) for the
 * recognisability readers already expect from a desktop app; they are redrawn
 * here on our grid and stroke rather than copied at their own weight. The
 * signature set is original: most share the line-and-side-card motif from
 * build/icon.svg; think keeps the app's bulb; process is the list it folds into.
 *
 * This file is the single source of truth. It is plain data so Node can import
 * it for scripts/icon-sheet.mjs; Icon.tsx is the only React wrapper.
 */

export const ICONS = {
  /* --- the frame ---------------------------------------------------------- */
  panel:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/>',
  settings:
    '<path d="M9.64 3.21 L14.36 3.21 L15.15 6.54 L18.43 5.57 L20.79 9.64 L18.3 12 L20.79 14.36 L18.43 18.43 L15.15 17.46 L14.36 20.79 L9.64 20.79 L8.85 17.46 L5.57 18.43 L3.21 14.36 L5.7 12 L3.21 9.64 L5.57 5.57 L8.85 6.54 Z"/><circle cx="12" cy="12" r="3.2"/>',

  /* --- universal actions -------------------------------------------------- */
  copy:
    '<rect x="9.5" y="9.5" width="10.5" height="10.5" rx="2.5"/><path d="M15 6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15"/>',
  retry:
    '<path d="M20 12a8 8 0 1 1-2.35-5.65"/><path d="M20.5 4.5v5h-5"/>',
  restore:
    '<path d="M4 12a8 8 0 1 0 8-8 8.7 8.7 0 0 0-6 2.4L4 8.5"/><path d="M4 4v4.5h4.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  attach:
    '<path d="M19.5 11.5 11.6 19.4a4 4 0 0 1-5.7-5.7l7.8-7.8a2.7 2.7 0 0 1 3.8 3.8l-7.8 7.8a1.35 1.35 0 0 1-1.9-1.9l7.2-7.2"/>',
  send: '<path d="M12 19.5V4.5M5.5 11 12 4.5 18.5 11"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none"/>',

  /* --- finding and files -------------------------------------------------- */
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5"/>',
  find:
    '<path d="M4 5a2 2 0 0 1 2-2h5.5L15 6.5v8"/><path d="M4 5v13.5a2 2 0 0 0 2 2h8"/><path d="M11.5 3v3.5H15"/><circle cx="15.5" cy="17.5" r="3.2"/><path d="M17.76 19.76 20.2 21.2"/>',
  folder:
    '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.2l1.8 2.2h7a2.5 2.5 0 0 1 2.5 2.5v7.8a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5z"/>',
  'folder-plus':
    '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.2l1.8 2.2h7a2.5 2.5 0 0 1 2.5 2.5v7.8a2.5 2.5 0 0 1-2.5 2.5H6a2.5 2.5 0 0 1-2.5-2.5z"/><path d="M12 10.5v6M9 13.5h6"/>',
  file:
    '<path d="M6 5a2 2 0 0 1 2-2h5.5L18 7.5V19a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M13.5 3v4.5H18"/>',
  'file-plus':
    '<path d="M6 5a2 2 0 0 1 2-2h5.5L18 7.5V19a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M13.5 3v4.5H18"/><path d="M12 11v5M9.5 13.5h5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
  /* More: the controls a narrow bar cannot hold, as three points on the grid. */
  more:
    '<circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  chevron: '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
  'chevron-left': '<path d="M14.5 6.5 9 12l5.5 5.5"/>',
  'chevron-right': '<path d="M9.5 6.5 15 12l-5.5 5.5"/>',
  check: '<path d="M5 12.5 9.5 17 19 6.5"/>',
  trash:
    '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.8A1.8 1.8 0 0 1 11.3 3h1.4a1.8 1.8 0 0 1 1.8 1.8v1.7"/><path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/><path d="M10.3 10.5v6M13.7 10.5v6"/>',
  edit:
    '<path d="M4.5 19.5l.7-3.6L15.5 5.6a1.9 1.9 0 0 1 2.7 2.7L7.9 18.8z"/><path d="M14.1 7l2.9 2.9"/>',
  external:
    '<path d="M13.5 4.5h6v6"/><path d="M19.5 4.5 11 13"/><path d="M17.5 14v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h4"/>',
  'export':
    '<path d="M12 4.5v11M7.5 11 12 15.5l4.5-4.5"/><path d="M4.5 19.5h15"/>',
  'arrow-left': '<path d="M19 12H5M10.5 5.5 4 12l6.5 6.5"/>',
  'arrow-right': '<path d="M5 12h14M13.5 5.5 20 12l-6.5 6.5"/>',
  marker: '<path d="M5 19.5h5l9.5-9.5a2.4 2.4 0 0 0-3.4-3.4L6.6 16.1z"/><path d="M13.2 7.5l3.4 3.4"/>',

  /* --- places and things -------------------------------------------------- */
  chat:
    '<path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 17 17h-6l-4 3v-3H7a2.5 2.5 0 0 1-2.5-2.5z"/>',
  server:
    '<rect x="4.5" y="4.5" width="15" height="6" rx="2"/><rect x="4.5" y="13.5" width="15" height="6" rx="2"/><circle cx="8" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="16.5" r="1" fill="currentColor" stroke="none"/>',
  book:
    '<path d="M12 6.5C10.5 5 8.5 4.5 5.5 4.5H4v13h1.5c3 0 5 .5 6.5 2 1.5-1.5 3.5-2 6.5-2H20v-13h-1.5c-3 0-5 .5-6.5 2z"/><path d="M12 6.5v13"/>',
  /* The library: a bound volume seen from the front, its spine on the left.
     The open `book` is a page being read; this is the shelf the papers are on. */
  library:
    '<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4H19v16H7.5A2.5 2.5 0 0 1 5 17.5z"/><path d="M9 4v16"/>',
  chart: '<path d="M4.5 19.5h15"/><path d="M7.5 16v-4M12 16V6.5M16.5 16v-7"/>',
  sliders:
    '<path d="M7 4.5v15M17 4.5v15"/><path d="M4.5 9h5M14.5 15h5"/>',
  gauge:
    '<circle cx="12" cy="12" r="7.5"/><path d="M12 12l4.5-4.5"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  database:
    '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V6"/><path d="M4.5 12v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-6"/>',

  /* --- appearance --------------------------------------------------------- */
  sun:
    '<circle cx="12" cy="12" r="3.8"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18"/>',
  moon: '<path d="M20 14.2A8 8 0 0 1 9.8 4a8.1 8.1 0 1 0 10.2 10.2z"/>',
  monitor:
    '<rect x="3.5" y="4.5" width="17" height="12" rx="2.5"/><path d="M9 20.5h6M12 16.5v4"/>',

  /* --- writing: the manuscript's own glyphs ------------------------------- */

  /* Text formatting. The letters are drawn, not typed: a bold `B` would be a
     second typeface inside the icon set. Weight is shown by a second stroke
     inside the first, italic by a slanted body, scripts by a small mark that
     sits high or low beside the base. */
  bold:
    '<path d="M7.5 5h5.2a3.4 3.4 0 0 1 0 6.8H7.5z"/><path d="M7.5 11.8h6a3.6 3.6 0 0 1 0 7.2h-6z"/><path d="M10.4 6.9v3.2M10.4 13.5v3.6"/>',
  italic: '<path d="M10 5.5h7M7 18.5h7"/><path d="M14.4 5.5 9.6 18.5"/>',
  superscript:
    '<path d="M5 17.5 11 9.5M11 17.5 5 9.5"/><path d="M14.6 8.2a2.6 2.6 0 0 1 4 .9c0 1.8-2.6 2.5-2.6 4.1h3.4"/>',
  subscript:
    '<path d="M5 9 11 17M11 9 5 17"/><path d="M14.6 14.4a2.6 2.6 0 0 1 4 .9c0 1.8-2.6 2.5-2.6 4.1h3.4"/>',

  /* Blocks. The list glyphs put the markers on the same three lines the text
     does, so a bulleted and a numbered list read as the same shape. */
  'list-bullet':
    '<path d="M9 7.5h10.5M9 12h10.5M9 16.5h10.5"/><circle cx="5.4" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="5.4" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="5.4" cy="16.5" r="1.1" fill="currentColor" stroke="none"/>',
  'list-ordered':
    '<path d="M9.5 7.5h10M9.5 12h10M9.5 16.5h10"/><path d="M4.2 6.2 5.6 5.5v4"/><path d="M3.8 10.6a1.5 1.5 0 0 1 2.4.6c0 1-2.2 1.4-2.2 2.6h2.6"/><path d="M4 15.2a1.4 1.4 0 0 1 2.3.5c0 .8-.9 1-1.4 1 .6 0 1.6.2 1.6 1.1a1.5 1.5 0 0 1-2.6.7"/>',
  /* Angle brackets, not a terminal window: this is inline code in text. */
  code:
    '<path d="M9.2 8 4.6 12l4.6 4M14.8 8l4.6 4-4.6 4"/>',
  'text-heading':
    '<path d="M5.5 5v13M13.5 5v13"/><path d="M5.5 11.2h8"/><path d="M16.8 9.4 18.6 8.4v9.6"/>',

  /* Objects that sit on their own line. */
  table:
    '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.2 9.5V19M15 9.5V19"/>',
  image:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.6" cy="9.4" r="1.5"/><path d="M4.2 16.4l4.3-4.2 3.4 3.3 3-2.6 5 4.6"/>',
  formula:
    '<path d="M16.5 5.2h-6l5 6.8-5 6.8h6"/><path d="M4.5 12h5"/>',
  footnote:
    '<path d="M6 17.5 11 9.5M11 17.5 6 9.5"/><path d="M15 8.5h5M17.5 6v5"/><path d="M15 16.5h5"/>',
  cite:
    '<path d="M6.2 8.2C5 9.1 4.3 10.3 4.3 11.7c0 1.6 1 2.8 2.5 2.8 1.3 0 2.2-.9 2.2-2.1 0-1.2-.8-2-1.9-2-.2 0-.4 0-.6.1.2-.9.8-1.6 1.6-2.1z"/><path d="M14.2 8.2C13 9.1 12.3 10.3 12.3 11.7c0 1.6 1 2.8 2.5 2.8 1.3 0 2.2-.9 2.2-2.1 0-1.2-.8-2-1.9-2-.2 0-.4 0-.5.1.2-.9.8-1.6 1.6-2.1z"/><path d="M4.5 18.5h15"/>',
  'cross-ref':
    '<path d="M9.6 6.4 6.9 17.6"/><path d="M15.4 6.4l-2.7 11.2"/><path d="M4.2 10h15.6M3.6 14h15.6"/>',
  suggest:
    '<path d="M4.5 7.5h9M4.5 12h6M4.5 16.5h9"/><path d="M16.6 5.4v6.2M13.5 8h6.2"/><path d="M18.2 15.2l1.8 1.8-1.8 1.8-1.8-1.8z"/>',
  review:
    '<path d="M4.5 6.5A2 2 0 0 1 6.5 4.5h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4.5 3.5v-3.5h0a2 2 0 0 1-2-2z"/><path d="M8.5 9.5h7M8.5 13h4.5"/>',
  /* 目录: a title line over three indented lines, the way a contents page reads. */
  toc:
    '<path d="M4.5 6h6M4.5 12h2.5M4.5 18h2.5M9.5 12h10M9.5 18h10"/><path d="M13 6h6.5"/>',

  /* Table structure: the grid with one side extended, then the merge and the
     split in the same grid so the three read as one family. */
  'row-add':
    '<rect x="3.5" y="4.5" width="17" height="6" rx="2"/><rect x="3.5" y="13.5" width="10" height="6" rx="2"/><path d="M17.5 13.5v6M14.5 16.5h6"/>',
  'row-remove':
    '<rect x="3.5" y="4.5" width="17" height="6" rx="2"/><rect x="3.5" y="13.5" width="10" height="6" rx="2"/><path d="M14.5 16.5h6"/>',
  'column-add':
    '<rect x="4.5" y="3.5" width="6" height="17" rx="2"/><rect x="13.5" y="3.5" width="6" height="10" rx="2"/><path d="M12.5 17.5h4M14.5 15.5v4"/>',
  'column-remove':
    '<rect x="4.5" y="3.5" width="6" height="17" rx="2"/><rect x="13.5" y="3.5" width="6" height="10" rx="2"/><path d="M12.5 17.5h4"/>',
  'cell-merge':
    '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M12 5.5v13"/><path d="M7.6 12h3.2M8.9 10.7 10.3 12l-1.4 1.3M16.4 12h-3.2M15.1 10.7 13.7 12l1.4 1.3"/>',
  'cell-split':
    '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M12 5.5v13"/><path d="M4.6 12h4M17.4 12h-4"/>',

  /* --- our own: a line of text, a short line out, a card beside ----------- */
  fork:
    '<rect x="2.5" y="4" width="9.5" height="16" rx="2"/><path d="M5 8h4M5 12h10M5 16h4"/><rect x="15" y="8" width="6.5" height="8" rx="1.75"/>',
  'branch-tree':
    '<path d="M5.5 4v16"/><path d="M5.5 8h6"/><path d="M5.5 16h6"/><rect x="11.5" y="5.25" width="8" height="5.5" rx="2"/><rect x="11.5" y="13.25" width="8" height="5.5" rx="2"/>',
  inherit:
    '<path d="M4.5 4.5h11M4.5 8h7"/><path d="M4.5 8v6.5a2.5 2.5 0 0 0 2.5 2.5h4.5"/><rect x="11.5" y="13" width="9" height="8" rx="2"/>',
  note:
    '<path d="M4.5 5.5A2 2 0 0 1 6.5 3.5h9a2 2 0 0 1 2 2v8.8"/><path d="M4.5 5.5v13A2 2 0 0 0 6.5 20.5h6.1"/><path d="M15.5 20.5h2a2 2 0 0 0 2-2v-1.7"/><path d="M7 9h7M7 14h5"/><path d="M13 21l.5-2.2 5.1-5.1a1.4 1.4 0 0 1 2 2l-5.1 5.1z"/>',
  process:
    '<path d="M5.5 6.5h7M5.5 12h7M5.5 17.5h7"/><path d="M15 9l3 3-3 3"/>',
  think:
    '<path d="M15 15c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5a6 6 0 0 0-12 0c0 1.3.5 2.6 1.5 3.5.8.8 1.3 1.5 1.5 2.5"/><path d="M9 18h6M10 21h4"/>',
  'move-main':
    '<rect x="15" y="8" width="6.5" height="8" rx="1.75"/><path d="M15 12H3.5"/><path d="M6.5 9 3.5 12 6.5 15"/>',
  /* The branch bar: the page on the left, the column of cards beside it. */
  'aside-column':
    '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M13.5 4.5v15"/><path d="M16 8.5h2.5M16 12h2.5M16 15.5h2.5"/>',
  quote:
    '<path d="M5.5 5v14"/><path d="M10 6.5h10M10 12h7.5M10 17.5h10"/>'
} as const

export type IconName = keyof typeof ICONS

/** Sheet order; tests/icons.test.mjs checks the names the UI will ask for. */
export const ICON_NAMES = Object.keys(ICONS) as IconName[]
