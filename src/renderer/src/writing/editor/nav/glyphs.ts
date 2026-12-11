/**
 * The glyphs the nav group draws: alignment, the two indent steps, an inline
 * formula and a page break.
 *
 * They live here rather than in `icons.ts` because that file is shared with the
 * other groups working on the editor at the same time, and these eight shapes
 * belong to the paragraph-format controls this group owns. The pen is the same
 * one: a 24-unit box, 1.6 stroke, round joints, and no fill except where a shape
 * is a dot or a bar — `formatBar.ts` sets those on the `<svg>` it builds, so a
 * glyph here is only the paths.
 */
export const NAV_GLYPHS = {
  /* Alignment: four text lines. The ragged side is what names the alignment;
     两端 is the one whose every line is full width. */
  'align-justify': '<path d="M4.5 5.5h15M4.5 10h15M4.5 14.5h15M4.5 19h15"/>',
  'align-left': '<path d="M4.5 5.5h15M4.5 10h9M4.5 14.5h15M4.5 19h9"/>',
  'align-center': '<path d="M4.5 5.5h15M7.5 10h9M4.5 14.5h15M7.5 19h9"/>',
  'align-right': '<path d="M4.5 5.5h15M10.5 10h9M4.5 14.5h15M10.5 19h9"/>',

  /* The two indent steps: a block of text with the arrow showing which way its
     left edge goes. */
  'indent-increase':
    '<path d="M3.5 5.5h17M3.5 19h17M12 12h8.5"/><path d="M4.5 9.2 7.3 12l-2.8 2.8"/>',
  'indent-decrease':
    '<path d="M3.5 5.5h17M3.5 19h17M12 12h8.5"/><path d="M7.3 9.2 4.5 12l2.8 2.8"/>',

  /* 首行缩进: a paragraph whose first line starts further in than the rest. */
  'indent-first': '<path d="M8.5 5.5h11M4.5 10.5h15M4.5 15h15M8.5 19.5h11"/>',

  /* 行内公式: a formula with a line of text beside it — the formula sits inside
     the sentence rather than on a line of its own. */
  'math-inline':
    '<path d="M3.5 16 6.8 11M6.8 16 3.5 11"/><path d="M9 10.4a1.7 1.7 0 0 1 2.6.6c0 1.2-1.6 1.6-1.6 2.7h2.2"/><path d="M15 9.5h5M15 14.5h5"/>',

  /* 分页符: two page edges with the break drawn between them. */
  'page-break':
    '<path d="M4.5 4h15M4.5 20h15"/><path d="M3 12h2.2M8.4 12h2.2M13.8 12h2.2M19.2 12h1.8"/>'
} as const

export type NavGlyph = keyof typeof NAV_GLYPHS
